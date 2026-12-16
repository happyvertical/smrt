<script lang="ts">
import type { HTMLInputAttributes } from 'svelte/elements';
import {
  emitControlChange,
  highlightControl,
  revealControl,
} from './control-dom.js';
import type {
  ControlInteractionOptions,
  ControlKind,
} from './control-interaction.js';
import { tryGetControlInteractionContext } from './control-interaction-context.js';
import {
  prepareNumberControlValue,
  prepareTextControlValue,
} from './control-value-validation.js';
import DictationButton from './DictationButton.svelte';
import DictationStatus from './DictationStatus.svelte';
import type { Dictation } from './dictation.svelte.js';
import {
  createFieldDictation,
  type DictationFieldProp,
} from './field-dictation.svelte.js';
import { tryGetFormGroupContext } from './form-group-context.js';
import { longPress } from './long-press.js';
import { useControlRegistration } from './use-control-registration.svelte.js';

export interface Props extends Omit<HTMLInputAttributes, 'class' | 'value'> {
  /** Target density; omit to inherit the ThemeProvider setting. */
  density?: 'comfortable' | 'touch';
  /** Input value as string or number (bindable). */
  value?: string | number;
  /** CSS class to apply to the input element. */
  class?: string;
  /** Stable identity and sensitivity metadata for interaction adapters. */
  interaction?: ControlInteractionOptions | false;
  /** Opt-in voice dictation (`true` or configuration object). Off by default. */
  dictation?: DictationFieldProp;
}

let {
  id,
  type = 'text',
  value = $bindable(''),
  placeholder,
  disabled = false,
  readonly = false,
  required = false,
  name,
  class: className = '',
  interaction,
  dictation = false,
  onkeydown: userOnKeydown,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedby,
  'aria-invalid': ariaInvalid,
  density,
  ...rest
}: Props = $props();

// When wrapped in a <FormGroup>, inherit the id (so its <label for> resolves),
// the hint/error association, and the error state — unless set explicitly.
const formGroup = tryGetFormGroupContext();
const controlInteraction = tryGetControlInteractionContext();
let inputEl = $state<HTMLInputElement | null>(null);
let wrapperEl = $state<HTMLDivElement | null>(null);

const DICTATION_COMPATIBLE_INPUT_TYPES = new Set([
  'text',
  'search',
  'url',
  'tel',
]);

const fieldDictation = createFieldDictation({
  getProp: () =>
    DICTATION_COMPATIBLE_INPUT_TYPES.has(type ?? 'text') ? dictation : false,
  getElement: () => inputEl,
  getFocusRegion: () => wrapperEl,
  getValue: () => value,
  isDisabled: () => Boolean(disabled || readonly),
  onValueSync: (nextValue) => {
    value = nextValue;
  },
});

function handleKeydown(
  event: KeyboardEvent & { currentTarget: EventTarget & HTMLInputElement },
) {
  if (fieldDictation.handleEscape(event)) return;
  userOnKeydown?.(event);
}

$effect(() => {
  const wrapper = wrapperEl;
  if (!wrapper || !fieldDictation.enabled) return;
  const onKeydown = (event: KeyboardEvent) => {
    fieldDictation.handleEscape(event);
  };
  wrapper.addEventListener('keydown', onKeydown);
  return () => wrapper.removeEventListener('keydown', onKeydown);
});
const resolvedId = $derived(id ?? formGroup?.().inputId);
const resolvedDescribedBy = $derived(
  ariaDescribedby ?? formGroup?.().describedBy,
);
const resolvedInvalid = $derived(
  ariaInvalid ?? (formGroup?.().invalid ? 'true' : undefined),
);

const resolvedInteraction = $derived.by(() => {
  const inherited = formGroup?.().interaction;
  if (interaction === false || inherited === false) return false;
  return { ...(inherited ?? {}), ...(interaction ?? {}) };
});
const resolvedControlId = $derived(
  resolvedInteraction === false
    ? undefined
    : (resolvedInteraction.id ?? name ?? resolvedId),
);

