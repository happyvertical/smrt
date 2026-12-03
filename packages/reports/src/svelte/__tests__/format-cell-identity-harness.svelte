<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import ReportResult from '../ReportResult.svelte';
import type { RuntimeReportResult, RuntimeReportSpec } from '../types.js';

let {
  store,
  result,
  spec,
  formatCell,
}: {
  store: I18nStore;
  result: RuntimeReportResult;
  spec: RuntimeReportSpec;
  formatCell: (
    value: unknown,
    column: RuntimeReportResult['columns'][number],
    row: RuntimeReportResult['rows'][number],
  ) => string | undefined;
} = $props();
setI18nContext(untrack(() => store));
let view = $state<'chart' | 'table'>('chart');
</script>
<button data-testid="show-chart" onclick={()=>view='chart'}>Chart fixture</button>
<button data-testid="show-table" onclick={()=>view='table'}>Table fixture</button>
<ReportResult {result} {spec} {formatCell} variant="full" bind:view />
