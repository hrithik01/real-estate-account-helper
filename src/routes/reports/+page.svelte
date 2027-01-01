<script>
	// @ts-nocheck
	import { onMount } from 'svelte';
	import { api, storage } from '$lib/api.js';
	import { formatDate, formatINR, formatShortDate, labelize, todayIso, toIsoDate, plural } from '$lib/format.js';
	import { downloadCsv, slug } from '$lib/csv.js';
	import { downloadTablePdf, pdfMoneyColor } from '$lib/pdf.js';
	import { calculateSections, formulaText } from '$lib/report-calc.js';
	import { toast } from '$lib/toast.js';
	import Icon from '$lib/components/Icon.svelte';
	import MultiSelect from '$lib/components/MultiSelect.svelte';
	import ReportTabs from '$lib/components/ReportTabs.svelte';

	export let data;

	const PRESETS = [
		{ key: 'this-month', label: 'This month' },
		{ key: 'last-month', label: 'Last month' },
		{ key: 'last-3-months', label: 'Last 3 months' },
		{ key: 'this-fy', label: 'This financial year' },
		{ key: 'last-fy', label: 'Last financial year' },
		{ key: 'last-year', label: 'Last 12 months' },
		{ key: 'last-3-years', label: 'Last 3 years' },
		{ key: 'last-5-years', label: 'Last 5 years' }
	];
	const COLUMN_DEFS = [
		{ key: 'projects', label: 'Projects' },
		{ key: 'type', label: 'Mode' },
		{ key: 'source', label: 'Category' },
		{ key: 'head', label: 'Master balance' }
	];
	const SIDES = ['income', 'expense'];
	const FILTER_FIELDS = ['entityIds', 'projectIds', 'masterCodes', 'categories'];
	const MAX_FILTERS = 10;
	let nextFilterId = 1;
	const blankFilter = () => ({ id: nextFilterId++, heading: '', entityIds: [], projectIds: [], masterCodes: [], categories: [] });
	const blankSide = () => ({ match: 'or', filters: [blankFilter()] });
	const isBlank = (filter) => FILTER_FIELDS.every((field) => filter[field].length === 0);

	let startDate = todayIso();
	let endDate = todayIso();
	let preset = '';
	let reportType = 'combined';
	let sortOrder = 'latest';
	let entities = [];
	let projects = [];
	let masters = [];
	let categoryOptions = { income: [], expense: [] };
	let filters = { income: blankSide(), expense: blankSide() };
	let report = null;
	/** Section headings by letter, as they were when the current report was run. */
	let headings = {};
	/** Filter id by section letter, as of the current report, so a + or − choice stays with its filter. */
	let filterIds = {};
	/** Chosen signs (1, -1 or 0) for the calculation, by report type and filter. */
	let signs = {};
	let running = false;
	let exporting = false;
	let columns = readColumns();
	let showEntityComments = storage.get('ledger:report-entity-comments') === '1';
	let showEntityCumulative = storage.get('ledger:report-entity-cumulative') !== '0';
	let showEntityType = storage.get('ledger:report-entity-type') !== '0';

	function readColumns() {
		try {
			const stored = JSON.parse(storage.get('ledger:report-columns', '{}'));
			return {
				income: Object.fromEntries(COLUMN_DEFS.map((c) => [c.key, Boolean(stored.income?.[c.key])])),
				expense: Object.fromEntries(COLUMN_DEFS.map((c) => [c.key, Boolean(stored.expense?.[c.key])]))
			};
		} catch {
			return { income: {}, expense: {} };
		}
	}

	const toggleColumn = (side, key) => {
		columns = { ...columns, [side]: { ...columns[side], [key]: !columns[side][key] } };
		storage.set('ledger:report-columns', JSON.stringify(columns));
	};

	const applyPreset = (key) => {
		preset = key;
		if (!key) return;
		const now = new Date();
		let start = new Date(now);
		let end = new Date(now);
		const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
		if (key === 'this-month') start = new Date(now.getFullYear(), now.getMonth(), 1);
		if (key === 'last-month') {
			start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
			end = new Date(now.getFullYear(), now.getMonth(), 0);
		}
		if (key === 'last-3-months') start.setMonth(start.getMonth() - 3);
		if (key === 'this-fy') start = new Date(fyStartYear, 3, 1);
		if (key === 'last-fy') {
			start = new Date(fyStartYear - 1, 3, 1);
			end = new Date(fyStartYear, 2, 31);
		}
		if (key === 'last-year') start.setFullYear(start.getFullYear() - 1);
		if (key === 'last-3-years') start.setFullYear(start.getFullYear() - 3);
		if (key === 'last-5-years') start.setFullYear(start.getFullYear() - 5);
		startDate = toIsoDate(start);
		endDate = toIsoDate(end);
	};

	const crossTabLabel = (key) => (key === 'Unspecified' ? key : labelize(key));
	const cell = (value) => (value ? formatINR(value) : '–');

	const reportSides = (type) => type === 'combined' ? SIDES : [type];
	/** Letters run on across the visible sides: income A, B then expense C. */
	const labelFilters = (current, type) => {
		const labels = {};
		let index = 0;
		for (const side of reportSides(type)) {
			for (const filter of current[side].filters) labels[filter.id] = String.fromCharCode(65 + index++);
		}
		return labels;
	};
	const updateSide = (side, change) => (filters = { ...filters, [side]: { ...filters[side], ...change } });
	const addFilter = (side) => updateSide(side, { filters: [...filters[side].filters, blankFilter()] });
	const removeFilter = (side, id) => updateSide(side, { filters: filters[side].filters.filter((filter) => filter.id !== id) });

	const listNames = (names, noun, pluralNoun) => names.length > 6 ? plural(names.length, noun, pluralNoun) : names.join(', ');
	const describeFilter = (names) => [
		names.entities.length && `Entity: ${listNames(names.entities, 'entity', 'entities')}`,
		names.projects.length && `Project: ${listNames(names.projects, 'project')}`,
		names.masters.length && `Master balance: ${listNames(names.masters, 'master balance')}`,
		names.categories.length && `Category: ${listNames(names.categories, 'category', 'categories')}`
	].filter(Boolean).join(' + ');

	const categoryOptionsFor = (categories) => categories.map((category) => ({ value: category, label: labelize(category) }));

	$: entityOptions = entities.map((entity) => ({ value: String(entity.id), label: entity.name, hint: entity.entity_code }));
	$: projectOptions = projects.map((project) => ({ value: String(project.id), label: project.property_name }));
	$: masterOptions = masters.map((head) => ({ value: head.code, label: head.name, hint: head.code }));
	$: sections = report
		? [
				...(report.reportType !== 'expense'
					? [{ side: 'income', title: 'Income', rows: report.rows.income, total: report.total_income, groups: report.groups.income, crossTab: report.cross_tab.income }]
					: []),
				...(report.reportType !== 'income'
					? [{ side: 'expense', title: 'Expenses', rows: report.rows.expenses, total: report.total_expense, groups: report.groups.expense, crossTab: report.cross_tab.expense }]
					: [])
			]
		: [];
	// Cells after Amount in the expense table: Comments, optional columns and entity cumulative.
	$: expenseTrailingColumns = 1 + Object.values(columns.expense).filter(Boolean).length + (showEntityCumulative ? 1 : 0);
	$: storage.set('ledger:report-entity-comments', showEntityComments ? '1' : '0');
	$: storage.set('ledger:report-entity-cumulative', showEntityCumulative ? '1' : '0');
	$: storage.set('ledger:report-entity-type', showEntityType ? '1' : '0');
	$: filterLabels = labelFilters(filters, reportType);
	$: filterSummaries = report ? reportSides(report.reportType).map((side) => {
		const { match, filters: applied } = report.appliedFilters[side];
		const named = applied.map((filter) => ({
			label: filter.label,
			entities: entities.filter((entity) => filter.entityIds.includes(entity.id)).map((entity) => entity.name),
			projects: projects.filter((project) => filter.projectIds.includes(project.id)).map((project) => project.property_name),
			masters: masters.filter((master) => filter.masterCodes.includes(master.code)).map((master) => master.name),
			categories: filter.categories.map(labelize)
		}));
		// Letterhead headings only hold for a single filter; with several, no one project or master covers every entry.
		const only = named.length === 1 ? named[0] : { entities: [], projects: [], masters: [], categories: [] };
		return {
			side,
			named,
			projectNames: only.projects,
			masterNames: only.masters,
			text: named.length > 1
				? named.map((filter) => `${filter.label} (${describeFilter(filter)})`).join(` ${match.toUpperCase()} `)
				: [
						listNames(only.entities, 'entity', 'entities') || 'All entities',
						only.projects.join(', ') || 'All projects',
						only.masters.join(', ') || 'All master balances',
						only.categories.join(', ') || 'All categories'
					].join(' · ')
		};
	}) : [];

	// Statements are split into sections once a side has several filters or any section is given a heading.
	$: isSectioned = Boolean(report) && (
		Object.keys(headings).length > 0 || reportSides(report.reportType).some((side) => report.appliedFilters[side].filters.length > 1)
	);
	$: sectionGroups = isSectioned ? sections.map((section) => {
		const { list, repeated } = report.sections[section.side];
		const applied = Object.fromEntries((filterSummaries.find((summary) => summary.side === section.side)?.named || []).map((filter) => [filter.label, filter]));
		return {
			...section,
			repeated,
			parts: list.map((part, index) => ({
				...part,
				key: `${section.side}-${part.labels.join('-')}`,
				side: section.side,
				first: index === 0,
				rows: part.rows || section.rows,
				letters: part.labels.join(' & '),
				name: `Section ${part.labels.join(' AND ')}`,
				heading: part.labels.map((label) => headings[label]).filter(Boolean).join(' · '),
				rule: part.labels.map((label) => applied[label] && describeFilter(applied[label])).filter(Boolean).join(' AND ') || `All ${section.side === 'income' ? 'income' : 'expenses'}`
			}))
		};
	}) : [];
	$: entryTables = isSectioned
		? sectionGroups.flatMap((group) => group.parts)
		: sections.map((section) => ({ ...section, key: section.side, first: true }));

	const repeatedLabel = 'Less: repeating entries, already counted in another section';
	const SIGNS = [
		{ value: 1, text: '+', label: 'Add' },
		{ value: -1, text: '−', label: 'Subtract' },
		{ value: 0, text: 'Off', label: 'Leave out' }
	];
	// Income is added and expense subtracted to begin with; a report with one side starts with everything added.
	$: calcTerms = sectionGroups.flatMap((group) => group.parts).map((part) => {
		const signKey = `${report.reportType}:${part.side}:${part.labels.map((label) => filterIds[label]).join('-')}`;
		return { ...part, signKey, sign: signs[signKey] ?? (report.reportType === 'combined' && part.side === 'expense' ? -1 : 1) };
	});
	$: calculation = calcTerms.length > 1 ? {
		...calculateSections(calcTerms),
		formula: formulaText(calcTerms, (term) => term.labels.length > 1 ? `(${term.labels.join(' AND ')})` : term.labels[0]),
		amounts: formulaText(calcTerms, (term) => formatINR(term.total))
	} : null;
	const setSign = (term, sign) => (signs = { ...signs, [term.signKey]: sign });
	$: onceNote = calculation ? `${plural(calculation.affected, 'repeating entry is', 'repeating entries are')} counted more than once in ${calculation.formula}. This is the result with each entry counted once.` : '';

	/** Per side with several sections: the entries found in more than one of them, each listed once. */
	$: repeatGroups = sectionGroups.filter((group) => group.parts.length > 1).map((group) => {
		const letters = group.parts.map((part) => part.letters);
		const rows = group.rows.filter((row) => row.matches.length > 1);
		return {
			side: group.side,
			title: `Repeating ${group.side} entries`,
			rows,
			total: rows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
			none: letters.length === 2
				? `There are no repeating entries. No ${group.side} entry is in both Section ${letters[0]} and Section ${letters[1]}.`
				: `There are no repeating entries. No ${group.side} entry is in more than one of Sections ${letters.join(', ')}.`
		};
	});
	/** Letters of the sections an entry belongs to. Rows list filter positions, not letters. */
	const sectionLabels = (row, side) => {
		const { match, filters: applied, blankLabel } = report.appliedFilters[side];
		if (applied.length === 0) return [blankLabel];
		return match === 'and' ? applied.map((filter) => filter.label) : row.matches.map((index) => applied[index].label);
	};
	const alsoIn = (row, part) => {
		if (!part.labels || part.labels.length > 1) return '';
		const others = sectionLabels(row, part.side).filter((label) => label !== part.labels[0]);
		return others.length ? `Also in Section ${others.join(', ')}` : '';
	};

	const runReport = async () => {
		if (startDate > endDate) return toast.error('Start date must be on or before the end date.');
		running = true;
		try {
			const params = new URLSearchParams({
				start: startDate,
				end: endDate,
				reportType,
				sortOrder
			});
			for (const side of reportSides(reportType)) {
				params.set(`${side}.filters`, JSON.stringify({
					match: filters[side].match,
					filters: filters[side].filters.map(({ id, heading, entityIds, projectIds, ...rest }) => ({
						...rest,
						label: filterLabels[id],
						entityIds: entityIds.map(Number),
						projectIds: projectIds.map(Number)
					}))
				}));
			}
			const nextFilterIds = Object.fromEntries(Object.entries(filterLabels).map(([id, label]) => [label, id]));
			const nextHeadings = Object.fromEntries(reportSides(reportType)
				.flatMap((side) => filters[side].filters.every(isBlank) ? filters[side].filters.slice(0, 1) : filters[side].filters.filter((filter) => !isBlank(filter)))
				.map((filter) => [filterLabels[filter.id], filter.heading.trim()])
				.filter(([, heading]) => heading));
			report = await api(`/api/reports?${params}`);
			headings = nextHeadings;
			filterIds = nextFilterIds;
		} catch (err) {
			toast.error(err.message);
		} finally {
			running = false;
		}
	};

	const exportCsv = () => {
		const rows = sections.flatMap((section) => section.rows.map((row) => ({ ...row, side: section.side })));
		const commentsColumn = { label: 'Comments', value: (row) => row.comments };
		const amountColumn = { label: 'Amount', value: (row) => row.amount };
		// Expense-only exports follow the expense table; mixed exports keep their existing order.
		const expenseOnly = rows.length > 0 && rows.every((row) => row.side === 'expense');
		downloadCsv(
			`${slug(data.company.name)}-report-${report.start}-to-${report.end}.csv`,
			[
				{ label: 'Type', value: (row) => (row.side === 'income' ? 'Income' : 'Expense') },
				...(isSectioned ? [
					{ label: 'Section', value: (row) => sectionLabels(row, row.side).join(' & ') },
					{ label: 'Section heading', value: (row) => sectionLabels(row, row.side).map((label) => headings[label]).filter(Boolean).join(' & ') }
				] : []),
				{ label: 'Date', value: (row) => row.date },
				{ label: 'Entity', value: (row) => row.entity_name },
				...(expenseOnly ? [amountColumn, commentsColumn] : []),
				{ label: 'Projects', value: (row) => row.project_names },
				{ label: 'Mode', value: (row) => row.payment_mode },
				{ label: 'Category', value: (row) => row.source },
				{ label: 'Master balance', value: (row) => row.head_name || row.master_owner },
				...(expenseOnly ? [] : [amountColumn]),
				{ label: 'Entity cumulative', value: (row) => row.entity_cumulative },
				...(expenseOnly ? [] : [commentsColumn])
			],
			rows
		);
	};

	const crossTabTotals = (table) => ({ key: 'Total', cells: table.column_totals, total: table.total });
	const crossTabColumns = (table, indices, isPdf) => {
		const amount = (value) => isPdf ? formatINR(value) : value;
		return [
			{ label: 'Entity type', width: 95, value: (row) => crossTabLabel(row.key) },
			...indices.map((index) => ({ label: crossTabLabel(table.columns[index]), numeric: true, value: (row) => amount(row.cells[index]) })),
			{ label: 'Total', width: 89, numeric: true, value: (row) => amount(row.total) }
		];
	};

	const crossTabPdfSections = (section) => {
		const table = section.crossTab;
		const categoriesPerTable = 7;
		const groups = Math.max(1, Math.ceil(table.columns.length / categoriesPerTable));
		const indices = table.columns.map((_, index) => index);
		return Array.from({ length: groups }, (_, index) => ({
			title: `${section.title} · Entity type × category${groups > 1 ? ` (${index + 1} of ${groups})` : ''}`,
			columns: crossTabColumns(table, indices.slice(index * categoriesPerTable, (index + 1) * categoriesPerTable), true),
			rows: table.rows,
			totals: [crossTabTotals(table)]
		}));
	};

	const exportCrossTab = async (section, format) => {
		const table = section.crossTab;
		const filename = `${slug(data.company.name)}-${section.side}-entity-type-by-category-${report.start}-to-${report.end}.${format}`;
		if (format === 'csv') {
			downloadCsv(filename, crossTabColumns(table, table.columns.map((_, index) => index), false), [...table.rows, crossTabTotals(table)]);
			return;
		}
		exporting = true;
		try {
			await downloadTablePdf(filename, {
				title: `${section.title} by entity type and category`,
				subtitle: data.company.name,
				details: [`${formatDate(report.start)} - ${formatDate(report.end)}`],
				landscape: true,
				sections: crossTabPdfSections(section)
			});
		} catch (err) {
			toast.error(err.message);
		} finally {
			exporting = false;
		}
	};

	/** The closing row of a section's PDF table fills only the date, entity and amount columns. */
	const withSectionTotal = (section, tableColumns) => tableColumns.map((column) => ({
		...column,
		value: (row) => {
			if (!row.sectionTotal) return column.value(row);
			if (column.label === 'Date') return 'Total';
			if (column.label === 'Entity') return plural(section.rows.length, 'entry', 'entries');
			return column.label === 'Amount' ? formatINR(section.total) : '';
		}
	}));

	const exportPdf = async () => {
		const company = data.company;
		const title = `${labelize(report.reportType)} report`;
		const filename = `${slug(company.name)}-report-${report.start}-to-${report.end}.pdf`;
		const amountColumn = (label, field, credit) => ({
			label, width: 80, numeric: true, value: (row) => formatINR(row[field]),
		color: (row) => pdfMoneyColor(credit ?? (row[field] >= 0))
		});
		const pdfSections = [];
		if (isSectioned) {
			pdfSections.push({
				title: 'Section totals',
				rows: sectionGroups.flatMap((group) => [
					...group.parts.map((part) => ({ name: part.name, text: [part.heading, part.rule].filter(Boolean).join('\n'), side: group.side, count: part.count, total: part.total })),
					...(group.repeated.count ? [{ name: '', text: repeatedLabel, count: -group.repeated.count, total: -group.repeated.total }] : []),
					{ name: `Total ${group.title.toLowerCase()}`, text: '', side: group.side, count: group.rows.length, total: group.total }
				]),
				totals: report.reportType === 'combined' ? [{ name: 'Net', text: '', count: '', total: report.net }] : [],
				columns: [
					{ label: 'Section', width: 130, value: (row) => row.name },
					{ label: 'Details', value: (row) => row.text },
					{ label: 'Entries', width: 60, numeric: true, value: (row) => row.count },
					{ label: 'Total', width: 110, numeric: true, value: (row) => formatINR(row.total), color: (row) => row.side && pdfMoneyColor(row.side === 'income') }
				]
			});
		}
		if (calculation?.formula) {
			pdfSections.push({
				title: 'Calculation',
				rows: [
					{ name: calculation.formula, text: calculation.amounts, total: calculation.result },
					...(calculation.affected ? [{ name: 'Each entry counted once', text: onceNote, total: calculation.once }] : [])
				],
				columns: [
					{ label: 'Formula', width: 170, value: (row) => row.name },
					{ label: 'Details', value: (row) => row.text },
					{ label: 'Result', width: 110, numeric: true, value: (row) => formatINR(row.total) }
				]
			});
		}
		for (const group of repeatGroups) {
			pdfSections.push({
				title: group.title,
				rows: group.rows,
				totals: group.rows.length ? [{ sectionTotal: true }] : [],
				repeatTitle: true,
				emptyText: group.none,
				columns: withSectionTotal(group, [
					{ label: 'Date', width: 72, value: (row) => formatDate(row.date) },
					{ label: 'Entity', value: (row) => row.entity_name },
					{ label: 'In sections', width: 90, value: (row) => sectionLabels(row, group.side).join(' & ') },
					amountColumn('Amount', 'amount', group.side === 'income'),
					{ label: 'Comments', value: (row) => row.comments }
				])
			});
		}
		if (report.heads.length) {
			pdfSections.push({
				title: 'Master balances', rows: report.heads,
				columns: [
					{ label: 'Master balance', value: (row) => row.name },
					...(report.reportType !== 'expense' ? [amountColumn('Income', 'income', true)] : []),
					...(report.reportType !== 'income' ? [amountColumn('Expense', 'expense', false)] : []),
					...(report.reportType === 'combined' ? [amountColumn('Net', 'net')] : [])
				]
			});
		}
		for (const section of sections) {
			if (section.crossTab?.rows.length) pdfSections.push(...crossTabPdfSections(section));
		}
		for (const section of entryTables) {
			const isIncome = section.side === 'income';
			pdfSections.push({
				title: isSectioned ? [section.name, section.side === 'income' ? 'Income' : 'Expense', section.heading || section.rule].join(' · ') : section.title,
				rows: section.rows,
				totals: isSectioned ? [{ sectionTotal: true }] : [],
				repeatTitle: isSectioned,
				columns: withSectionTotal(section, [
					{ label: 'Date', width: 72, value: (row) => formatDate(row.date) },
					{ label: 'Entity', value: (row) => [
						row.entity_name,
						showEntityType && row.entity_type && labelize(row.entity_type),
						showEntityComments && row.entity_comments,
						alsoIn(row, section)
					].filter(Boolean).join('\n') },
					...(columns[section.side].projects ? [{ label: 'Projects', value: (row) => row.project_names }] : []),
					...(columns[section.side].type ? [{ label: 'Mode', width: 44, value: (row) => labelize(row.payment_mode) }] : []),
					...(columns[section.side].source ? [{ label: 'Category', value: (row) => labelize(row.source) }] : []),
					...(columns[section.side].head ? [{ label: 'Master balance', value: (row) => row.head_name || row.master_owner }] : []),
					amountColumn('Amount', 'amount', isIncome),
					...(showEntityCumulative ? [amountColumn('Entity cumulative', 'entity_cumulative', isIncome)] : []),
					{ label: 'Comments', value: (row) => row.comments }
				])
			});
		}
		exporting = true;
		try {
			await downloadTablePdf(filename, {
				title,
				subtitle: company.legal_name || company.name,
				details: [
					company.address,
					[company.tax_id && `GSTIN/PAN: ${company.tax_id}`, company.phone, company.email].filter(Boolean).join(' · '),
					`${formatDate(report.start)} - ${formatDate(report.end)}`,
					...filterSummaries.map((summary) => `${labelize(summary.side)} · ${summary.text}`),
					...sections.map((section) => `${section.title} · ${plural(section.rows.length, 'entry', 'entries')} · ${formatINR(section.total)}`),
					report.reportType === 'combined' && `Net ${formatINR(report.net)}`
				],
				landscape: true,
				sections: pdfSections
			});
		} catch (err) {
			toast.error(err.message);
		} finally {
			exporting = false;
		}
	};

	onMount(async () => {
		applyPreset('this-fy');
		try {
			const [entityRows, projectRows, masterRows, options] = await Promise.all([
				api('/api/entities'), api('/api/projects'), api('/api/heads'), api('/api/master-options')
			]);
			entities = entityRows;
			projects = projectRows;
			masters = masterRows;
			categoryOptions = {
				income: categoryOptionsFor(options.credit_sources),
				expense: categoryOptionsFor(options.expense_sources)
			};
		} catch (err) {
			toast.error(err.message);
		}
		await runReport();
	});
