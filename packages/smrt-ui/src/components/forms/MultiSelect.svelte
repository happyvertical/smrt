<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import { tick, untrack } from 'svelte';
import {
  emitControlChange,
  highlightControl,
  revealControl,
} from './control-dom.js';
import type {
  ControlInteractionOptions,
  ControlOption,
} from './control-interaction.js';
import {
  recordControlUserEdit,
  tryGetControlInteractionContext,
} from './control-interaction-context.js';
import {
  normalizeCurrentOptionValues,
  normalizeEnabledOptions,
  prepareEnabledOptionValues,
  validatesEnabledOptions,
} from './control-value-validation.js';
import { useControlRegistration } from './use-control-registration.svelte.js';
export interface Props {
  /** Array of options to select from. */
  options: ControlOption[];
  /** Currently selected option values (bindable). */
  values?: Array<string | number>;
  /** Label for the multi-select control. */
  label: string;
  /** HTML form field name. */
  name?: string;
  /** Placeholder text shown when no items selected. */
  placeholder?: string;
  /** Whether the multi-select is disabled. */
  disabled?: boolean;
  /** Interaction options or false to disable all. */
  interaction?: ControlInteractionOptions | false;
  /** Callback when the selected values change. */
  onvalueschange?: (values: Array<string | number>) => void;
  /** CSS class to apply to the control container. */
  class?: string;
}
let {
  options,
  values = $bindable([]),
  label,
  name,
  placeholder: providedPlaceholder,
  disabled = false,
  interaction,
  onvalueschange,
  class: className = '',
}: Props = $props();

const placeholder = $derived(
  providedPlaceholder ?? t('ui.multi_select.placeholder'),
);

