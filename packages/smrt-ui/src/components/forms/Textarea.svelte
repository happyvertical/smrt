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
import { tryGetFormGroupContext } from './form-group-context.js';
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
</script>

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
	{...rest} data-smrt-component="Textarea"
></textarea>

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
