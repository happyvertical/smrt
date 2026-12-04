<script lang="ts">
import { L } from '../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import { FieldLabel } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { useAppState } from '../../hooks/useAppState.svelte.js';
import { M } from '../../i18n/strings.forms.js';
import {
  type FieldDefinition,
  tryGetFormContext,
} from '../../state/form-context.js';
import {
  invalidStagedValue,
  prepareTextFieldValue,
} from './prepare-field-value.js';
import type { AddressValue } from './types.js';

type AddressField = keyof AddressValue;

export interface Props {
  /** Field name prefix */
  name: string;
  /** Field label */
  label?: string;
  /** Description for voice extraction */
  description?: string;
  /** Current value (bindable) */
  value?: Partial<AddressValue>;
  /** Which fields to show */
  fields?: AddressField[];
  /** Disabled state */
  disabled?: boolean;
  /** Required field */
  required?: boolean;
  /** Error message to display */
  error?: string;
  /** Country options for dropdown */
  countries?: Array<{ value: string; label: string }>;
  /** Province/state options for dropdown */
  provinces?: Array<{ value: string; label: string }>;
  /** Called when value changes */
  onchange?: (value: Partial<AddressValue>) => void;
}

const defaultCountries = $derived([
  { value: 'CA', label: t(L['ui.localized.address_input.canada']) },
  { value: 'US', label: t(L['ui.localized.address_input.united_states']) },
]);

const defaultProvinces = $derived([
  // Canada
  { value: 'AB', label: t(L['ui.localized.address_input.alberta']) },
  { value: 'BC', label: t(L['ui.localized.address_input.british_columbia']) },
  { value: 'MB', label: t(L['ui.localized.address_input.manitoba']) },
  { value: 'NB', label: t(L['ui.localized.address_input.new_brunswick']) },
  {
    value: 'NL',
    label: t(L['ui.localized.address_input.newfoundland_and_labrador']),
  },
  { value: 'NS', label: t(L['ui.localized.address_input.nova_scotia']) },
  {
    value: 'NT',
    label: t(L['ui.localized.address_input.northwest_territories']),
  },
  { value: 'NU', label: t(L['ui.localized.address_input.nunavut']) },
  { value: 'ON', label: t(L['ui.localized.address_input.ontario']) },
  {
    value: 'PE',
    label: t(L['ui.localized.address_input.prince_edward_island']),
  },
  { value: 'QC', label: t(L['ui.localized.address_input.quebec']) },
  { value: 'SK', label: t(L['ui.localized.address_input.saskatchewan']) },
  { value: 'YT', label: t(L['ui.localized.address_input.yukon']) },
  // US States (common ones) - prefixed with US- to avoid collision with country codes
  { value: 'US-CA', label: t(L['ui.localized.address_input.california']) },
  { value: 'US-NY', label: t(L['ui.localized.address_input.new_york']) },
  { value: 'US-TX', label: t(L['ui.localized.address_input.texas']) },
  { value: 'US-FL', label: t(L['ui.localized.address_input.florida']) },
  { value: 'US-WA', label: t(L['ui.localized.address_input.washington']) },
]);

let {
  name,
  label,
  description,
  value = $bindable({}),
  fields = ['street', 'city', 'province', 'postalCode', 'country'],
  disabled = false,
  required = false,
  error,
  countries: suppliedCountries,
  provinces: suppliedProvinces,
  onchange,
}: Props = $props();

const countries = $derived(suppliedCountries ?? defaultCountries);
const provinces = $derived(suppliedProvinces ?? defaultProvinces);

function countryValues(): string[] {
  return [...new Set(countries.map((option) => option.value))];
}

function provinceValues(): string[] {
  return [
    ...new Set([
      ...(!required ? [''] : []),
      ...provinces.map((option) => option.value),
    ]),
  ];
}

function schemaForField(field: AddressField): Record<string, unknown> {
  if (field === 'country') return { type: 'string', enum: countryValues() };
  if (field === 'province') return { type: 'string', enum: provinceValues() };
  return { type: 'string' };
}

