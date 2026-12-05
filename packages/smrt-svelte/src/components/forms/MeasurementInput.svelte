<script lang="ts">
import { FieldLabel } from '@happyvertical/smrt-ui/forms';
import { formatLocalizedNumber, useI18n } from '@happyvertical/smrt-ui/i18n';
import { useAppState } from '../../hooks/useAppState.svelte.js';
import { M } from '../../i18n/strings.forms.js';
import { L } from '../../i18n/strings.localization.js';
import {
  type FieldDefinition,
  tryGetFormContext,
} from '../../state/form-context.js';
import { invalidStagedValue } from './prepare-field-value.js';
import type { MeasurementUnit, MeasurementValue } from './types.js';

const i18n = useI18n();
const { t } = i18n;

export interface Props {
  /** Field name */
  name: string;
  /** Field label */
  label?: string;
  /** Description for voice extraction */
  description?: string;
  /** Placeholder text */
  placeholder?: string;
  /** Current value (bindable) */
  value?: number | null;
  /** Current unit (bindable) */
  unit?: MeasurementUnit;
  /** Available units to choose from */
  units?: MeasurementUnit[];
  /** Minimum value */
  min?: number;
  /** Maximum value */
  max?: number;
  /** Step increment */
  step?: number;
  /** Disabled state */
  disabled?: boolean;
  /** Required field */
  required?: boolean;
  /** Error message to display */
  error?: string;
  /** Called when value changes */
  onchange?: (measurement: MeasurementValue | null) => void;
}

const unitLabels: Record<MeasurementUnit, string> = $derived({
  ft: t(L['ui.localized.measurement_input.feet']),
  in: t(L['ui.localized.measurement_input.inches']),
  m: t(L['ui.localized.measurement_input.meters']),
  cm: t(L['ui.localized.measurement_input.centimeters']),
  mm: t(L['ui.localized.measurement_input.millimeters']),
  yd: t(L['ui.localized.measurement_input.yards']),
});

const unitAbbreviations: Record<MeasurementUnit, string> = {
  ft: 'ft',
  in: 'in',
  m: 'm',
  cm: 'cm',
  mm: 'mm',
  yd: 'yd',
};

// Conversion factors to meters (base unit)
const toMeters: Record<MeasurementUnit, number> = {
  ft: 0.3048,
  in: 0.0254,
  m: 1,
  cm: 0.01,
  mm: 0.001,
  yd: 0.9144,
};

let {
  name,
  label,
  description,
  placeholder = '0',
  value = $bindable(null),
  unit = $bindable('ft' as MeasurementUnit),
  units = ['ft', 'in', 'm', 'cm'],
  min,
  max,
  step = 0.01,
  disabled = false,
  required = false,
  error,
  onchange,
}: Props = $props();

const app = useAppState();
const formContext = tryGetFormContext();
const fieldOwnerId = $props.id();
const fieldOwnerToken = `smrt-rich-field-${fieldOwnerId}`;

const isSmrt = $derived(app.state.mode === 'smrt');

// Validation
function measurementIsInRange(candidate: number | null): boolean {
  if (candidate === null) return true;
  if (min !== undefined && candidate < min) return false;
  if (max !== undefined && candidate > max) return false;
  return true;
}
function measurementMatchesStep(candidate: number): boolean {
  if (!Number.isFinite(step) || step <= 0) return true;
  const offset = (candidate - (min ?? 0)) / step;
  return Math.abs(offset - Math.round(offset)) <= 1e-9;
}
const isInRange = $derived(measurementIsInRange(value));
const showInvalid = $derived((value !== null && !isInRange) || !!error);

function updateValue(newValue: number | null, newUnit?: MeasurementUnit) {
  value = newValue;
  if (newUnit !== undefined) {
    unit = newUnit;
  }
  onchange?.(value !== null ? { value, unit } : null);
}

// Convert between units
function convert(
  val: number,
  fromUnit: MeasurementUnit,
  toUnit: MeasurementUnit,
): number {
  if (fromUnit === toUnit) return val;
  const meters = val * toMeters[fromUnit];
  return meters / toMeters[toUnit];
}

