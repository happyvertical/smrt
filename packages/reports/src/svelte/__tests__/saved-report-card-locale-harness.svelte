<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import SavedReportCard from '../SavedReportCard.svelte';
import type { RuntimeReportResult, SavedRuntimeReport } from '../types.js';

let {
  store,
  report,
  result,
  locale,
}: {
  store: I18nStore;
  report: SavedRuntimeReport;
  result: RuntimeReportResult;
  locale?: string;
} = $props();
setI18nContext(untrack(() => store));
</script>
<SavedReportCard {report} {result} {locale} href="/reports/report-1" />
