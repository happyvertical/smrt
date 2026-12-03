<script lang="ts">
import type {
  InferenceCompareRequestView,
  InferenceCompareSelector,
  InferenceCompareSideView,
  InferenceComparisonView,
  InferenceHistoryRequestView,
  InferenceHistoryView,
  InferenceTranscriptLinkFilters,
} from '../types.js';

interface InferencePromptHistoryProps {
  contextKey?: unknown;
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
let error = $state<string | null>(null);
let generation = 0;
let historyWindow = $state({ since: '', until: '' });
$effect(() => {
  void contextKey;
  generation += 1;
  promptKey = since = until = aValue = bValue = '';
  history = comparison = null;
  historyWindow = { since: '', until: '' };
  pending = false;
  error = null;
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
  pending = true;
  error = null;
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
      if (current === generation) comparison = result;
    } else if (onHistory) {
      const result = await onHistory(request);
      if (current === generation) {
        history = result;
        historyWindow = { since, until };
      }
    }
  } catch {
    if (current === generation)
      error = 'Recorded prompt history could not be loaded. Try again.';
  } finally {
    if (current === generation) pending = false;
  }
}
function metric(side: InferenceCompareSideView, key: string): string {
  const value = /^p(50|90|95|99)$/.test(key)
    ? side.latencyMs[key as keyof typeof side.latencyMs]
    : side[key as keyof InferenceCompareSideView];
  if (value === null || value === undefined) return '–';
  if (typeof value !== 'number') return String(value);
  if (key.endsWith('Rate')) return `${(value * 100).toFixed(1)}%`;
  if (key === 'estimatedCost' || key === 'meanCost')
    return `$${value.toFixed(4)}`;
  return String(value);
}
const metrics = [
  ['Calls', 'calls'],
  ['Blocked', 'blocked'],
  ['Prompt tokens', 'promptTokens'],
  ['Completion tokens', 'completionTokens'],
  ['Total tokens', 'totalTokens'],
  ['Estimated cost (USD)', 'estimatedCost'],
  ['Uncosted calls', 'uncostedCalls'],
  ['Mean cost (costed calls)', 'meanCost'],
  ['Latency p50 (ms)', 'p50'],
  ['Latency p90 (ms)', 'p90'],
  ['Latency p95 (ms)', 'p95'],
  ['Latency p99 (ms)', 'p99'],
  ['Fallback rate', 'fallbackRate'],
  ['Degraded rate', 'degradedRate'],
  ['Mean score', 'meanScore'],
  ['Stored transcripts', 'transcriptCount'],
];
function link(callId: string): string | null {
  if (!comparison || !transcriptHref) return null;
  return (
    transcriptHref({
      callId,
      promptKey: comparison.promptKey,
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
  <h3>Prompt history and comparison</h3>
  <p>Explore recorded usage. These views never run prompts.</p>
  <form onsubmit={(event) => { event.preventDefault(); void read(false); }}>
    <label>Prompt key <input name="promptKey" required bind:value={promptKey} disabled={busy || pending} /></label>
    <label>Since <input type="datetime-local" bind:value={since} disabled={busy || pending} /></label>
    <label>Until <input type="datetime-local" bind:value={until} disabled={busy || pending} /></label>
    <button type="submit" disabled={busy || pending || !onHistory}>Load template history</button>
  </form>
  {#if pending}<p role="status">Loading recorded usage…</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if history}
    <h4>Template history: {history.promptKey}</h4>
    <table data-smrt-part="table">
      <thead><tr><th scope="col">Template hash</th><th scope="col">First seen</th><th scope="col">Last seen</th><th scope="col">Calls</th><th scope="col">Blocked</th><th scope="col">Layers</th><th scope="col">Models</th><th scope="col">Compare</th></tr></thead>
      <tbody>
        {#each history.hashes as entry (entry.templateHash)}
          <tr><td>{entry.templateHash ?? '(unattributed)'}</td><td>{new Date(entry.firstSeen).toISOString()}</td><td>{new Date(entry.lastSeen).toISOString()}</td><td>{entry.calls}</td><td>{entry.blocked}</td><td>{entry.layers.join(', ')}</td><td>{entry.models.join(', ')}</td><td>
            <button type="button" disabled={busy || pending || !entry.templateHash || !onCompare} onclick={() => { promptKey = history!.promptKey; since = historyWindow.since; until = historyWindow.until; aKind = 'templateHash'; aValue = entry.templateHash!; }}>Use as A</button>
            <button type="button" disabled={busy || pending || !entry.templateHash || !onCompare} onclick={() => { promptKey = history!.promptKey; since = historyWindow.since; until = historyWindow.until; bKind = 'templateHash'; bValue = entry.templateHash!; }}>Use as B</button>
          </td></tr>
        {:else}<tr><td colspan="8">No recorded templates for this prompt and window.</td></tr>{/each}
      </tbody>
    </table>
  {/if}
  {#if onCompare}
    <form onsubmit={(event) => { event.preventDefault(); void read(true); }}>
      <label>Side A <select bind:value={aKind} disabled={busy || pending}><option value="templateHash">Template hash</option><option value="model">Model (provider:model)</option><option value="tier">Tier</option></select><input aria-label="Side A value" required bind:value={aValue} disabled={busy || pending} /></label>
      <label>Side B <select bind:value={bKind} disabled={busy || pending}><option value="templateHash">Template hash</option><option value="model">Model (provider:model)</option><option value="tier">Tier</option></select><input aria-label="Side B value" required bind:value={bValue} disabled={busy || pending} /></label>
      <button type="submit" disabled={busy || pending || !promptKey.trim()}>Compare recorded runs</button>
    </form>
  {/if}
  {#if comparison}
    <h4>Comparison: {comparison.promptKey}</h4>
    <p>Cost basis: {comparison.costBasis}. Rows: {comparison.rows}; unmatched: {comparison.unmatched}; in both sides: {comparison.inBoth}; external-agent rows excluded: {comparison.excluded.externalAgent}.</p>
    <table data-smrt-part="table"><thead><tr><th scope="col">Metric</th><th scope="col">A: {Object.values(comparison.a.selector)[0]}</th><th scope="col">B: {Object.values(comparison.b.selector)[0]}</th></tr></thead><tbody>
      {#each metrics as [label, key] (key)}<tr><th scope="row">{label}</th><td>{metric(comparison.a, key)}</td><td>{metric(comparison.b, key)}</td></tr>{/each}
      <tr><th scope="row">Outcome distribution</th><td>{JSON.stringify(comparison.a.evaluations)}</td><td>{JSON.stringify(comparison.b.evaluations)}</td></tr>
    </tbody></table>
    {#each [comparison.a, comparison.b] as result, index (index)}
      <h4>Side {index === 0 ? 'A' : 'B'} transcripts (worst-labelled first)</h4>
      <ul>{#each result.transcripts as ref (ref.id)}
        {@const href = link(ref.callId)}
        <li>{#if href}<a {href}>{ref.id}</a>{:else}{ref.id}{/if} — {ref.labels.join(', ') || 'Unlabelled'}; score {ref.worstScore ?? '–'}</li>
      {:else}<li>No stored transcripts for this side.</li>{/each}</ul>
    {/each}
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-inference-prompt-history__root { display: flex; flex-direction: column; gap: var(--smrt-spacing-md); overflow-x: auto; }
  form { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-md); align-items: end; }
  label { display: flex; flex-direction: column; gap: var(--smrt-spacing-xs); }
}
</style>
