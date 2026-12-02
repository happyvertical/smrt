<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import { Icon } from '@happyvertical/smrt-ui';
import { FieldLabel } from '@happyvertical/smrt-ui/forms';
import { matchOption } from '@happyvertical/smrt-ui/utils/forms/formatters.js';
import { useAppState } from '../../hooks/useAppState.svelte.js';
import {
  type FieldDefinition,
  tryGetFormContext,
} from '../../state/form-context.js';
import { prepareTextFieldValue } from './prepare-field-value.js';
import type { SelectOption } from './types.js';

export interface Props {
  /** Field name */
  name: string;
  /** Field label */
  label?: string;
  /** Description for voice extraction */
  description?: string;
  /** Available options */
  options: SelectOption[];
  /** Placeholder text */
  placeholder?: string;
  /** Current value (bindable) */
  value?: string;
  /** Disabled state */
  disabled?: boolean;
  /** Required field */
  required?: boolean;
  /** Called when value changes */
  onchange?: (value: string) => void;
}

let {
  name,
  label,
  description,
  options,
  placeholder,
  value = $bindable(''),
  disabled = false,
  required = false,
  onchange,
}: Props = $props();

// Unique per instance: the control stays labelled even if `name` repeats on a page.
const uid = $props.id();
const labelId = `${uid}-label`;

const app = useAppState();
const formContext = tryGetFormContext();

let isFocused = $state(false);
/** A caller-supplied empty choice replaces the placeholder: one empty option only. */
const hasEmptyOption = $derived(options.some((o) => o.value === ''));
// Options are keyed by value: a repeated value (e.g. two empty choices) would
// throw each_key_duplicate and take the whole form down, so keep the first.
const uniqueOptions = $derived(
  options.filter(
    (option, index) =>
      options.findIndex((o) => o.value === option.value) === index,
  ),
);
const isSmrt = $derived(app.state.mode === 'smrt');

// Helper to update value
function updateValue(newValue: string) {
  value = newValue;
  onchange?.(value);
}

// Register with form context
$effect(() => {
  if (formContext) {
    const registeredName = name;
    const fieldDef: FieldDefinition = {
      name: registeredName,
      type: 'select',
      get label() {
        return label;
      },
      get description() {
        const optionsDescription = options.map((o) => o.label).join(', ');
        return description
          ? t(L['ui.select_input.description_options'], {
              description,
              options: optionsDescription,
            })
          : t(L['ui.select_input.options_description'], {
              options: optionsDescription,
            });
      },
      setValue: (v: unknown) => {
        const strVal = String(v ?? '');
        const matched = matchOption(strVal, options);
        if (matched) {
          updateValue(matched);
        } else if (options.some((o) => o.value === strVal)) {
          updateValue(strVal);
        }
      },
      getValue: () => value,
      prepareValue: (candidate) => {
        const next = prepareTextFieldValue(candidate);
        if (next.trim() === '') return next;
        return matchOption(next, options) ?? next;
      },
      clear: () => {
        updateValue('');
        return true;
      },
      getState: () => ({ disabled }),
      get constraints() {
        return { required };
      },
      get options() {
        return options.map((option) => ({
          value: option.value,
          label: option.label,
        }));
      },
      validateValue: (candidate) => {
        const next = String(candidate ?? '');
        if (next === '') return !required;
        return options.some((option) => option.value === next);
      },
      validate: () => !required || value.trim().length > 0,
    };
    return formContext.registerField(fieldDef);
  }
});

function handleChange(e: Event) {
  const target = e.target as HTMLSelectElement;
  updateValue(target.value);
}
const localizedPlaceholder = $derived(
  placeholder ?? t(L['ui.localized.select_input.select_an_option']),
);
</script>

<div 
  class="smrt-select-input__root" 
  class:smrt-select-input__mode={isSmrt} 
  class:smrt-select-input__focused={isFocused} 
  class:smrt-select-input__disabled={disabled}
  class:smrt-select-input__has-value={!!value} data-smrt-component="SelectInput"
>
  {#if label}
    <FieldLabel id={labelId} for={name} {label} {required} />
  {/if}
  <div class="smrt-select-input__container" data-smrt-part="field">
    <div class="smrt-select-input__content" data-smrt-part="body">
      <select
        id={name}
        aria-labelledby={label ? labelId : undefined}
        {name}
        {value}
        {disabled}
        {required}
        class="smrt-select-input__input"
        data-smrt-part="input"
        aria-describedby={`${name}-supporting`}
        onchange={handleChange}
        onfocus={() => isFocused = true}
        onblur={() => isFocused = false}
      >
        {#if !hasEmptyOption}
          <option value="" disabled selected={!value}>{localizedPlaceholder}</option>
        {/if}
        {#each uniqueOptions as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </select>
    </div>

    <div class="smrt-select-input__trailing-icon" data-smrt-part="icon">
      <Icon name="chevron-down" size={24} />
    </div>

    <div class="smrt-select-input__active-indicator" data-smrt-part="indicator"></div>
  </div>

  <div id={`${name}-supporting`} class="smrt-select-input__supporting-text" data-smrt-part="description" aria-live="polite">
    {#if description && isFocused}
      <span class="smrt-select-input__info" data-smrt-part="description">{description}</span>
    {/if}
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-select-input__root {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-width: 0;
  }
  .smrt-select-input__container {
    position: relative;
    display: flex;
    align-items: center;
    min-height: 40px;
    padding: 0 var(--smrt-spacing-3);
  }
  .smrt-select-input__content {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    height: 100%;
  }
  .smrt-select-input__input {
    width: 100%;
    padding: 0;
    margin: 0;
    height: 24px;
    cursor: pointer;
  }
  .smrt-select-input__trailing-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    margin-right: -4px;
    pointer-events: none;
  }
  .smrt-select-input__active-indicator {
    display: none;
  }
  .smrt-select-input__supporting-text {
    padding: var(--smrt-spacing-1) 0 0;
  }
  .smrt-select-input__disabled {
    pointer-events: none;
  }
}

@layer smrt.theme {
  .smrt-select-input__root {
    --smrt-select-input-field-color: var(--smrt-color-on-surface-variant);
    --smrt-select-input-field-bg: var(--smrt-color-surface-container-highest);
    --smrt-select-input-field-active: var(--smrt-color-primary);
  }
  .smrt-select-input__container {
    background-color: var(--smrt-color-surface);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    transition: background-color var(--smrt-duration-short3, 200ms) var(--smrt-easing-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .smrt-select-input__container:hover {
    background-color: var(--smrt-color-surface-container-high);
  }
  .smrt-select-input__input {
    border: none;
    background: transparent;
    font-size: var(--smrt-typography-body-large-size, 1rem);
    line-height: var(--smrt-typography-body-large-line-height, 1.5);
    letter-spacing: var(--smrt-typography-body-large-tracking);
    color: var(--smrt-color-on-surface);
    appearance: none;
  }
  .smrt-select-input__input:focus {
    outline: none;
  }
  .smrt-select-input__trailing-icon {
    color: var(--smrt-select-input-field-color);
  }
  .smrt-select-input__focused .smrt-select-input__container {
    border-color: var(--smrt-select-input-field-active);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-select-input-field-active) 10%, transparent);
  }
  .smrt-select-input__supporting-text {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
  }
  .smrt-select-input__info {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-select-input__disabled {
    opacity: 0.38;
  }
  /* Smrt mode overrides */
  .smrt-select-input__mode {
    --smrt-select-input-field-active: var(--smrt-color-tertiary);
  }
}

</style>
