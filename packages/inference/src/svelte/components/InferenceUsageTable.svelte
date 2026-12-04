<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * The Usage tab: `reportAiUsage()` buckets (#4751) by model, tier, prompt
 * key, fusion and/or template hash. Renders only the dimensions the report
 * was grouped by, so it works with the model dimension alone. With
 * transcript counts (#4781) each row shows how many calls have a stored
 * transcript and links them (and each evaluation label) to the host's
 * transcript route; transcript content is never rendered here.
 */
import type {
  InferenceTranscriptLinkFilters,
  InferenceUsageDimension,
  InferenceUsageView,
} from '../types.js';
import { transcriptLinkFilters, usageColumns } from '../types.js';

interface InferenceUsageTableProps {
  usage: InferenceUsageView | null;
  busy: boolean;
  /** Whether the app stores transcripts; `false` shows the status line. */
  transcriptsEnabled?: boolean | null;
  transcriptHref?: (
    filters: InferenceTranscriptLinkFilters,
  ) => string | null | undefined;
  onUsageGroupBy?: (by: InferenceUsageDimension[]) => void;
}

const {
  usage,
  busy,
  transcriptsEnabled = null,
  transcriptHref,
  onUsageGroupBy,
}: InferenceUsageTableProps = $props();

const DIMENSIONS: Array<{ id: InferenceUsageDimension; label: string }> = [
  { id: 'model', label: M['inference.interface.model'] },
  { id: 'tier', label: M['inference.interface.tier'] },
  { id: 'prompt', label: M['inference.interface.prompt_key'] },
  { id: 'fusion', label: M['inference.interface.fusion'] },
  { id: 'template', label: M['inference.interface.template'] },
];

const columns = $derived(usage ? usageColumns(usage) : []);
const showTranscripts = $derived(
  !!usage?.buckets.some((bucket) => typeof bucket.transcripts === 'number'),
);

function href(
  key: Record<string, string | null | undefined>,
  label?: string,
): string | null {
  if (!usage || !transcriptHref) return null;
  return transcriptHref(transcriptLinkFilters(usage, key, label)) || null;
}

function evaluationEntries(
  value: Record<string, number> | undefined,
): Array<[string, number]> {
  return Object.entries(value ?? {});
}

function regroup(event: Event): void {
  const form = (event.currentTarget as HTMLInputElement).form;
  if (!form || !onUsageGroupBy) return;
  const by = new FormData(form)
    .getAll('by')
    .map(String) as InferenceUsageDimension[];
  onUsageGroupBy(by.length > 0 ? by : ['model']);
}
</script>

<div class="smrt-inference-usage-table__root" data-testid="inference-usage" data-smrt-component="InferenceUsageTable">
  {#if transcriptsEnabled === false}
    <p class="smrt-inference-usage-table__label" data-smrt-part="label" role="status" data-testid="inference-transcripts-off">
      {t(M["inference.interface.transcripts_off"])}
    </p>
  {/if}
  {#if onUsageGroupBy}
    <form class="smrt-inference-usage-table__group" data-smrt-part="field">
      <span class="smrt-inference-usage-table__label" data-smrt-part="label">{t(M["inference.interface.group_by"])}</span>
      {#each DIMENSIONS as dimension (dimension.id)}
        <label>
          <input
            type="checkbox"
            name="by"
            value={dimension.id}
            checked={columns.includes(dimension.id)}
            disabled={busy}
            onchange={regroup}
          />
          {t(dimension.label)}
        </label>
      {/each}
    </form>
  {/if}
  {#if !usage || usage.buckets.length === 0}
    <p class="smrt-inference-usage-table__label" data-smrt-part="label">{t(M["inference.interface.no_usage_recorded_yet"])}</p>
  {:else}
    <table class="smrt-inference-usage-table__table" data-smrt-part="table">
      <thead data-smrt-part="header">
        <tr>
          {#each columns as column (column)}
            {@const label = DIMENSIONS.find((entry) => entry.id === column)?.label}
            <th scope="col">{label === undefined ? column : t(label)}</th>
          {/each}
          <th scope="col">{t(M["inference.interface.calls"])}</th>
          <th scope="col">{t(M["inference.interface.tokens"])}</th>
          <th scope="col">{t(M["inference.interface.est_cost"])}</th>
          <th scope="col">{t(M["inference.interface.evaluations"])}</th>
          {#if showTranscripts}<th scope="col">{t(M["inference.interface.transcripts"])}</th>{/if}
        </tr>
      </thead>
      <tbody data-smrt-part="body">
        {#each usage.buckets as bucket, index (index)}
          <tr>
            {#each columns as column (column)}
              {@const value = Object.hasOwn(bucket.key, column) ? bucket.key[column] : undefined}
              <td>{value ?? t(M["inference.interface.unattributed"])}</td>
            {/each}
            <td>{new Intl.NumberFormat(i18n.locale).format(bucket.calls)}</td>
            <td>{new Intl.NumberFormat(i18n.locale).format(bucket.totalTokens)}</td>
            <td>
              {new Intl.NumberFormat(i18n.locale, { style: "currency", currency: "USD", minimumFractionDigits: 4 }).format(bucket.estimatedCost)}
              {#if bucket.uncostedCalls}<span class="smrt-inference-usage-table__label" data-smrt-part="label">{t(M["inference.interface.uncosted"], { count: new Intl.NumberFormat(i18n.locale).format(bucket.uncostedCalls) })}</span>{/if}
            </td>
            <td>
              {#each evaluationEntries(bucket.evaluations) as [label, count], position (label)}
                {@const link = (bucket.transcripts ?? 0) > 0 ? href(bucket.key, label) : null}
                {#if position > 0}, {/if}
                {#if link}<a href={link} data-testid="inference-transcript-evaluation-link">{label} {new Intl.NumberFormat(i18n.locale).format(count)}</a>{:else}{label} {new Intl.NumberFormat(i18n.locale).format(count)}{/if}
              {:else}
                –
              {/each}
            </td>
            {#if showTranscripts}
              {@const link = (bucket.transcripts ?? 0) > 0 ? href(bucket.key) : null}
              <td data-testid="inference-transcript-count">
                {#if link}<a href={link} data-testid="inference-transcript-link">{new Intl.NumberFormat(i18n.locale).format(bucket.transcripts ?? 0)}</a>{:else}{bucket.transcripts ?? 0}{/if}
              </td>
            {/if}
          </tr>
        {/each}
      </tbody>
    </table>
    {#if usage.costBasis}<p class="smrt-inference-usage-table__label" data-smrt-part="label">{usage.costBasis}</p>{/if}
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-inference-usage-table__root { min-inline-size: 0; overflow-wrap: anywhere; }
  .smrt-inference-usage-table__root :global(input), .smrt-inference-usage-table__root :global(select), .smrt-inference-usage-table__root :global(textarea) { max-inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }
  .smrt-inference-usage-table__root :global(button) { white-space: normal; overflow-wrap: anywhere; }

  .smrt-inference-usage-table__root {
    display: flex;
    flex-direction: column;
    overflow-x: auto;
    gap: 0.75rem;
  }
  .smrt-inference-usage-table__group {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .smrt-inference-usage-table__table th,
  .smrt-inference-usage-table__table td {
    padding: 0.25rem 0.75rem 0.25rem 0;
  }
  .smrt-inference-usage-table__label {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-inference-usage-table__table {
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  .smrt-inference-usage-table__table th,
  .smrt-inference-usage-table__table td {
    text-align: start;
    border-bottom: var(--smrt-hairline);
  }
  .smrt-inference-usage-table__label {
    font-size: 0.8125rem;
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
