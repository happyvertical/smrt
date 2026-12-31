<script lang="ts">
import { FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount } from 'svelte';
import { M } from '../../lib/i18n/cookbook.js';
import { localToday } from './local-today.js';

type Column = { value: string; label: string; header?: string };
type Region = { key: string; label: string; columns: readonly Column[] };
type Field = {
  key: string;
  label: string;
  required?: boolean;
  question?: string;
  alternative?: string;
};

let {
  role,
  label,
  regions,
  fields,
  values = {},
  buyers = [],
  loadBuyersHref,
}: {
  role: 'opening' | 'sales';
  label: string;
  regions: readonly Region[];
  fields: readonly Field[];
  values?: Readonly<Record<string, string>>;
  buyers?: readonly string[];
  loadBuyersHref?: string;
} = $props();

const { t } = useI18n();
let selectedRegion = $state('');
let selections = $state<Record<string, string>>({});
// Opening stock is nearly always counted today; the person can change it.
let today = $state('');
onMount(() => {
  today = localToday();
});
const region = $derived(
  regions.find(
    ({ key }) => key === (selectedRegion || values[role + '.region']),
  ),
);
const groupBuyerDate = $derived(
  (selections['sales.transaction'] ?? values['sales.transaction']) ===
    'buyer_date',
);
const buyerColumn = $derived(
  selections['sales.buyerColumn'] ?? values['sales.buyerColumn'] ?? '',
);
const selectedBuyers = $derived.by(() => {
  try {
    const value: unknown = JSON.parse(values['sales.buyers'] ?? '[]');
    if (Array.isArray(value))
      return new Set(
        value.filter((name): name is string => typeof name === 'string'),
      );
  } catch {
    /* A failed review may contain an invalid choice. */
  }
  return new Set<string>();
});
const availableBuyers = $derived(
  groupBuyerDate && buyerColumn === values['sales.buyerColumn']
    ? [...new Set([...buyers, ...selectedBuyers])]
    : [],
);
// The sheet's own answers, before the person changes anything, so a field does
// not jump to another group while it is being filled in.
const given = $derived((key: string) =>
  selectedRegion && selectedRegion !== values[role + '.region']
    ? ''
    : (values[role + '.' + key] ?? ''),
);
const asked = $derived(
  fields.filter((field) => field.required && !given(field.key)),
);
const matched = $derived(fields.filter((field) => given(field.key)));
const extra = $derived(
  fields.filter((field) => !field.required && !given(field.key)),
);
// A code or name column is a fallback for a sheet without product names.
const productAsked = $derived(
  role === 'sales' &&
    !['product', 'productKey', 'sku'].some((key) => given(key)),
);
const matchedSummary = $derived(
  matched
    .map(({ key, label }) => {
      const value = given(key);
      const column = region?.columns.find((item) => item.value === value);
      return `${label}: ${column?.header || column?.label || values[role + '.' + key + '.value'] || (value === 'value' ? '' : (fields.find((field) => field.key === key)?.alternative ?? ''))}`;
    })
    .join(' · '),
);
/** One value for the whole sheet is the usual answer when no column has it. */
function answer(field: Field) {
  const chosen = selections[role + '.' + field.key];
  if (chosen !== undefined) return chosen;
  return (
    given(field.key) ||
    (field.required && field.alternative && field.key !== 'transaction'
      ? 'value'
      : '')
  );
}
function changeRegion(event: Event) {
  selectedRegion = (event.currentTarget as HTMLSelectElement).value || 'skip';
  selections = {};
}
</script>

