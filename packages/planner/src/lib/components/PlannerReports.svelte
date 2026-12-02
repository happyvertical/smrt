<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { ReportDetail, SavedReports } from '@happyvertical/smrt-reports/svelte';
import { cookbookStore } from '../cookbook/store.svelte.ts';
import { useDataSource } from '../data/context.ts';
import { appHref } from '../planner/app.svelte.ts';
import { plannerReportsFor } from '../reports/planner.ts';
import { PLANNER_REPORT_AUTHOR, reportPath } from '../reports/store.ts';

interface PlannerReportsProps {
  /** A saved report to open; omitted, the list of saved reports. */
  recordId?: string;
  /** The open report's title, for the page's document title. */
  title?: string;
}

let { recordId, title = $bindable() }: PlannerReportsProps = $props();

// Saved reports are smrt-reports' own screens over the plan's sample data:
// the list is `SavedReports`, a report is `ReportDetail`, which runs it afresh
// (in the browser, over the sample rows) every time it opens. The page's
// breadcrumb leads back to the list.
const reports = plannerReportsFor(useDataSource());
const currency = $derived(cookbookStore.settings().currency);
const sources = $derived(reports.sourceInfo(i18n));
const reportHref = (id: string) => appHref(reportPath(id));
const authorLabel = (id: string) =>
  id === PLANNER_REPORT_AUTHOR
    ? i18n.t(M['planner.copy.you_bb0347'])
    : undefined;
$effect(() => {
  recordId;
  title = undefined;
});
</script>

<div class="smrt-planner-reports__root" data-smrt-component="PlannerReports">
  {#if recordId}
    <!-- A new report is a new page: its heading is a new node (focus after a
         dock navigation targets it, #4100). -->
    {#key recordId}
      <ReportDetail
        id={recordId}
        client={reports.client}
        {sources}
        {authorLabel}
        {currency}
        onreport={(report) => (title = report.title)}
      />
    {/key}
  {:else}
    <SavedReports client={reports.client} {reportHref} {authorLabel} {sources} {currency} />
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-planner-reports__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
}

@layer smrt.theme {
}

</style>
