<script lang="ts">
import { untrack } from 'svelte';
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '../../../i18n/context.svelte.js';
import type { CodeSelectOption } from '../code-select-types.js';
import {
  CountrySelect,
  CurrencySelect,
  Form,
  FormGroup,
  ProvinceSelect,
} from '../index.js';

let {
  kind = 'currency',
  initial = '',
  country = 'CA',
  options,
  readOnly = false,
  disabled = false,
  fieldsetDisabled = false,
  locale = 'en',
  snapshot,
}: {
  kind?: 'currency' | 'country' | 'province';
  initial?: string;
  country?: string;
  options?: readonly CodeSelectOption[];
  readOnly?: boolean;
  disabled?: boolean;
  fieldsetDisabled?: boolean;
  locale?: string;
  snapshot?: I18nSnapshot;
} = $props();
let value = $state(untrack(() => initial));
const i18n = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect.pre(() => {
  i18n.snapshot = snapshot;
});
</script>
<Form id="external" preventDefault={false}><span></span></Form>
<fieldset disabled={fieldsetDisabled}>
<FormGroup label="Code" id="code">
{#if kind === 'currency'}<CurrencySelect id="code" name="code" form="external" required bind:value {options} {readOnly} {disabled} {locale} />
{:else if kind === 'country'}<CountrySelect id="code" name="code" form="external" required bind:value {options} {readOnly} {disabled} {locale} />
{:else}<ProvinceSelect id="code" name="code" form="external" required bind:value {country} {options} {readOnly} {disabled} {locale} />{/if}
</FormGroup>
</fieldset>
<output aria-label="Bound value">{value}</output>