// Parse spoken measurement text
function parseSpokenMeasurement(text: string): MeasurementValue | null {
  const normalized = text.toLowerCase().trim();

  // Word to number mapping
  const wordNumbers: Record<string, number> = {
    zero: 0,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    thirteen: 13,
    fourteen: 14,
    fifteen: 15,
    sixteen: 16,
    seventeen: 17,
    eighteen: 18,
    nineteen: 19,
    twenty: 20,
    thirty: 30,
    forty: 40,
    fifty: 50,
    sixty: 60,
    seventy: 70,
    eighty: 80,
    ninety: 90,
    hundred: 100,
    thousand: 1000,
    half: 0.5,
    quarter: 0.25,
    third: 0.333,
  };

  // Unit patterns
  const unitPatterns: Array<{ pattern: RegExp; unit: MeasurementUnit }> = [
    { pattern: /\b(?:feet|foot|ft)\b/i, unit: 'ft' },
    { pattern: /\b(?:inch(?:es)?|in)\b/i, unit: 'in' },
    { pattern: /\b(?:meter[s]?|metre[s]?|m)\b/i, unit: 'm' },
    { pattern: /\b(?:centimeter[s]?|centimetre[s]?|cm)\b/i, unit: 'cm' },
    { pattern: /\b(?:millimeter[s]?|millimetre[s]?|mm)\b/i, unit: 'mm' },
    { pattern: /\b(?:yard[s]?|yd)\b/i, unit: 'yd' },
  ];

  // Detect unit
  let detectedUnit: MeasurementUnit = unit; // Default to current unit
  for (const { pattern, unit: u } of unitPatterns) {
    if (pattern.test(normalized)) {
      detectedUnit = u;
      break;
    }
  }

  // Remove unit words for number parsing
  let cleanText = normalized;
  for (const { pattern } of unitPatterns) {
    cleanText = cleanText.replace(pattern, '');
  }
  cleanText = cleanText.trim();

  // Handle compound measurements like "twelve feet six inches"
  // Build readable regex pattern from parts
  const numberPattern = '\\d+(?:\\.\\d+)?';
  const wordNumberPattern =
    '\\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\b';
  const valuePattern = `(${numberPattern}|${wordNumberPattern})`;
  const feetPattern = '(?:feet|foot|ft)';
  const inchPattern = '(?:inch(?:es)?|in)';

  const compoundRegex = new RegExp(
    `${valuePattern}\\s*${feetPattern}\\s+(?:and\\s+)?${valuePattern}\\s*${inchPattern}`,
    'i',
  );
  const compoundMatch = normalized.match(compoundRegex);

  if (compoundMatch) {
    let feet =
      parseFloat(compoundMatch[1]) ||
      wordNumbers[compoundMatch[1].toLowerCase()] ||
      0;
    let inches =
      parseFloat(compoundMatch[2]) ||
      wordNumbers[compoundMatch[2].toLowerCase()] ||
      0;
    // Convert to feet (feet + inches/12)
    return { value: feet + inches / 12, unit: 'ft' };
  }

  // Try direct number parse
  const directMatch = cleanText.match(/[\d,.]+/);
  if (directMatch) {
    const direct = parseFloat(directMatch[0].replace(/,/g, ''));
    if (!Number.isNaN(direct)) {
      return { value: direct, unit: detectedUnit };
    }
  }

  // Try word number parsing
  const parts = cleanText.split(/[\s-]+/).filter(Boolean);
  let result = 0;
  let current = 0;
  let hasFraction = false;

  for (const part of parts) {
    const num = wordNumbers[part];
    if (num !== undefined) {
      if (num < 1 && num > 0) {
        // Fraction like "half" or "quarter"
        hasFraction = true;
        current += num;
      } else if (num >= 100) {
        current = current === 0 ? num : current * num;
        if (num >= 1000) {
          result += current;
          current = 0;
        }
      } else {
        current += num;
      }
    } else if (part === 'and' && !hasFraction) {
      // "and" typically precedes fractions or smaller units
      result += current;
      current = 0;
    }
  }

  result += current;
  if (result > 0 || hasFraction) {
    return { value: result, unit: detectedUnit };
  }

  return null;
}

