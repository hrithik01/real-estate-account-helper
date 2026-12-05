<script>
	import { goto } from '$app/navigation';
	import Icon from '$lib/components/Icon.svelte';
	import Pagination from '$lib/components/Pagination.svelte';
	import { formatDate, formatINR, labelize, plural } from '$lib/format.js';
	import { SEARCH_QUERY_LIMIT, SEARCH_SOURCES } from '$lib/master-search.js';

	/** @type {import('./$types').PageData} */
	export let data;

	const sourcesByValue = Object.fromEntries(SEARCH_SOURCES.map((source) => [source.value, source]));

	$: ({ filters, dateError, rows, pagination } = data.search);
	$: hasFilters = Boolean(filters.q || filters.source !== 'all' || filters.from || filters.to);

	/** @param {CustomEvent<number>} event */
	function goToPage(event) {
		const params = new URLSearchParams();
		if (filters.q) params.set('q', filters.q);
		if (filters.source !== 'all') params.set('source', filters.source);
		if (filters.from) params.set('from', filters.from);
		if (filters.to) params.set('to', filters.to);
		if (filters.order !== 'latest') params.set('order', filters.order);
		if (event.detail > 1) params.set('page', String(event.detail));
		const query = params.size ? `?${params}` : '';
		return goto(`/search${query}#search-results`);
	}
</script>

<header class="page-header">
	<div>
		<p class="eyebrow">{data.company?.name}</p>
		<h1>Master Search</h1>
		<p>Find entries across income, expenses and independent sheets.</p>
	</div>
</header>

