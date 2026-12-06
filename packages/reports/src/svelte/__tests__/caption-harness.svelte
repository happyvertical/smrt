<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import type { ReportFieldInfo } from '../describe.js';
import { proposal, result, saved } from '../preview-data.js';
import ReportConfirmation from '../ReportConfirmation.svelte';
import ReportResult from '../ReportResult.svelte';
import type { RuntimeReportResult } from '../types.js';

let {
  store,
  fields,
  reportResult = result,
}: {
  store: I18nStore;
  fields: readonly ReportFieldInfo[];
  reportResult?: RuntimeReportResult;
} = $props();
setI18nContext(untrack(() => store));
</script>
<ReportConfirmation {proposal} {fields} confirm={async () => saved} />
<ReportResult result={{ ...reportResult, chart: { type: 'table' } }} fit />
