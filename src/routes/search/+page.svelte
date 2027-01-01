<script>
	import { page } from '$app/stores';
	import MultiSelect from '$lib/components/MultiSelect.svelte';
	import { goto } from '$app/navigation';
	import EntrySelectionToolbar from '$lib/components/EntrySelectionToolbar.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import Pagination from '$lib/components/Pagination.svelte';
	import { createEntrySelection } from '$lib/entry-selection.js';
	import { formatDate, formatINR, labelize, plural } from '$lib/format.js';
	import { SEARCH_QUERY_LIMIT, SEARCH_SOURCES } from '$lib/master-search.js';

	/** @type {import('./$types').PageData} */
	export let data;

	const sourcesByValue = Object.fromEntries(SEARCH_SOURCES.map((source) => [source.value, source]));

	/** @typedef {import('./$types').PageData['search']['rows'][number]} ResultRow */
	// Income, expense and sheet entries each have their own ids, so the source is part of the key.
	const rowKey = (/** @type {ResultRow} */ row) => `${row.source}-${row.id}`;
	const selection = createEntrySelection((/** @type {ResultRow} */ row) => row.amount, rowKey);

	$: ({ filters, dateError, rows, pagination } = data.search);
	$: selection.setRows(rows);
	$: allRowsChecked = $selection.ids.size > 0 && $selection.ids.size === rows.length;
	$: showTotal = filters.showTotal;
	$: combined = filters.combined;
	$: masters = filters.masters;
	$: types = filters.types;
	$: entities = filters.entities;
	$: sourceValue = filters.source;
	$: typeOptions = [...new Set(data.entities.map((entity) => entity.entity_type))].sort()
		.map((value) => ({ value, label: labelize(value) }));
	$: entityOptions = data.entities.filter((entity) => !types.length || types.includes(entity.entity_type));
	$: restricted = combined && Boolean(masters.length || types.length || entities.length);
	$: if (restricted && sourceValue === 'sheets') sourceValue = 'all';

	/** @param {CustomEvent<string[]>} event */
	function changeTypes(event) {
		types = event.detail;
		entities = entities.filter((id) => data.entities.some((entity) =>
			entity.value === id && (!types.length || types.includes(entity.entity_type))));
	}

	$: hasFilters = Boolean(filters.combined || filters.q || filters.source !== 'all' || filters.from || filters.to);

	/** @param {CustomEvent<number>} event */
	function goToPage(event) {
		const params = new URLSearchParams($page.url.search);
		params.delete('page');
		if (showTotal) params.set('total', '1');
		else params.delete('total');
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

<form id="master-search" class="card search-panel no-print" role="search" aria-label="Master Search" action="/search" method="GET">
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
			<select class="select" name="source" bind:value={sourceValue}>
				<option value="all">{restricted ? 'Income and expense' : 'All sources'}</option>
				{#each SEARCH_SOURCES.filter((item) => !restricted || item.value !== 'sheets') as source (source.value)}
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
	<div class="combined-control">
		<label class="switch-label">
			<input class="ledger-switch" type="checkbox" role="switch" name="combined" value="1" bind:checked={combined} />
			Combined ledger
		</label>
	</div>

	{#if combined}
		<div class="search-filters combined-fields">
			<div class="field">
				<label class="label" for="search-masters">Master balances</label>
				<MultiSelect id="search-masters" options={data.masters} bind:value={masters} placeholder="All master balances" />
				{#each masters as value}<input type="hidden" name="master" {value} />{/each}
			</div>
			<div class="field">
				<label class="label" for="search-types">Entity types</label>
				<MultiSelect id="search-types" options={typeOptions} value={types} on:change={changeTypes} placeholder="All entity types" />
				{#each types as value}<input type="hidden" name="type" {value} />{/each}
			</div>
			<div class="field">
				<label class="label" for="search-entities">Entities</label>
				<MultiSelect id="search-entities" options={entityOptions} bind:value={entities} placeholder="All entities" />
				{#each entities as value}<input type="hidden" name="entity" {value} />{/each}
			</div>
			<label class="field">
				<span class="label">Match balances and entities</span>
				<select class="select" name="operator" value={filters.operator}>
					<option value="and">AND · Match both</option>
					<option value="or">OR · Match either</option>
				</select>
			</label>
		</div>
	{/if}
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
				{#if showTotal}<p class="result-total">Net total <strong class:pos={data.search.total > 0} class:neg={data.search.total < 0}>{formatINR(data.search.total)}</strong></p>{/if}
			{/if}
		</div>
		<div class="result-actions no-print">
			<label class="total-control"><input form="master-search" type="checkbox" name="total" value="1" bind:checked={showTotal} /> Show total</label>
		{#if showTotal || hasFilters || filters.order !== 'latest'}
			<a class="btn btn-sm btn-ghost no-print" href="/search"><Icon name="x" size={14} /> Reset search</a>
		{/if}
		</div>
	</div>
	{#if rows.length}
		<EntrySelectionToolbar {selection} rowCount={rows.length} totalLabel="Selected net" />
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Allow keyboard scrolling when the table is wider than the viewport) -->
		<div class="table-wrap results-scroll" role="region" aria-label="Results table" tabindex="0">
			<table class="table results-table">
				<thead>
					<tr>
						{#if $selection.active}
							<th scope="col" class="entry-selection-cell no-print">
								<input type="checkbox" aria-label="Select all visible entries" checked={allRowsChecked}
									indeterminate={$selection.ids.size > 0 && !allRowsChecked}
									on:change={(event) => selection.selectAll(event.currentTarget.checked)} />
							</th>
						{/if}
						<th scope="col" class="date-column" aria-sort={filters.order === 'oldest' ? 'ascending' : 'descending'}>Date</th>
						<th scope="col" class="entry-column">Entry</th>
						<th scope="col" class="num amount-column">Amount</th>
						<th scope="col">Comments</th>
						<th scope="col" class="source-column">Source</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as row (rowKey(row))}
						{@const source = sourcesByValue[row.source]}
						{@const checked = $selection.ids.has(rowKey(row))}
						<tr class:entry-unselected={$selection.ids.size > 0 && !checked}>
							{#if $selection.active}
								<td class="entry-selection-cell no-print">
									<input type="checkbox" aria-label="Select {source.label} entry {row.id}" {checked}
										on:change={(event) => selection.setChecked(rowKey(row), event.currentTarget.checked)} />
								</td>
							{/if}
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
		padding: 20px;
		background: linear-gradient(145deg, color-mix(in srgb, var(--accent) 5%, var(--surface)), var(--surface) 52%);
	}
	.combined-control {
		margin-top: 16px;
		padding-top: 12px;
		border-top: 1px solid var(--border);
	}
	.switch-label, .total-control, .result-actions {
		display: inline-flex;
		align-items: center;
		gap: 9px;
	}
	.switch-label, .total-control {
		min-height: 32px;
		font-weight: 550;
		cursor: pointer;
	}
	.ledger-switch {
		appearance: none;
		display: inline-grid;
		align-items: center;
		width: 40px;
		height: 24px;
		margin: 0;
		padding: 2px;
		border: 1px solid var(--muted);
		border-radius: 20px;
		background: var(--muted);
		cursor: pointer;
	}
	.ledger-switch::before {
		content: '';
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: white;
		box-shadow: 0 1px 3px #0004;
	}
	.ledger-switch:checked {
		background: var(--accent);
		border-color: var(--accent);
	}
	.ledger-switch:checked::before { transform: translateX(16px); }
	.ledger-switch:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
	@media (prefers-reduced-motion: no-preference) {
		.ledger-switch::before { transition: transform 140ms ease; }
	}
	@media (forced-colors: active) {
		.ledger-switch::before { background: ButtonText; }
	}
	.result-actions { flex-wrap: wrap; }
	.total-control { font-size: 13px; color: var(--text-2); }
	.result-total strong { margin-left: 4px; font-size: 18px; font-variant-numeric: tabular-nums; }
	.search-filters.combined-fields {
		padding: 14px;
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-inline-start: 3px solid var(--accent);
		border-radius: var(--radius);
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
		padding-block: 10px;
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
	.results-table .entry-selection-cell {
		width: 40px;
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
	@media (max-width: 480px) {
		.combined-fields { grid-template-columns: minmax(0, 1fr); }
	}
</style>