const instanceId = $props.id();
const listId = `smrt-multiselect-${instanceId}`;
const triggerId = `${listId}-trigger`;
const interactionContext = tryGetControlInteractionContext();
let rootEl = $state<HTMLDivElement | null>(null);
let triggerEl = $state<HTMLButtonElement | null>(null);
let optionEls = $state<Array<HTMLButtonElement | null>>([]);
let open = $state(false);
const initialValues = untrack(() => [...values]);
const controlId = $derived(
  interaction === false ? undefined : (interaction?.id ?? name ?? listId),
);
const canonicalValues = $derived(normalizeCurrentOptionValues(options, values));
const selectedLabels = $derived(
  options
    .filter((option) =>
      canonicalValues.some((value) => Object.is(value, option.value)),
    )
    .map((option) => option.label),
);
function toggle(option: ControlOption) {
  if (option.disabled || disabled) return;
  const has = canonicalValues.some((value) => Object.is(value, option.value));
  values = has
    ? canonicalValues.filter((value) => !Object.is(value, option.value))
    : [...canonicalValues, option.value];
  onvalueschange?.(values);
  recordControlUserEdit(
    interactionContext,
    controlId,
    interaction === false ? undefined : interaction?.subject,
  );
  if (rootEl) emitControlChange(rootEl);
}
function setValues(next: unknown) {
  const normalized = normalizeEnabledOptions(options, next);
  if (!normalized) return;
  values = normalized;
  onvalueschange?.(values);
}
async function openOptions(focusFirst = false) {
  if (disabled) return;
  open = true;
  if (focusFirst) {
    await tick();
    optionEls.find((element) => element && !element.disabled)?.focus();
  }
}
function closeOptions(refocus = false) {
  open = false;
  if (refocus) triggerEl?.focus();
}
function handleTriggerKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    openOptions(true);
  } else if (event.key === 'Escape') {
    closeOptions();
  }
}
function handleOptionsKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeOptions(true);
    return;
  }
  if (event.key === 'Tab') {
    closeOptions();
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const enabled = optionEls.filter(
    (element): element is HTMLButtonElement => !!element && !element.disabled,
  );
  if (enabled.length === 0) return;
  const current = enabled.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? enabled.length - 1
        : (current + (event.key === 'ArrowUp' ? -1 : 1) + enabled.length) %
          enabled.length;
  enabled[next]?.focus();
}
$effect(() => {
  const form = triggerEl?.form;
  if (!form) return;
  let disposed = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const reset = (event: Event) => {
    const valuesAtDispatch = values;
    const snapshot = [...values];
    // Native dispatch can checkpoint microtasks between reset listeners.
    // Wait for the next task so later cancellation and edits win.
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (
        disposed ||
        event.defaultPrevented ||
        values !== valuesAtDispatch ||
        values.length !== snapshot.length ||
        values.some((value, index) => !Object.is(value, snapshot[index]))
      )
        return;
      values = [...initialValues];
      closeOptions();
      recordControlUserEdit(
        interactionContext,
        controlId,
        interaction === false ? undefined : interaction?.subject,
      );
      onvalueschange?.(values);
    });
    timers.add(timer);
  };
  form.addEventListener('reset', reset);
  return () => {
    disposed = true;
    form.removeEventListener('reset', reset);
    for (const timer of timers) clearTimeout(timer);
  };
});
$effect(() => {
  if (!open) return;
  const dismiss = (event: PointerEvent) => {
    if (rootEl && !rootEl.contains(event.target as Node)) closeOptions();
  };
  document.addEventListener('pointerdown', dismiss, true);
  return () => document.removeEventListener('pointerdown', dismiss, true);
});
useControlRegistration(() => {
  const root = rootEl;
  const trigger = triggerEl;
  if (!root || !trigger || interaction === false) return false;
  return {
    controlId,
    subject: interaction?.subject,
    metadata: {
      kind: 'multi-select',
      label,
      description: interaction?.description,
      sensitivity: interaction?.sensitivity ?? 'public',
      readable: interaction?.readable,
      writable: interaction?.writable,
      options,
    },
    getValue: () => [...canonicalValues],
    prepareValue: (next) => prepareEnabledOptionValues(options, next),
    setValue: setValues,
    clear: () => {
      setValues([]);
      return true;
    },
    focus: () => trigger.focus(),
    reveal: () => revealControl(root),
    highlight: (durationMs) => highlightControl(root, durationMs),
    validateValue: (next) => validatesEnabledOptions(options, next),
    getState: () => ({ disabled: trigger.matches(':disabled') }),
  };
});
</script>
<div bind:this={rootEl} class="smrt-multi-select__root {className}" data-smrt-control={controlId} data-smrt-form={interactionContext?.formId}
  data-smrt-subject-type={interaction === false ? undefined : interaction?.subject?.type}
  data-smrt-subject-id={interaction === false ? undefined : interaction?.subject?.id} data-smrt-component="MultiSelect">
  {#if name}{#each canonicalValues as value}<input type="hidden" {name} value={String(value)} disabled={disabled || options.some((option) => Object.is(option.value, value) && option.disabled)} />{/each}{/if}
  <span class="smrt-multi-select__label" data-smrt-part="label" id={`${listId}-label`}>{label}</span><button bind:this={triggerEl} id={triggerId} type="button" class="smrt-multi-select__trigger" data-smrt-part="trigger" {disabled} aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-labelledby={`${listId}-label ${triggerId}`} onclick={() => open ? closeOptions() : openOptions()} onkeydown={handleTriggerKeydown}>{selectedLabels.length ? selectedLabels.join(', ') : placeholder}</button>
  {#if open}<div id={listId} class="smrt-multi-select__options" data-smrt-part="panel" role="listbox" tabindex="-1" aria-multiselectable="true" aria-labelledby={`${listId}-label`} onkeydown={handleOptionsKeydown}>{#each options as option, index (option.value)}<button bind:this={optionEls[index]} type="button" role="option" tabindex="-1" aria-selected={canonicalValues.some((value) => Object.is(value, option.value))} disabled={option.disabled} onclick={() => toggle(option)}><span aria-hidden="true">{canonicalValues.some((value) => Object.is(value, option.value)) ? '✓' : ''}</span>{option.label}</button>{/each}</div>{/if}
</div>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-multi-select__root {
    position: relative;
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-multi-select__trigger {
    width: 100%;
    min-height: 2.5rem;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-multi-select__options {
    position: absolute;
    z-index: var(--smrt-z-index-dropdown);
    top: 100%;
    left: 0;
    right: 0;
    display: grid;
    padding: var(--smrt-spacing-1);
  }
  .smrt-multi-select__options button {
    display: grid;
    grid-template-columns: 1.25rem 1fr;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
  .smrt-multi-select__root {
    color: var(--smrt-color-on-surface);
  }
  .smrt-multi-select__label {
    font: var(--smrt-typography-label-large-font);
  }
  .smrt-multi-select__trigger {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
    color: inherit;
    text-align: left;
  }
  .smrt-multi-select__options {
    border: var(--smrt-hairline);
    background: var(--smrt-color-surface-container);
    box-shadow: var(--smrt-elevation-2);
  }
  .smrt-multi-select__options button {
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
  }
  .smrt-multi-select__options button[aria-selected='true'] {
    background: var(--smrt-color-secondary-container);
  }
  :global(.smrt-multi-select__root[data-smrt-highlighted='true']) {
    outline: 3px solid var(--smrt-color-tertiary);
    outline-offset: 4px;
  }
}

</style>