function kindFromType(): ControlKind {
  switch (type) {
    case 'email':
      return 'email';
    case 'password':
      return 'password';
    case 'number':
      return 'number';
    case 'date':
      return 'date';
    case 'time':
      return 'time';
    case 'datetime-local':
      return 'datetime';
    case 'range':
      return 'slider';
    default:
      return 'text';
  }
}

function setControlValue(next: unknown) {
  value =
    type === 'number' || type === 'range'
      ? next === '' || next === null || next === undefined
        ? ''
        : Number(next)
      : String(next ?? '');
  if (inputEl) emitControlChange(inputEl);
}

function validateControlValue(next: unknown) {
  if (!inputEl) return true;
  if (
    (type === 'number' || type === 'range') &&
    next !== '' &&
    next !== null &&
    next !== undefined &&
    !Number.isFinite(typeof next === 'number' ? next : Number(next))
  ) {
    return { valid: false, message: 'invalid_number' };
  }
  const candidate = inputEl.cloneNode() as HTMLInputElement;
  const proposedValue = String(next ?? '');
  try {
    candidate.value = proposedValue;
  } catch {
    return { valid: false, message: 'invalid_value' };
  }
  // Native inputs sanitize some assignments without making them invalid: an
  // optional invalid date/time becomes empty and a range value can clamp to a
  // bound. A staged proposal must never be marked applicable when the setter
  // would apply a different value than the one reviewed.
  if (candidate.value !== proposedValue) {
    return { valid: false, message: 'invalid_value' };
  }
  return {
    valid: candidate.checkValidity(),
    message: candidate.validationMessage || undefined,
  };
}

useControlRegistration(() => {
  const element = inputEl;
  const controlId = resolvedControlId;
  const options = resolvedInteraction;
  if (!element || !controlId || options === false) return false;

  return {
    controlId,
    subject: options.subject,
    metadata: {
      kind: kindFromType(),
      label: formGroup?.().label ?? ariaLabel ?? undefined,
      description: options.description ?? formGroup?.().description,
      sensitivity:
        options.sensitivity ?? (type === 'password' ? 'secret' : 'public'),
      readable: options.readable,
      writable: options.writable,
      constraints: {
        required: required === true,
        min: element.min || undefined,
        max: element.max || undefined,
        step: element.step || undefined,
        minLength: element.minLength >= 0 ? element.minLength : undefined,
        maxLength: element.maxLength >= 0 ? element.maxLength : undefined,
        pattern: element.pattern || undefined,
      },
    },
    getValue: () => value,
    prepareValue: (next) =>
      type === 'number' || type === 'range'
        ? prepareNumberControlValue(next)
        : prepareTextControlValue(next),
    setValue: setControlValue,
    clear: () => {
      setControlValue('');
      return true;
    },
    focus: () => element.focus(),
    reveal: () => revealControl(element),
    highlight: (durationMs) => highlightControl(element, durationMs),
    validate: () => element.reportValidity(),
    validateValue: validateControlValue,
    getState: () => ({
      disabled: element.matches(':disabled'),
      readonly: element.readOnly,
      valid: element.validity.valid,
      validationMessage: element.validationMessage || undefined,
    }),
  };
});

export function focus(): void {
  inputEl?.focus();
}

export function reveal(): void {
  if (inputEl) revealControl(inputEl);
}

export function highlight(durationMs?: number): void {
  if (inputEl) highlightControl(inputEl, durationMs);
}

export function getElement(): HTMLInputElement | null {
  return inputEl;
}

export function getDictation(): Dictation | null {
  return fieldDictation.instance;
}
</script>

