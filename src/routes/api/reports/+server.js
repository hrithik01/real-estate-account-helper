// @ts-nocheck
import db from '$lib/server/db.js';
import { error, json } from '@sveltejs/kit';
import { requireCompanyId } from '$lib/server/company.js';
import { compareRowsByDate, KINDS } from '$lib/server/transactions.js';

const MAX_FILTERS = 10;

const listOf = (value, isValid) => {
	if (value === undefined) return [];
	if (!Array.isArray(value) || !value.every(isValid)) error(400, 'Invalid report filter.');
	return [...new Set(value)];
};
const isId = (value) => Number.isInteger(value) && value > 0;
const isText = (value) => typeof value === 'string' && value !== '';

/**
 * Reads one side's filters: { match: 'and' | 'or', filters: [{ label, entityIds, projectIds, masterCodes, categories }] }.
 * Anything malformed is rejected, since ignoring it would silently widen the totals. Filters with nothing
 * selected are dropped: under OR an empty filter would otherwise match every entry. `blankLabel` names the
 * section that holds all entries when no filter is left.
 */
const parseFilters = (raw) => {
	if (!raw) return { match: 'or', filters: [], blankLabel: '' };
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		error(400, 'Invalid report filter.');
	}
	if (!['and', 'or'].includes(parsed?.match)) error(400, 'Filters must be combined with AND or OR.');
	if (!Array.isArray(parsed.filters) || parsed.filters.length > MAX_FILTERS) error(400, 'Invalid report filter.');
	const filters = parsed.filters
		.map((filter) => ({
			label: String(filter?.label ?? ''),
			entityIds: listOf(filter?.entityIds, isId),
			projectIds: listOf(filter?.projectIds, isId),
			masterCodes: listOf(filter?.masterCodes, isText),
			categories: listOf(filter?.categories, isText)
		}))
		.filter((filter) => filter.entityIds.length || filter.projectIds.length || filter.masterCodes.length || filter.categories.length);
	return { match: parsed.match, filters, blankLabel: String(parsed.filters[0]?.label ?? '') };
};

/** Running total per entity in chronological order, independent of the display order. */
const addEntityCumulative = (rows) => {
	const runningTotals = new Map();
	const cumulativeByRowId = new Map();
	const chronologicalRows = [...rows].sort((left, right) => compareRowsByDate(left, right, 'oldest'));

	for (const row of chronologicalRows) {
		const entityKey = String(row.entity_id || 'unassigned');
		const nextValue = (runningTotals.get(entityKey) || 0) + Number(row.amount || 0);
		runningTotals.set(entityKey, nextValue);
		cumulativeByRowId.set(row.id, nextValue);
	}

	return rows.map((row) => ({
		...row,
		entity_cumulative: cumulativeByRowId.get(row.id) || Number(row.amount || 0)
	}));
};

/** SQL for one filter: every field that is set must match, by any of its selected values. */
const filterSql = (config, { entityIds, projectIds, masterCodes, categories }) => {
	const marks = (values) => values.map(() => '?').join(',');
	const clauses = [];
	const params = [];
	for (const [column, values] of [
		['entity_id', entityIds],
		['master_owner', masterCodes],
		[config.sourceField, categories]
	]) {
		if (values.length === 0) continue;
		clauses.push(`t.${column} IN (${marks(values)})`);
		params.push(...values);
	}
	if (projectIds.length > 0) {
		clauses.push(`EXISTS (SELECT 1 FROM ${config.link} l WHERE l.${config.linkFk} = t.id AND l.project_id IN (${marks(projectIds)}))`);
		params.push(...projectIds);
	}
	return { sql: `(${clauses.join(' AND ')})`, params };
};

/**
 * Entries in the period matching all (and) or any (or) of the filters. One query, so an entry is never repeated.
 * `matches` on each row lists the positions of the filters it satisfies.
 */
