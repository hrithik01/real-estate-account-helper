<script>
	// @ts-nocheck
	import { onMount } from 'svelte';
	import { api } from '$lib/api.js';
	import { formatDate, formatINR, formatShortDate, plural, todayIso } from '$lib/format.js';
	import { slug } from '$lib/csv.js';
	import { downloadTablePdf, pdfMoneyColor } from '$lib/pdf.js';
	import { settlePartners } from '$lib/partner-settlement.js';
	import { toast } from '$lib/toast.js';
	import Icon from '$lib/components/Icon.svelte';
	import MultiSelect from '$lib/components/MultiSelect.svelte';
	import ReportTabs from '$lib/components/ReportTabs.svelte';

	export let data;

	/** `text` names the line in a partner's statement, `column` in the comparison, `entry` beside an entry. */
	const LINES = {
		put_in: { column: 'Put in', entry: 'Put in', text: (partner) => `Income received from ${partner.entity_name}` },
		received: { column: 'Received by them', entry: 'Received by them', text: (partner) => `Less: income received in the ${partner.name} balance` },
		spent: { column: 'Spent by them', entry: 'Spent by them', text: (partner) => `Add: expenses paid from the ${partner.name} balance` },
		paid_back: { column: 'Paid back', entry: 'Paid back', text: (partner) => `Less: expenses paid to ${partner.entity_name}` },
		interest: { column: 'Interest accrued', entry: 'Interest accrued', text: (partner) => `Add: interest accrued in Finance on loans from ${partner.entity_name}` },
		interest_paid: { column: 'Interest paid', entry: 'Interest paid', text: () => 'Less: interest paid out in Finance' },
		opening: { column: 'Opening', text: (partner) => `Less: opening amount held in the ${partner.name} balance` }
	};

	let from = '';
	let to = todayIso();
	let projects = [];
	let projectIds = [];
	let withInterest = false;
	let report = null;
	let running = false;
	let exporting = false;
	/** Ids of the partners whose entries are listed. */
	let expanded = [];
	/** The kind of entry listed per partner id, as a LINES key. Missing or '' lists them all. */
	let entryFilter = {};
	const FILTER_LABELS = { put_in: 'Money put in', received: 'Money received', spent: 'Expenses done', paid_back: 'Paid back', interest: 'Interest accrued', interest_paid: 'Interest paid' };

	$: partners = report?.partners ?? [];
	$: lineKeys = Object.keys(LINES).filter((key) => !['interest', 'interest_paid', 'opening'].includes(key) || partners.some((partner) => lineOf(partner, key)));
	$: totalNet = partners.reduce((sum, partner) => sum + partner.net, 0);
	$: settlement = partners.length > 1 ? settlePartners(partners) : null;
	$: period = report ? (report.from ? `${formatDate(report.from)} – ${formatDate(report.to)}` : `Up to ${formatDate(report.to)}`) : '';

	$: projectOptions = projects.map((project) => ({ value: String(project.id), label: project.property_name }));
	$: projectNames = projects.filter((project) => report?.projectIds.includes(project.id)).map((project) => project.property_name);
	$: netLabel = report?.interest ? 'Net with interest' : 'Net put in';
	/** What the figures cover, for the page, print and PDF. */
	$: scope = [period, projectNames.length && `Project: ${projectNames.join(', ')}`, report?.interest && 'Including Finance interest'].filter(Boolean).join(' · ');
	$: notes = report ? [
		report.shared.count && `Includes ${plural(report.shared.count, 'entry', 'entries')} (${formatINR(report.shared.total)}) also linked to another project. The full amount is counted.`,
		report.openingLeftOut && 'Opening balances have no project, so they are left out.'
	].filter(Boolean) : [];

	const lineOf = (partner, key) => partner.lines.find((line) => line.key === key);
	/** The three main kinds are always offered; the others only when the partner has such entries. */
	const filtersFor = (partner) => partner.lines
		.filter((line) => ['put_in', 'received', 'spent'].includes(line.key) || line.count > 0)
		.map((line) => ({ key: line.key, label: FILTER_LABELS[line.key], count: line.count }));
	const listEntries = (partner, chosen) => {
		const active = filtersFor(partner).some((filter) => filter.key === chosen) ? chosen : '';
		const rows = active ? partner.entries.filter((entry) => entry.line === active) : partner.entries;
		return { active, rows, total: active ? lineOf(partner, active).period : partner.period };
	};
	const meaning = (partner) => partner.net > 0
		? `${partner.name} has put in this much more than they hold or have taken back.`
		: partner.net < 0
			? `${partner.name} holds or has taken back this much more than they put in.`
			: 'Nothing is owed either way.';
	const percent = (value) => `${Number(value.toFixed(2))}%`;
	const standing = (row) => row.difference > 0 ? 'Ahead' : row.difference < 0 ? 'Behind' : 'Settled';
	const paymentText = (payment) => `${payment.from} pays ${payment.to} ${formatINR(payment.amount)}`;
	const topUpText = (row) => `${row.name} puts ${formatINR(row.topUp)} more into the company`;
	const toggle = (id) => (expanded = expanded.includes(id) ? expanded.filter((item) => item !== id) : [...expanded, id]);

	const run = async () => {
		if (from && from > to) return toast.error('From date must be on or before the To date.');
		running = true;
		try {
			const params = new URLSearchParams({ from, to });
			for (const id of projectIds) params.append('project', id);
			if (withInterest && !projectIds.length) params.set('interest', '1');
			report = await api(`/api/reports/partners?${params}`);
		} catch (err) {
			toast.error(err.message);
		} finally {
			running = false;
		}
	};

	const exportPdf = async () => {
		const money = (label, value) => ({ label, width: 88, numeric: true, value: (row) => formatINR(value(row)), color: (row) => pdfMoneyColor(value(row) >= 0) });
		const amounts = [
			...(report.from ? [money('Brought forward', (row) => row.before), money('This period', (row) => row.period)] : []),
			money('Total', (row) => row.total)
		];
		exporting = true;
		try {
			await downloadTablePdf(`${slug(data.company.name)}-partner-balances-${report.to}.pdf`, {
				title: 'Partner balances',
				subtitle: data.company.legal_name || data.company.name,
				details: [scope, ...partners.map((partner) => `${partner.name} · ${netLabel} ${formatINR(partner.net)}`), ...notes],
				landscape: true,
				sections: [...(settlement?.rows ? [{
					title: 'Settlement by share',
					rows: settlement.rows,
					columns: [
						{ label: 'Partner', value: (row) => row.name },
						{ label: 'Share', width: 60, numeric: true, value: (row) => percent(row.share) },
						{ ...money(netLabel, (row) => row.net), width: 100 },
						{ label: 'Should be', width: 100, numeric: true, value: (row) => formatINR(row.target) },
						{ ...money('Ahead / behind', (row) => row.difference), width: 100 },
						{ label: 'Or add to company', width: 110, numeric: true, value: (row) => formatINR(row.topUp) }
					]
				}, ...(settlement.payments.length ? [{
					title: 'To settle, do one of these',
					rows: [
						{ way: 'Between partners', text: settlement.payments.map(paymentText).join('\n') },
						{ way: 'Through the company', text: settlement.rows.filter((row) => row.topUp > 0).map(topUpText).join('\n') }
					],
					columns: [{ label: 'Option', width: 130, value: (row) => row.way }, { label: 'Details', value: (row) => row.text }]
				}] : [])] : []), ...partners.flatMap((partner) => [
					{
						title: `${partner.name} · ${partner.entity_name}`,
						columns: [{ label: 'Details', value: (row) => row.text }, ...amounts],
						rows: partner.lines.map((line) => ({ ...line, text: LINES[line.key].text(partner) })),
						totals: [{ text: netLabel, before: partner.before, period: partner.period, total: partner.net }]
					},
					{
						title: `${partner.name} · Entries`,
						repeatTitle: true,
						emptyText: 'No entries in this period',
						rows: partner.entries,
						columns: [
							{ label: 'Date', width: 64, value: (row) => formatDate(row.date) },
							{ label: 'Type', width: 84, value: (row) => LINES[row.line].entry },
							{ label: 'Entity', value: (row) => row.entity_name },
							{ label: 'Master balance', value: (row) => row.head_name },
							{ label: 'Comments', value: (row) => row.comments },
							money('Amount', (row) => row.amount),
							money('Net so far', (row) => row.balance)
						]
					}
				])]
			});
		} catch (err) {
			toast.error(err.message);
		} finally {
			exporting = false;
		}
	};

	onMount(async () => {
		const loadProjects = async () => {
			try {
				projects = await api('/api/projects');
			} catch (err) {
				toast.error(err.message);
			}
		};
		await Promise.all([loadProjects(), run()]);
	});
