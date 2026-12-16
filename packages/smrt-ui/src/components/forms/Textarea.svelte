<script lang="ts">
import type { HTMLTextareaAttributes } from 'svelte/elements';
import {
  emitControlChange,
  highlightControl,
  revealControl,
} from './control-dom.js';
import type { ControlInteractionOptions } from './control-interaction.js';
import { tryGetControlInteractionContext } from './control-interaction-context.js';
import {
  prepareTextControlValue,
  validateNativeTextValue,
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

export interface Props extends Omit<HTMLTextareaAttributes, 'class' | 'value'> {
  /** Target density; omit to inherit the ThemeProvider setting. */
  density?: 'comfortable' | 'touch';
  /** The text content of the textarea. */
  value?: string;
  /** Number of visible text rows. */
  rows?: number;
  /** Additional CSS class names. */
  class?: string;
  /** Registers this control for agent interaction; omit or pass false to exclude. */
  interaction?: ControlInteractionOptions | false;
  /** Opt-in voice dictation (`true` or configuration object). Off by default. */
  dictation?: DictationFieldProp;
}

let {
  id,
  value = $bindable(''),
  placeholder,
  disabled = false,
  readonly = false,
  required = false,
  name,
  rows = 4,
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

// Inherit id / hint+error association / error state from a wrapping FormGroup.
const formGroup = tryGetFormGroupContext();
const controlInteraction = tryGetControlInteractionContext();
let textareaEl = $state<HTMLTextAreaElement | null>(null);
let wrapperEl = $state<HTMLDivElement | null>(null);

const fieldDictation = createFieldDictation({
  getProp: () => dictation,
  getElement: () => textareaEl,
  getFocusRegion: () => wrapperEl,
  getValue: () => value,
  isDisabled: () => Boolean(disabled || readonly),
  onValueSync: (nextValue) => {
    value = nextValue;
  },
});

function handleKeydown(
  event: KeyboardEvent & { currentTarget: EventTarget & HTMLTextAreaElement },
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

function setControlValue(next: unknown) {
  value = String(next ?? '');
  if (textareaEl) emitControlChange(textareaEl);
}

useControlRegistration(() => {
  const element = textareaEl;
  const controlId = resolvedControlId;
  const options = resolvedInteraction;
  if (!element || !controlId || options === false) return false;
  return {
    controlId,
    subject: options.subject,
    metadata: {
      kind: 'textarea',
      label: formGroup?.().label ?? ariaLabel ?? undefined,
      description: options.description ?? formGroup?.().description,
      sensitivity: options.sensitivity ?? 'public',
      readable: options.readable,
      writable: options.writable,
      constraints: {
        required: required === true,
        minLength: element.minLength >= 0 ? element.minLength : undefined,
        maxLength: element.maxLength >= 0 ? element.maxLength : undefined,
      },
    },
    getValue: () => value,
    prepareValue: prepareTextControlValue,
    setValue: setControlValue,
    clear: () => {
      setControlValue('');
      return true;
    },
    focus: () => element.focus(),
    reveal: () => revealControl(element),
    highlight: (durationMs) => highlightControl(element, durationMs),
    validate: () => element.reportValidity(),
    validateValue: (next) => validateNativeTextValue(element, next),
    getState: () => ({
      disabled: element.matches(':disabled'),
      readonly: element.readOnly,
      valid: element.validity.valid,
      validationMessage: element.validationMessage || undefined,
    }),
  };
});

export function focus(): void {
  textareaEl?.focus();
}

export function getElement(): HTMLTextAreaElement | null {
  return textareaEl;
}

export function getDictation(): Dictation | null {
  return fieldDictation.instance;
}
</script>

{#if fieldDictation.enabled && fieldDictation.instance}
  <div
    bind:this={wrapperEl}
    data-density={density}
    class="smrt-textarea__dictation-root {className}"
    data-smrt-component="Textarea"
  >
    <div class="smrt-textarea__dictation-row" data-smrt-part="control">
      <textarea
        bind:this={textareaEl}
        use:longPress={fieldDictation.longPressOptions}
        id={resolvedId}
        bind:value
        {placeholder}
        {disabled}
        {readonly}
        {required}
        {name}
        aria-label={ariaLabel}
        {rows}
        aria-describedby={resolvedDescribedBy}
        aria-invalid={resolvedInvalid}
        data-density={density}
        class="smrt-textarea__root smrt-textarea__dictation-input"
        data-smrt-part="input"
        data-smrt-control={resolvedControlId}
        data-smrt-form={controlInteraction?.formId}
        data-smrt-subject-type={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.type}
        data-smrt-subject-id={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.id}
        onkeydown={handleKeydown}
        {...rest}
      ></textarea>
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
  <textarea
    bind:this={textareaEl}
    id={resolvedId}
    bind:value
    {placeholder}
    {disabled}
    {readonly}
    {required}
    {name}
    aria-label={ariaLabel}
    {rows}
    aria-describedby={resolvedDescribedBy}
    aria-invalid={resolvedInvalid}
    data-density={density} class="smrt-textarea__root {className}"
    data-smrt-control={resolvedControlId}
    data-smrt-form={controlInteraction?.formId}
    data-smrt-subject-type={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.type}
    data-smrt-subject-id={resolvedInteraction === false ? undefined : resolvedInteraction.subject?.id}
    onkeydown={userOnKeydown}
    {...rest} data-smrt-component="Textarea"
  ></textarea>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-textarea__root {
    box-sizing: border-box;
    display: block;
    width: 100%;
    padding: calc(0.5rem * var(--smrt-control-padding-scale)) 0.75rem;
    resize: vertical;
    min-height: 80px;
  }
  .smrt-textarea__root:disabled {
    cursor: not-allowed;
  }
  .smrt-textarea__root {
    min-height: max(80px, var(--smrt-control-target-min));
  }
  .smrt-textarea__root[data-density='touch'] {
    --smrt-control-target-min: var(--smrt-touch-target-min);
  }
  .smrt-textarea__root[data-density='comfortable'] {
    --smrt-control-target-min: 0px;
  }
  .smrt-textarea__dictation-root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
    width: 100%;
  }
  .smrt-textarea__dictation-row {
    display: flex;
    align-items: flex-start;
    gap: var(--smrt-spacing-2);
    width: 100%;
  }
  .smrt-textarea__dictation-input {
    flex: 1 1 auto;
    min-width: 0;
  }
}

@layer smrt.theme {
  .smrt-textarea__root {
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    line-height: var(--smrt-typography-body-medium-line-height, 1.5);
    color: var(--smrt-color-on-surface);
    background-color: var(--smrt-surface-control);
    font-weight: var(--smrt-control-weight);
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-control-radius);
    transition:
			border-color 0.15s ease-in-out,
			box-shadow 0.15s ease-in-out;
  }
  .smrt-textarea__root:focus {
    border-color: var(--smrt-color-primary);
  }
  .smrt-textarea__root:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-textarea__root[data-smrt-highlighted='true'] {
    outline: 3px solid var(--smrt-color-tertiary);
    outline-offset: 3px;
  }
  .smrt-textarea__root:disabled {
    background-color: var(--smrt-color-surface-container-high);
    opacity: var(--smrt-state-disabled);
  }
  .smrt-textarea__root::placeholder {
    color: var(--smrt-color-on-surface-variant);
  }
  /* Phones: 16px text so iOS Safari doesn't zoom the page when the field
  gets focus. */
  @media (max-width: 48rem) {
    .smrt-textarea__root {
      font-size: max(var(--smrt-typography-body-medium-size, 0.875rem), 16px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-textarea__root {
      transition: none;
    }
  }
}

</style>
