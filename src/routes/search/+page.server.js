import db from '$lib/server/db.js';
import { searchLedger } from '$lib/server/master-search.js';

/** @type {import('./$types').PageServerLoad} */
export function load({ locals, url, setHeaders }) {
	setHeaders({ 'cache-control': 'private, no-store' });
	const companyId = locals.company?.id;
	/** @type {{value: string, label: string, hint: string, entity_type: string}[]} */
	const entities = companyId ? db.prepare(`
		SELECT CAST(id AS TEXT) AS value, name AS label, entity_code AS hint, entity_type
		FROM entities WHERE company_id = ? ORDER BY name COLLATE NOCASE
	`).all(companyId) : [];
	/** @type {{value: string, label: string, hint: string}[]} */
	const masters = companyId ? db.prepare(`
		SELECT code AS value, name AS label, code AS hint FROM ledger_heads
		WHERE company_id = ? ORDER BY sort_order, id
	`).all(companyId) : [];
	return {
		search: searchLedger(companyId, url.searchParams),
		entities,
		masters
	};
}
