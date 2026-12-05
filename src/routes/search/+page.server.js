import { searchLedger } from '$lib/server/master-search.js';

/** @type {import('./$types').PageServerLoad} */
export function load({ locals, url, setHeaders }) {
	setHeaders({ 'cache-control': 'private, no-store' });
	return { search: searchLedger(locals.company?.id, url.searchParams) };
}
