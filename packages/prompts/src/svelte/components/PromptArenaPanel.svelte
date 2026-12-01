<script lang="ts">
import type {
  PromptArenaRunnerView,
  PromptArenaRunRequest,
  PromptArenaScoreView,
  PromptArenaView,
} from '../arena-types.js';

let {
  runners = [],
  contextKey,
  promotionScopes = [],
  onExecute,
  onJudge,
  onPromote,
}: {
  runners?: PromptArenaRunnerView[];
  /** Change when the authenticated user or tenant changes; clears drafts/results. */
  contextKey: unknown;
  promotionScopes?: Array<'app' | 'tenant'>;
  onExecute?: (request: PromptArenaRunRequest) => Promise<PromptArenaView>;
  onJudge?: (
    id: string,
    pairId: string,
    decision: 'A' | 'B' | 'tie',
  ) => Promise<{
    experiment: PromptArenaView;
    metrics: PromptArenaScoreView[];
  }>;
  onPromote?: (id: string, scope: 'app' | 'tenant') => Promise<unknown>;
} = $props();
let key = $state('');
let draft = $state('');
let fixture = $state('');
let input = $state('{"text":""}');
let experiment = $state<PromptArenaView>();
let metrics = $state<PromptArenaScoreView[]>([]);
let busy = $state(false);
let message = $state('');
let generation = 0;
let runner = $derived(runners.find((item) => item.key === key));
let winning = $derived(
  metrics.length === 2 && metrics[0].wins !== metrics[1].wins,
);

$effect(() => {
  contextKey;
  generation += 1;
  key = '';
  draft = '';
  fixture = '';
  input = '{"text":""}';
  experiment = undefined;
  metrics = [];
  busy = false;
  message = '';
});

function selectRunner() {
  generation += 1;
  const next = runners.find((item) => item.key === key);
  draft = next?.template ?? '';
  fixture = next?.fixtures[0]?.id ?? '';
  experiment = undefined;
  metrics = [];
  message = '';
  busy = false;
}

async function perform(work: () => Promise<void>) {
  const current = generation;
  busy = true;
  message = '';
  try {
    await work();
  } catch (error) {
    if (current === generation)
      message = error instanceof Error ? error.message : 'Arena request failed';
  } finally {
    if (current === generation) busy = false;
  }
}
async function execute(event: SubmitEvent) {
  event.preventDefault();
  if (!onExecute || !runner || busy) return;
  const current = generation;
  await perform(async () => {
    const selection = fixture
      ? { fixtureId: fixture }
      : { input: JSON.parse(input) };
    const result = await onExecute!({ key, draft, inputs: [selection] });
    if (current === generation) {
      experiment = result;
      metrics = [];
    }
  });
}
async function judge(pairId: string, decision: 'A' | 'B' | 'tie') {
  if (!experiment || !onJudge || busy) return;
  const id = experiment.id;
  const current = generation;
  await perform(async () => {
    const result = await onJudge!(id, pairId, decision);
    if (current === generation) {
      experiment = result.experiment;
      metrics = result.metrics;
    }
  });
}
async function promote(scope: 'app' | 'tenant') {
  if (!experiment || !onPromote || busy || !winning) return;
  const id = experiment.id;
  const current = generation;
  await perform(async () => {
    await onPromote!(id, scope);
    if (current === generation)
      message = `Winning template promoted to ${scope} scope.`;
  });
}
</script>

