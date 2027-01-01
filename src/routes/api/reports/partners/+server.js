// @ts-nocheck
import { error, json } from '@sveltejs/kit';
import { ownsAll, requireCompanyId } from '$lib/server/company.js';
import { partnerBalances } from '$lib/server/partners.js';

const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value);

export const GET = ({ url, locals }) => {
	const companyId = requireCompanyId(locals);
	const from = url.searchParams.get('from') || '';
	const to = url.searchParams.get('to') || '';
	if (!isDate(to) || (from && !isDate(from))) error(400, 'Enter a valid date.');
	if (from > to) error(400, 'From date must be on or before the To date.');
	const projectIds = [...new Set(url.searchParams.getAll('project').map(Number))];
	if (!projectIds.every((id) => Number.isInteger(id) && id > 0) || !ownsAll('projects', projectIds, companyId)) error(400, 'Choose valid projects.');
	return json(partnerBalances(companyId, { from, to, projectIds, interest: url.searchParams.get('interest') === '1' }));
};
