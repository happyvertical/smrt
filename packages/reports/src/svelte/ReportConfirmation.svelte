<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { describeReport, type ReportFieldInfo } from './describe.js';
import { M } from './messages.js';
import ReportResult from './ReportResult.svelte';
import { reportError, validReportProposal } from './result.js';
import type {
  ReportConfirmationOutcome,
  RuntimeReportProposal,
  SavedRuntimeReport,
} from './types.js';

export type { ReportConfirmationOutcome } from './types.js';

export interface Props {
  proposal: RuntimeReportProposal;
  /** Explicit view-only description; never changes the confirmed spec/hash. Undefined preserves editorial source text. */
  displayDescription?: string;
  /** Posts the exact displayed spec and hash to the authenticated confirm route. */
  confirm: (proposal: RuntimeReportProposal) => Promise<SavedRuntimeReport>;
  reportHref?: (id: string) => string;
  ondecline?: () => void;
  onsaved?: (report: SavedRuntimeReport) => void;
  /**
   * An earlier answer (from the transcript): the card shows its outcome line
   * and offers no buttons, so a reloaded or re-rendered card cannot approve
   * twice.
   */
  outcome?: ReportConfirmationOutcome | null;
  /**
   * The source's field labels and formats (its descriptor's `fields`), so
   * groupings and filters read "Issue date", "Total amount" and money, not
   * model field names. Omitted, names are humanized.
   */
  fields?: readonly ReportFieldInfo[];
  locale?: string;
  currency?: string;
}
let {
  proposal,
  displayDescription,
  confirm,
  reportHref = (id) => `/reports/${encodeURIComponent(id)}`,
  ondecline,
  onsaved,
  outcome = null,
  fields = [],
  locale: requestedLocale,
  currency = 'USD',
}: Props = $props();
const i18n = useI18n();
const { t } = i18n;
const locale = $derived(requestedLocale ?? i18n.locale);
let status = $state<'idle' | 'saving' | 'declined' | 'saved'>('idle');
let saved = $state<Pick<SavedRuntimeReport, 'id' | 'title'> | null>(null);
let error = $state<ReturnType<typeof reportError> | null>(null);
let epoch = 0;
$effect(() => {
  proposal;
  confirm;
  ++epoch;
  status = 'idle';
  saved = null;
  error = null;
  return () => {
    ++epoch;
  };
});
const valid = $derived(validReportProposal(proposal));
const answered = $derived<ReportConfirmationOutcome | null>(
  outcome ??
    (status === 'saved' && saved
      ? { status: 'saved', report: saved }
      : status === 'declined'
        ? { status: 'declined' }
        : null),
);
const description = $derived(
  valid
    ? describeReport(proposal.spec, {
        t,
        hasMessage: i18n.hasMessage,
        locale,
        currency,
        source: {
          id: proposal.spec.source,
          label: proposal.sourceLabel,
          fields,
        },
        columns: proposal.preview.columns,
      })
    : null,
);
async function approve(event: MouseEvent) {
  // Approval is an immediate local human action, never a model-callable tool.
  if (!event.isTrusted || status !== 'idle' || !valid || answered) return;
  const current = epoch;
  const specHash = proposal.specHash;
  status = 'saving';
  error = null;
  try {
    const result = await confirm({ ...proposal, specHash });
    if (current !== epoch) return;
    saved = result;
    status = 'saved';
    onsaved?.(result);
  } catch (e) {
    if (current === epoch) {
      status = 'idle';
      error = reportError(e);
    }
  }
}
function decline() {
  if (status !== 'idle' || answered) return;
  status = 'declined';
  ondecline?.();
}
</script>

