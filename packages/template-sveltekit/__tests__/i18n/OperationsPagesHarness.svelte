<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import OperationsPage from '../../cookbook-template/src/routes/operations/+page.svelte';
import OperationPage from '../../cookbook-template/src/routes/operations/[recipe]/[operation]/+page.svelte';
import ReviewPage from '../../cookbook-template/src/routes/operations/review/+page.svelte';
import SetupPage from '../../cookbook-template/src/routes/operations/setup/[recipe]/[operation]/+page.svelte';
let { store, page, data, form }: { store: I18nStore; page: 'list' | 'review' | 'setup' | 'operation'; data: never; form?: never } = $props();
setI18nContext(store);
const Page = $derived({ list: OperationsPage, review: ReviewPage, setup: SetupPage, operation: OperationPage }[page]);
</script>
<Page {data} {form} params={{} as never} />