<form class="card search-panel no-print" role="search" aria-label="Master Search" action="/search" method="GET">
	<div class="search-main">
		<label class="field-label" for="ledger-query">Search entries</label>
		<div class="search-row">
			<div class="query-control">
				<span class="query-icon"><Icon name="search" size={19} /></span>
				<input class="input" id="ledger-query" name="q" type="search" value={filters.q}
					maxlength={SEARCH_QUERY_LIMIT} placeholder="Name, comments, project or amount" aria-describedby="search-hint" />
			</div>
			<button class="btn btn-primary" type="submit">Search</button>
		</div>
		<p class="search-hint" id="search-hint">Search includes common spelling variations.</p>
	</div>

	<div class="search-filters">
		<label class="field">
			<span class="label">Source</span>
			<select class="select" name="source" value={filters.source}>
				<option value="all">All sources</option>
				{#each SEARCH_SOURCES as source (source.value)}
					<option value={source.value}>{source.label}</option>
				{/each}
			</select>
		</label>
		<label class="field">
			<span class="label">Date order</span>
			<select class="select" name="order" value={filters.order}>
				<option value="latest">Newest first</option>
				<option value="oldest">Oldest first</option>
			</select>
		</label>
		<label class="field">
			<span class="label">Date from</span>
			<input class="input" type="date" name="from" value={filters.from} aria-invalid={dateError ? 'true' : undefined}
				aria-describedby={dateError ? 'search-date-error' : undefined} />
		</label>
		<label class="field">
			<span class="label">Date to</span>
			<input class="input" type="date" name="to" value={filters.to} aria-invalid={dateError ? 'true' : undefined}
				aria-describedby={dateError ? 'search-date-error' : undefined} />
		</label>
	</div>
	{#if dateError}
		<p class="date-error" id="search-date-error" role="alert"><Icon name="alert" size={16} /> {dateError}</p>
	{/if}
</form>

<section class="card search-results" id="search-results" aria-labelledby="results-heading">
	<div class="card-header">
		<div class="results-summary">
			<h2 id="results-heading">{hasFilters ? 'Search results' : 'Ledger entries'}</h2>
			{#if !dateError}
				<p role="status">{plural(pagination.totalCount, 'entry', 'entries')}{filters.q ? ` for “${filters.q}”` : ''}</p>
			{/if}
		</div>
		{#if hasFilters || filters.order !== 'latest'}
			<a class="btn btn-sm btn-ghost no-print" href="/search"><Icon name="x" size={14} /> Reset search</a>
		{/if}
	</div>
	{#if rows.length}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Allow keyboard scrolling when the table is wider than the viewport) -->
		<div class="table-wrap results-scroll" role="region" aria-label="Results table" tabindex="0">
			<table class="table results-table">
				<thead>
					<tr>
						<th scope="col" class="date-column" aria-sort={filters.order === 'oldest' ? 'ascending' : 'descending'}>Date</th>
						<th scope="col" class="entry-column">Entry</th>
						<th scope="col" class="num amount-column">Amount</th>
						<th scope="col">Comments</th>
						<th scope="col" class="source-column">Source</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as row (`${row.source}-${row.id}`)}
						{@const source = sourcesByValue[row.source]}
						<tr>
							<td class="date-column">{formatDate(row.date)}</td>
							<td class="entry-column">
								<strong class="entry-name">{row.title}</strong>
								{#if row.context}<span class="cell-sub entry-context" title={row.context}>{row.context}</span>{/if}
							</td>
							<td class="num amount-column">
								<strong class:pos={row.amount > 0} class:neg={row.amount < 0}>{row.amount > 0 ? '+' : ''}{formatINR(row.amount)}</strong>
								{#if row.direction}<span class="cell-sub">{labelize(row.direction)}</span>{/if}
							</td>
							<td>
								{#if row.notes}
									<details class="entry-notes">
										<summary><span>{row.notes}</span><Icon name="chevronDown" size={13} /></summary>
									</details>
								{:else}
									<span class="muted">—</span>
								{/if}
							</td>
							<td class="source-column">
								<span class="source-label" data-source={row.source}><Icon name={source.icon} size={13} /> {source.label}</span>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		{#if pagination.totalPages > 1}
			<div class="card-footer no-print">
				<Pagination {...pagination} on:change={goToPage} />
			</div>
		{/if}
	{:else}
		<div class="empty">
			<span class="empty-icon"><Icon name={dateError ? 'calendar' : 'search'} size={21} /></span>
			<h3>{dateError ? 'Check the date range' : hasFilters ? 'No matching entries' : 'No ledger entries yet'}</h3>
			{#if !dateError}
				<p>{hasFilters ? 'Try a shorter search or widen your filters.' : 'Income, expenses and sheet entries will appear here as you add them.'}</p>
			{/if}
		</div>
	{/if}
</section>

<style>
	.search-panel {
		padding: 14px 20px;
		background: linear-gradient(145deg, color-mix(in srgb, var(--accent) 5%, var(--surface)), var(--surface) 52%);
	}
	.search-main {
		display: grid;
		gap: 5px;
	}
	.search-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 8px;
	}
	.query-control {
		position: relative;
	}
	.query-icon {
		position: absolute;
		top: 50%;
		left: 13px;
		display: flex;
		color: var(--muted);
		transform: translateY(-50%);
		pointer-events: none;
	}
	.query-control .input {
		padding-left: 40px;
		font-size: 15px;
	}
	.search-row :is(.input, .btn) {
		height: 44px;
	}
	.search-row .btn {
		padding-inline: 20px;
	}
	.search-hint {
		font-size: 12.5px;
		color: var(--muted);
	}
	.search-filters {
		display: grid;
		grid-template-columns: minmax(158px, 1.25fr) repeat(3, minmax(128px, 1fr));
		gap: 12px;
		margin-top: 10px;
		padding-top: 10px;
		border-top: 1px solid var(--border);
	}
	.search-filters .input {
		min-width: 0;
	}
	.search-filters .input[aria-invalid='true'] {
		border-color: var(--neg);
	}
	:global(:root[data-theme='dark']) .search-filters .input::-webkit-calendar-picker-indicator {
		filter: none;
	}
	.date-error {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 12px;
		font-size: 13px;
		color: var(--neg);
	}
	.results-summary {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.search-results .card-header {
		padding-block: 10px;
	}
	.results-scroll:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}
	.results-table {
		table-layout: fixed;
		min-width: 680px;
		line-height: 1.35;
	}
	.results-table :is(th, td) {
		padding-inline: 10px;
	}
	.results-table th {
		padding-block: 8px;
	}
	.results-table td {
		padding-block: 6px;
	}
	.results-table :is(th, td):first-child {
		padding-left: 16px;
	}
	.results-table :is(th, td):last-child {
		padding-right: 14px;
	}
	.results-table tbody tr:last-child td:first-child {
		border-bottom-left-radius: var(--radius-lg);
	}
	.results-table tbody tr:last-child td:last-child {
		border-bottom-right-radius: var(--radius-lg);
	}
	.date-column {
		width: 116px;
		white-space: nowrap;
	}
	.amount-column {
		width: 124px;
		overflow-wrap: anywhere;
	}
	.source-column {
		width: 178px;
	}
	.date-column, .amount-column {
		font-variant-numeric: tabular-nums;
	}
	.entry-column {
		width: 26%;
		overflow-wrap: anywhere;
	}
	.entry-name {
		color: var(--text);
		font-weight: 620;
	}
	.entry-context {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.entry-notes summary {
		display: flex;
		align-items: flex-start;
		gap: 5px;
		cursor: pointer;
	}
	.entry-notes summary::-webkit-details-marker {
		display: none;
	}
	.entry-notes summary span {
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.entry-notes summary :global(svg) {
		flex: none;
		margin-top: 2px;
		color: var(--muted);
	}
	.entry-notes[open] summary span {
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.entry-notes[open] summary :global(svg) {
		transform: rotate(180deg);
	}
	.source-label {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		border-radius: var(--radius-sm);
		padding: 2px 7px;
		background: var(--surface-3);
		color: var(--text-2);
		font-size: 12px;
		font-weight: 550;
		white-space: nowrap;
	}
	.source-label[data-source='income'] {
		background: var(--pos-soft);
		color: var(--pos);
	}
	.source-label[data-source='expense'] {
		background: var(--neg-soft);
		color: var(--neg);
	}
	@media (max-width: 900px) {
		.search-filters {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (max-width: 640px) {
		.search-panel, .search-results .card-header {
			padding: 14px;
		}
		.search-filters :is(.select, .input) {
			font-size: 16px;
		}
		.query-control .input {
			font-size: 16px;
		}
	}
</style>
