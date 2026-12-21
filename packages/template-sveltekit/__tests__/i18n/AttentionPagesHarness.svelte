<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import ApprovalsPage from '../../cookbook-template/src/routes/approvals/+page.svelte';
import AttentionPage from '../../cookbook-template/src/routes/attention/+page.svelte';
let { store, page, data }: { store: I18nStore; page: 'attention' | 'approvals'; data: never } = $props();
setI18nContext(store);
</script>
{#if page === 'attention'}<AttentionPage {data} />{:else}<ApprovalsPage {data} />{/if}
