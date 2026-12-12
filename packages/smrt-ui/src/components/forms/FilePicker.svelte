<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();
const { t } = i18n;

import type { HTMLInputAttributes } from 'svelte/elements';
import { highlightControl, revealControl } from './control-dom.js';
import type { ControlInteractionOptions } from './control-interaction.js';
import { tryGetControlInteractionContext } from './control-interaction-context.js';
import { useControlRegistration } from './use-control-registration.svelte.js';
export interface Props
  extends Omit<HTMLInputAttributes, 'type' | 'class' | 'value' | 'files'> {
  /** Selected files array (bindable). */
  files?: File[];
  /** Label text for the file input button. */
  label?: string;
  /** Description text shown in the drop area. */
  description?: string;
  /** Description text shown over the drop area during a drag. */
  dragDescription?: string;
  /** Whether to enable drag-and-drop file handling. */
  dropzone?: boolean;
  /** Emit files without retaining them so the same file can be selected again. */
  resetOnSelect?: boolean;
  /** CSS class to apply to the file picker. */
  class?: string;
  /** Interaction options or false to disable all. */
  interaction?: ControlInteractionOptions | false;
  /** Callback when files are selected or changed. */
  onchangefiles?: (files: File[]) => void;
}
let {
  files = $bindable([]),
  label: providedLabel,
  description: providedDescription,
  dragDescription,
  dropzone = false,
  resetOnSelect = false,
  id,
  name,
  accept,
  multiple = false,
  disabled = false,
  required = false,
  class: className = '',
  interaction,
  onchange,
  onchangefiles,
  ...rest
}: Props = $props();

const label = $derived(providedLabel ?? t('ui.file_picker.label'));
const description = $derived(
  providedDescription ?? t('ui.file_picker.description'),
);

const instanceId = $props.id();
const interactionContext = tryGetControlInteractionContext();
let inputEl = $state<HTMLInputElement | null>(null);
let rootEl = $state<HTMLLabelElement | null>(null);
const resolvedId = $derived(id ?? `smrt-file-${instanceId}`);
const controlId = $derived(
  interaction === false ? undefined : (interaction?.id ?? name ?? resolvedId),
);
let dragging = $state(false);
function setFiles(next: FileList | File[], syncInput = true) {
  const selected = Array.from(next).slice(0, multiple ? undefined : 1);
  if (!resetOnSelect) {
    files = selected;
    if (syncInput && inputEl && typeof DataTransfer !== 'undefined') {
      const transfer = new DataTransfer();
      for (const file of selected) transfer.items.add(file);
      inputEl.files = transfer.files;
    }
  }
  onchangefiles?.(resetOnSelect ? selected : files);
}
function handleChange(event: Event & { currentTarget: HTMLInputElement }) {
  if (disabled) return;
  setFiles(event.currentTarget.files ?? [], false);
  onchange?.(event);
  if (resetOnSelect) event.currentTarget.value = '';
}
function handleDragOver(event: DragEvent) {
  event.preventDefault();
  dragging = !disabled;
}
function handleDrop(event: DragEvent) {
  event.preventDefault();
  dragging = false;
  if (!disabled && event.dataTransfer?.files)
    setFiles(event.dataTransfer.files);
}
export function open(): void {
  if (!disabled) inputEl?.click();
}
export function clear(): void {
  files = [];
  if (inputEl) inputEl.value = '';
  onchangefiles?.([]);
}
export function getElement(): HTMLInputElement | null {
  return inputEl;
}
useControlRegistration(() => {
  const input = inputEl;
  const root = rootEl;
  if (!input || !root || interaction === false) return false;
  return {
    controlId,
    subject: interaction?.subject,
    metadata: {
      kind: 'file',
      label,
      description: interaction?.description ?? description,
      sensitivity: interaction?.sensitivity ?? 'sensitive',
      readable: false,
      writable: false,
      constraints: { required: required === true },
      capabilities: ['focus', 'reveal', 'highlight', 'explain', 'validate'],
    },
    focus: () => input.focus(),
    reveal: () => revealControl(root),
    highlight: (durationMs) => highlightControl(root, durationMs),
    validate: () => input.reportValidity(),
    getState: () => ({
      disabled: input.matches(':disabled'),
      valid: input.validity.valid,
      validationMessage: input.validationMessage || undefined,
    }),
  };
});
</script>
<label bind:this={rootEl} for={resolvedId} class="smrt-file-picker__root {className}" class:smrt-file-picker__dropzone={dropzone} class:smrt-file-picker__dragging={dragging && !disabled} class:smrt-file-picker__disabled={disabled}
  data-smrt-control={controlId} data-smrt-form={interactionContext?.formId}
  data-smrt-subject-type={interaction === false ? undefined : interaction?.subject?.type}
  data-smrt-subject-id={interaction === false ? undefined : interaction?.subject?.id}
  ondragenter={handleDragOver} ondragover={handleDragOver}
  ondragleave={() => dragging = false} ondrop={handleDrop} data-smrt-component="FilePicker">
  <input bind:this={inputEl} id={resolvedId} type="file" {name} {accept} {multiple} {disabled} {required} onchange={handleChange} {...rest} />
  <span class="smrt-file-picker__label" data-smrt-part="label">{label}</span>
  <span class="smrt-file-picker__description" data-smrt-part="description">
    {#if dragging && !disabled && dragDescription}
      {dragDescription}
    {:else if !resetOnSelect && files.length}
      {t(new Intl.PluralRules(i18n.locale).select(files.length) === 'one' ? 'ui.file_picker.selected_one' : 'ui.file_picker.selected_other', {count:new Intl.NumberFormat(i18n.locale).format(files.length)})}
    {:else}
      {description}
    {/if}
  </span>
</label>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-file-picker__root {
    display: inline-flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
    cursor: pointer;
  }
  .smrt-file-picker__root.smrt-file-picker__dropzone {
    box-sizing: border-box;
    width: 100%;
    min-height: 8rem;
    align-items: center;
    justify-content: center;
  }
  .smrt-file-picker__root.smrt-file-picker__disabled {
    cursor: not-allowed;
  }
  input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
  }
}

@layer smrt.theme {
  .smrt-file-picker__root {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  .smrt-file-picker__root.smrt-file-picker__dropzone {
    border-style: dashed;
    text-align: center;
  }
  .smrt-file-picker__root.smrt-file-picker__dragging {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-file-picker__root.smrt-file-picker__disabled {
    opacity: .5;
  }
  input:focus-visible ~ .smrt-file-picker__label {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-file-picker__label {
    font: var(--smrt-typography-label-large-font);
  }
  .smrt-file-picker__description {
    font: var(--smrt-typography-body-small-font);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-file-picker__dragging .smrt-file-picker__description {
    color: inherit;
  }
  .smrt-file-picker__root[data-smrt-highlighted='true'] {
    outline: 3px solid var(--smrt-color-tertiary);
    outline-offset: 4px;
  }
}

</style>
