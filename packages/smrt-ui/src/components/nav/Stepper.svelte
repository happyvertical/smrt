<script lang="ts">
/**
 * Stepper - the steps of a short flow, named, in order.
 *
 * A labelled `<nav>` with an ordered list. The current step carries
 * `aria-current="step"`; steps before it (or listed in `completed`) are marked
 * done with a check. Each step is a real button, so Tab / Enter / Space work,
 * and `onselect` moves between steps (omit it for a read-only indicator).
 */
import type { Step } from './types.js';

export interface Props {
  /** The steps, in order. */
  steps: Step[];
  /** `id` of the current step. */
  current: string;
  /** Step ids that are done; defaults to every step before the current one. */
  completed?: string[];
  /** Called with the step's `id` when a step is chosen. */
  onselect?: (id: string) => void;
  /** Announced after the name of a `skipped` step (say it in the page's language). */
  skippedLabel?: string;
  /** Accessible name of the navigation (required: say what the steps are). */
  label: string;
}

const {
  steps,
  current,
  completed,
  onselect,
  label,
  skippedLabel = 'skipped',
}: Props = $props();

const currentIndex = $derived(steps.findIndex((step) => step.id === current));
const isDone = (id: string, index: number) =>
  id !== current &&
  !steps.find((step) => step.id === id)?.skipped &&
  (completed ? completed.includes(id) : index < currentIndex);
</script>

<nav aria-label={label} class="smrt-stepper__root" data-smrt-component="Stepper">
  <ol class="smrt-stepper__list">
    {#each steps as step, index (step.id)}
      {@const done = isDone(step.id, index)}
      {@const skipped = step.id !== current && step.skipped === true}
      <li class="smrt-stepper__item" data-reached={index <= currentIndex ? 'true' : 'false'}>
        <button
          type="button"
          class="smrt-stepper__step"
          class:smrt-stepper__current={step.id === current}
          class:smrt-stepper__done={done}
          class:smrt-stepper__skipped={skipped}
          data-smrt-part="step"
          aria-current={step.id === current ? 'step' : undefined}
          disabled={step.disabled}
          onclick={() => onselect?.(step.id)}
        >
          <span class="smrt-stepper__mark" aria-hidden="true">{done ? '✓' : skipped ? '–' : index + 1}</span>
          <span class="smrt-stepper__label">{step.label}</span>
          {#if done}<span class="smrt-stepper__sr">, done</span>{/if}
          {#if skipped}<span class="smrt-stepper__sr">, {skippedLabel}</span>{/if}
        </button>
      </li>
    {/each}
  </ol>
</nav>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-stepper__root {
    container-type: inline-size;
  }
  .smrt-stepper__list {
    display: flex;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-stepper__item {
    position: relative;
    flex: 1 1 0;
    min-inline-size: 0;
  }
  /* The connector runs from the previous circle's centre to this one's. */
  .smrt-stepper__item + .smrt-stepper__item::before {
    content: '';
    position: absolute;
    z-index: 0;
    inset-block-start: 1rem;
    inset-inline-start: -50%;
    inline-size: 100%;
    block-size: 0.125rem;
    transform: translateY(-50%);
  }
  .smrt-stepper__step {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--smrt-spacing-2);
    inline-size: 100%;
    padding: 0;
    cursor: pointer;
    text-align: center;
  }
  .smrt-stepper__step:disabled {
    cursor: not-allowed;
  }
  .smrt-stepper__mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 2rem;
    block-size: 2rem;
    box-sizing: border-box;
  }
  .smrt-stepper__label {
    padding-inline: var(--smrt-spacing-1);
  }
  .smrt-stepper__sr {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  /* Narrow: circles only, plus the current step's name. */
  @container (inline-size < 30rem) {
    .smrt-stepper__label:not(:where(.smrt-stepper__current *)) {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
}

@layer smrt.theme {
  .smrt-stepper__item + .smrt-stepper__item::before {
    background: var(--smrt-color-outline-variant);
  }
  .smrt-stepper__item + .smrt-stepper__item[data-reached='true']::before {
    background: var(--smrt-color-primary);
  }
  .smrt-stepper__step {
    font: var(--smrt-typography-label-large-font);
    color: var(--smrt-color-on-surface-variant);
    background: transparent;
    border: 0;
  }
  .smrt-stepper__mark {
    border: 0.125rem solid var(--smrt-color-outline);
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-large-font);
    transition: background-color 150ms, border-color 150ms;
  }
  .smrt-stepper__current,
  .smrt-stepper__done {
    color: var(--smrt-color-on-surface);
  }
  .smrt-stepper__current .smrt-stepper__label {
    font-weight: var(--smrt-typography-weight-bold, 700);
  }
  .smrt-stepper__current .smrt-stepper__mark,
  .smrt-stepper__done .smrt-stepper__mark {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
  }
  .smrt-stepper__skipped .smrt-stepper__mark {
    border-style: dashed;
    border-color: var(--smrt-color-outline);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-stepper__step:hover:not(:disabled) .smrt-stepper__mark {
    border-color: var(--smrt-color-primary);
  }
  .smrt-stepper__step:hover:not(:disabled) .smrt-stepper__label {
    text-decoration: underline;
  }
  .smrt-stepper__step:focus-visible {
    outline: none;
  }
  .smrt-stepper__step:focus-visible .smrt-stepper__mark {
    outline: medium solid var(--smrt-color-primary);
    outline-offset: 0.1875rem;
  }
  .smrt-stepper__step:disabled {
    opacity: 0.38;
  }
  @media (forced-colors: active) {
    .smrt-stepper__current .smrt-stepper__mark,
    .smrt-stepper__done .smrt-stepper__mark {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }
    .smrt-stepper__item + .smrt-stepper__item::before {
      background: CanvasText;
    }
  }
}
</style>