</script>

<header class="page-header">
	<div>
		<p class="eyebrow">{data.company.name}</p>
		<h1>Partner balances</h1>
		<p class="no-print">The net money each partner has put into the company, from income, expenses and their own master balance.</p>
		{#if report}<p class="print-only">{scope}</p>{/if}
	</div>
	<div class="page-actions no-print">
		<button class="btn" type="button" on:click={exportPdf} disabled={!partners.length || running || exporting}><Icon name="download" size={15} /> Export PDF</button>
		<button class="btn" type="button" on:click={() => window.print()} disabled={!partners.length}><Icon name="printer" size={15} /> Print</button>
	</div>
</header>

<ReportTabs />

{#if report && partners.length === 0}
	<section class="card">
		<div class="empty">
			<span class="empty-icon"><Icon name="users" size={20} /></span>
			<h3>No partners mapped yet</h3>
			<p>Edit a partner’s master balance and choose the entity it belongs to. Leave the firm’s own balance unmapped.</p>
			<a class="btn btn-primary" href="/masters?tab=balances">Map master balances</a>
		</div>
	</section>
{:else if report}
	<section class="card no-print">
		<form class="card-body toolbar" on:submit|preventDefault={run}>
			<label class="field"><span class="label">From (optional)</span><input class="input" type="date" bind:value={from} /></label>
			<label class="field"><span class="label">To</span><input class="input" type="date" bind:value={to} required /></label>
			<div class="field projects">
				<label class="label" for="partner-projects">Projects</label>
				<MultiSelect id="partner-projects" options={projectOptions} bind:value={projectIds} placeholder="All projects" />
			</div>
			<label class="check" title={projectIds.length ? 'Finance entries have no project, so interest is only available for all projects.' : undefined}>
				<input type="checkbox" checked={withInterest && !projectIds.length} disabled={running || projectIds.length > 0}
					on:change={(event) => { withInterest = event.currentTarget.checked; run(); }} />
				Include interest
			</label>
			<button class="btn btn-primary" type="submit" disabled={running}><Icon name="refresh" size={15} /> {running ? 'Running…' : 'Run report'}</button>
			<p class="hint">Leave From empty to count everything since the beginning. With a From date, earlier amounts are brought forward.{#if projectIds.length}{' '}Finance entries have no project, so interest is only available for all projects.{/if}</p>
		</form>
	</section>

	<section class="card">
		<div class="card-header">
			<div>
				<h2>All partners</h2>
				<p>Total up to {formatDate(report.to)}{projectNames.length ? ` · ${projectNames.join(', ')}` : ''}{report.interest ? ' · Including Finance interest' : ''}</p>
			</div>
		</div>
		<div class="table-wrap">
			<table class="table">
				<thead>
					<tr><th>Partner</th>{#each lineKeys as key (key)}<th class="num">{LINES[key].column}</th>{/each}<th class="num">{netLabel}</th></tr>
				</thead>
				<tbody>
					{#each partners as partner (partner.id)}
						<tr>
							<td class="primary">{partner.name}<span class="cell-sub">{partner.entity_name}</span></td>
							{#each lineKeys as key (key)}<td class="num">{formatINR(lineOf(partner, key)?.total ?? 0)}</td>{/each}
							<td class="num amount" class:pos={partner.net > 0} class:neg={partner.net < 0}>{formatINR(partner.net)}</td>
						</tr>
					{/each}
				</tbody>
				{#if partners.length > 1}
					<tfoot><tr><td colspan={lineKeys.length + 1}>Total</td><td class="num amount">{formatINR(totalNet)}</td></tr></tfoot>
				{/if}
			</table>
		</div>
		{#if notes.length}
			<div class="notes">
				{#each notes as note}<p>{note}</p>{/each}
			</div>
		{/if}
		{#if report.unmapped.length}
			<div class="card-footer no-print"><span class="muted">Not mapped to an entity: {report.unmapped.join(', ')}. <a href="/masters?tab=balances">Change mapping</a></span></div>
		{/if}
	</section>

	{#if settlement}
		<section class="card settlement">
			<div class="card-header">
				<div>
					<h2>Settlement by share</h2>
					{#if settlement.rows}<p>{settlement.equal ? 'No shares are set, so partners are split equally.' : 'What each partner should have put in for their share of the total.'}</p>{/if}
				</div>
				<a class="btn btn-sm no-print" href="/masters?tab=balances">Edit shares</a>
			</div>
			{#if settlement.error}
				<p class="settle">{settlement.error}</p>
			{:else}
				<div class="table-wrap">
					<table class="table">
						<thead><tr><th>Partner</th><th class="num">Share</th><th class="num">{netLabel}</th><th class="num">Should be</th><th class="num">Ahead / behind</th></tr></thead>
						<tbody>
							{#each settlement.rows as row (row.id)}
								<tr>
									<td class="primary">{row.name}</td>
									<td class="num">{percent(row.share)}</td>
									<td class="num">{formatINR(row.net)}</td>
									<td class="num">{formatINR(row.target)}</td>
									<td class="num amount" class:pos={row.difference > 0} class:neg={row.difference < 0}>{formatINR(row.difference)}<span class="cell-sub">{standing(row)}</span></td>
								</tr>
							{/each}
						</tbody>
						<tfoot><tr><td colspan="2">Total</td><td class="num amount">{formatINR(settlement.total)}</td><td class="num amount">{formatINR(settlement.total)}</td><td></td></tr></tfoot>
					</table>
				</div>
				<div class="settle">
					{#if settlement.payments.length}
						<p>To settle, do <strong>one</strong> of these:</p>
						<ul>
							{#each settlement.payments as payment}<li><strong>{paymentText(payment)}</strong> directly.</li>{/each}
						</ul>
						<p>or</p>
						<ul>
							{#each settlement.rows.filter((row) => row.topUp > 0) as row (row.id)}<li><strong>{topUpText(row)}</strong>.</li>{/each}
						</ul>
					{:else}
						<p>Partners are settled. Nothing needs to be paid.</p>
					{/if}
				</div>
			{/if}
		</section>
	{/if}

	{#each partners as partner (partner.id)}
		{@const open = expanded.includes(partner.id)}
		<section class="card statement">
			<div class="card-header">
				<div>
					<h2>{partner.name}</h2>
					<p>{meaning(partner)}</p>
				</div>
				<button class="btn btn-sm no-print" type="button" aria-expanded={open} disabled={!partner.entries.length} on:click={() => toggle(partner.id)}>
					{open ? 'Hide entries' : `Show ${plural(partner.entries.length, 'entry', 'entries')}`}
				</button>
			</div>
			<div class="table-wrap">
				<table class="table">
					<thead>
						<tr>
							<th>Details</th>
							<th class="num">Entries</th>
							{#if report.from}<th class="num">Brought forward</th><th class="num">This period</th>{/if}
							<th class="num">Total</th>
						</tr>
					</thead>
					<tbody>
						{#each partner.lines as line (line.key)}
							<tr>
								<td>{LINES[line.key].text(partner)}</td>
								<td class="num">{line.count || '–'}</td>
								{#if report.from}<td class="num">{formatINR(line.before)}</td><td class="num">{formatINR(line.period)}</td>{/if}
								<td class="num amount" class:pos={line.total > 0} class:neg={line.total < 0}>{formatINR(line.total)}</td>
							</tr>
						{/each}
					</tbody>
					<tfoot>
						<tr>
							<td colspan="2">{netLabel}</td>
							{#if report.from}<td class="num amount">{formatINR(partner.before)}</td><td class="num amount">{formatINR(partner.period)}</td>{/if}
							<td class="num amount" class:pos={partner.net > 0} class:neg={partner.net < 0}>{formatINR(partner.net)}</td>
						</tr>
					</tfoot>
				</table>
			</div>
			{#if open}
				{@const listed = listEntries(partner, entryFilter[partner.id])}
				<div class="chip-row entry-filters no-print" role="group" aria-label="Show entries of {partner.name}">
					{#each [{ key: '', label: 'All', count: partner.entries.length }, ...filtersFor(partner)] as filter (filter.key)}
						<button type="button" class="toggle-chip" class:on={listed.active === filter.key} aria-pressed={listed.active === filter.key}
							on:click={() => (entryFilter = { ...entryFilter, [partner.id]: filter.key })}>{filter.label} ({filter.count})</button>
					{/each}
				</div>
				<div class="table-wrap entries">
					<table class="table">
						<thead><tr><th>Date</th><th>Type</th><th>Entity</th><th>Master balance</th><th>Comments</th><th class="num">Amount</th>{#if !listed.active}<th class="num">Net so far</th>{/if}</tr></thead>
						<tbody>
							{#if report.from && !listed.active}<tr><td colspan="6">Brought forward</td><td class="num">{formatINR(partner.before)}</td></tr>{/if}
							{#each listed.rows as entry (entry.key)}
								<tr>
									<td class="nowrap">{formatShortDate(entry.date)}</td>
									<td class="nowrap">{LINES[entry.line].entry}</td>
									<td class="primary">{entry.entity_name || '—'}</td>
									<td>{entry.head_name || '—'}</td>
									<td class="muted">{entry.comments || '—'}</td>
									<td class="num amount" class:pos={entry.amount > 0} class:neg={entry.amount < 0}>{formatINR(entry.amount)}</td>
									{#if !listed.active}<td class="num">{formatINR(entry.balance)}</td>{/if}
								</tr>
							{:else}
								<tr><td colspan="7" class="muted">No entries of this kind.</td></tr>
							{/each}
						</tbody>
						<tfoot>
							<tr>
								<td colspan="5">{listed.active ? FILTER_LABELS[listed.active] : 'All entries'}{report.from ? ' · this period' : ''} · {plural(listed.rows.length, 'entry', 'entries')}</td>
								<td class="num amount">{formatINR(listed.total)}</td>
								{#if !listed.active}<td></td>{/if}
							</tr>
						</tfoot>
					</table>
				</div>
			{/if}
		</section>
	{/each}
{/if}

<style>
	.hint {
		flex: 1 1 260px;
		font-size: 12.5px;
		color: var(--muted);
	}
	.nowrap {
		white-space: nowrap;
	}
	.table td.pos {
		color: var(--pos);
	}
	.table td.neg {
		color: var(--neg);
	}
	.projects {
		flex: 0 1 220px;
		min-width: 180px;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 38px;
		font-weight: 550;
		white-space: nowrap;
		cursor: pointer;
	}
	.check:has(input:disabled) {
		color: var(--muted);
		cursor: default;
	}
	.notes {
		display: grid;
		gap: 4px;
		padding: 12px 20px;
		border-top: 1px solid var(--border);
		background: var(--warn-soft);
		color: var(--warn);
		font-size: 13px;
	}
	.settle {
		display: grid;
		gap: 6px;
		padding: 14px 20px;
		color: var(--text-2);
	}
	.settle strong {
		color: var(--text);
	}
	.settle ul {
		margin: 0;
		padding-left: 20px;
	}
	.entry-filters {
		padding: 12px 20px;
		border-top: 1px solid var(--border);
	}
	.entries {
		border-top: 1px solid var(--border);
	}
	.print-only {
		display: none;
	}
	@media print {
		.print-only {
			display: block;
		}
		.card {
			border: 0;
			box-shadow: none;
		}
		.table-wrap {
			overflow: visible;
		}
		tr {
			break-inside: avoid;
		}
	}
</style>