<section data-smrt-component="ReportConfirmation" aria-label={t(M['reports.confirm_title'])}>
  <h3 class="smrt-report-confirmation__title" data-smrt-part="title">{valid ? proposal.spec.title : t(M['reports.confirm_title'])}</h3>
  {#if !valid}
    <p role="alert">{t(M['reports.invalid'])}</p>
  {:else}
    {#if displayDescription ?? proposal.spec.description}<p class="smrt-report-confirmation__description" data-smrt-part="meta">{displayDescription ?? proposal.spec.description}</p>{/if}
    {#if description}
      <dl class="smrt-report-confirmation__facts" data-smrt-part="meta">
        <div><dt>{t(M['reports.source'])}</dt><dd>{description.source}</dd></div>
        <div><dt>{t(M['reports.groupings'])}</dt><dd>{description.groupings || t(M['reports.none'])}</dd></div>
        {#if description.period}
          <div><dt>{t(M['reports.period'])}</dt><dd>{description.period.range}</dd></div>
        {/if}
        <div><dt>{t(M['reports.measures'])}</dt><dd>{description.measures.join(', ')}</dd></div>
        {#if description.filters.length}
          <div><dt>{t(M['reports.filters'])}</dt><dd>{description.filters.join('; ')}</dd></div>
        {/if}
        {#if description.having.length}
          <div><dt>{t(M['reports.having'])}</dt><dd>{description.having.join('; ')}</dd></div>
        {/if}
      </dl>
    {/if}
    <ReportResult result={proposal.preview} {locale} {currency} />
    {#if answered?.status === 'saved'}
      <p class="smrt-report-confirmation__outcome" data-smrt-part="message" role="status">{t(M['reports.saved'])} · <a href={reportHref(answered.report.id)}>{t(M['reports.open'])}</a></p>
    {:else if answered?.status === 'declined'}
      <p class="smrt-report-confirmation__outcome" data-smrt-part="message" role="status">{t(M['reports.declined'])}</p>
    {:else}
      {#if error}<p role="alert">{t(M[error])}</p>{/if}
      <div class="smrt-report-confirmation__actions" data-smrt-part="actions">
        <Button variant="secondary" disabled={status === 'saving'} onclick={decline}>{t(M['reports.decline'])}</Button>
        <Button disabled={status === 'saving'} aria-busy={status === 'saving'} onclick={approve}>{t(M[status === 'saving' ? 'reports.saving' : 'reports.approve'])}</Button>
      </div>
    {/if}
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  [data-smrt-component='ReportConfirmation'] {
    display: grid;
    gap: var(--smrt-spacing-3);
    inline-size: 100%;
    min-inline-size: 0;
    box-sizing: border-box;
    padding: var(--smrt-spacing-3);
    container-type: inline-size;
  }
  .smrt-report-confirmation__title {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .smrt-report-confirmation__description {
    margin: 0;
  }
  .smrt-report-confirmation__facts {
    display: grid;
    gap: var(--smrt-spacing-1);
    margin: 0;
  }
  .smrt-report-confirmation__facts > div {
    display: grid;
    grid-template-columns: 5.5rem minmax(0, 1fr);
    gap: var(--smrt-spacing-2);
    align-items: baseline;
  }
  .smrt-report-confirmation__facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .smrt-report-confirmation__actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--smrt-spacing-2);
  }
  /* A narrow dock: labels over values, and the actions share the row. */
  @container (max-width: 12rem) {
    .smrt-report-confirmation__facts > div {
      grid-template-columns: minmax(0, 1fr);
      gap: 0;
    }
  }
  @container (max-width: 22rem) {
    .smrt-report-confirmation__actions > :global(*) {
      flex: 1 1 0;
    }
  }
  .smrt-report-confirmation__outcome {
    margin: 0;
  }
}

@layer smrt.theme {
  [data-smrt-component='ReportConfirmation'] {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface);
  }
  .smrt-report-confirmation__title {
    font: var(--smrt-typography-title-medium-font);
  }
  .smrt-report-confirmation__description {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
  .smrt-report-confirmation__facts {
    font-size: var(--smrt-typography-body-small-size);
  }
  .smrt-report-confirmation__facts dt {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-report-confirmation__outcome {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
}

</style>
