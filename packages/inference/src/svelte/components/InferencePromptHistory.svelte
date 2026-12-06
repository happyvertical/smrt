<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../history.messages.js';
import type {
  InferenceCompareRequestView,
  InferenceCompareSelector,
  InferenceCompareSideView,
  InferenceComparisonView,
  InferenceHistoryRequestView,
  InferenceHistoryView,
  InferenceTranscriptLinkFilters,
} from '../types.js';

const i18n = useI18n();
const { t } = i18n;

export interface InferencePromptHistoryProps {
  contextKey?: unknown;
  /** Explicit view-only caption; omitted keeps the caller's literal costBasis. */
  costBasisCaption?: string;
  busy?: boolean;
  onHistory?: (
    request: InferenceHistoryRequestView,
  ) => Promise<InferenceHistoryView>;
  onCompare?: (
    request: InferenceCompareRequestView,
  ) => Promise<InferenceComparisonView>;
  transcriptHref?: (
    filters: InferenceTranscriptLinkFilters,
  ) => string | null | undefined;
}
const {
  contextKey,
  costBasisCaption,
  busy = false,
  onHistory,
  onCompare,
  transcriptHref,
}: InferencePromptHistoryProps = $props();
let promptKey = $state('');
let since = $state('');
let until = $state('');
let aKind = $state('templateHash');
let bKind = $state('templateHash');
let aValue = $state('');
let bValue = $state('');
let history = $state<InferenceHistoryView | null>(null);
let comparison = $state<InferenceComparisonView | null>(null);
let pending = $state(false);
let error = $state(false);
let generation = 0;
const percent = $derived(
  new Intl.NumberFormat(i18n.locale, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }),
);
const currency = $derived(
  new Intl.NumberFormat(i18n.locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }),
);
const decimal = $derived(
  new Intl.NumberFormat(i18n.locale, {
    maximumSignificantDigits: 21,
  }),
);
let historyWindow = $state({ since: '', until: '' });
$effect(() => {
  void contextKey;
  generation += 1;
  aKind = bKind = 'templateHash';
  promptKey = since = until = aValue = bValue = '';
  history = comparison = null;
  historyWindow = { since: '', until: '' };
  pending = false;
  error = false;
});
function windowRequest(): InferenceHistoryRequestView {
  return {
    promptKey: promptKey.trim(),
    ...(since ? { since: new Date(since).toISOString() } : {}),
    ...(until ? { until: new Date(until).toISOString() } : {}),
  };
}
function side(kind: string, value: string): InferenceCompareSelector {
  if (kind === 'model') return { model: value.trim() };
  if (kind === 'tier') return { tier: value.trim() };
  return { templateHash: value.trim() };
}
async function read(compare: boolean) {
  const current = ++generation;
  const readContext = contextKey;
  const isCurrent = () =>
    current === generation && Object.is(readContext, contextKey);
  pending = true;
  error = false;
  comparison = null;
  if (!compare) history = null;
  try {
    const request = windowRequest();
    if (compare && onCompare) {
      const result = await onCompare({
        ...request,
        a: side(aKind, aValue),
        b: side(bKind, bValue),
      });
      if (isCurrent()) comparison = result;
    } else if (onHistory) {
      const result = await onHistory(request);
      if (isCurrent()) {
        history = result;
        historyWindow = { since, until };
      }
    }
  } catch {
    if (isCurrent()) error = true;
  } finally {
    if (isCurrent()) pending = false;
  }
}
function metric(side: InferenceCompareSideView, key: string): string {
  const value = /^p(50|90|95|99)$/.test(key)
    ? side.latencyMs[key as keyof typeof side.latencyMs]
    : side[key as keyof InferenceCompareSideView];
  if (value === null || value === undefined) return '–';
  if (typeof value !== 'number') return String(value);
  if (key.endsWith('Rate')) return percent.format(value);
  if (key === 'estimatedCost' || key === 'meanCost')
    return currency.format(value);
  return decimal.format(value);
}
const metrics = [
  [M['inference.prompt_history.metric_calls'], 'calls'],
  [M['inference.prompt_history.metric_blocked'], 'blocked'],
  [M['inference.prompt_history.metric_promptTokens'], 'promptTokens'],
  [M['inference.prompt_history.metric_completionTokens'], 'completionTokens'],
  [M['inference.prompt_history.metric_totalTokens'], 'totalTokens'],
  [M['inference.prompt_history.metric_estimatedCost'], 'estimatedCost'],
  [M['inference.prompt_history.metric_uncostedCalls'], 'uncostedCalls'],
  [M['inference.prompt_history.metric_meanCost'], 'meanCost'],
  [M['inference.prompt_history.metric_p50'], 'p50'],
  [M['inference.prompt_history.metric_p90'], 'p90'],
  [M['inference.prompt_history.metric_p95'], 'p95'],
  [M['inference.prompt_history.metric_p99'], 'p99'],
  [M['inference.prompt_history.metric_fallbackRate'], 'fallbackRate'],
  [M['inference.prompt_history.metric_degradedRate'], 'degradedRate'],
  [M['inference.prompt_history.metric_meanScore'], 'meanScore'],
  [M['inference.prompt_history.metric_transcriptCount'], 'transcriptCount'],
];
function link(callId: string): string | null {
  if (!comparison || !transcriptHref) return null;
  return (
    transcriptHref({
      callId,
      ...(comparison.since
        ? { since: new Date(comparison.since).toISOString() }
        : {}),
      ...(comparison.until
        ? { until: new Date(comparison.until).toISOString() }
        : {}),
    }) || null
  );
}
</script>

