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
  /** Accessible name of the navigation (required: say what the steps are). */
  label: string;
}

const { steps, current, completed, onselect, label }: Props = $props();

const currentIndex = $derived(steps.findIndex((step) => step.id === current));
const isDone = (id: string, index: number) =>
  id !== current && (completed ? completed.includes(id) : index < currentIndex);
</script>

<nav aria-label={label} class="smrt-stepper__root" data-smrt-component="Stepper">
  <ol class="smrt-stepper__list">
    {#each steps as step, index (step.id)}
      {@const done = isDone(step.id, index)}
      <li class="smrt-stepper__item">
        <button
          type="button"
          class="smrt-stepper__step"
          class:smrt-stepper__current={step.id === current}
          class:smrt-stepper__done={done}
          data-smrt-part="step"
          aria-current={step.id === current ? 'step' : undefined}
          disabled={step.disabled}
          onclick={() => onselect?.(step.id)}
        >
          <span class="smrt-stepper__mark" aria-hidden="true">{done ? '✓' : index + 1}</span>
          <span class="smrt-stepper__label">{step.label}</span>
          {#if done}<span class="smrt-stepper__sr">, done</span>{/if}
        </button>
      </li>
    {/each}
  </ol>
</nav>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-stepper__list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-stepper__step {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    min-block-size: var(--smrt-control-target-min, 2rem);
    padding-block: var(--smrt-spacing-1);
    padding-inline: var(--smrt-spacing-3);
    cursor: pointer;
    white-space: nowrap;
  }
  .smrt-stepper__step:disabled {
    cursor: not-allowed;
  }
  .smrt-stepper__mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 1.5rem;
    block-size: 1.5rem;
  }
  .smrt-stepper__sr {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}

@layer smrt.theme {
  .smrt-stepper__step {
    font: var(--smrt-typography-label-large-font);
    color: var(--smrt-color-on-surface-variant);
    background: transparent;
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-full);
  }
  .smrt-stepper__step:hover:not(:disabled) {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-stepper__step:focus-visible {
    outline: medium solid var(--smrt-color-primary);
    outline-offset: 0.125rem;
  }
  .smrt-stepper__mark {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface-container-high);
    color: var(--smrt-color-on-surface);
    font: var(--smrt-typography-label-medium-font);
  }
  .smrt-stepper__current {
    background: var(--smrt-color-secondary-container);
    border-color: transparent;
    color: var(--smrt-color-on-secondary-container);
  }
  .smrt-stepper__current .smrt-stepper__mark {
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
  }
  .smrt-stepper__done .smrt-stepper__mark {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-stepper__step:disabled {
    opacity: 0.38;
  }
  @media (forced-colors: active) {
    .smrt-stepper__current {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }
  }
}
</style>
