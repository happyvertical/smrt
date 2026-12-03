<script lang="ts">
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import {
  ReportConfirmation,
  type ReportConfirmationOutcome,
  type RuntimeReportProposal,
  type SavedRuntimeReport,
} from '@happyvertical/smrt-reports/svelte';
import { cookbookStore } from '../cookbook/store.svelte.ts';
import { useDataSource } from '../data/context.ts';
import { appHref } from '../planner/app.svelte.ts';
import { openSavedReportFrom, plannerReportsFor } from '../reports/planner.ts';
import { reportPath } from '../reports/store.ts';

interface ReportProposalCardProps {
  /** The assistant's `reports.runtime.define` preview. */
  proposal: RuntimeReportProposal;
  displayDescription?: string;
  /** How the card was answered, from the transcript (a reload shows it). */
  answered?: ReportConfirmationOutcome | null;
  /**
   * Record an answer on the transcript itself (the transport's
   * `recordReportOutcome`): the dock's message copies are reactive proxies,
   * so writing to them would not survive a reload.
   */
  onoutcome?: (outcome: ReportConfirmationOutcome) => void;
}

let {
  proposal,
  displayDescription,
  answered = null,
  onoutcome,
}: ReportProposalCardProps = $props();

// smrt-reports' own confirmation card. Approve is the person's click and
// nothing else: it saves the report into the plan (the browser's confirmed
// save), then opens it under Saved reports; the shell closes a dock laid
// over the page and focuses the report's heading. Decline saves nothing.
const reports = plannerReportsFor(useDataSource());
const currency = $derived(cookbookStore.settings().currency);
const fields = $derived(reports.fieldsFor(proposal.spec.source));

let outcome = $state<ReportConfirmationOutcome | null>((() => answered)());
let element = $state<HTMLDivElement | null>(null);
function record(next: ReportConfirmationOutcome) {
  outcome = next;
  onoutcome?.(next);
}
function onsaved(report: SavedRuntimeReport) {
  record({ status: 'saved', report: { id: report.id, title: report.title } });
  void openSavedReportFrom(element, report);
}
</script>

<div bind:this={element}>
  <ReportConfirmation
    {proposal}
    {displayDescription}
    confirm={reports.save}
    reportHref={(id) => appHref(reportPath(id))}
    {onsaved}
    ondecline={() => record({ status: 'declined' })}
    {outcome}
    {fields}
    {currency}
  />
</div>
