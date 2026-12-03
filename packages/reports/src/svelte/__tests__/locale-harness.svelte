<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { result } from '../preview-data.js';
import ReportResult from '../ReportResult.svelte';
import SavedReports from '../SavedReports.svelte';

let {
  store,
  currency = 'USD',
  formatLocale,
}: { store: I18nStore; currency?: string; formatLocale?: string } = $props();
setI18nContext(untrack(() => store));
const table = { ...result, chart: { type: 'table' as const } };
</script>
<main lang={store.locale} dir={store.locale === 'ar' ? 'rtl' : 'ltr'}><SavedReports /><ReportResult result={table} {currency} locale={formatLocale} fit /></main>