</script>

<header class="page-header no-print">
	<div>
		<p class="eyebrow">{data.company.name}</p>
		<h1>Reports</h1>
		<p>Income, expense or combined statements with entity running totals and category breakdowns.</p>
	</div>
	<div class="page-actions">
		<button class="btn" type="button" on:click={exportCsv} disabled={!report || running || exporting}><Icon name="download" size={15} /> Export CSV</button>
		<button class="btn" type="button" on:click={exportPdf} disabled={!report || running || exporting}><Icon name="download" size={15} /> Export PDF</button>
		<button class="btn" type="button" on:click={() => window.print()} disabled={!report}><Icon name="printer" size={15} /> Print</button>
	</div>
</header>

<ReportTabs />

<section class="card no-print">
	<form class="card-body report-form" on:submit|preventDefault={runReport}>
		<div class="form-grid">
			<label class="field">
				<span class="label">Quick range</span>
				<select class="select" bind:value={preset} on:change={(event) => applyPreset(event.currentTarget.value)}>
					<option value="">Custom</option>
					{#each PRESETS as item}<option value={item.key}>{item.label}</option>{/each}
				</select>
			</label>
			<label class="field"><span class="label">From</span><input class="input" type="date" bind:value={startDate} on:input={() => (preset = '')} /></label>
			<label class="field"><span class="label">To</span><input class="input" type="date" bind:value={endDate} on:input={() => (preset = '')} /></label>
			<div class="field">
				<span class="label">Report type</span>
				<div class="segmented" role="radiogroup" aria-label="Report type">
					{#each ['combined', 'income', 'expense'] as type}
						<button type="button" role="radio" aria-checked={reportType === type} class:active={reportType === type} on:click={() => (reportType = type)}>{type}</button>
					{/each}
				</div>
			</div>
			<label class="field">
				<span class="label">Date order</span>
				<select class="select" bind:value={sortOrder}>
					<option value="latest">Latest first</option>
					<option value="oldest">Oldest first</option>
				</select>
			</label>
		</div>
		{#each reportSides(reportType) as side (side)}
			<fieldset class="report-filters">
				<legend>{side === 'income' ? 'Income filters' : 'Expense filters'}</legend>
				{#if filters[side].filters.length > 1}
					<div class="match">
						<div class="segmented" role="radiogroup" aria-label="How to combine {side} filters">
							{#each ['and', 'or'] as match}
								<button type="button" role="radio" aria-checked={filters[side].match === match} class:active={filters[side].match === match} on:click={() => updateSide(side, { match })}>{match.toUpperCase()}</button>
							{/each}
						</div>
						<span class="hint">{filters[side].match === 'and' ? `Lists only ${side} entries that match every filter. They form one joint section.` : `Lists ${side} entries that match any one of the filters. Each filter is its own section.`}</span>
					</div>
				{/if}
				{#each filters[side].filters as filter, index (filter.id)}
					{#if index > 0}<div class="joiner">{filters[side].match.toUpperCase()}</div>{/if}
					<div class="filter-block">
						<div class="filter-head">
							<strong>Section {filterLabels[filter.id]}</strong>
							<input class="input heading-input" type="text" maxlength="120" bind:value={filter.heading} aria-label="Heading for section {filterLabels[filter.id]}" placeholder="Heading (optional), e.g. Money infused by Balaji Group" />
							{#if filters[side].filters.length > 1}
								{#if isBlank(filter)}<span class="hint">{filters[side].filters.every(isBlank) ? 'Nothing selected yet.' : 'Nothing selected, so this section is ignored.'}</span>{/if}
								<button class="btn btn-ghost btn-sm" type="button" aria-label="Remove section {filterLabels[filter.id]}" on:click={() => removeFilter(side, filter.id)}><Icon name="x" size={14} /> Remove</button>
							{/if}
						</div>
						<div class="form-grid">
							<div class="field">
								<label class="label" for="report-{side}-{filter.id}-entities">Entities</label>
								<MultiSelect id="report-{side}-{filter.id}-entities" options={entityOptions} bind:value={filter.entityIds} placeholder="All entities" />
							</div>
							<div class="field">
								<label class="label" for="report-{side}-{filter.id}-projects">Projects</label>
								<MultiSelect id="report-{side}-{filter.id}-projects" options={projectOptions} bind:value={filter.projectIds} placeholder="All projects" />
							</div>
							<div class="field">
								<label class="label" for="report-{side}-{filter.id}-masters">Master balances</label>
								<MultiSelect id="report-{side}-{filter.id}-masters" options={masterOptions} bind:value={filter.masterCodes} placeholder="All master balances" />
							</div>
							<div class="field">
								<label class="label" for="report-{side}-{filter.id}-categories">Categories</label>
								<MultiSelect id="report-{side}-{filter.id}-categories" options={categoryOptions[side]} bind:value={filter.categories} placeholder="All categories" />
							</div>
						</div>
					</div>
				{/each}
				<button class="btn btn-sm add-filter" type="button" disabled={filters[side].filters.length >= MAX_FILTERS} on:click={() => addFilter(side)}><Icon name="plus" size={14} /> Add {side} filter</button>
			</fieldset>
		{/each}
		<div class="run">
			<button class="btn btn-primary" type="submit" disabled={running}><Icon name="refresh" size={15} /> {running ? 'Running…' : 'Run report'}</button>
		</div>
	</form>
</section>

{#if report}
	<div class="print-only letterhead">
		<div>
			<h1>{data.company.legal_name || data.company.name}</h1>
			{#if filterSummaries.length === 1}
				{@const { projectNames, masterNames } = filterSummaries[0]}
				{#if projectNames.length}<h2 class="letterhead-project">{projectNames.join(', ')}</h2>{/if}
				{#if masterNames.length}<h2 class="letterhead-project">Master balance: {masterNames.join(', ')}</h2>{/if}
			{/if}
			{#if data.company.address}<p>{data.company.address}</p>{/if}
			<p>
				{[data.company.tax_id ? `GSTIN/PAN: ${data.company.tax_id}` : '', data.company.phone, data.company.email].filter(Boolean).join(' · ')}
			</p>
		</div>
		<div class="letterhead-meta">
			<strong>{labelize(report.reportType)} report</strong>
			<p>{formatDate(report.start)} – {formatDate(report.end)}</p>
			{#each filterSummaries as summary (summary.side)}
				<p>{#if filterSummaries.length > 1}<strong>{labelize(summary.side)}</strong> · {/if}{summary.text}</p>
			{/each}
			<p>Generated {formatDate(todayIso())}</p>
		</div>
	</div>

	<section class="kpi-grid summary" style="--kpi-count: {report.reportType === 'combined' ? 3 : 1}">
		{#if report.reportType !== 'expense'}
		<article class="kpi">
			<span class="kpi-label"><span class="kpi-dot no-print" style="background: var(--series-income)"></span>Total income</span>
			<span class="kpi-value income">{formatINR(report.total_income)}</span>
			<span class="kpi-foot">{plural(report.rows.income.length, 'entry', 'entries')}</span>
		</article>
		{/if}
		{#if report.reportType !== 'income'}
		<article class="kpi">
			<span class="kpi-label"><span class="kpi-dot no-print" style="background: var(--series-expense)"></span>Total expense</span>
			<span class="kpi-value expense">{formatINR(report.total_expense)}</span>
			<span class="kpi-foot">{plural(report.rows.expenses.length, 'entry', 'entries')}</span>
		</article>
		{/if}
		{#if report.reportType === 'combined'}
		<article class="kpi">
			<span class="kpi-label">Net</span>
			<span class="kpi-value" class:pos={report.net > 0} class:neg={report.net < 0}>{formatINR(report.net)}</span>
			<span class="kpi-foot no-print">{formatDate(report.start)} – {formatDate(report.end)}</span>
		</article>
		{/if}
	</section>

	{#if isSectioned}
		<section class="card heads-section">
			<div class="card-header"><h2>Section totals</h2></div>
			<div class="table-wrap">
				<table class="table section-totals">
					<thead><tr><th>Section</th><th>Details</th><th class="num">Entries</th><th class="num">Total</th></tr></thead>
					<tbody>
						{#each sectionGroups as group (group.side)}
							{#each group.parts as part (part.key)}
								<tr>
									<td class="primary nowrap"><span class="badge {group.side === 'income' ? 'badge-pos' : 'badge-neg'}">{part.name}</span></td>
									<td>{#if part.heading}<strong>{part.heading}</strong><span class="cell-sub">{part.rule}</span>{:else}{part.rule}{/if}</td>
									<td class="num">{part.count}</td>
									<td class="num amount {group.side}">{formatINR(part.total)}</td>
								</tr>
							{/each}
							{#if group.repeated.count > 0}
								<tr>
									<td></td>
									<td>{repeatedLabel}</td>
									<td class="num">-{group.repeated.count}</td>
									<td class="num amount">{formatINR(-group.repeated.total)}</td>
								</tr>
							{/if}
							<tr class="side-total">
								<td colspan="2">Total {group.title.toLowerCase()}</td>
								<td class="num">{group.rows.length}</td>
								<td class="num amount {group.side}">{formatINR(group.total)}</td>
							</tr>
						{/each}
					</tbody>
					{#if report.reportType === 'combined'}
						<tfoot><tr><td colspan="3">Net</td><td class="num amount">{formatINR(report.net)}</td></tr></tfoot>
					{/if}
				</table>
			</div>
		</section>
	{/if}

	{#if calculation}
		<section class="card heads-section">
			<div class="card-header">
				<div>
					<h2>Calculation</h2>
					<p class="no-print">Choose + to add a section, − to subtract it, or Off to leave it out.</p>
				</div>
			</div>
			<div class="calc-terms no-print">
				{#each calcTerms as term (term.key)}
					<div class="calc-term">
						<div class="calc-name">
							<span class="badge {term.side === 'income' ? 'badge-pos' : 'badge-neg'}">{term.name}</span>
							<span>{term.heading || term.rule}</span>
						</div>
						<span class="calc-amount amount {term.side}">{formatINR(term.total)}</span>
						<div class="segmented" role="radiogroup" aria-label="{term.name} in the calculation">
							{#each SIGNS as option}
								<button type="button" role="radio" aria-checked={term.sign === option.value} aria-label="{option.label} {term.name}" class:active={term.sign === option.value} on:click={() => setSign(term, option.value)}>{option.text}</button>
							{/each}
						</div>
					</div>
				{/each}
			</div>
			<div class="calc-result">
				{#if calculation.formula}
					<div class="calc-line">
						<div><strong>{calculation.formula}</strong><span class="cell-sub">{calculation.amounts}</span></div>
						<strong class="calc-value">{formatINR(calculation.result)}</strong>
					</div>
					{#if calculation.affected > 0}
						<div class="calc-line">
							<div><strong>Each entry counted once</strong><span class="cell-sub">{onceNote}</span></div>
							<strong class="calc-value">{formatINR(calculation.once)}</strong>
						</div>
					{/if}
				{:else}
					<p>Choose at least one section to calculate.</p>
				{/if}
			</div>
		</section>
	{/if}

	{#each repeatGroups as group (group.side)}
		<section class="card repeat-section">
			<div class="card-header">
				<div>
					<h2>{group.title}</h2>
					<p>{group.rows.length ? 'Entries that are in more than one section. Each is listed once here.' : group.none}</p>
				</div>
			</div>
			{#if group.rows.length > 0}
				<div class="table-wrap">
					<table class="table">
						<thead><tr><th>Date</th><th>Entity</th><th>In sections</th><th class="num">Amount</th><th>Comments</th></tr></thead>
						<tbody>
							{#each group.rows as row (row.id)}
								<tr>
									<td class="nowrap">{formatShortDate(row.date)}</td>
									<td class="primary">{row.entity_name || '—'}</td>
									<td class="nowrap">{sectionLabels(row, group.side).join(' & ')}</td>
									<td class="num amount {group.side}">{formatINR(row.amount)}</td>
									<td class="comments">{row.comments || '—'}</td>
								</tr>
							{/each}
						</tbody>
						<tfoot>
							<tr>
								<td colspan="3">Total · {plural(group.rows.length, 'repeating entry', 'repeating entries')}</td>
								<td class="num amount {group.side}">{formatINR(group.total)}</td>
								<td></td>
							</tr>
						</tfoot>
					</table>
				</div>
			{/if}
		</section>
	{/each}

	{#if report.heads.length > 0}
		<section class="card heads-section">
			<div class="card-header"><h2>Master balances</h2></div>
			<div class="table-wrap">
				<table class="table">
					<thead>
						<tr>
							<th>Master balance</th>
							{#if report.reportType !== 'expense'}<th class="num">Income</th>{/if}
							{#if report.reportType !== 'income'}<th class="num">Expense</th>{/if}
							{#if report.reportType === 'combined'}<th class="num">Net</th>{/if}
						</tr>
					</thead>
					<tbody>
						{#each report.heads as head (head.code)}
							<tr>
								<td class="primary">{head.name}</td>
								{#if report.reportType !== 'expense'}<td class="num amount income">{formatINR(head.income)}</td>{/if}
								{#if report.reportType !== 'income'}<td class="num amount expense">{formatINR(head.expense)}</td>{/if}
								{#if report.reportType === 'combined'}<td class="num amount">{formatINR(head.net)}</td>{/if}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>
	{/if}

	{#each sections as section (section.side)}
		{#if section.crossTab && section.crossTab.rows.length > 0}
			<section class="card source-section">
				<div class="card-header">
					<div>
						<h2>{section.title} · entity type × category</h2>
						<p class="no-print">Where each kind of party was paid or received for.</p>
					</div>
					<div class="page-actions no-print">
						<button class="btn" type="button" disabled={running || exporting} on:click={() => exportCrossTab(section, 'csv')}><Icon name="download" size={15} /> Export CSV</button>
						<button class="btn" type="button" disabled={running || exporting} on:click={() => exportCrossTab(section, 'pdf')}><Icon name="download" size={15} /> Export PDF</button>
					</div>
				</div>
				<div class="table-wrap">
					<table class="table compact">
						<thead>
							<tr>
								<th>Entity type</th>
								{#each section.crossTab.columns as column}<th class="num">{crossTabLabel(column)}</th>{/each}
								<th class="num">Total</th>
							</tr>
						</thead>
						<tbody>
							{#each section.crossTab.rows as row (row.key)}
								<tr>
									<td class="primary">{crossTabLabel(row.key)}</td>
									{#each row.cells as value}<td class="num {value ? section.side : 'muted'}">{cell(value)}</td>{/each}
									<td class="num amount {section.side}">{formatINR(row.total)}</td>
								</tr>
							{/each}
						</tbody>
						<tfoot>
							<tr>
								<td>Total</td>
								{#each section.crossTab.column_totals as value}<td class="num amount {section.side}">{formatINR(value)}</td>{/each}
								<td class="num amount {section.side}">{formatINR(section.crossTab.total)}</td>
							</tr>
						</tfoot>
					</table>
				</div>
			</section>
		{/if}
	{/each}

	{#each entryTables as section (section.key)}
		<section class="card report-section" class:sectioned={isSectioned} class:is-income={section.side === 'income'}>
			<div class="card-header">
				<div>
					{#if isSectioned}
						<div class="section-heading">
							<span class="badge {section.side === 'income' ? 'badge-pos' : 'badge-neg'}">{section.name} · {section.side === 'income' ? 'Income' : 'Expense'}</span>
							<h2>{section.heading || section.rule}</h2>
						</div>
						{#if section.heading}<p>{section.rule}</p>{/if}
						<p>{plural(section.count, 'entry', 'entries')} · <strong class={section.side}>{formatINR(section.total)}</strong></p>
					{:else}
						<h2>{section.title}</h2>
					{/if}
					{#if showEntityCumulative}<p class="no-print">Entity cumulative is a running total per entity in date order, regardless of display order.</p>{/if}
				</div>
				{#if section.first}
				<div class="chip-row no-print">
					{#each COLUMN_DEFS as column}
						<button type="button" class="toggle-chip" class:on={columns[section.side][column.key]} aria-pressed={columns[section.side][column.key]} on:click={() => toggleColumn(section.side, column.key)}>{column.label}</button>
					{/each}
					<label class="check entity-comments-toggle">
						<input type="checkbox" bind:checked={showEntityCumulative} />
						Entity cumulative
					</label>
					<label class="check entity-comments-toggle">
						<input type="checkbox" bind:checked={showEntityType} />
						Entity type
					</label>
					<label class="check entity-comments-toggle">
						<input type="checkbox" bind:checked={showEntityComments} />
						Entity comments
					</label>
				</div>
				{/if}
			</div>
			<div class="table-wrap">
				<table class="table">
					<thead>
						<tr>
							<th>Date</th>
							<th>Entity</th>
							{#if section.side === 'expense'}
								<th class="num">Amount</th>
								<th class="center">Comments</th>
								{#if columns.expense.head}<th class="center">Master balance</th>{/if}
							{/if}
							{#if columns[section.side].projects}<th>Projects</th>{/if}
							{#if columns[section.side].type}<th>Mode</th>{/if}
							{#if columns[section.side].source}<th>Category</th>{/if}
							{#if section.side !== 'expense'}
								{#if columns[section.side].head}<th>Master balance</th>{/if}
								<th class="num">Amount</th>
							{/if}
							{#if showEntityCumulative}<th class="num">Entity cumulative</th>{/if}
							{#if section.side !== 'expense'}<th>Comments</th>{/if}
						</tr>
					</thead>
					<tbody>
						{#each section.rows as row (row.id)}
							<tr>
								<td class="nowrap">{formatShortDate(row.date)}</td>
								<td class="primary">
									{row.entity_name || '—'}
									{#if isSectioned && alsoIn(row, section)}<span class="badge also-in">{alsoIn(row, section)}</span>{/if}
									{#if (showEntityType && row.entity_type) || (showEntityComments && row.entity_comments)}
										<span class="cell-sub">
											{#if showEntityType && row.entity_type}{labelize(row.entity_type)}{/if}
											{#if showEntityComments && row.entity_comments}({row.entity_comments}){/if}
										</span>
									{/if}
								</td>
								{#if section.side === 'expense'}
									<td class="num amount {section.side}">{formatINR(row.amount)}</td>
									<td class="comments center">{row.comments || '—'}</td>
									{#if columns.expense.head}<td class="center">{row.head_name || row.master_owner}</td>{/if}
								{/if}
								{#if columns[section.side].projects}<td>{row.project_names || '—'}</td>{/if}
								{#if columns[section.side].type}<td>{labelize(row.payment_mode)}</td>{/if}
								{#if columns[section.side].source}<td>{labelize(row.source)}</td>{/if}
								{#if section.side !== 'expense'}
									{#if columns[section.side].head}<td>{row.head_name || row.master_owner}</td>{/if}
									<td class="num amount {section.side}">{formatINR(row.amount)}</td>
								{/if}
								{#if showEntityCumulative}<td class="num {section.side}">{formatINR(row.entity_cumulative)}</td>{/if}
								{#if section.side !== 'expense'}<td class="comments">{row.comments || '—'}</td>{/if}
							</tr>
						{:else}
							<tr><td colspan="9"><div class="empty"><h3>{isSectioned ? `No entries in ${section.name}` : `No ${section.title.toLowerCase()} in this period`}</h3></div></td></tr>
						{/each}
					</tbody>
					{#if section.rows.length > 0}
						<tfoot>
							<tr>
								{#if section.side === 'expense'}
									<td colspan="2">{isSectioned ? `${section.name} total` : 'Total'} · {plural(section.rows.length, 'entry', 'entries')}</td>
									<td class="num amount {section.side}">{formatINR(section.total)}</td>
									{#if expenseTrailingColumns > 0}<td colspan={expenseTrailingColumns}></td>{/if}
								{:else}
									<td colspan={2 + Object.values(columns[section.side]).filter(Boolean).length}>{isSectioned ? `${section.name} total` : 'Total'} · {plural(section.rows.length, 'entry', 'entries')}</td>
									<td class="num amount {section.side}">{formatINR(section.total)}</td>
									<td colspan={(showEntityCumulative ? 1 : 0) + 1}></td>
								{/if}
							</tr>
						</tfoot>
					{/if}
				</table>
			</div>
		</section>
	{/each}
{/if}

<style>
	.report-form {
		display: grid;
		gap: 16px;
	}
	.report-filters {
		min-width: 0;
		margin: 0;
		padding: 8px 12px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}
	.report-filters legend {
		padding: 0 6px;
		font-weight: 600;
	}
	.match,
	.filter-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		margin-bottom: 10px;
	}
	.match .segmented {
		width: 160px;
	}
	.filter-head .btn {
		margin-left: auto;
	}
	.hint {
		font-size: 12px;
		color: var(--muted);
	}
	.heading-input {
		flex: 1 1 260px;
		max-width: 460px;
	}
	.section-totals .side-total td {
		font-weight: 650;
		color: var(--text);
		background: var(--surface-2);
	}
	.section-totals .side-total td.income {
		color: var(--pos);
	}
	.section-totals .side-total td.expense {
		color: var(--neg);
	}
	.calc-term,
	.calc-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
		padding: 10px 20px;
		border-bottom: 1px solid var(--border);
	}
	.calc-name {
		display: flex;
		flex: 1 1 240px;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
		min-width: 0;
	}
	.calc-term .segmented {
		width: 168px;
	}
	.calc-amount {
		font-variant-numeric: tabular-nums;
	}
	.calc-result {
		background: var(--surface-2);
		border-radius: 0 0 var(--radius-lg) var(--radius-lg);
	}
	.calc-result > p {
		padding: 14px 20px;
		color: var(--muted);
	}
	.calc-line {
		padding: 14px 20px;
	}
	.calc-line:last-child {
		border-bottom: 0;
	}
	.calc-line > div {
		flex: 1 1 240px;
		min-width: 0;
	}
	.calc-value {
		font-size: 18px;
		font-variant-numeric: tabular-nums;
	}
	.report-section.sectioned {
		margin-bottom: 28px;
		border-top: 4px solid var(--neg);
	}
	.report-section.sectioned.is-income {
		border-top-color: var(--pos);
	}
	.section-heading {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 10px;
	}
	.also-in {
		margin-left: 6px;
	}
	.joiner {
		margin: 12px 0;
		font-size: 12px;
		font-weight: 650;
		color: var(--accent);
	}
	.add-filter {
		margin-top: 12px;
	}
	.run {
		justify-self: end;
	}
	.run .btn {
		height: 38px;
	}
	.segmented {
		width: 100%;
	}
	.segmented button {
		flex: 1;
	}
	.nowrap {
		white-space: nowrap;
	}
	.income {
		color: var(--pos);
	}
	.expense {
		color: var(--neg);
	}
	.table td.income {
		color: var(--pos);
	}
	.table td.expense {
		color: var(--neg);
	}
	.comments {
		color: var(--muted);
		min-width: 200px;
	}
	.print-only {
		display: none;
	}
	.letterhead-project {
		font-size: 12pt;
		margin: 1mm 0;
	}
	.entity-comments-toggle {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		cursor: pointer;
	}

	@page {
		size: A4 portrait;
		margin: 12mm;
	}
	@media print {
		.print-only {
			display: flex;
		}
		.heads-section,
		.source-section {
			break-inside: avoid;
		}
		.letterhead {
			justify-content: space-between;
			gap: 16px;
			padding-bottom: 4mm;
			margin-bottom: 4mm;
			border-bottom: 0.4mm solid #000;
			font-size: 10pt;
		}
		.letterhead h1 {
			font-size: 16pt;
		}
		.letterhead-meta {
			text-align: right;
		}
		.summary {
			grid-template-columns: repeat(var(--kpi-count, 3), 1fr);
			gap: 3mm;
		}
		.summary .kpi {
			box-shadow: none;
			border: 0.3mm solid #999;
			border-radius: 2mm;
			padding: 2.5mm 3mm;
		}
		.summary .kpi-value {
			font-size: 13pt;
		}
		.card {
			box-shadow: none;
			border: 0;
			border-radius: 0;
			margin-bottom: 6mm;
		}
		.report-section.sectioned {
			border-top: 0.6mm solid #000;
			padding-top: 2mm;
			margin-bottom: 9mm;
		}
		.calc-result {
			background: none;
		}
		.calc-line {
			padding: 1.5mm 2mm;
		}
		.repeat-section .card-header,
		.report-section .card-header {
			break-after: avoid;
		}
		/* Browsers repeat a tfoot on every page; a section's total belongs only at its end. */
		.repeat-section tfoot,
		.report-section.sectioned tfoot {
			display: table-row-group;
		}
		.card-header {
			padding: 0 0 2mm;
			border-bottom: 0;
		}
		.table th {
			position: static;
			background: none;
			color: #000;
			border-bottom: 0.35mm solid #000;
			padding: 1.5mm 2mm;
		}
		.table td {
			padding: 1.5mm 2mm;
			border-bottom: 0.2mm solid #bbb;
			color: #000;
		}
		.table tfoot td {
			background: none;
			border-top: 0.35mm solid #000;
		}
		.table-wrap {
			overflow: visible;
		}
		tr {
			break-inside: avoid;
		}
			}
</style>
