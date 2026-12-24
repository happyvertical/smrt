<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import InboxPage from '../../cookbook-template/src/routes/intake/+page.svelte';
import ItemPage from '../../cookbook-template/src/routes/intake/[id]/+page.svelte';
let { store, page, data }: { store: I18nStore; page: 'inbox' | 'item'; data: never } = $props();
setI18nContext(store);
</script>
{#if page === 'inbox'}<InboxPage />{:else}<ItemPage {data} />{/if}