<section class="smrt-prompt-arena__root" aria-label="Prompt arena" data-smrt-component="PromptArenaPanel">
  <h2>Prompt arena</h2>
  {#if runners.length === 0}<p>No runnable prompts are available.</p>{/if}
  <form onsubmit={execute}>
    <label>Prompt
      <select bind:value={key} onchange={selectRunner} disabled={busy}>
        <option value="">Choose a prompt</option>
        {#each runners as item (item.key)}<option value={item.key}>{item.key}</option>{/each}
      </select>
    </label>
    {#if runner}
      <label>Alternative template<textarea bind:value={draft} required disabled={busy}></textarea></label>
      <label>Input
        <select bind:value={fixture} disabled={busy}>
          {#each runner.fixtures as item (item.id)}<option value={item.id}>{item.label}</option>{/each}
          <option value="">Ad hoc JSON</option>
        </select>
      </label>
      {#if !fixture}<label>Application input (JSON)<textarea bind:value={input} required disabled={busy}></textarea></label>{/if}
      <button type="submit" disabled={busy || !onExecute}>Run comparison</button>
    {/if}
  </form>
  {#if busy}<p role="status">Working…</p>{/if}
  {#if message}<p role="status">{message}</p>{/if}
  {#if experiment}
    {#each experiment.pairs as pair (pair.id)}
      <section aria-label="Output comparison">
        <details><summary>Application input</summary><pre>{JSON.stringify(pair.input, null, 2)}</pre></details>
        <div class="smrt-prompt-arena__outputs">
          {#each pair.outputs as output (output.side)}
            <article>
              <h3>Output {output.side}</h3>
              {#if output.failed}<p>Execution failed. This pair cannot be judged.</p>{:else}<pre>{output.text}</pre>{/if}
              {#if pair.decision}<p>{pair.variants?.find((variant) => variant.side === output.side)?.variant ?? ''}</p>{/if}
            </article>
          {/each}
        </div>
        {#if pair.decision}<p>Judgement: {pair.decision}</p>
        {:else if pair.status === 'complete'}
          <div aria-label="Judge outputs">
            <button type="button" disabled={busy || !onJudge} onclick={() => judge(pair.id, 'A')}>Prefer A</button>
            <button type="button" disabled={busy || !onJudge} onclick={() => judge(pair.id, 'tie')}>Tie</button>
            <button type="button" disabled={busy || !onJudge} onclick={() => judge(pair.id, 'B')}>Prefer B</button>
          </div>
        {/if}
      </section>
    {/each}
  {/if}
  {#if metrics.length}
    <table>
      <caption>Experiment scoreboard</caption>
      <thead><tr><th>Variant</th><th>Wins / judged</th><th>Win rate</th><th>Cost (USD)</th><th>Latency (ms)</th><th>Tokens</th></tr></thead>
      <tbody>{#each metrics as row (row.variant)}<tr>
        <th>{row.variant}</th><td>{row.wins} / {row.judgedPairs}</td>
        <td>{row.winRate === null ? '—' : `${(row.winRate * 100).toFixed(1)}%`}</td>
        <td>{row.cost.toFixed(6)}{row.uncostedCalls ? ` (${row.uncostedCalls} uncosted)` : ''}</td>
        <td>{row.latencyMs}</td><td>{row.tokens}</td>
      </tr>{/each}</tbody>
    </table>
    {#each promotionScopes as scope (scope)}
      <button type="button" disabled={busy || !onPromote || !winning} onclick={() => promote(scope)}>Promote winner to {scope}</button>
    {/each}
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-prompt-arena__root { display: grid; gap: 1rem; }
  .smrt-prompt-arena__root form,
  .smrt-prompt-arena__root label { display: grid; gap: .5rem; }
  .smrt-prompt-arena__root textarea { min-height: 8rem; }
  .smrt-prompt-arena__outputs { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 1rem; }
  .smrt-prompt-arena__root article { padding: 1rem; }
  .smrt-prompt-arena__root pre { white-space: pre-wrap; overflow-wrap: anywhere; }
  .smrt-prompt-arena__root th,
  .smrt-prompt-arena__root td { padding: .5rem; }
}
@layer smrt.theme {
  .smrt-prompt-arena__root th,
  .smrt-prompt-arena__root td { text-align: left; }
  .smrt-prompt-arena__root textarea { font: inherit; }
  .smrt-prompt-arena__root article { border: var(--smrt-hairline); border-radius: .5rem; }
}
</style>
