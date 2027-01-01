// @ts-nocheck
import db from '$lib/server/db.js';
import { error } from '@sveltejs/kit';
import { deriveCode, normalizeHeadCode, ownsRow, parseId, text } from '$lib/server/company.js';

/** Validates a master balance (ledger head) payload for a company. `current` is the saved row when editing. */
export const readHead = (body, companyId, current = null) => {
	const currentId = current?.id ?? null;
	const name = text(body.name);
	const code = normalizeHeadCode(body.code) || deriveCode(name, 6);
	const opening_balance = Number(body.opening_balance || 0);

	if (!name) error(400, 'Name is required.');
	if (!code) error(400, 'Code is required.');
	if (!Number.isFinite(opening_balance)) error(400, 'Opening balance must be numeric.');

	const clash = db
		.prepare('SELECT id FROM ledger_heads WHERE company_id = ? AND code = ? AND id IS NOT ?')
		.get(companyId, code, currentId);
	if (clash) error(400, `Code ${code} is already used by another master balance.`);

	// Leaving the field out keeps the saved mapping; an empty value removes it.
	let entity_id = current?.entity_id ?? null;
	if (body.entity_id !== undefined) {
		entity_id = body.entity_id ? parseId(body.entity_id) : null;
		if (body.entity_id && !ownsRow('entities', entity_id, companyId)) error(400, 'Choose a valid entity.');
	}

	if (entity_id) {
		const mapped = db
			.prepare('SELECT name FROM ledger_heads WHERE company_id = ? AND entity_id = ? AND id IS NOT ?')
			.get(companyId, entity_id, currentId);
		if (mapped) error(400, `This entity is already mapped to ${mapped.name}.`);
	}
	// Only a mapped partner has a share. As with the mapping, leaving it out keeps what is saved.
	let share = current?.share ?? null;
	if (body.share !== undefined) share = body.share === '' || body.share === null ? null : Number(body.share);
	if (!entity_id) share = null;
	if (share !== null && !(share > 0 && share <= 100)) error(400, 'Share must be more than 0 and at most 100%.');

	return { name, code, opening_balance, entity_id, share };
};
