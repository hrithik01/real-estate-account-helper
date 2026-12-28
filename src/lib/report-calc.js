// @ts-nocheck
const roundPaise = (value) => Math.round(value * 100) / 100 || 0;

/**
 * Adds and subtracts section totals. `terms` is [{ sign: 1 | -1 | 0, side, total, rows }]; 0 leaves a section out.
 * `result` is the plain sum of the section totals. `once` counts each entry at most one time: an entry in two
 * added sections counts once, and an entry both added and subtracted cancels out. `affected` is how many entries
 * the plain sum counts more than once.
 */
export const calculateSections = (terms) => {
	const active = terms.filter((term) => term.sign !== 0);
	const entries = new Map();
	for (const { sign, side, rows } of active) {
		for (const row of rows) {
			const key = `${side}:${row.id}`;
			const entry = entries.get(key) || { amount: Number(row.amount || 0), times: 0 };
			entry.times += sign;
			entries.set(key, entry);
		}
	}
	let excess = 0;
	let affected = 0;
	for (const { amount, times } of entries.values()) {
		if (Math.abs(times) < 2) continue;
		affected += 1;
		excess += (times - Math.sign(times)) * amount;
	}
	const result = active.reduce((sum, term) => sum + term.sign * term.total, 0);
	return { result: roundPaise(result), once: roundPaise(result - excess), affected };
};

/** "A + B − C": `text` of each included term joined by its sign. A leading plus is left out. */
export const formulaText = (terms, text) =>
	terms
		.filter((term) => term.sign !== 0)
		.map((term, index) => (index === 0 ? (term.sign < 0 ? '−' : '') : term.sign < 0 ? ' − ' : ' + ') + text(term))
		.join('');