// Register with form context
$effect(() => {
  if (formContext) {
    const registeredName = name;
    const fieldDef: FieldDefinition = {
      name: registeredName,
      ownerToken: fieldOwnerToken,
      type: 'measurement',
      get label() {
        return label;
      },
      get description() {
        const text =
          description || t(L['ui.field_description.measurementinput']);
        const formatBound = (bound: number) =>
          formatLocalizedNumber(bound, { locale: i18n.locale });
        if (min !== undefined && max !== undefined)
          return t(L['ui.field_description.range'], {
            description: text,
            min: formatBound(min),
            max: formatBound(max),
          });
        if (min !== undefined)
          return t(L['ui.field_description.min'], {
            description: text,
            min: formatBound(min),
          });
        if (max !== undefined)
          return t(L['ui.field_description.max'], {
            description: text,
            max: formatBound(max),
          });
        return text;
      },
      setValue: (v: unknown) => {
        if (v === null || v === undefined || v === '') {
          updateValue(null);
          return;
        }
        if (typeof v === 'object' && v !== null && 'value' in v) {
          const m = v as MeasurementValue;
          updateValue(m.value, m.unit);
          return;
        }
        if (typeof v === 'number') {
          updateValue(v);
          return;
        }
        // Try to parse spoken measurement
        const parsed = parseSpokenMeasurement(String(v));
        if (parsed) {
          updateValue(parsed.value, parsed.unit);
        }
      },
      getValue: () => (value !== null ? { value, unit } : null),
      prepareValue: (candidate) => {
        if (candidate === null || candidate === undefined || candidate === '') {
          return null;
        }
        if (typeof candidate === 'number') {
          return Number.isFinite(candidate)
            ? { value: candidate, unit }
            : invalidStagedValue();
        }
        if (typeof candidate === 'string') {
          return parseSpokenMeasurement(candidate) ?? invalidStagedValue();
        }
        if (
          typeof candidate !== 'object' ||
          Array.isArray(candidate) ||
          ![Object.prototype, null].includes(Object.getPrototypeOf(candidate))
        ) {
          return invalidStagedValue();
        }
        const measurement = candidate as Record<string, unknown>;
        return {
          value: measurement.value,
          unit: measurement.unit,
          ...Object.fromEntries(
            Object.entries(measurement).filter(
              ([key]) => key !== 'value' && key !== 'unit',
            ),
          ),
        };
      },
      clear: () => {
        updateValue(null);
        return true;
      },
      get unit() {
        return unit;
      },
      getState: () => ({ disabled }),
      get constraints() {
        return { required, min, max, step };
      },
      get webMcpSchema() {
        return {
          type: 'object',
          additionalProperties: false,
          properties: {
            value: {
              type: 'number',
              ...(min !== undefined ? { minimum: min } : {}),
              ...(max !== undefined ? { maximum: max } : {}),
              ...(Number.isFinite(step) &&
              step > 0 &&
              (min === undefined || measurementMatchesStep(0))
                ? { multipleOf: step }
                : {}),
            },
            unit: { type: 'string', enum: [...units] },
          },
          ...(required ? { required: ['value', 'unit'] } : {}),
        };
      },
      validateValue: (candidate) => {
        if (candidate === null || candidate === undefined || candidate === '') {
          return !required;
        }
        let proposed: MeasurementValue | null = null;
        if (
          typeof candidate === 'object' &&
          candidate !== null &&
          !Array.isArray(candidate)
        ) {
          const measurement = candidate as Record<string, unknown>;
          if (
            [Object.prototype, null].includes(
              Object.getPrototypeOf(measurement),
            ) &&
            Object.keys(measurement).every((key) =>
              ['value', 'unit'].includes(key),
            ) &&
            Object.hasOwn(measurement, 'value') &&
            Object.hasOwn(measurement, 'unit') &&
            typeof measurement.value === 'number' &&
            typeof measurement.unit === 'string'
          ) {
            proposed = measurement as unknown as MeasurementValue;
          }
        } else if (typeof candidate === 'number') {
          proposed = { value: candidate, unit };
        } else {
          proposed = parseSpokenMeasurement(String(candidate));
        }
        return (
          proposed !== null &&
          Number.isFinite(proposed.value) &&
          units.includes(proposed.unit) &&
          measurementIsInRange(proposed.value) &&
          measurementMatchesStep(proposed.value)
        );
      },
      validate: () =>
        value === null ? !required : Number.isFinite(value) && isInRange,
    };
    return formContext.registerField(fieldDef);
  }
});

function handleInput(e: Event) {
  const target = e.target as HTMLInputElement;
  const val = target.value === '' ? null : parseFloat(target.value);
  updateValue(val);
}

function handleUnitChange(e: Event) {
  const newUnit = (e.target as HTMLSelectElement).value as MeasurementUnit;
  if (value !== null) {
    // Convert value to new unit
    const converted = convert(value, unit, newUnit);
    updateValue(parseFloat(converted.toFixed(4)), newUnit);
  } else {
    unit = newUnit;
  }
}
</script>

