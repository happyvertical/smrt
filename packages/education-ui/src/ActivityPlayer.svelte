<script lang="ts">
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount } from 'svelte';
import ActivityContext from './ActivityContext.svelte';
import ActivityControl from './ActivityControl.svelte';
import type { ActivityPlayerProps } from './activity-ui-types.js';

const resultLabels = {
  correct: 'Correct.',
  incorrect: 'Incorrect.',
  ungraded: 'Saved for review.',
  error: 'The answer could not be confirmed. Try again.',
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
const status = $derived(
  pending
    ? 'Checking…'
    : feedback
      ? [
          mode === 'preview' && feedback.outcome === 'ungraded'
            ? 'Requires review.'
            : mode !== 'review' && feedback.outcome === 'incorrect'
              ? 'Try again.'
              : resultLabels[feedback.outcome],
          feedback.message,
        ]
          .filter(Boolean)
          .join(' ')
      : '',
);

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
        <progress max={progress.total} value={progress.current} aria-label="Lesson progress"></progress>
        <span>{progress.current} of {progress.total}</span>
      </div>
    {/if}
    <h2 id={id + '-prompt'} bind:this={heading} tabindex="-1">{prompt}</h2>
    <ActivityContext {definition} showPassage={definition.component !== 'highlight'}
      renderAsset={visualUnavailable || useActivityFigure ? undefined : renderAsset} />
    <p id={id + '-instructions'}>{definition.instructions}</p>
    {#if visualUnavailable}
      <p>The visual is unavailable. The written instructions and answer are shown here.</p>
    {/if}
    <div role="group" aria-labelledby={id + '-prompt'} aria-describedby={id + '-instructions'}>
      <ActivityControl {definition} {answer} {mode} disabled={pending} {onanswer}
        renderFigure={useActivityFigure ? activityFigure : undefined} />
    </div>
    <div role="status" aria-live="polite" aria-atomic="true" data-smrt-part="status">{status}</div>
    {#if hints.length}
      <section aria-labelledby={id + '-hints'}>
        <h3 id={id + '-hints'}>Hints</h3>
        <ol>{#each hints as hint}<li>{hint}</li>{/each}</ol>
      </section>
    {/if}
    {#if workedSolution}
      <section aria-labelledby={id + '-solution'}>
        <h3 id={id + '-solution'}>Worked solution</h3>
        <p>{workedSolution}</p>
      </section>
    {/if}
    {#if mode !== 'review' && (oncheck || onhint || oncontinue)}
      <div data-smrt-part="actions">
        {#if oncheck}
          <Button density="touch" disabled={pending || answer === null}
            onclick={() => { if (!pending && answer) oncheck?.(answer); }}>Check</Button>
        {/if}
        {#if onhint}
          <Button density="touch" variant="ghost" disabled={pending} onclick={onhint}>Show a hint</Button>
        {/if}
        {#if oncontinue}
          <Button density="touch" variant="secondary" disabled={pending} onclick={oncontinue}>Continue</Button>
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
