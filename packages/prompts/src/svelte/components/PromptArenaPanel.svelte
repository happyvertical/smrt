<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../arena.messages.js';
import type {
  PromptArenaRunnerView,
  PromptArenaRunRequest,
  PromptArenaScoreView,
  PromptArenaView,
} from '../arena-types.js';

const { t } = useI18n();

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

function variantLabel(variant: PromptArenaScoreView['variant'] | undefined) {
  if (variant === 'current') return t(M['prompts.arena.current_variant']);
  if (variant === 'draft') return t(M['prompts.arena.draft_variant']);
  return '';
}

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
      message =
        error instanceof Error
          ? error.message
          : t(M['prompts.arena.request_failed']);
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
      message = t(
        scope === 'app'
          ? M['prompts.arena.promoted_app']
          : M['prompts.arena.promoted_tenant'],
      );
  });
}
</script>

<section class="smrt-prompt-arena__root" aria-label={t(M['prompts.arena.heading'])} data-smrt-component="PromptArenaPanel">
  <h2>{t(M['prompts.arena.heading'])}</h2>
  {#if runners.length === 0}<p>{t(M['prompts.arena.empty'])}</p>{/if}
  <form onsubmit={execute}>
    <label>{t(M['prompts.arena.prompt'])}
      <select bind:value={key} onchange={selectRunner} disabled={busy}>
        <option value="">{t(M['prompts.arena.choose_prompt'])}</option>
        {#each runners as item (item.key)}<option value={item.key}>{item.key}</option>{/each}
      </select>
    </label>
    {#if runner}
      <label>{t(M['prompts.arena.alternative_template'])}<textarea bind:value={draft} required disabled={busy}></textarea></label>
      <label>{t(M['prompts.arena.input'])}
        <select bind:value={fixture} disabled={busy}>
          {#each runner.fixtures as item (item.id)}<option value={item.id}>{item.label}</option>{/each}
          <option value="">{t(M['prompts.arena.ad_hoc_json'])}</option>
        </select>
      </label>
      {#if !fixture}<label>{t(M['prompts.arena.application_input_json'])}<textarea bind:value={input} required disabled={busy}></textarea></label>{/if}
      <button type="submit" disabled={busy || !onExecute}>{t(M['prompts.arena.run'])}</button>
    {/if}
  </form>
  {#if busy}<p role="status">{t(M['prompts.arena.working'])}</p>{/if}
  {#if message}<p role="status">{message}</p>{/if}
  {#if experiment}
    {#each experiment.pairs as pair (pair.id)}
      <section aria-label={t(M['prompts.arena.output_comparison'])}>
        <details><summary>{t(M['prompts.arena.application_input'])}</summary><pre>{JSON.stringify(pair.input, null, 2)}</pre></details>
        <div class="smrt-prompt-arena__outputs">
          {#each pair.outputs as output (output.side)}
            <article>
              <h3>{t(M['prompts.arena.output'], { side: output.side })}</h3>
              {#if output.failed}<p>{t(M['prompts.arena.execution_failed'])}</p>{:else}<pre>{output.text}</pre>{/if}
              {#if pair.decision}<p>{variantLabel(pair.variants?.find((variant) => variant.side === output.side)?.variant)}</p>{/if}
            </article>
          {/each}
        </div>
        {#if pair.decision}<p>{t(M['prompts.arena.judgement'], { decision: pair.decision === 'tie' ? t(M['prompts.arena.tie_result']) : pair.decision })}</p>
        {:else if pair.status === 'complete'}
          <div aria-label={t(M['prompts.arena.judge_outputs'])}>
            <button type="button" disabled={busy || !onJudge} onclick={() => judge(pair.id, 'A')}>{t(M['prompts.arena.prefer'], { side: 'A' })}</button>
            <button type="button" disabled={busy || !onJudge} onclick={() => judge(pair.id, 'tie')}>{t(M['prompts.arena.tie'])}</button>
            <button type="button" disabled={busy || !onJudge} onclick={() => judge(pair.id, 'B')}>{t(M['prompts.arena.prefer'], { side: 'B' })}</button>
          </div>
        {/if}
      </section>
    {/each}
  {/if}
  {#if metrics.length}
    <table>
      <caption>{t(M['prompts.arena.scoreboard'])}</caption>
      <thead><tr><th>{t(M['prompts.arena.variant'])}</th><th>{t(M['prompts.arena.wins_judged'])}</th><th>{t(M['prompts.arena.win_rate'])}</th><th>{t(M['prompts.arena.cost'])}</th><th>{t(M['prompts.arena.latency'])}</th><th>{t(M['prompts.arena.tokens'])}</th></tr></thead>
      <tbody>{#each metrics as row (row.variant)}<tr>
        <th>{variantLabel(row.variant)}</th><td>{row.wins} / {row.judgedPairs}</td>
        <td>{row.winRate === null ? '—' : `${(row.winRate * 100).toFixed(1)}%`}</td>
        <td>{row.cost.toFixed(6)}{row.uncostedCalls ? t(M['prompts.arena.uncosted'], { calls: row.uncostedCalls }) : ''}</td>
        <td>{row.latencyMs}</td><td>{row.tokens}</td>
      </tr>{/each}</tbody>
    </table>
    {#each promotionScopes as scope (scope)}
      <button type="button" disabled={busy || !onPromote || !winning} onclick={() => promote(scope)}>{t(scope === 'app' ? M['prompts.arena.promote_app'] : M['prompts.arena.promote_tenant'])}</button>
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
