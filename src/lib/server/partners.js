// @ts-nocheck
import db from '$lib/server/db.js';
import { monthlyBalances } from '$lib/finance-balances.js';
import { listHeadBalances } from '$lib/server/company.js';
import { compareRowsByDate, KINDS } from '$lib/server/transactions.js';

const roundPaise = (value) => Math.round(value * 100) / 100 || 0;

/*
 * What a partner has net put into the company. The partner is known twice: as the entity money comes from or
 * goes to, and as the master balance holding company money. An entry that is both (the partner as entity in
 * their own master balance) is counted on two lines with opposite signs, so it cancels out.
 */
const LINES = [
	{ key: 'put_in', kind: 'income', by: 'entity', sign: 1 },
	{ key: 'received', kind: 'income', by: 'head', sign: -1 },
	{ key: 'spent', kind: 'expense', by: 'head', sign: 1 },
	{ key: 'paid_back', kind: 'expense', by: 'entity', sign: -1 }
];

/** `project_count` and `matched_count` tell an entry that is also linked to projects outside the filter. */
const entriesUpTo = (kind, companyId, head, to, projectIds) => {
	const { table, link, linkFk } = KINDS[kind];
	const marks = projectIds.map(() => '?').join(',');
	const linked = `(SELECT COUNT(*) FROM ${link} l WHERE l.${linkFk} = t.id`;
	return db
		.prepare(
			`SELECT t.id, t.date, t.created_at, t.amount, t.entity_id, t.master_owner, t.comments,
				ent.name AS entity_name, h.name AS head_name,
				${linked}) AS project_count, ${linked} AND l.project_id IN (${marks})) AS matched_count
			 FROM ${table} t
			 LEFT JOIN entities ent ON ent.id = t.entity_id
			 LEFT JOIN ledger_heads h ON h.company_id = t.company_id AND h.code = t.master_owner
			 WHERE t.company_id = ? AND t.date <= ? AND (t.entity_id = ? OR t.master_owner = ?)`
		)
		.all(...projectIds, companyId, to, head.entity_id, head.code)
		.filter((row) => projectIds.length === 0 || row.matched_count > 0);
};

/** Interest on Finance entries up to `to`, by lender, exactly as the Finance page works it out. */
const interestPostings = (companyId, to) =>
	monthlyBalances(
		db.prepare('SELECT id, date, entity_id, amount, entry_type, interest_rate, interest_payout FROM finance_entries WHERE company_id = ?').all(companyId),
		to
	)
		.reverse()
		.flatMap((month) => month.postings)
		.map((posting) => ({ ...posting, amount: posting.amount / 100 }));

/** One partner's statement up to `to`, split at `from` (if given) into brought forward and the period. */
const partnerStatement = (companyId, head, { from, to, projectIds, postings, shared }) => {
	const rows = {
		income: entriesUpTo('income', companyId, head, to, projectIds),
		expense: entriesUpTo('expense', companyId, head, to, projectIds)
	};
	if (projectIds.length) {
		for (const kind of ['income', 'expense']) {
			for (const row of rows[kind]) if (row.project_count > row.matched_count) shared.set(`${kind}-${row.id}`, Number(row.amount));
		}
	}
	const entries = [];
	const lines = LINES.map(({ key, kind, by, sign }) => {
		const line = { key, before: 0, period: 0, count: 0 };
		for (const row of rows[kind]) {
			if (by === 'entity' ? row.entity_id !== head.entity_id : row.master_owner !== head.code) continue;
			const amount = sign * Number(row.amount || 0);
			if (row.date < from) {
				line.before += amount;
				continue;
			}
			line.period += amount;
			line.count += 1;
			const { id, date, created_at, entity_name, head_name, master_owner, comments } = row;
			entries.push({ key: `${key}-${id}`, line: key, id, date, created_at, entity_name, head_name: head_name || master_owner, comments, amount });
		}
		return line;
	});
	if (postings) {
		const own = postings.filter((posting) => posting.entity_id === head.entity_id);
		for (const [key, type, sign] of [['interest', 'accrued', 1], ['interest_paid', 'paid', -1]]) {
			const line = { key, before: 0, period: 0, count: 0 };
			own.forEach((posting, index) => {
				if (posting.type !== type) return;
				const amount = sign * posting.amount;
				if (posting.date < from) {
					line.before += amount;
					return;
				}
				line.period += amount;
				line.count += 1;
				entries.push({ key: `${key}-${index}`, line: key, id: 0, date: posting.date, entity_name: head.entity_name, head_name: '', comments: 'From Finance', amount });
			});
			lines.push(line);
		}
	}
	// An opening balance is company money the partner already held when the books began. It has no date
	// of its own, and no project, so a project filter leaves it out.
	const opening = projectIds.length ? 0 : -Number(head.opening_balance || 0);
	if (opening) lines.push({ key: 'opening', before: opening, period: 0, count: 0 });

	const before = roundPaise(lines.reduce((sum, line) => sum + line.before, 0));
	let balance = before;
	entries.sort((left, right) => compareRowsByDate(left, right, 'oldest'));
	for (const entry of entries) {
		balance = roundPaise(balance + entry.amount);
		entry.balance = balance;
	}
	return {
		id: head.id,
		name: head.name,
		code: head.code,
		entity_name: head.entity_name,
		share: head.share,
		lines: lines.map((line) => ({
			...line,
			before: roundPaise(line.before),
			period: roundPaise(line.period),
			total: roundPaise(line.before + line.period)
		})),
		before,
		period: roundPaise(balance - before),
		net: balance,
		entries
	};
};

/**
 * Statements for every master balance mapped to an entity. `from` is '' for everything since the beginning.
 * `projectIds` limits it to entries linked to any of those projects. Finance entries have no project, so
 * interest is only available without a project filter.
 */
export const partnerBalances = (companyId, { from, to, projectIds = [], interest = false }) => {
	const heads = listHeadBalances(companyId);
	const mapped = heads.filter((head) => head.entity_id);
	const postings = interest && projectIds.length === 0 ? interestPostings(companyId, to) : null;
	/** Entries also linked to a project outside the filter, each once even if it is in two partners' statements. */
	const shared = new Map();
	const partners = mapped.map((head) => partnerStatement(companyId, head, { from, to, projectIds, postings, shared }));

	return {
		from,
		to,
		projectIds,
		interest: Boolean(postings),
		partners,
		unmapped: heads.filter((head) => !head.entity_id).map((head) => head.name),
		shared: { count: shared.size, total: roundPaise([...shared.values()].reduce((sum, amount) => sum + amount, 0)) },
		openingLeftOut: projectIds.length > 0 && mapped.some((head) => head.opening_balance)
	};
};