const loadRows = (kind, companyId, { start, end, match, filters }) => {
	const config = KINDS[kind];
	let where = 't.company_id = ? AND t.date BETWEEN ? AND ?';
	const parts = filters.map((filter) => filterSql(config, filter));
	const filterParams = parts.flatMap((part) => part.params);
	const flags = parts.map((part, index) => `, ${part.sql} AS match_${index}`).join('');
	if (parts.length > 0) {
		where += ` AND (${parts.map((part) => part.sql).join(match === 'and' ? ' AND ' : ' OR ')})`;
	}
	return db
		.prepare(
			`SELECT t.id, t.date, t.created_at, t.amount, t.entity_id, t.payment_mode, t.${config.sourceField} AS source,
				t.master_owner, h.name AS head_name, t.comments, ent.name AS entity_name, ent.entity_type, ent.comments AS entity_comments, a.account_holder,
				(SELECT GROUP_CONCAT(p.property_name, ', ') FROM ${config.link} l JOIN projects p ON p.id = l.project_id WHERE l.${config.linkFk} = t.id) AS project_names${flags}
			 FROM ${config.table} t
			 LEFT JOIN entities ent ON ent.id = t.entity_id
			 LEFT JOIN accounts a ON a.id = t.account_id
			 LEFT JOIN ledger_heads h ON h.company_id = t.company_id AND h.code = t.master_owner
			 WHERE ${where}`
		)
		.all(...filterParams, companyId, start, end, ...filterParams)
		.map((row) => {
			const matches = [];
			for (const index of filters.keys()) {
				if (row[`match_${index}`]) matches.push(index);
				delete row[`match_${index}`];
			}
			return { ...row, matches };
		});
};

const totalOf = (rows) => rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);

/**
 * Splits one side of the report into its lettered sections. Under OR each filter is a section holding every entry
 * it matches, so an entry can be in several; `repeated` is what the section totals count more than once.
 * Under AND every entry satisfies all filters, so there is a single joint section. A section without `rows` holds
 * all of the side's entries.
 */
const buildSections = (rows, { match, filters, blankLabel }, prepare) => {
	if (match === 'and' || filters.length < 2) {
		const labels = filters.length > 0 ? filters.map((filter) => filter.label) : [blankLabel];
		return { list: [{ labels, count: rows.length, total: totalOf(rows) }], repeated: { count: 0, total: 0 } };
	}
	const list = filters.map((filter, index) => {
		const matching = rows.filter((row) => row.matches.includes(index));
		return { labels: [filter.label], count: matching.length, total: totalOf(matching), rows: prepare(matching) };
	});
	return {
		list,
		repeated: {
			count: list.reduce((sum, section) => sum + section.count, 0) - rows.length,
			total: list.reduce((sum, section) => sum + section.total, 0) - totalOf(rows)
		}
	};
};

/** Income, expense and net per master balance for the rows in the report. */
const headTotals = (incomeRows, expenseRows) => {
	const byCode = new Map();
	const add = (rows, field) => {
		for (const row of rows) {
			const code = row.master_owner || '';
			const entry = byCode.get(code) || { code, name: row.head_name || code || 'Unassigned', income: 0, expense: 0 };
			entry[field] += Number(row.amount || 0);
			byCode.set(code, entry);
		}
	};
	add(incomeRows, 'income');
	add(expenseRows, 'expense');
	return [...byCode.values()]
		.map((entry) => ({ ...entry, net: entry.income - entry.expense }))
		.sort((left, right) => left.name.localeCompare(right.name));
};

/**
 * Ways the report summary can be grouped. `key` identifies a group, `label` is what it shows;
 * `raw` labels (names) are displayed as-is, the rest are slugs the client prettifies.
 * Project is deliberately absent: a transaction can span several projects, so grouping by it would double count.
 */
const GROUPERS = {
	source: (row) => ({ key: row.source, label: row.source, raw: false }),
	entity_type: (row) => ({ key: row.entity_type, label: row.entity_type, raw: false }),
	entity: (row) => ({ key: row.entity_id ? `e${row.entity_id}` : '', label: row.entity_name, raw: true }),
	head: (row) => ({ key: row.master_owner, label: row.head_name || row.master_owner, raw: true }),
	payment_mode: (row) => ({ key: row.payment_mode, label: row.payment_mode, raw: false })
};
const UNSPECIFIED = 'Unspecified';

const cleanGroup = (group) => {
	const key = String(group.key || '').trim() || UNSPECIFIED;
	return { key, label: String(group.label || '').trim() || UNSPECIFIED, raw: group.raw || key === UNSPECIFIED };
};