function validatesAddressMembers(candidate: unknown): boolean {
  if (typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  const address = candidate as Record<string, unknown>;
  if (
    ![Object.prototype, null].includes(Object.getPrototypeOf(address)) ||
    !Object.keys(address).every((key) =>
      fields.includes(key as AddressField),
    ) ||
    !fields.every(
      (field) =>
        !Object.hasOwn(address, field) || typeof address[field] === 'string',
    )
  ) {
    return false;
  }
  if (
    (Object.hasOwn(address, 'country') &&
      !countryValues().includes(address.country as string)) ||
    (Object.hasOwn(address, 'province') &&
      !provinceValues().includes(address.province as string))
  ) {
    return false;
  }
  return true;
}

function validatesAddressCandidate(candidate: unknown): boolean {
  if (candidate === null || candidate === undefined) return !required;
  if (!validatesAddressMembers(candidate)) return false;
  if (!required) return true;
  const address = candidate as Record<string, unknown>;
  return fields.every(
    (field) =>
      typeof address[field] === 'string' && address[field].trim().length > 0,
  );
}

const app = useAppState();
const formContext = tryGetFormContext();
const fieldOwnerId = $props.id();
const fieldOwnerToken = `smrt-rich-field-${fieldOwnerId}`;

const isSmrt = $derived(app.state.mode === 'smrt');

// Initialize empty fields
let street = $state(value.street ?? '');
let city = $state(value.city ?? '');
let province = $state(value.province ?? '');
let postalCode = $state(value.postalCode ?? '');
let country = $state(value.country ?? untrack(() => countries[0]?.value ?? ''));

// Keep in sync with external value changes
$effect(() => {
  if (value.street !== undefined && value.street !== street)
    street = value.street;
  if (value.city !== undefined && value.city !== city) city = value.city;
  if (value.province !== undefined && value.province !== province)
    province = value.province;
  if (value.postalCode !== undefined && value.postalCode !== postalCode)
    postalCode = value.postalCode;
  if (value.country !== undefined && value.country !== country)
    country = value.country;
});

function currentValue(): Partial<AddressValue> {
  const newValue: Partial<AddressValue> = {};
  if (fields.includes('street')) newValue.street = street;
  if (fields.includes('city')) newValue.city = city;
  if (fields.includes('province')) newValue.province = province;
  if (fields.includes('postalCode')) newValue.postalCode = postalCode;
  if (fields.includes('country')) newValue.country = country;
  return newValue;
}

function updateValue() {
  const newValue = currentValue();
  value = newValue;
  onchange?.(newValue);
}

function matchesAddressOption(
  text: string,
  option: { label: string; value: string },
): boolean {
  return [option.label, option.value].some((candidate) => {
    if (!candidate) return false;
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundary = '[^\\p{L}\\p{M}\\p{N}_]';
    return new RegExp(`(^|${boundary})${escaped}(?=$|${boundary})`, 'iu').test(
      text,
    );
  });
}

// Parse spoken address text
function parseSpokenAddress(text: string): Partial<AddressValue> {
  const result: Partial<AddressValue> = {};
  const normalized = text.toLowerCase().trim();

  // Try to extract postal code (Canadian format: A1A 1A1 or US: 12345)
  const postalMatch = normalized.match(
    /([a-z]\d[a-z]\s?\d[a-z]\d)|(\d{5}(-\d{4})?)/i,
  );
  if (postalMatch) {
    result.postalCode = postalMatch[0].toUpperCase().replace(/\s+/g, ' ');
  }

  // Match the configured display labels and codes literally.
  const provinceMatch = provinces.find((option) =>
    matchesAddressOption(normalized, option),
  );
  if (provinceMatch) result.province = provinceMatch.value;

  const countryMatch = countries.find((option) =>
    matchesAddressOption(normalized, option),
  );
  if (countryMatch) result.country = countryMatch.value;

  // Common city extraction patterns
  const cityPatterns = [
    /(?:city\s+(?:of\s+)?|in\s+)([a-z\s]+?)(?:\s*,|\s+(?:ab|bc|mb|on|qc|sk|alberta|british columbia|ontario|quebec)|\s*$)/i,
  ];
  for (const pattern of cityPatterns) {
    const match = normalized.match(pattern);
    if (match) {
      result.city = match[1].trim().replace(/\b\w/g, (c) => c.toUpperCase());
      break;
    }
  }

  // Street address - try to extract number + street name pattern
  const streetMatch = normalized.match(
    /(\d+\s+[a-z\s]+(?:street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|way|lane|ln|crescent|cres|place|pl|court|ct))/i,
  );
  if (streetMatch) {
    result.street = streetMatch[1].replace(/\b\w/g, (c) => c.toUpperCase());
  }

  return result;
}

// Field labels
const fieldLabels: Record<AddressField, string> = $derived({
  street: t(L['ui.localized.address_input.street_address']),
  city: t(L['ui.localized.address_input.city']),
  province: t(L['ui.localized.address_input.province_state']),
  postalCode: t(L['ui.localized.address_input.postal_zip_code']),
  country: t(L['ui.localized.address_input.country']),
});

const primaryFieldId = $derived.by(() => {
  const firstField = fields[0] ?? 'street';

  switch (firstField) {
    case 'postalCode':
      return `${name}_postal`;
    default:
      return `${name}_${firstField}`;
  }
});

// Register with form context
$effect(() => {
  if (formContext) {
    const registeredName = name;
    const fieldDef: FieldDefinition = {
      name: registeredName,
      ownerToken: fieldOwnerToken,
      type: 'address',
      get label() {
        return label;
      },
      get description() {
        return description || t(L['ui.field_description.addressinput']);
      },
      setValue: (v: unknown) => {
        if (v === null || v === undefined) {
          street = '';
          city = '';
          province = '';
          postalCode = '';
          country = countries[0]?.value ?? '';
          updateValue();
          return;
        }
        if (validatesAddressMembers(v)) {
          const addr = v as Partial<AddressValue>;
          if (addr.street !== undefined) street = addr.street;
          if (addr.city !== undefined) city = addr.city;
          if (addr.province !== undefined) province = addr.province;
          if (addr.postalCode !== undefined) postalCode = addr.postalCode;
          if (addr.country !== undefined) country = addr.country;
          updateValue();
          return;
        }
        // Try to parse spoken address
        const parsed = Object.fromEntries(
          Object.entries(parseSpokenAddress(String(v))).filter(([field]) =>
            fields.includes(field as AddressField),
          ),
        ) as Partial<AddressValue>;
        if (Object.keys(parsed).length > 0 && validatesAddressMembers(parsed)) {
          if (parsed.street !== undefined) street = parsed.street;
          if (parsed.city !== undefined) city = parsed.city;
          if (parsed.province !== undefined) province = parsed.province;
          if (parsed.postalCode !== undefined) postalCode = parsed.postalCode;
          if (parsed.country !== undefined) country = parsed.country;
          updateValue();
        }
      },
      getValue: currentValue,
      prepareValue: (candidate) => {
        if (candidate === null || candidate === undefined) {
          return Object.fromEntries(
            fields.map((field) => [
              field,
              field === 'country' ? (countries[0]?.value ?? '') : '',
            ]),
          );
        }
        if (typeof candidate === 'object' && !Array.isArray(candidate)) {
          return candidate;
        }
        const parsed = parseSpokenAddress(prepareTextFieldValue(candidate));
        const configured = Object.fromEntries(
          Object.entries(parsed).filter(([field]) =>
            fields.includes(field as AddressField),
          ),
        );
        return Object.keys(configured).length > 0
          ? { ...currentValue(), ...configured }
          : invalidStagedValue();
      },
      clear: () => {
        street = '';
        city = '';
        province = '';
        postalCode = '';
        country = countries[0]?.value ?? '';
        updateValue();
        return true;
      },
      getState: () => ({ disabled }),
      get constraints() {
        return { required };
      },
      get webMcpSchema() {
        return {
          type: 'object',
          additionalProperties: false,
          properties: Object.fromEntries(
            fields.map((field) => [field, schemaForField(field)]),
          ),
          ...(required ? { required: [...fields] } : {}),
        };
      },
      validateValue: validatesAddressCandidate,
      validate: () => validatesAddressCandidate(currentValue()),
    };
    return formContext.registerField(fieldDef);
  }
});

function handleStreetInput(e: Event) {
  street = (e.target as HTMLInputElement).value;
  updateValue();
}

function handleCityInput(e: Event) {
  city = (e.target as HTMLInputElement).value;
  updateValue();
}

function handleProvinceChange(e: Event) {
  province = (e.target as HTMLSelectElement).value;
  updateValue();
}

function handlePostalInput(e: Event) {
  postalCode = (e.target as HTMLInputElement).value;
  updateValue();
}

function handleCountryChange(e: Event) {
  country = (e.target as HTMLSelectElement).value;
  updateValue();
}
</script>

  <div class="smrt-address-input__root" data-smrt-field-owner={fieldOwnerToken} data-smrt-component="AddressInput">
  {#if label}
    <FieldLabel for={primaryFieldId} {label} {required} />
  {/if}

  <div class="smrt-address-input__fields" class:smrt-address-input__mode={isSmrt} data-smrt-part="body">
    {#if fields.includes('street')}
      <div class="smrt-address-input__field-row smrt-address-input__full-width" data-smrt-part="field">
        <label for="{name}_street" class="smrt-address-input__field-label" data-smrt-part="label">{fieldLabels.street}</label>
        <input
          id="{name}_street"
          name="{name}[street]"
          type="text"
          placeholder={t(M['ui.address_input.street_placeholder'])}
          value={street}
          {disabled}
          required={required && fields.includes('street')}
          class="smrt-address-input__input"
          data-smrt-part="input"
          class:smrt-address-input__invalid={!!error}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `${name}-error` : undefined}
          oninput={handleStreetInput}
        />
      </div>
    {/if}

    <div class="smrt-address-input__field-row-group" data-smrt-part="row">
      {#if fields.includes('city')}
        <div class="smrt-address-input__field-row smrt-address-input__flex-2" data-smrt-part="field">
          <label for="{name}_city" class="smrt-address-input__field-label" data-smrt-part="label">{fieldLabels.city}</label>
          <input
            id="{name}_city"
            name="{name}[city]"
            type="text"
            placeholder={t(M['ui.address_input.city_placeholder'])}
            value={city}
            {disabled}
            required={required && fields.includes('city')}
            class="smrt-address-input__input"
            data-smrt-part="input"
            class:smrt-address-input__invalid={!!error}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? `${name}-error` : undefined}
            oninput={handleCityInput}
          />
        </div>
      {/if}

      {#if fields.includes('province')}
        <div class="smrt-address-input__field-row smrt-address-input__flex-1" data-smrt-part="field">
          <label for="{name}_province" class="smrt-address-input__field-label" data-smrt-part="label">{fieldLabels.province}</label>
          <select
            id="{name}_province"
            name="{name}[province]"
            value={province}
            {disabled}
            required={required && fields.includes('province')}
            class="smrt-address-input__input smrt-address-input__select"
            data-smrt-part="input"
            class:smrt-address-input__invalid={!!error}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? `${name}-error` : undefined}
            onchange={handleProvinceChange}
          >
            <option value="">{t(L["ui.localized.address_input.select"])}</option>
            {#each provinces as prov (prov.value)}
              <option value={prov.value}>{prov.label}</option>
            {/each}
          </select>
        </div>
      {/if}
    </div>

    <div class="smrt-address-input__field-row-group" data-smrt-part="row">
      {#if fields.includes('postalCode')}
        <div class="smrt-address-input__field-row smrt-address-input__flex-1" data-smrt-part="field">
          <label for="{name}_postal" class="smrt-address-input__field-label" data-smrt-part="label">{fieldLabels.postalCode}</label>
          <input
            id="{name}_postal"
            name="{name}[postalCode]"
            type="text"
            placeholder={t(M['ui.address_input.postal_code_placeholder'])}
            value={postalCode}
            {disabled}
            required={required && fields.includes('postalCode')}
            class="smrt-address-input__input"
            data-smrt-part="input"
            class:smrt-address-input__invalid={!!error}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? `${name}-error` : undefined}
            oninput={handlePostalInput}
          />
        </div>
      {/if}

      {#if fields.includes('country')}
        <div class="smrt-address-input__field-row smrt-address-input__flex-1" data-smrt-part="field">
          <label for="{name}_country" class="smrt-address-input__field-label" data-smrt-part="label">{fieldLabels.country}</label>
          <select
            id="{name}_country"
            name="{name}[country]"
            value={country}
            {disabled}
            required={required && fields.includes('country')}
            class="smrt-address-input__input smrt-address-input__select"
            data-smrt-part="input"
            class:smrt-address-input__invalid={!!error}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? `${name}-error` : undefined}
            onchange={handleCountryChange}
          >
            {#each countries as c (c.value)}
              <option value={c.value}>{c.label}</option>
            {/each}
          </select>
        </div>
      {/if}
    </div>
  </div>

  {#if error}
    <div id={`${name}-error`} class="smrt-address-input__validation-error" data-smrt-part="error" role="alert">{error}</div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-address-input__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2);
  }
  .smrt-address-input__fields {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-4);
  }
  .smrt-address-input__field-row {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
  }
  .smrt-address-input__field-row-group {
    display: flex;
    gap: var(--smrt-spacing-3);
  }
  .smrt-address-input__full-width {
    width: 100%;
  }
  .smrt-address-input__flex-1 {
    flex: 1;
  }
  .smrt-address-input__flex-2 {
    flex: 2;
  }
  .smrt-address-input__input {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-address-input__input:disabled {
    cursor: not-allowed;
  }
  .smrt-address-input__select {
    cursor: pointer;
  }
  .smrt-address-input__validation-error {
    margin-top: var(--smrt-spacing-1);
  }
  @media (max-width: 600px) {
    .smrt-address-input__field-row-group {
      flex-direction: column;
    }
  }
}

@layer smrt.theme {
  .smrt-address-input__fields {
    background: var(--smrt-color-surface-container-low);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
  }
  .smrt-address-input__fields.smrt-address-input__mode {
    border-color: var(--smrt-color-tertiary);
    background: var(--smrt-color-tertiary-container);
  }
  .smrt-address-input__field-label {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    font-weight: var(--smrt-typography-body-small-weight, 500);
    color: var(--smrt-color-on-surface-variant);
    text-transform: uppercase;
    letter-spacing: 0.025em;
  }
  .smrt-address-input__input {
    font-size: var(--smrt-typography-body-large-size, 1rem);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
    transition: all var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-address-input__input:focus {
    outline: none;
    border-color: var(--smrt-color-primary);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-primary) 10%, transparent);
  }
  .smrt-address-input__input:disabled {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-address-input__input.smrt-address-input__invalid {
    border-color: var(--smrt-color-error);
  }
  .smrt-address-input__validation-error {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-error);
  }
}

</style>
