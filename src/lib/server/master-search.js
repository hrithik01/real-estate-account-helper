import { labelize } from '$lib/format.js';
import { SEARCH_QUERY_LIMIT, SEARCH_SOURCES } from '$lib/master-search.js';
import { createSearchMatcher } from '$lib/server/search-match.js';
import { scanCompanySheetEntries } from '$lib/server/sheets.js';
import { compareRowsByDate, KINDS, parseLedgerDate, scanTransactions } from '$lib/server/transactions.js';

const PAGE_SIZE = 30;
const DAY_MS = 86_400_000;

/** @typedef {(typeof SEARCH_SOURCES)[number]['value']} SearchSource */
/**
 * @typedef {object} SearchEntry
 * @property {number} id
 * @property {string} date
 * @property {string} created_at
 * @property {number} amount
 * @property {string | null} entity_name
 * @property {string | null} entity_code
 * @property {string | null} [source]
 * @property {string | null} [project_names]
 * @property {string | null} [account_holder]
 * @property {string | null} [title]
 * @property {string | null} [sheet_comments]
 * @property {string | null} [comments]
 * @property {string | null} [remarks]
 * @property {string | null} [expense_source]
 * @property {'credit' | 'debit'} [entry_type]
 */

/** @param {string} value */
function dateBoundary(value) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
	const timestamp = Date.parse(value);
	return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
		? timestamp
		: NaN;
}

/** @param {SearchEntry} row @param {SearchSource} source @param {number} date */
function asResult(row, source, date) {
	const isSheet = source === 'sheets';
	const title = (isSheet && row.title) || row.entity_name || (isSheet ? 'Untitled sheet' : 'Unassigned entity');
	const context = isSheet
		? [row.entity_name !== title && row.entity_name, row.expense_source && labelize(row.expense_source)]
		: [row.source && labelize(row.source), row.project_names, row.account_holder];

	return {
		id: row.id,
		date: Number.isFinite(date) ? new Date(date).toISOString().slice(0, 10) : row.date,
		created_at: row.created_at,
		source,
		title,
		context: context.filter(Boolean).join(' · '),
		notes: (isSheet ? row.remarks : row.comments) || '',
		direction: isSheet ? row.entry_type : null,
		amount: Number(row.amount) * (isSheet ? (row.entry_type === 'debit' ? -1 : 1) : KINDS[source].sign)
	};
}

/** @param {number | undefined} companyId @param {URLSearchParams} params */
export function searchLedger(companyId, params) {
	const source = params.get('source');
	const combined = params.get('combined') === '1';
	const filters = {
		combined,
		showTotal: params.get('total') === '1',
		masters: combined ? params.getAll('master').filter(Boolean) : [],
		types: combined ? params.getAll('type').filter(Boolean) : [],
		entities: combined ? params.getAll('entity').filter(Boolean) : [],
		operator: combined && params.get('operator') === 'or' ? 'or' : 'and',
		q: (params.get('q') || '').trim().slice(0, SEARCH_QUERY_LIMIT),
		source: SEARCH_SOURCES.find((item) => item.value === source)?.value ?? 'all',
		from: params.get('from') || '',
		to: params.get('to') || '',
		order: params.get('order') === 'oldest' ? 'oldest' : 'latest'
	};
	const masters = new Set(filters.masters);
	const types = new Set(filters.types);
	const entities = new Set(filters.entities);
	const hasEntityFilter = types.size > 0 || entities.size > 0;
	const transactionOnly = masters.size > 0 || hasEntityFilter;
	if (transactionOnly && filters.source === 'sheets') filters.source = 'all';
	const from = filters.from ? dateBoundary(filters.from) : -Infinity;
	const to = filters.to ? dateBoundary(filters.to) : Infinity;
	let dateError = '';
	if (Number.isNaN(from) || Number.isNaN(to)) dateError = 'Enter a valid date range.';
	else if (from > to) dateError = 'Date from must be on or before Date to.';

	const results = [];
	if (companyId && !dateError) {
		const matches = createSearchMatcher(filters.q);
		for (const { value: kind } of SEARCH_SOURCES) {
			if (transactionOnly && kind === 'sheets') continue;
			if (filters.source !== 'all' && filters.source !== kind) continue;
			const entries = kind === 'sheets' ? scanCompanySheetEntries(companyId) : scanTransactions(kind, companyId);
			for (const row of entries) {
				if (transactionOnly) {
					const masterMatch = masters.has(row.master_owner);
					const entityMatch = (!types.size || types.has(row.entity_type)) &&
						(!entities.size || entities.has(String(row.entity_id)));
					if (masters.size && hasEntityFilter) {
						if (!(filters.operator === 'and' ? masterMatch && entityMatch : masterMatch || entityMatch)) continue;
					} else if (masters.size ? !masterMatch : !entityMatch) continue;
				}
				const date = parseLedgerDate(row.date, NaN);
				if (filters.from || filters.to) {
					if (!Number.isFinite(date) || date < from || date >= to + DAY_MS) continue;
				}
				const result = asResult(row, kind, date);
				if (matches([
					row.entity_name, row.entity_code, row.title, row.sheet_comments, result.context,
					result.notes, result.direction, row.amount
				])) results.push(result);
			}
		}
		results.sort((left, right) => compareRowsByDate(left, right, filters.order) || left.source.localeCompare(right.source));
	}

	const totalCount = results.length;
	const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
	const requestedPage = Number(params.get('page'));
	const page = Number.isInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, totalPages) : 1;
	return {
		filters,
		dateError,
		total: results.reduce((sum, row) => sum + row.amount, 0),
		rows: results.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
		pagination: { page, totalCount, totalPages, pageSize: PAGE_SIZE }
	};
}