{#if fieldDictation.enabled && fieldDictation.instance}
  <div
    bind:this={wrapperEl}
    data-density={density}
    class="smrt-input__dictation-root {className}"
    data-smrt-component="Input"
  >
    <div class="smrt-input__dictation-row" data-smrt-part="control">
      <input
        bind:this={inputEl}
        use:longPress={fieldDictation.longPressOptions}
        id={resolvedId}
        {type}
        bind:value
        {placeholder}
        {disabled}
        {readonly}
        {required}
        {name}
        aria-label={ariaLabel}
        aria-describedby={resolvedDescribedBy}
        aria-invalid={resolvedInvalid}
        data-density={density}
        class="smrt-input__root smrt-input__dictation-input"
        data-smrt-part="input"
        data-smrt-control={resolvedControlId}
        data-smrt-form={controlInteraction?.formId}
        data-smrt-subject-type={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.type}
        data-smrt-subject-id={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.id}
        onkeydown={handleKeydown}
        {...rest}
      />
      {#if fieldDictation.showButton}
        <DictationButton
          dictation={fieldDictation.instance}
          disabled={Boolean(disabled || readonly)}
          label={fieldDictation.options?.buttonLabel}
          stopLabel={fieldDictation.options?.stopLabel}
          title={fieldDictation.options?.buttonTitle}
        />
      {/if}
    </div>
    {#if fieldDictation.showStatus}
      <DictationStatus dictation={fieldDictation.instance} />
    {/if}
  </div>
{:else}
  <input
    bind:this={inputEl}
    id={resolvedId}
    {type}
    bind:value
    {placeholder}
    {disabled}
    {readonly}
    {required}
    {name}
    aria-label={ariaLabel}
    aria-describedby={resolvedDescribedBy}
    aria-invalid={resolvedInvalid}
    data-density={density} class="smrt-input__root {className}"
    data-smrt-control={resolvedControlId}
    data-smrt-form={controlInteraction?.formId}
    data-smrt-subject-type={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.type}
    data-smrt-subject-id={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.id}
    onkeydown={userOnKeydown}
    {...rest} data-smrt-component="Input"
  />
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-input__root {
    box-sizing: border-box;
    display: block;
    width: 100%;
    padding: calc(var(--smrt-spacing-2) * var(--smrt-control-padding-scale)) 0.75rem;
  }
  .smrt-input__root:disabled {
    cursor: not-allowed;
  }
  @media (pointer: coarse) {
    .smrt-input__root {
      --smrt-input-responsive-min: max(
        var(--smrt-coarse-control-target-min),
        var(--smrt-compact-control-target-min)
      );
    }
  }
  .smrt-input__root[data-density='touch'] {
    --smrt-input-target-min: var(--smrt-touch-target-min);
  }
  .smrt-input__root[data-density='comfortable'] {
    --smrt-input-target-min: 0px;
  }
  .smrt-input__root {
    min-height: max(
      var(--smrt-control-height),
      var(--smrt-input-responsive-min, 0rem),
      var(--smrt-input-target-min, var(--smrt-control-target-min))
    );
  }
  .smrt-input__dictation-root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
    width: 100%;
  }
  .smrt-input__dictation-row {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    width: 100%;
  }
  .smrt-input__dictation-input {
    flex: 1 1 auto;
    min-width: 0;
  }
}
@layer smrt.theme {
  .smrt-input__root {
    font-size: var(--smrt-typography-body-medium-size);
    font-weight: var(--smrt-control-weight);
    line-height: var(--smrt-typography-body-medium-line-height);
    color: var(--smrt-color-on-surface);
    background-color: var(--smrt-surface-control);
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-control-radius);
    transition: border-color var(--smrt-duration-short2) var(--smrt-easing-standard),
			box-shadow var(--smrt-duration-short2) var(--smrt-easing-standard);
  }
  .smrt-input__root:focus {
    border-color: var(--smrt-color-primary);
  }
  .smrt-input__root:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-input__root[data-smrt-highlighted='true'] {
    outline: 3px solid var(--smrt-color-tertiary);
    outline-offset: 3px;
    box-shadow: 0 0 0 6px color-mix(in srgb, var(--smrt-color-tertiary) 20%, transparent);
  }
  .smrt-input__root:disabled {
    background-color: var(--smrt-color-surface-container-high);
    opacity: var(--smrt-state-disabled);
  }
  .smrt-input__root::placeholder {
    color: var(--smrt-color-on-surface-variant);
  }
  @media (max-width: 48rem) {
    .smrt-input__root {
      font-size: max(var(--smrt-typography-body-medium-size), 16px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-input__root {
      transition: none;
    }
  }
}
</style>
