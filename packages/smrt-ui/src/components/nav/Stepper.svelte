<script lang="ts">
/**
 * Stepper - the steps of a short flow, named, in order.
 *
 * A labelled `<nav>` with an ordered list. The current step carries
 * `aria-current="step"`; steps before it (or listed in `completed`) are marked
 * done with a check. Each step is a real button, so Tab / Enter / Space work,
 * and `onselect` moves between steps (omit it for a read-only indicator).
 */
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';
import type { Step } from './types.js';

const { t } = useI18n();

export interface Props {
  /** The steps, in order. */
  steps: Step[];
  /** `id` of the current step. */
  current: string;
  /** Step ids that are done; defaults to every step before the current one. */
  completed?: string[];
  /** Called with the step's `id` when a step is chosen. */
  onselect?: (id: string) => void;
  /** Announced after the name of a `done` step. Defaults to the localised "done". */
  doneLabel?: string;
  /** Announced after the name of a `skipped` step. Defaults to the localised "skipped". */
  skippedLabel?: string;
  /** Announced after the name of a `failed` step. Defaults to the localised "failed". */
  failedLabel?: string;
  /**
   * `vertical` is a read-only status list (no buttons unless `onselect` is
   * given): each step can carry a `detail` line, a `progress` bar and `failed`.
   */
  orientation?: 'horizontal' | 'vertical';
  /** Accessible name of the navigation (required: say what the steps are). */
  label: string;
}

const {
  steps,
  current,
  completed,
  onselect,
  label,
  doneLabel: providedDoneLabel,
  skippedLabel: providedSkippedLabel,
  failedLabel: providedFailedLabel,
  orientation = 'horizontal',
}: Props = $props();

const doneLabel = $derived(providedDoneLabel ?? t('ui.stepper.done_label'));
const skippedLabel = $derived(
  providedSkippedLabel ?? t('ui.stepper.skipped_label'),
);
const failedLabel = $derived(
  providedFailedLabel ?? t('ui.stepper.failed_label'),
);

const currentIndex = $derived(steps.findIndex((step) => step.id === current));
const isDone = (id: string, index: number) =>
  id !== current &&
  !steps.find((step) => step.id === id)?.skipped &&
  (completed ? completed.includes(id) : index < currentIndex);
</script>