/** Total and share per group, largest first. Groups that net to zero are dropped. */
const groupTotals = (rows, groupBy) => {
	const totals = new Map();
	for (const row of rows) {
		const group = cleanGroup(GROUPERS[groupBy](row));
		const entry = totals.get(group.key) || { ...group, total: 0 };
		entry.total += Number(row.amount || 0);
		totals.set(group.key, entry);
	}
	const grand = [...totals.values()].reduce((sum, entry) => sum + entry.total, 0);
	return [...totals.values()]
		.filter((entry) => entry.total !== 0)
		.map((entry) => ({ ...entry, share: grand ? entry.total / grand : 0 }))
		.sort((left, right) => Math.abs(right.total) - Math.abs(left.total));
};

/** Entity type (rows) by category (columns). Both axes are ordered largest first. */
const crossTab = (rows) => {
	const cells = new Map();
	const rowTotals = new Map();
	const columnTotals = new Map();
	let grand = 0;
	for (const row of rows) {
		const type = cleanGroup(GROUPERS.entity_type(row)).key;
		const category = cleanGroup(GROUPERS.source(row)).key;
		const amount = Number(row.amount || 0);
		cells.set(`${type}\u0000${category}`, (cells.get(`${type}\u0000${category}`) || 0) + amount);
		rowTotals.set(type, (rowTotals.get(type) || 0) + amount);
		columnTotals.set(category, (columnTotals.get(category) || 0) + amount);
		grand += amount;
	}
	const order = (totals) => [...totals.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(([key]) => key);
	const columns = order(columnTotals);
	return {
		columns,
		column_totals: columns.map((column) => columnTotals.get(column)),
		rows: order(rowTotals).map((type) => ({
			key: type,
			total: rowTotals.get(type),
			cells: columns.map((column) => cells.get(`${type}\u0000${column}`) || 0)
		})),
		total: grand
	};
};

export const GET = ({ url, locals }) => {
	const companyId = requireCompanyId(locals);
	const start = url.searchParams.get('start');
	const end = url.searchParams.get('end');
	const reportType = url.searchParams.get('reportType') || 'combined';
	const sortOrder = url.searchParams.get('sortOrder') === 'oldest' ? 'oldest' : 'latest';
	const groupBy = url.searchParams.get('groupBy') || 'source';

	if (!start || !end) error(400, 'Start and end dates are required.');
	if (start > end) error(400, 'Start date must be on or before the end date.');
	if (!['income', 'expense', 'combined'].includes(reportType)) error(400, 'Invalid report type.');
	if (!Object.hasOwn(GROUPERS, groupBy)) error(400, 'Invalid grouping.');

	// Combined reports filter each side separately; single reports have only their own side's filters.
	const filtersFor = (side) => parseFilters(url.searchParams.get(`${reportType === 'combined' ? side : reportType}.filters`));
	const appliedFilters = { income: filtersFor('income'), expense: filtersFor('expense') };
	const incomeRows = loadRows('income', companyId, { start, end, ...appliedFilters.income });
	const expenseRows = loadRows('expense', companyId, { start, end, ...appliedFilters.expense });
	const prepare = (rows) => addEntityCumulative(rows).sort((left, right) => compareRowsByDate(left, right, sortOrder));
	const total_income = totalOf(incomeRows);
	const total_expense = totalOf(expenseRows);

	return json({
		start,
		end,
		reportType,
		sortOrder,
		groupBy,
		appliedFilters,
		total_income,
		total_expense,
		net: total_income - total_expense,
		heads: headTotals(incomeRows, expenseRows),
		groups: {
			income: reportType === 'expense' ? [] : groupTotals(incomeRows, groupBy),
			expense: reportType === 'income' ? [] : groupTotals(expenseRows, groupBy)
		},
		cross_tab: {
			income: reportType === 'expense' ? null : crossTab(incomeRows),
			expense: reportType === 'income' ? null : crossTab(expenseRows)
		},
		sections: {
			income: reportType === 'expense' ? null : buildSections(incomeRows, appliedFilters.income, prepare),
			expense: reportType === 'income' ? null : buildSections(expenseRows, appliedFilters.expense, prepare)
		},
		rows: {
			income: reportType === 'expense' ? [] : prepare(incomeRows),
			expenses: reportType === 'income' ? [] : prepare(expenseRows)
		}
	});
};