<div class="smrt-measurement-input__root" data-smrt-field-owner={fieldOwnerToken} data-smrt-component="MeasurementInput">
  {#if label}
    <FieldLabel for={name} {label} {required} />
  {/if}

  <div class="smrt-measurement-input__input-wrapper" class:smrt-measurement-input__mode={isSmrt} data-smrt-part="field">
    <input
      id={name}
      name={name}
      type="number"
      {placeholder}
      value={value ?? ''}
      {min}
      {max}
      {step}
      {disabled}
      {required}
      class="smrt-measurement-input__input"
      data-smrt-part="input"
      class:smrt-measurement-input__invalid={showInvalid}
      aria-invalid={showInvalid ? 'true' : undefined}
      aria-describedby={showInvalid ? `${name}-error` : undefined}
      oninput={handleInput}
    />

    <select
      name="{name}_unit"
      value={unit}
      {disabled}
      class="smrt-measurement-input__unit-select"
      data-smrt-part="input"
      class:smrt-measurement-input__mode={isSmrt}
      aria-label={label ? t(L["ui.localized.measurement_input.label_unit"], { label }) : t(L["ui.localized.measurement_input.unit"])}
      onchange={handleUnitChange}
    >
      {#each units as u (u)}
        <option value={u}>{unitAbbreviations[u]} ({unitLabels[u]})</option>
      {/each}
    </select>
  </div>

  <!-- Hidden input for combined value -->
  <input type="hidden" name="{name}_combined" value={value !== null ? `${value} ${unit}` : ''} />

  {#if error}
    <div id={`${name}-error`} class="smrt-measurement-input__validation-error" data-smrt-part="error" role="alert">{error}</div>
  {:else if showInvalid && !isInRange}
    <div id={`${name}-error`} class="smrt-measurement-input__validation-error" data-smrt-part="error" role="alert">
      {#if min !== undefined && value !== null && value < min}
        {t(M['ui.measurement_input.value_at_least'], { min: formatLocalizedNumber(min, {locale: i18n.locale}), unit: unitAbbreviations[unit] })}
      {:else if max !== undefined && value !== null && value > max}
        {t(M['ui.measurement_input.value_at_most'], { max: formatLocalizedNumber(max, {locale: i18n.locale}), unit: unitAbbreviations[unit] })}
      {/if}
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-measurement-input__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
  }
  .smrt-measurement-input__input-wrapper {
    display: flex;
    gap: var(--smrt-spacing-2);
  }
  .smrt-measurement-input__input-wrapper.smrt-measurement-input__mode {
    padding: var(--smrt-spacing-1);
  }
  .smrt-measurement-input__input {
    flex: 1;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    min-width: 0;
  }
  .smrt-measurement-input__input:disabled {
    cursor: not-allowed;
  }
  /* Hide spinner buttons */
  .smrt-measurement-input__input::-webkit-outer-spin-button,
  .smrt-measurement-input__input::-webkit-inner-spin-button {
    margin: 0;
  }
  .smrt-measurement-input__unit-select {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
    min-width: 100px;
  }
  .smrt-measurement-input__unit-select:disabled {
    cursor: not-allowed;
  }
  .smrt-measurement-input__validation-error {
    margin-top: var(--smrt-spacing-1);
  }
}

@layer smrt.theme {
  .smrt-measurement-input__input-wrapper.smrt-measurement-input__mode {
    border: 1px solid var(--smrt-color-tertiary);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-tertiary-container);
  }
  .smrt-measurement-input__input {
    font-size: var(--smrt-typography-body-large-size, 1rem);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
    transition: all var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-measurement-input__input-wrapper.smrt-measurement-input__mode .smrt-measurement-input__input {
    border: none;
    background: transparent;
  }
  .smrt-measurement-input__input:focus {
    outline: none;
    border-color: var(--smrt-color-primary);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-primary) 10%, transparent);
  }
  .smrt-measurement-input__input-wrapper.smrt-measurement-input__mode .smrt-measurement-input__input:focus {
    box-shadow: none;
  }
  .smrt-measurement-input__input:disabled {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-measurement-input__input.smrt-measurement-input__invalid {
    border-color: var(--smrt-color-error);
  }
  /* Hide spinner buttons */
  .smrt-measurement-input__input::-webkit-outer-spin-button,
  .smrt-measurement-input__input::-webkit-inner-spin-button {
    -webkit-appearance: none;
  }
  .smrt-measurement-input__input[type=number] {
    appearance: textfield;
    -moz-appearance: textfield;
  }
  .smrt-measurement-input__unit-select {
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
    transition: all var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-measurement-input__unit-select.smrt-measurement-input__mode {
    border: none;
    background: transparent;
  }
  .smrt-measurement-input__unit-select:focus {
    outline: none;
    border-color: var(--smrt-color-primary);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-primary) 10%, transparent);
  }
  .smrt-measurement-input__unit-select.smrt-measurement-input__mode:focus {
    box-shadow: none;
  }
  .smrt-measurement-input__unit-select:disabled {
    background: var(--smrt-color-surface-container);
  }
  .smrt-measurement-input__validation-error {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-error);
  }
}

</style>