<nav aria-label={label} class="smrt-stepper__root" data-smrt-component="Stepper" data-orientation={orientation}>
  {#if orientation === 'vertical'}
  <ol class="smrt-stepper__list smrt-stepper__list-vertical">
    {#each steps as step, index (step.id)}
      {@const done = isDone(step.id, index) && !step.failed}
      {@const failed = step.failed === true}
      {@const isCurrent = step.id === current}
      <li class="smrt-stepper__item smrt-stepper__item-vertical" data-reached={index <= currentIndex ? 'true' : 'false'}>
        <div
          class="smrt-stepper__step smrt-stepper__step-vertical"
          class:smrt-stepper__current={isCurrent}
          class:smrt-stepper__done={done}
          class:smrt-stepper__failed={failed}
          class:smrt-stepper__busy={isCurrent && !failed && step.progress !== undefined}
          data-smrt-part="step"
          aria-current={isCurrent ? 'step' : undefined}
        >
          <span class="smrt-stepper__mark" aria-hidden="true">{failed ? '!' : done ? '✓' : index + 1}</span>
          <span class="smrt-stepper__body">
            <span class="smrt-stepper__label">{step.label}{#if done}<span class="smrt-stepper__sr">, {doneLabel}</span>{/if}{#if failed}<span class="smrt-stepper__sr">, {failedLabel}</span>{/if}</span>
            {#if step.detail}<span class="smrt-stepper__detail">{step.detail}</span>{/if}
            {#if step.progress !== undefined && isCurrent && !failed}
              {#if step.progress === null}
                <span class="smrt-stepper__bar smrt-stepper__bar-indeterminate" role="progressbar" aria-label={step.label}><span class="smrt-stepper__fill"></span></span>
              {:else}
                <span class="smrt-stepper__bar" role="progressbar" aria-label={step.label} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(Math.min(1, Math.max(0, step.progress)) * 100)}><span class="smrt-stepper__fill" style:inline-size="{Math.round(Math.min(1, Math.max(0, step.progress)) * 100)}%"></span></span>
              {/if}
            {/if}
          </span>
        </div>
      </li>
    {/each}
  </ol>
  {:else}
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
          {#if done}<span class="smrt-stepper__sr">, {doneLabel}</span>{/if}
          {#if skipped}<span class="smrt-stepper__sr">, {skippedLabel}</span>{/if}
        </button>
      </li>
    {/each}
  </ol>
  {/if}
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
  .smrt-stepper__list-vertical {
    flex-direction: column;
    gap: var(--smrt-spacing-3);
  }
  .smrt-stepper__item-vertical::before {
    display: none;
  }
  .smrt-stepper__step-vertical {
    flex-direction: row;
    align-items: flex-start;
    gap: var(--smrt-spacing-3);
    cursor: default;
  }
  .smrt-stepper__mark {
    flex: none;
  }
  .smrt-stepper__body {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
    min-inline-size: 0;
    padding-block-start: 0.25rem;
  }
  .smrt-stepper__bar {
    position: relative;
    display: block;
    block-size: 0.25rem;
    overflow: hidden;
  }
  .smrt-stepper__fill {
    display: block;
    block-size: 100%;
  }
  .smrt-stepper__bar-indeterminate .smrt-stepper__fill {
    inline-size: 40%;
  }
  @keyframes smrt-stepper-sweep {
    from { transform: translateX(-100%); }
    to { transform: translateX(250%); }
  }
  /* Narrow: circles only, plus the current step's name. */
  @container (inline-size < 30rem) {
    .smrt-stepper__root[data-orientation='horizontal'] .smrt-stepper__label:not(:where(.smrt-stepper__current *)) {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-stepper__bar-indeterminate .smrt-stepper__fill {
      inline-size: 100%;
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
    text-align: center;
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
  .smrt-stepper__detail {
    font: var(--smrt-typography-body-small-font);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-stepper__bar {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface-container-highest, var(--smrt-color-outline-variant));
  }
  .smrt-stepper__fill {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary);
    transition: inline-size 300ms;
  }
  .smrt-stepper__failed .smrt-stepper__mark {
    border-color: var(--smrt-color-error);
    background: var(--smrt-color-error);
    color: var(--smrt-color-on-error);
  }
  .smrt-stepper__failed .smrt-stepper__detail {
    color: var(--smrt-color-error);
  }
  .smrt-stepper__step-vertical .smrt-stepper__mark {
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface-variant);
    border-color: var(--smrt-color-outline);
  }
  .smrt-stepper__step-vertical.smrt-stepper__current .smrt-stepper__mark {
    border-color: var(--smrt-color-primary);
    color: var(--smrt-color-primary);
  }
  .smrt-stepper__step-vertical.smrt-stepper__done .smrt-stepper__mark {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
  }
  .smrt-stepper__step-vertical.smrt-stepper__failed .smrt-stepper__mark {
    border-color: var(--smrt-color-error);
    background: var(--smrt-color-error);
    color: var(--smrt-color-on-error);
  }
  .smrt-stepper__busy .smrt-stepper__mark {
    animation: smrt-stepper-pulse 1.4s ease-in-out infinite;
  }
  @keyframes smrt-stepper-pulse {
    50% { box-shadow: 0 0 0 0.25rem color-mix(in srgb, var(--smrt-color-primary) 25%, transparent); }
  }
  .smrt-stepper__bar-indeterminate .smrt-stepper__fill {
    animation: smrt-stepper-sweep 1.4s ease-in-out infinite;
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-stepper__busy .smrt-stepper__mark,
    .smrt-stepper__bar-indeterminate .smrt-stepper__fill {
      animation: none;
    }
    .smrt-stepper__bar-indeterminate .smrt-stepper__fill {
      opacity: 0.5;
    }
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
  .smrt-stepper__step-vertical {
    text-align: start;
  }
}
</style>
