/** @param {unknown} value */
function tokenize(value) {
	const tokens = String(value ?? '')
		.normalize('NFKD')
		.toLowerCase()
		.replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
		.replace(/(?<=\d),(?=\d)/g, '')
		.match(/[\p{L}\p{M}\p{N}]+(?:\.\p{N}+)?/gu) ?? [];
	return tokens.map((token) => token.replace(/^(\d+\.\d*?)0+$/, '$1').replace(/\.$/, ''));
}

/**
 * Count insertions, deletions, substitutions and adjacent transpositions as one edit each.
 * @param {string[]} left
 * @param {string[]} right
 * @param {number} limit
 */
function withinEditDistance(left, right, limit) {
	if (Math.abs(left.length - right.length) > limit) return false;

	/** @type {number[]} */
	let earlier = [];
	let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
	for (let i = 1; i <= left.length; i++) {
		const current = [i];
		let smallest = i;
		for (let j = 1; j <= right.length; j++) {
			current[j] = Math.min(
				previous[j] + 1,
				current[j - 1] + 1,
				previous[j - 1] + Number(left[i - 1] !== right[j - 1])
			);
			if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
				current[j] = Math.min(current[j], earlier[j - 2] + 1);
			}
			smallest = Math.min(smallest, current[j]);
		}
		if (smallest > limit) return false;
		earlier = previous;
		previous = current;
	}
	return previous[right.length] <= limit;
}

/** @param {string} token */
const isWord = (token) => /^\p{L}[\p{L}\p{M}]*$/u.test(token);

/** @param {string} query @returns {(fields: unknown[]) => boolean} */
export function createSearchMatcher(query) {
	if (!query) return () => true;
	const terms = [...new Set(tokenize(query))].map((term) => {
		const characters = [...term];
		const word = isWord(term);
		// Keep short names, amounts and codes from matching unrelated values by typo.
		const tolerance = word && characters.length >= 4 ? (characters.length >= 7 ? 2 : 1) : 0;
		/** @type {Map<string, boolean>} */
		const checked = new Map();
		/** @param {string} token */
		return (token) => {
			if (token === term || (word && token.includes(term))) return true;
			if (!tolerance || !isWord(token)) return false;
			const cached = checked.get(token);
			if (cached !== undefined) return cached;
			const matches = withinEditDistance(characters, [...token], tolerance);
			if (checked.size < 2048) checked.set(token, matches);
			return matches;
		};
	});

	return (fields) => {
		const tokens = [...new Set(fields.flatMap(tokenize))];
		return terms.length > 0 && terms.every((matches) => tokens.some(matches));
	};
}
