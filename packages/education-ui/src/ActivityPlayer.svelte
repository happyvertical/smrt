<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import './i18n/view-messages.js';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount } from 'svelte';
import ActivityContext from './ActivityContext.svelte';
import ActivityControl from './ActivityControl.svelte';
import type { ActivityPlayerProps } from './activity-ui-types.js';

const { t } = useI18n();
const resultKeys = {
  correct: 'education-ui.player.correct',
  incorrect: 'education-ui.player.incorrect',
  ungraded: 'education-ui.player.saved_for_review',
  error: 'education-ui.player.check_unconfirmed',
} as const;

let {
  definition,
  prompt,
  answer,
  activityKey,
  mode = 'learner',
  pending = false,
  feedback,
  hints = [],
  workedSolution,
  progress,
  quiet = false,
  reducedMotion = false,
  visualUnavailable = false,
  focusPrompt = true,
  onanswer,
  oncheck,
  oncontinue,
  onhint,
  renderAsset,
  renderEffect,
}: ActivityPlayerProps = $props();

const id = $props.id();
let heading = $state<HTMLHeadingElement>();
let systemReducedMotion = $state(true);
const activeQuestion = $derived(activityKey ?? prompt);
const effectKey = $derived(JSON.stringify(definition.theme ?? null));
const figure = $derived(definition.context?.figure);
const useActivityFigure = $derived(
  !visualUnavailable &&
    figure &&
    renderAsset &&
    (definition.component === 'map-point' ||
      definition.component === 'map-regions' ||
      definition.component === 'shape-placement' ||
      definition.component === 'diagram-labels'),
);
const status = $derived.by(() => {
  if (pending) return t('education-ui.player.checking');
  if (!feedback) return '';
  const result =
    mode === 'preview' && feedback.outcome === 'ungraded'
      ? t('education-ui.player.requires_review')
      : mode !== 'review' && feedback.outcome === 'incorrect'
        ? t('education-ui.player.try_again')
        : t(resultKeys[feedback.outcome]);
  return feedback.message
    ? t('education-ui.player.feedback_with_detail', {
        status: result,
        message: feedback.message,
      })
    : result;
});

$effect(() => {
  if (mode === 'learner' && focusPrompt) heading?.focus();
});

onMount(() => {
  if (typeof window.matchMedia !== 'function') return;
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  const update = () => {
    systemReducedMotion = media.matches;
  };
  update();
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
});
</script>

{#snippet activityFigure()}
  {#if figure && renderAsset}{@render renderAsset(figure)}{/if}
{/snippet}

{#key activeQuestion}
  <section data-smrt-component="ActivityPlayer" data-theme-id={definition.theme?.id}
    data-theme-revision={definition.theme?.revision} aria-labelledby={id + '-prompt'}>
    {#if progress}
      <div data-smrt-part="progress">
        <progress max={progress.total} value={progress.current} aria-label={t('education-ui.player.progress_label')}></progress>
        <span>{t('education-ui.player.progress_count', { current: progress.current, total: progress.total })}</span>
      </div>
    {/if}
    <h2 id={id + '-prompt'} bind:this={heading} tabindex="-1">{prompt}</h2>
    <ActivityContext {definition} showPassage={definition.component !== 'highlight'}
      renderAsset={visualUnavailable || useActivityFigure ? undefined : renderAsset} />
    <p id={id + '-instructions'}>{definition.instructions}</p>
    {#if visualUnavailable}
      <p>{t('education-ui.player.visual_unavailable')}</p>
    {/if}
    <div role="group" aria-labelledby={id + '-prompt'} aria-describedby={id + '-instructions'}>
      <ActivityControl {definition} {answer} {mode} disabled={pending} {onanswer}
        renderFigure={useActivityFigure ? activityFigure : undefined} />
    </div>
    <div role="status" aria-live="polite" aria-atomic="true" data-smrt-part="status">{status}</div>
    {#if hints.length}
      <section aria-labelledby={id + '-hints'}>
        <h3 id={id + '-hints'}>{t('education-ui.player.hints')}</h3>
        <ol>{#each hints as hint}<li>{hint}</li>{/each}</ol>
      </section>
    {/if}
    {#if workedSolution}
      <section aria-labelledby={id + '-solution'}>
        <h3 id={id + '-solution'}>{t('education-ui.player.worked_solution')}</h3>
        <p>{workedSolution}</p>
      </section>
    {/if}
    {#if mode !== 'review' && (oncheck || onhint || oncontinue)}
      <div data-smrt-part="actions">
        {#if oncheck}
          <Button density="touch" disabled={pending || answer === null}
            onclick={() => { if (!pending && answer) oncheck?.(answer); }}>{t('education-ui.player.check')}</Button>
        {/if}
        {#if onhint}
          <Button density="touch" variant="ghost" disabled={pending} onclick={onhint}>{t('education-ui.player.show_hint')}</Button>
        {/if}
        {#if oncontinue}
          <Button density="touch" variant="secondary" disabled={pending} onclick={oncontinue}>{t('education-ui.player.continue')}</Button>
        {/if}
      </div>
    {/if}
    {#if renderEffect && mode !== 'review' && !quiet && !reducedMotion && !systemReducedMotion}
      {#key effectKey}
        <div aria-hidden="true" inert data-smrt-part="effect">
          {@render renderEffect({ answer, feedback, progress })}
        </div>
      {/key}
    {/if}
  </section>
{/key}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  [data-smrt-component="ActivityPlayer"] {
    display: grid;
    gap: var(--smrt-spacing-3);
  }

  h2, h3, p, ol {
    margin-block: 0;
  }

  [data-smrt-component="ActivityPlayer"] p {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  [data-smrt-part="actions"], [data-smrt-part="progress"] {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2);
  }

  [data-smrt-part="status"]:empty {
    margin-block: calc(-1 * var(--smrt-spacing-3));
  }
}
@layer smrt.theme {
  progress {
    accent-color: var(--smrt-color-primary);
  }
}
</style>
