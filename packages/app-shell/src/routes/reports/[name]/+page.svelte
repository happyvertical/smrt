<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import ContextHelpButton from '#lib/components/ContextHelpButton.svelte';
import { M as ShellM } from '../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { reportApi, reportCell, reportCellHref, reportWords } = $derived(
  createLocalizedReports(shellT, shellI18n.locale),
);

import { ReportResult } from '@happyvertical/smrt-reports/svelte';
import { DEPENDS } from '#lib/ui/events.js';
import { reportFailureKey } from '#lib/ui/report-failure.js';
import { createLocalizedReports } from '#lib/ui/reports.js';
import { targetPath } from '#lib/ui/target.js';
import { invalidate } from '$app/navigation';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const problem = $derived(
  data.problemReason
    ? shellT(ShellM[reportFailureKey(data.problemReason)])
    : data.problem,
);
</script>
<svelte:head><title>{data.report.label ?? data.report.spec.title}</title></svelte:head>
<div class="smrt-app-shell__page">
  <header class="smrt-app-shell__head"><div><div class="smrt-app-shell__heading-label"><h1>{data.report.label ?? data.report.spec.title}</h1><ContextHelpButton /></div><p class="smrt-app-shell__sub">{data.report.description ?? data.report.spec.description ?? ''}</p></div>
    <div class="smrt-app-shell__actions"><button class="smrt-app-shell__btn" onclick={() => invalidate(DEPENDS.records)}>{shellT(ShellM["app_shell.page.run_again"])}</button><a class="smrt-app-shell__btn" href={targetPath(`${reportApi(data.name)}/csv`, data.target)} aria-describedby={data.result?.truncated ? 'report-csv-sample' : undefined}>{data.result?.truncated ? shellT(ShellM["app_shell.page.download_the_rows_shown_as_csv"]) : shellT(ShellM["app_shell.page.download_csv"])}</a><a class="smrt-app-shell__btn" href="/reports">{shellT(ShellM["app_shell.page.all_reports"])}</a></div>
  </header>
  {#if data.result?.truncated}<p id="report-csv-sample" class="smrt-app-shell__muted">{shellT(ShellM["app_shell.page.the_csv_has_only_the_rows_shown_here_not_every_matching_record"])}</p>{/if}
  <p>{reportWords(data.report, data.description?.models ?? {})}</p>
  {#if problem}<p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert">{problem}</p><a href="/reports">{shellT(ShellM["app_shell.page.back_to_reports"])}</a>
  {:else if data.result}<ReportResult result={data.result} spec={data.report.spec} variant="full" formatCell={reportCell} cellHref={reportCellHref} />{/if}
</div>
