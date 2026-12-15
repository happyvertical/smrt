<script lang="ts">
import { foundationMessages as F } from '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();

import { tick, untrack } from 'svelte';
import Icon from '../display/Icon.svelte';
import {
  emitControlChange,
  highlightControl,
  revealControl,
} from './control-dom.js';
import type { ControlInteractionOptions } from './control-interaction.js';
import {
  recordControlUserEdit,
  tryGetControlInteractionContext,
} from './control-interaction-context.js';
import {
  prepareEnabledOptionValue,
  validatesEnabledOption,
} from './control-value-validation.js';
import type { SegmentedControlOption } from './types.js';
import { useControlRegistration } from './use-control-registration.svelte.js';
export interface Props {
  /** Target density; omit to inherit the ThemeProvider setting. */
  density?: 'comfortable' | 'touch';
  /** The available segments and their values. */
  options: SegmentedControlOption[];
  /** The currently selected option value. */
  value?: string | number;
  /** Control label for interaction metadata and the accessible name when `labelledBy` is unset. */
  label: string;
  /** Id of the visible element that names this radio group via `aria-labelledby`. */
  labelledBy?: string;
  /** Form field identifier. */
  name?: string;
  /** Requires an enabled option to be selected before native form submission. */
  required?: boolean;
  /** Blocks interaction and submission of this control. */
  disabled?: boolean;
  /**
   * Show only each option's icon (`icon` or `iconPath`). The label stays as
   * the accessible name and as a tooltip on hover and keyboard focus.
   */
  iconOnly?: boolean;
  /** Position of the option tooltips in icon-only mode. Defaults to above. */
  tooltipPlacement?: 'above' | 'below';
  /** Makes the control stretch to full container width. */
  fullWidth?: boolean;
  /** Registers this control for agent interaction; omit or pass false to exclude. */
  interaction?: ControlInteractionOptions | false;
  /** Fired when the selected segment changes. */
  onvaluechange?: (value: string | number) => void;
  /** Additional CSS class names. */
  class?: string;
}
let {
  options,
  value = $bindable(),
  label,
  labelledBy,
  name,
  required = false,
  disabled = false,
  fullWidth = false,
  iconOnly = false,
  tooltipPlacement = 'above',
  interaction,
  onvaluechange,
  class: className = '',
  density,
}: Props = $props();
const instanceId = $props.id();
const initialValue = untrack(() => value);
const selectedOption = $derived(
  options.find((option) => option.value === value && !option.disabled),
);
const firstEnabledOption = $derived(options.find((option) => !option.disabled));
const validationOption = $derived(selectedOption ?? firstEnabledOption);
// Required nameless radio groups need explicit validity in browsers, while
// remaining unnamed so native FormData never receives a generated field.
$effect(() => {
  rootEl
    ?.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    .forEach((input) => {
      input.setCustomValidity(
        !name &&
          required &&
          !selectedOption &&
          options[Number(input.dataset.optionIndex)] === validationOption
          ? i18n.t(F['ui.segmented_control.select_option'])
          : '',
      );
    });
});
function initializeRadio(
  node: HTMLInputElement,
  option: SegmentedControlOption,
) {
  node.defaultChecked = initialValue === option.value && !option.disabled;
}
function handleKeydown(event: KeyboardEvent) {
  if (
    !(event.target instanceof HTMLInputElement) ||
    event.target.matches(':disabled')
  )
    return;
  const radios = Array.from(
    rootEl?.querySelectorAll<HTMLInputElement>(
      'input[type="radio"]:not(:disabled)',
    ) ?? [],
  );
  const index = radios.indexOf(event.target);
  let next: number;
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowDown':
      next = (index + 1) % radios.length;
      break;
    case 'ArrowLeft':
    case 'ArrowUp':
      next = (index - 1 + radios.length) % radios.length;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = radios.length - 1;
      break;
    default:
      return;
  }
  const radio = radios[next];
  if (!radio) return;
  event.preventDefault();
  radio.focus();
  setValue(options[Number(radio.dataset.optionIndex)].value, true);
}
$effect(() => {
  const root = rootEl;
  if (!root) return;
  let form: HTMLFormElement | null = null;
  let disposed = false;
  const reset = (event: Event) => {
    const valueAtDispatch = value;
    // Native event dispatch may checkpoint microtasks between listeners; wait
    // for the next task so a later form listener can still cancel the reset.
    setTimeout(async () => {
      if (
        event.defaultPrevented ||
        !rootEl?.isConnected ||
        !Object.is(value, valueAtDispatch)
      )
        return;
      const resetOption = options.find(
        (option) => option.value === initialValue && !option.disabled,
      );
      value = resetOption?.value;
      recordControlUserEdit(
        interactionContext,
        controlId,
        interaction === false ? undefined : interaction?.subject,
      );
      await tick();
      // A canceled reset never reaches this reconciliation; unchanged bound values
      // still need checked properties restored after the browser's native reset.
      rootEl
        ?.querySelectorAll<HTMLInputElement>('input[type="radio"]')
        .forEach((input) => {
          input.checked =
            options[Number(input.dataset.optionIndex)]?.value === value &&
            !input.disabled;
        });
    });
  };
  // Parent form ancestry is complete after the mount flush, including in SSR hydration.
  tick().then(() => {
    if (disposed) return;
    form = root.closest('form');
    form?.addEventListener('reset', reset);
  });
  return () => {
    disposed = true;
    form?.removeEventListener('reset', reset);
  };
});
const interactionContext = tryGetControlInteractionContext();
let rootEl = $state<HTMLDivElement | null>(null);
const controlId = $derived(
  interaction === false
    ? undefined
    : (interaction?.id ?? name ?? `segment-${instanceId}`),
);
function setValue(next: unknown, userEdit = false, emitChange = true) {
  const option = options.find((item) => String(item.value) === String(next));
  if (!option || option.disabled) return;
  const changed = !Object.is(value, option.value);
  value = option.value;
  onvaluechange?.(option.value);
  if (userEdit && changed) {
    recordControlUserEdit(
      interactionContext,
      controlId,
      interaction === false ? undefined : interaction?.subject,
    );
    if (rootEl && emitChange) emitControlChange(rootEl);
  }
}
useControlRegistration(() => {
  const root = rootEl;
  if (!root || interaction === false) return false;
  return {
    controlId,
    subject: interaction?.subject,
    metadata: {
      kind: 'segmented-control',
      label,
      description: interaction?.description,
      sensitivity: interaction?.sensitivity ?? 'public',
      readable: interaction?.readable,
      writable: interaction?.writable,
      options,
      constraints: { required },
    },
    getValue: () => value,
    prepareValue: (next) => prepareEnabledOptionValue(options, next),
    setValue,
    clear: () => {
      value = undefined;
      return true;
    },
    focus: () =>
      root
        .querySelector<HTMLElement>('input[type="radio"]:not(:disabled)')
        ?.focus(),
    reveal: () => revealControl(root),
    highlight: (durationMs) => highlightControl(root, durationMs),
    validate: () =>
      root
        .querySelector<HTMLInputElement>('input[type="radio"]:not(:disabled)')
        ?.reportValidity() ?? true,
    validateValue: (next) => validatesEnabledOption(options, next),
    getState: () => ({
      disabled: disabled || root.closest('fieldset:disabled') !== null,
      valid:
        !required ||
        !!selectedOption ||
        disabled ||
        root.closest('fieldset:disabled') !== null,
    }),
  };
});
</script>
<div bind:this={rootEl} data-density={density} class="smrt-segmented-control__root {className}" class:smrt-segmented-control__full-width={fullWidth} class:smrt-segmented-control__icon-only={iconOnly} class:smrt-segmented-control__tooltip-below={tooltipPlacement === 'below'} role="radiogroup" tabindex="-1" aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy} aria-required={required} onkeydown={handleKeydown} data-smrt-control={controlId} data-smrt-form={interactionContext?.formId}
  data-smrt-subject-type={interaction === false ? undefined : interaction?.subject?.type}
  data-smrt-subject-id={interaction === false ? undefined : interaction?.subject?.id} data-smrt-component="SegmentedControl">
  {#each options as option, index (option.value)}
    <label class:smrt-segmented-control__selected={selectedOption === option} class:smrt-segmented-control__disabled={disabled || option.disabled} data-tooltip={iconOnly ? option.label : undefined} data-smrt-part="option">
      <input type="radio" {name} value={option.value} disabled={disabled || option.disabled}
        required={required && validationOption === option} aria-label={option.label}
        checked={selectedOption === option} aria-checked={selectedOption === option}
        tabindex={selectedOption === option || (!selectedOption && firstEnabledOption === option) ? 0 : -1}
        data-option-index={index} use:initializeRadio={option}
        onchange={() => setValue(option.value, true, false)} />
      {#if option.icon || option.iconPath}
        <span class="smrt-segmented-control__icon" data-smrt-part="icon" aria-hidden="true"><Icon name={option.icon} path={option.iconPath} size={20} /></span>
      {/if}
      {#if !iconOnly || !(option.icon || option.iconPath)}<span>{option.label}</span>{/if}
    </label>
  {/each}
</div>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-segmented-control__icon {
    display: inline-flex;
    align-items: center;
    margin-inline-end: var(--smrt-spacing-2);
  }
  .smrt-segmented-control__icon-only .smrt-segmented-control__icon {
    margin-inline-end: 0;
  }
  .smrt-segmented-control__icon-only {
    overflow: visible;
  }
  .smrt-segmented-control__icon-only label {
    min-inline-size: 2.75rem;
    padding: 0;
  }
  /* Tooltip with the option's name, on hover and keyboard focus. */
  .smrt-segmented-control__icon-only label[data-tooltip]::after {
    content: attr(data-tooltip);
    position: absolute;
    inset-block-end: calc(100% + var(--smrt-spacing-1));
    inset-inline-start: 50%;
    transform: translateX(-50%);
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
    white-space: nowrap;
    pointer-events: none;
    visibility: hidden;
    z-index: var(--smrt-z-index-tooltip, 10);
  }
  .smrt-segmented-control__icon-only.smrt-segmented-control__tooltip-below label[data-tooltip]::after {
    inset-block: calc(100% + var(--smrt-spacing-1)) auto;
  }
  .smrt-segmented-control__icon-only label[data-tooltip]:hover::after,
  .smrt-segmented-control__icon-only label[data-tooltip]:has(input:focus-visible)::after {
    visibility: visible;
  }
  .smrt-segmented-control__root {
    display: inline-flex;
    flex-wrap: wrap;
    max-inline-size: 100%;
    overflow: hidden;
  }
  .smrt-segmented-control__root.smrt-segmented-control__full-width {
    display: flex;
    width: 100%;
  }
  label {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 1 1 0%;
    min-width: max-content;
    padding: 0 var(--smrt-spacing-4);
    cursor: pointer;
  }
  label.smrt-segmented-control__disabled, label:has(input:disabled) {
    cursor: not-allowed;
  }
  label {
    min-height: max(
      var(--smrt-control-height),
      var(--smrt-segmented-responsive-min, 0rem),
      var(--smrt-control-target-min)
    );
  }
  @media (pointer: coarse) {
    .smrt-segmented-control__root {
      --smrt-segmented-responsive-min: max(
        var(--smrt-coarse-control-target-min),
        var(--smrt-compact-control-target-min)
      );
    }
  }
  /* The touch target width rides on the text so the label keeps its content minimum (a negative calc clamps to 0). */
  label > span {
    min-width: calc(var(--smrt-control-target-min) - 2 * var(--smrt-spacing-4));
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    cursor: inherit;
    opacity: 0;
  }
  .smrt-segmented-control__root[data-density='touch'] {
    --smrt-control-target-min: var(--smrt-touch-target-min);
  }
  .smrt-segmented-control__root[data-density='comfortable'] {
    --smrt-control-target-min: 0px;
  }
}

@layer smrt.theme {
  .smrt-segmented-control__icon-only label[data-tooltip]::after {
    border-radius: var(--smrt-radius-sm);
    background: var(--smrt-color-inverse-surface);
    color: var(--smrt-color-inverse-on-surface);
    font: var(--smrt-typography-label-small-font);
  }
  .smrt-segmented-control__root {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-full);
  }
  label {
    text-align: center;
    border: 0;
    border-right: var(--smrt-hairline-strong);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  /* Options share the row equally while they fit; one that would clip wraps onto a further row instead (#4462). */
  label:last-child {
    border-right: 0;
  }
  label.smrt-segmented-control__selected {
    background: var(--smrt-color-secondary-container);
    color: var(--smrt-color-on-secondary-container);
  }
  label:has(input:focus-visible) {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
  label.smrt-segmented-control__disabled, label:has(input:disabled) {
    opacity: .5;
  }
  :global(.smrt-segmented-control__root[data-smrt-highlighted='true']) {
    outline: 3px solid var(--smrt-color-tertiary);
    outline-offset: 4px;
  }
  /* Forced colors (#3908): system colours where colour alone carries meaning. */
  @media (forced-colors: active) {
    label.smrt-segmented-control__selected {
      background: Highlight;
      color: HighlightText;
    }
    label.smrt-segmented-control__disabled, label:has(input:disabled), label.smrt-segmented-control__selected.smrt-segmented-control__disabled, label.smrt-segmented-control__selected:has(input:disabled) {
      opacity: 1;
      background: Canvas;
      color: GrayText;
    }
  }
  .smrt-segmented-control__icon-only label:first-child {
    border-start-start-radius: var(--smrt-radius-full);
    border-end-start-radius: var(--smrt-radius-full);
  }
  .smrt-segmented-control__icon-only label:last-child {
    border-start-end-radius: var(--smrt-radius-full);
    border-end-end-radius: var(--smrt-radius-full);
  }
}

</style>
