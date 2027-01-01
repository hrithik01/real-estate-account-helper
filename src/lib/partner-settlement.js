// @ts-nocheck
const toPaise = (amount) => Math.round(Number(amount) * 100);

/**
 * What it takes to bring the partners' net money in line with their shares.
 * `partners` is [{ id, name, net, share }], with share in percent or null. When no share is set, all are equal.
 * Returns { error } if the shares are incomplete, otherwise:
 * - rows: per partner the `target` if the same total were split by share, the `difference` (positive is ahead),
 *   and `topUp`, what they would add to the company to match the partner furthest ahead for their share
 * - payments: [{ from, to, amount }] that settle it between the partners instead, leaving the company's total as it is
 */
export const settlePartners = (partners) => {
	const equal = partners.every((partner) => partner.share == null);
	const missing = partners.filter((partner) => partner.share == null);
	if (!equal && missing.length) return { error: `Set a share for ${missing.map((partner) => partner.name).join(', ')}.` };
	const shareTotal = partners.reduce((sum, partner) => sum + (partner.share ?? 0), 0);
	if (!equal && Math.abs(shareTotal - 100) > 0.01) return { error: `Shares add up to ${Number(shareTotal.toFixed(2))}%. They need to add up to 100%.` };

	const weights = partners.map((partner) => (equal ? 1 / partners.length : partner.share / shareTotal));
	const nets = partners.map((partner) => toPaise(partner.net));
	const total = nets.reduce((sum, net) => sum + net, 0);
	const targets = weights.map((weight) => Math.round(total * weight));
	// Rounding can leave a paisa or two over; the targets must add up to the total for the payments to balance.
	targets[targets.length - 1] += total - targets.reduce((sum, target) => sum + target, 0);
	const highest = Math.max(...nets.map((net, index) => net / weights[index]));

	const rows = partners.map((partner, index) => ({
		id: partner.id,
		name: partner.name,
		share: weights[index] * 100,
		net: nets[index] / 100,
		target: targets[index] / 100,
		difference: (nets[index] - targets[index]) / 100,
		topUp: Math.max(0, Math.round(highest * weights[index]) - nets[index]) / 100
	}));

	const ahead = partners.map((partner, index) => ({ name: partner.name, left: nets[index] - targets[index] })).filter((item) => item.left > 0);
	const payments = [];
	partners.forEach((partner, index) => {
		let owes = targets[index] - nets[index];
		for (const receiver of ahead) {
			const amount = Math.min(owes, receiver.left);
			if (amount <= 0) continue;
			payments.push({ from: partner.name, to: receiver.name, amount: amount / 100 });
			owes -= amount;
			receiver.left -= amount;
		}
	});
	return { equal, total: total / 100, rows, payments };
};
