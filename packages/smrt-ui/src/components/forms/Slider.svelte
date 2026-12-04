<script lang="ts">
import { useI18n } from '../../i18n/use-i18n.js';
import '../../i18n/strings.foundation.js';

const i18n = useI18n();

import type { HTMLInputAttributes } from 'svelte/elements';
import {
  emitControlChange,
  highlightControl,
  revealControl,
} from './control-dom.js';
import type { ControlInteractionOptions } from './control-interaction.js';
import { tryGetControlInteractionContext } from './control-interaction-context.js';
import {
  prepareNumberControlValue,
  snapSteppedNumber,
  validatesSteppedNumber,
} from './control-value-validation.js';
import { tryGetFormGroupContext } from './form-group-context.js';
import { formatSliderNumber } from './slider-number-display.js';
import { useControlRegistration } from './use-control-registration.svelte.js';
export interface Props
  extends Omit<
    HTMLInputAttributes,
    'type' | 'class' | 'value' | 'min' | 'max' | 'step'
  > {
  /** The current slider value. */
  value?: number;
  /** Minimum allowed value. */
  min?: number;
  /** Maximum allowed value. */
  max?: number;
  /** Increment step for the slider. */
  step?: number;
  /** Header label displayed above the slider. */
  label?: string;
  /** Unit suffix appended to the displayed value. */
  unit?: string;
  /** Shows an editable number input alongside the slider. */
  showInput?: boolean;
  /** Formats the value for display in the output element. */
  formatValue?: (value: number) => string;
  /** Additional CSS class names. */
  class?: string;
  /** Registers this control for agent interaction; omit or pass false to exclude. */
  interaction?: ControlInteractionOptions | false;
}
let {
  value = $bindable(0),
  min = 0,
  max = 100,
  step = 1,
  label,
  unit,
  showInput = true,
  formatValue,
  id,
  name,
  disabled = false,
  class: className = '',
  interaction,
  onchange,
  ...rest
}: Props = $props();
const instanceId = $props.id();
const formGroup = tryGetFormGroupContext();
const interactionContext = tryGetControlInteractionContext();
let rangeEl = $state<HTMLInputElement | null>(null);
const resolvedId = $derived(
  id ?? formGroup?.().inputId ?? `smrt-slider-${instanceId}`,
);
const resolvedInteraction = $derived.by(() => {
  const inherited = formGroup?.().interaction;
  if (interaction === false || inherited === false) return false;
  return { ...(inherited ?? {}), ...(interaction ?? {}) };
});
const controlId = $derived(
  resolvedInteraction === false
    ? undefined
    : (resolvedInteraction.id ?? name ?? resolvedId),
);
const percent = $derived(max === min ? 0 : ((value - min) / (max - min)) * 100);
const readout = $derived(
  formatValue
    ? formatValue(value)
    : `${formatSliderNumber(value, i18n.locale)}${unit ?? ''}`,
);
function clamp(next: number) {
  return snapSteppedNumber(next, min, max, step);
}
function setValue(next: unknown) {
  const parsed = Number(next);
  if (!Number.isFinite(parsed)) return;
  value = clamp(parsed);
  if (rangeEl) emitControlChange(rangeEl);
}
function prepareValue(next: unknown) {
  const prepared = prepareNumberControlValue(next);
  if (prepared === '') return clamp(0);
  return typeof prepared === 'number' &&
    validatesSteppedNumber(prepared, min, max, step)
    ? clamp(prepared)
    : prepared;
}
function handleInput(event: Event & { currentTarget: HTMLInputElement }) {
  value = clamp(Number(event.currentTarget.value));
}
function handleChange(event: Event & { currentTarget: HTMLInputElement }) {
  value = clamp(Number(event.currentTarget.value));
  onchange?.(event);
}
useControlRegistration(() => {
  const element = rangeEl;
  const options = resolvedInteraction;
  if (!element || options === false) return false;
  return {
    controlId,
    subject: options.subject,
    metadata: {
      kind: 'slider',
      label: formGroup?.().label ?? label,
      description: options.description ?? formGroup?.().description,
      sensitivity: options.sensitivity ?? 'public',
      readable: options.readable,
      writable: options.writable,
      constraints: { min, max, step },
      unit,
    },
    getValue: () => value,
    prepareValue,
    setValue,
    clear: () => {
      setValue(min);
      return true;
    },
    focus: () => element.focus(),
    reveal: () => revealControl(element),
    highlight: (durationMs) =>
      highlightControl(element.closest('.slider') ?? element, durationMs),
    validate: () => element.reportValidity(),
    validateValue: (next) => validatesSteppedNumber(next, min, max, step),
    getState: () => ({
      disabled: element.matches(':disabled'),
      valid: element.validity.valid,
      validationMessage: element.validationMessage || undefined,
    }),
  };
});
</script>
<div class="smrt-slider__root {className}" data-smrt-control={controlId} data-smrt-form={interactionContext?.formId}
  data-smrt-subject-type={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.type}
  data-smrt-subject-id={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.id} data-smrt-component="Slider">
  {#if label}<div class="smrt-slider__header" data-smrt-part="header"><label for={resolvedId}>{label}</label><output for={resolvedId}>{readout}</output></div>{/if}
  <div class="smrt-slider__controls" data-smrt-part="control">
    <input bind:this={rangeEl} id={resolvedId} type="range" {name} {min} {max} {step} {disabled} value={value}
      style={`--smrt-slider-percent: ${percent}%`} aria-valuetext={readout} aria-describedby={formGroup?.().describedBy}
      oninput={handleInput} onchange={handleChange} {...rest} />
    {#if showInput}<input class="smrt-slider__number" data-smrt-part="input" type="number" {min} {max} {step} {disabled} value={value}
      aria-label={label ? i18n.t('ui.slider.value_label', {label}) : i18n.t('ui.slider.default_value_label')} onchange={(event) => setValue(event.currentTarget.value)} />{/if}
  </div>
</div>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-slider__root {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-slider__header, .smrt-slider__controls {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-3);
  }
  .smrt-slider__header {
    justify-content: space-between;
  }
  input[type='range'] {
    flex: 1;
    min-width: 8rem;
    cursor: pointer;
  }
  .smrt-slider__number {
    width: 5.5rem;
    padding: var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
  .smrt-slider__root {
    color: var(--smrt-color-on-surface);
  }
  .smrt-slider__header {
    font: var(--smrt-typography-label-large-font);
  }
  output {
    color: var(--smrt-color-primary);
    font-variant-numeric: tabular-nums;
  }
  input[type='range'] {
    accent-color: var(--smrt-color-primary);
  }
  .smrt-slider__number {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  input:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-slider__root[data-smrt-highlighted='true'] {
    outline: 3px solid var(--smrt-color-tertiary);
    outline-offset: 4px;
    border-radius: var(--smrt-radius-small);
  }
}

</style>
