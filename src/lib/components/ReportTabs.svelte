<script>
	import { page } from '$app/stores';
	import Icon from './Icon.svelte';

	const TABS = /** @type {const} */ ([
		{ href: '/reports', label: 'Statements', icon: 'report' },
		{ href: '/reports/partners', label: 'Partner balances', icon: 'users' }
	]);
</script>

<nav class="tabs no-print" aria-label="Report">
	{#each TABS as tab (tab.href)}
		<a href={tab.href} class:active={$page.url.pathname === tab.href} aria-current={$page.url.pathname === tab.href ? 'page' : undefined}>
			<Icon name={tab.icon} size={15} /> {tab.label}
		</a>
	{/each}
</nav>