<section class="smrt-inference-prompt-history__root" data-smrt-component="InferencePromptHistory" data-testid="inference-prompt-history">
  <h3>{t(M['inference.prompt_history.heading'])}</h3>
  <p>{t(M['inference.prompt_history.intro'])}</p>
  <form onsubmit={(event) => { event.preventDefault(); void read(false); }}>
    <label>{t(M['inference.prompt_history.prompt_key'])} <input name="promptKey" required bind:value={promptKey} disabled={busy || pending} /></label>
    <label>{t(M['inference.prompt_history.since'])} <input type="datetime-local" bind:value={since} disabled={busy || pending} /></label>
    <label>{t(M['inference.prompt_history.until'])} <input type="datetime-local" bind:value={until} disabled={busy || pending} /></label>
    <button type="submit" disabled={busy || pending || !onHistory}>{t(M['inference.prompt_history.load_history'])}</button>
  </form>
  {#if pending}<p role="status">{t(M['inference.prompt_history.loading'])}</p>{/if}
  {#if error}<p role="alert">{t(M['inference.prompt_history.load_error'])}</p>{/if}
  {#if history}
    <h4>{t(M['inference.prompt_history.history_title'], { promptKey: history.promptKey })}</h4>
    <table data-smrt-part="table">
      <thead><tr><th scope="col">{t(M['inference.prompt_history.hash'])}</th><th scope="col">{t(M['inference.prompt_history.first_seen'])}</th><th scope="col">{t(M['inference.prompt_history.last_seen'])}</th><th scope="col">{t(M['inference.prompt_history.calls'])}</th><th scope="col">{t(M['inference.prompt_history.blocked'])}</th><th scope="col">{t(M['inference.prompt_history.layers'])}</th><th scope="col">{t(M['inference.prompt_history.models'])}</th><th scope="col">{t(M['inference.prompt_history.compare'])}</th></tr></thead>
      <tbody>
        {#each history.hashes as entry (entry.templateHash)}
          <tr><td>{entry.templateHash ?? t(M['inference.prompt_history.unattributed'])}</td><td>{new Date(entry.firstSeen).toISOString()}</td><td>{new Date(entry.lastSeen).toISOString()}</td><td>{entry.calls}</td><td>{entry.blocked}</td><td>{entry.layers.join(', ')}</td><td>{entry.models.join(', ')}</td><td>
            <button type="button" disabled={busy || pending || !entry.templateHash || !onCompare} onclick={() => { promptKey = history!.promptKey; since = historyWindow.since; until = historyWindow.until; aKind = 'templateHash'; aValue = entry.templateHash!; }}>{t(M['inference.prompt_history.use_a'])}</button>
            <button type="button" disabled={busy || pending || !entry.templateHash || !onCompare} onclick={() => { promptKey = history!.promptKey; since = historyWindow.since; until = historyWindow.until; bKind = 'templateHash'; bValue = entry.templateHash!; }}>{t(M['inference.prompt_history.use_b'])}</button>
          </td></tr>
        {:else}<tr><td colspan="8">{t(M['inference.prompt_history.empty_history'])}</td></tr>{/each}
      </tbody>
    </table>
  {/if}
  {#if onCompare}
    <form onsubmit={(event) => { event.preventDefault(); void read(true); }}>
      <label>{t(M['inference.prompt_history.side_a'])} <select bind:value={aKind} disabled={busy || pending}><option value="templateHash">{t(M['inference.prompt_history.hash'])}</option><option value="model">{t(M['inference.prompt_history.model'])}</option><option value="tier">{t(M['inference.prompt_history.tier'])}</option></select><input aria-label={t(M['inference.prompt_history.side_a_value'])} required bind:value={aValue} disabled={busy || pending} /></label>
      <label>{t(M['inference.prompt_history.side_b'])} <select bind:value={bKind} disabled={busy || pending}><option value="templateHash">{t(M['inference.prompt_history.hash'])}</option><option value="model">{t(M['inference.prompt_history.model'])}</option><option value="tier">{t(M['inference.prompt_history.tier'])}</option></select><input aria-label={t(M['inference.prompt_history.side_b_value'])} required bind:value={bValue} disabled={busy || pending} /></label>
      <button type="submit" disabled={busy || pending || !promptKey.trim()}>{t(M['inference.prompt_history.run_compare'])}</button>
    </form>
  {/if}
  {#if comparison}
    <h4>{t(M['inference.prompt_history.comparison_title'], { promptKey: comparison.promptKey })}</h4>
    <p>{t(M['inference.prompt_history.comparison_summary'], { costBasis: costBasisCaption ?? comparison.costBasis, rows: comparison.rows, unmatched: comparison.unmatched, inBoth: comparison.inBoth, externalAgent: comparison.excluded.externalAgent })}</p>
    <table data-smrt-part="table"><thead><tr><th scope="col">{t(M['inference.prompt_history.metric'])}</th><th scope="col">{t(M['inference.prompt_history.selector_a'], { selector: Object.values(comparison.a.selector)[0] })}</th><th scope="col">{t(M['inference.prompt_history.selector_b'], { selector: Object.values(comparison.b.selector)[0] })}</th></tr></thead><tbody>
      {#each metrics as [label, key] (key)}<tr><th scope="row">{t(label)}</th><td>{metric(comparison.a, key)}</td><td>{metric(comparison.b, key)}</td></tr>{/each}
      <tr><th scope="row">{t(M['inference.prompt_history.outcomes'])}</th><td>{JSON.stringify(comparison.a.evaluations)}</td><td>{JSON.stringify(comparison.b.evaluations)}</td></tr>
    </tbody></table>
    {#each [comparison.a, comparison.b] as result, index (index)}
      <h4>{t(M['inference.prompt_history.transcripts_title'], { side: index === 0 ? 'A' : 'B' })}</h4>
      <ul>{#each result.transcripts as ref (ref.id)}
        {@const href = link(ref.callId)}
        <li>{#if href}<a {href}>{ref.id}</a>{:else}{ref.id}{/if} — {t(M['inference.prompt_history.transcript_summary'], { labels: ref.labels.join(', ') || t(M['inference.prompt_history.unlabelled']), score: ref.worstScore ?? '–' })}</li>
      {:else}<li>{t(M['inference.prompt_history.empty_transcripts'])}</li>{/each}</ul>
    {/each}
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-inference-prompt-history__root { display: flex; flex-direction: column; gap: var(--smrt-spacing-md); overflow-x: auto; }
  form { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-md); align-items: end; }
  label { display: flex; flex-direction: column; gap: var(--smrt-spacing-xs); min-inline-size: 0; max-inline-size: 100%; }
  input, select { min-inline-size: 0; max-inline-size: 100%; box-sizing: border-box; }
}
</style>
