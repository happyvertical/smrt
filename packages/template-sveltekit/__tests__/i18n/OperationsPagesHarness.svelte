<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import OperationsPage from '../../cookbook-template/src/routes/operations/+page.svelte';
import OperationPage from '../../cookbook-template/src/routes/operations/[recipe]/[operation]/+page.svelte';
import ReviewPage from '../../cookbook-template/src/routes/operations/review/+page.svelte';
import SetupPage from '../../cookbook-template/src/routes/operations/setup/[recipe]/[operation]/+page.svelte';
import SalePage from '../../cookbook-template/src/routes/m/[pkg]/[model]/[[key]]/order-detail.svelte';
import ProductPage from '../../cookbook-template/src/routes/m/[pkg]/[model]/[[key]]/product-detail.svelte';
let { store, page, data, form }: { store: I18nStore; page: 'list' | 'review' | 'setup' | 'operation' | 'sale' | 'product'; data: never; form?: never } = $props();
setI18nContext(store);
const Page = $derived({ list: OperationsPage, review: ReviewPage, setup: SetupPage, operation: OperationPage, sale: OperationsPage, product: OperationsPage }[page]);
</script>
{#if page === 'sale'}<SalePage {...(data as any)} />{:else if page === 'product'}<ProductPage {...(data as any)} />{:else}<Page {data} {form} params={{} as never} />{/if}