<fieldset>
  <legend>{label}</legend>
  {#if role === 'sales'}<p>{t(M['cookbook.workbook.sales_effect'])}</p>{/if}
  <FormGroup label={t(M['cookbook.workbook.role_sheet'])}>
    <Select name={role + '.region'} value={values[role + '.region'] ?? ''} onchange={changeRegion}>
      <option value="">{t(M['cookbook.workbook.skip_sheet'])}</option>
      {#each regions as item (item.key)}
        <option value={item.key}>{item.label}</option>
      {/each}
    </Select>
  </FormGroup>
  {#if region}
    {#if asked.length || productAsked}<h3>{t(M['cookbook.workbook.asked'])}</h3>{/if}
    <div class="columns">
      {#each asked as field (field.key)}{@render column(field)}{/each}
      {#if productAsked}{#each extra.filter(({ key }) => key === 'product') as field (field.key)}{@render column(field)}{/each}{/if}
      {#if role === 'sales' && groupBuyerDate}
        <FormGroup label={t(M['cookbook.workbook.buyer_column'])} required>
          <Select name="sales.buyerColumn" value={buyerColumn} required onchange={(event) => {
            selections['sales.buyerColumn'] = (event.currentTarget as HTMLSelectElement).value;
          }}>
            <option value="">{t(M['cookbook.native.choose_option'])}</option>
            {#each region.columns as column (column.value)}<option value={column.value}>{column.label}</option>{/each}
          </Select>
        </FormGroup>
        {#if loadBuyersHref}
          <Button type="submit" variant="secondary" formaction={loadBuyersHref} formnovalidate disabled={!buyerColumn}>{t(M['cookbook.workbook.load_buyers'])}</Button>
        {/if}
        {#if availableBuyers.length}
          <fieldset class="buyers">
            <legend>{t(M['cookbook.workbook.choose_buyers'])}</legend>
            <p>{t(M['cookbook.workbook.buyer_date_hint'])}</p>
            <input type="hidden" name="sales.buyerList" value="1" />
            {#each availableBuyers as buyer (buyer)}
              <label><input type="checkbox" name="sales.buyer" value={buyer} checked={selectedBuyers.has(buyer)} /> {buyer}</label>
            {/each}
          </fieldset>
        {/if}
      {/if}
      {#if role === 'opening'}
        <FormGroup label={t(M['cookbook.workbook.opening_date'])} required>
          <Input name="openingOn" type="date" value={values.openingOn || today} required />
        </FormGroup>
      {/if}
    </div>
    {#if matched.length}
      <details>
        <summary><strong>{t(M['cookbook.workbook.matched'])}</strong> <span>{matchedSummary}</span></summary>
        <div class="columns">{#each matched as field (field.key)}{@render column(field)}{/each}</div>
      </details>
    {/if}
    <details>
      <summary>{t(M['cookbook.workbook.more_options'])}</summary>
      <div class="columns">
        {#each extra.filter(({ key }) => !(productAsked && key === 'product')) as field (field.key)}{@render column(field)}{/each}
        <FormGroup label={t(M['cookbook.workbook.last_row'])} hint={t(M['cookbook.workbook.last_row_hint'])}>
          <Input name={role + '.lastRow'} type="number" min={2} step={1} value={values[role + '.lastRow'] ?? ''} />
        </FormGroup>
      </div>
    </details>
  {/if}
</fieldset>

{#snippet column(field: Field)}
  {@const name = role + '.' + field.key}
  {@const current = answer(field)}
  <div>
    <FormGroup label={field.label} required={field.required} hint={field.question}>
      <Select {name} value={current} required={field.required} onchange={(event) => {
        selections[name] = (event.currentTarget as HTMLSelectElement).value;
      }}>
        <option value="">{t(M['cookbook.native.choose_option'])}</option>
        {#if field.alternative}<option value="value">{field.alternative}</option>{/if}
        {#if field.key === 'transaction'}<option value="buyer_date">{t(M['cookbook.workbook.buyer_date'])}</option>{/if}
        {#each region?.columns ?? [] as item (item.value)}
          <option value={item.value}>{item.label}</option>
        {/each}
      </Select>
    </FormGroup>
    {#if current === 'value' && field.key !== 'transaction'}
      <FormGroup label={field.label + ' · ' + t(M['cookbook.workbook.enter_value'])} required>
        <Input name={name + '.value'} value={values[name + '.value'] ?? ''} maxlength={100} required placeholder={field.key === 'currency' ? 'USD' : undefined} />
      </FormGroup>
    {/if}
  </div>
{/snippet}

<style>
  fieldset { display: grid; min-inline-size: 0; gap: var(--smrt-spacing-3); padding: var(--smrt-spacing-4); }
  fieldset { border: var(--smrt-card-border, var(--smrt-hairline)); border-radius: var(--smrt-panel-radius, var(--smrt-radius-medium)); }
  legend { font-weight: 600; padding-inline: var(--smrt-spacing-2); }
  h3, p { margin: 0; }
  h3 { font: var(--smrt-typography-title-medium-font); }
  p, summary span { color: var(--smrt-color-on-surface-variant); }
  summary { cursor: pointer; }
  details[open] > summary { margin-block-end: var(--smrt-spacing-3); }
  .columns { display: grid; gap: var(--smrt-spacing-3); grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); }
  .buyers { grid-column: 1 / -1; }
</style>
