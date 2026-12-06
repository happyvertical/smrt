<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { NumberInput } from '@happyvertical/smrt-svelte/forms';
import {
  CurrencySelect,
  FieldLabel,
  Input,
  Select,
  Switch,
} from '@happyvertical/smrt-ui/forms';
import { getModel } from '../catalog/index.ts';
import { enumLabel } from '../data/format.ts';
import {
  defaultTaxCode,
  EXAMPLE_TAX_CODES,
  type SampleTaxCode,
  SEEDED_TAX_CODES,
} from '../data/money.ts';
import { fractionToPercent, percentToFraction } from '../fields/percent.ts';
import type { AppSettings, TaxRounding } from '../settings/app-settings.ts';

interface AppSettingsProps {
  value: AppSettings;
  onchange: (next: AppSettings) => void;
  /** Keeps element ids unique when more than one editor is on the page. */
  idPrefix?: string;
}

let { value, onchange, idPrefix = 'app-settings' }: AppSettingsProps = $props();

/** Suggestions for the payment terms; any text is accepted. */
const TERMS = $derived([
  i18n.t(M['planner.copy.due_on_receipt_7bd760']),
  i18n.t(M['planner.copy.net_15_85758f']),
  i18n.t(M['planner.copy.net_30_7423c0']),
  i18n.t(M['planner.copy.net_60_804bac']),
  i18n.t(M['planner.copy.50_deposit_balance_on_completion_afc864']),
]);

const set = (patch: Partial<AppSettings>) => onchange({ ...value, ...patch });

/** The code new documents default to, from the tax rate (smrt's activation). */
const fallback = $derived(defaultTaxCode(value.taxRate));
/** The other codes a line can choose: the seeded ones and the example pack. */
const others = $derived(
  [...SEEDED_TAX_CODES, ...EXAMPLE_TAX_CODES].filter(
    (code) => code.id !== fallback.id,
  ),
);
const taxKindField = getModel('commerce', 'TaxCode')?.fields.find(
  (field) => field.name === 'kind',
);
const kindLabel = (code: SampleTaxCode) =>
  enumLabel(code.kind, taxKindField, i18n.t, i18n.hasMessage);
const generatedTaxPercent = $derived(
  fallback.components[0]
    ? new Intl.NumberFormat(i18n.locale, {
        style: 'percent',
        maximumFractionDigits: 6,
      }).format(Number(fallback.components[0].percent) / 100)
    : undefined,
);
const fallbackName = $derived(
  generatedTaxPercent === undefined
    ? kindLabel(fallback)
    : i18n.t(M['planner.settings.tax.default_code'], {
        rate: generatedTaxPercent,
      }),
);
const rates = (code: SampleTaxCode) =>
  code.components.map((part) => part.name).join(' + ') ||
  i18n.t(M['planner.copy.no_tax_reported_as_value1_376b6c'], {
    value1: kindLabel(code),
  });
const fallbackRates = $derived(
  generatedTaxPercent === undefined
    ? rates(fallback)
    : i18n.t(M['planner.settings.tax.component'], {
        rate: generatedTaxPercent,
      }),
);
</script>

<div class="smrt-app-settings__root" data-smrt-component="AppSettings">
  <div class="smrt-app-settings__field" data-smrt-part="field">
    <FieldLabel for="{idPrefix}-currency" label={i18n.t(M["planner.copy.currency_3ac1a9"])} />
    <CurrencySelect
      id="{idPrefix}-currency"
      value={value.currency}
      onchange={(event) => set({ currency: event.currentTarget.value })}
    />
  </div>

  <div class="smrt-app-settings__percent" data-smrt-part="field">
    <NumberInput
      name="{idPrefix}-tax-rate"
      label={i18n.t(M["planner.copy.default_tax_rate_40cadb"])}
      min={0}
      step={0.01}
      value={fractionToPercent(value.taxRate)}
      onchange={(percent) => set({ taxRate: percentToFraction(percent) ?? 0 })}
    />
    <span class="smrt-app-settings__percent-sign" data-smrt-part="value" aria-hidden="true">%</span>
  </div>

  <div class="smrt-app-settings__field" data-smrt-part="field">
    <FieldLabel for="{idPrefix}-rounding" label={i18n.t(M["planner.copy.tax_rounding_ab8fb4"])} />
    <Select
      id="{idPrefix}-rounding"
      value={value.taxRounding}
      onchange={(event) =>
        set({ taxRounding: event.currentTarget.value as TaxRounding })}
    >
      <option value="line">{i18n.t(M["planner.copy.per_line_141de1"])}</option>
      <option value="document">{i18n.t(M["planner.copy.once_per_document_0feaeb"])}</option>
    </Select>
  </div>

  <div class="smrt-app-settings__field smrt-app-settings__switch" data-smrt-part="field">
    <Switch
      checked={value.pricesIncludeTax}
      onchange={(event) =>
        set({ pricesIncludeTax: event.currentTarget.checked })}
      label={i18n.t(M["planner.copy.prices_include_tax_a8e706"])}
    />
    <small>
      {value.pricesIncludeTax
        ? i18n.t(M["planner.copy.a_line_s_amount_is_what_the_customer_pays_tax_is_part_o_24d409"])
        : i18n.t(M["planner.copy.tax_is_added_on_top_of_each_line_s_amount_bd0107"])}
    </small>
  </div>

  <div class="smrt-app-settings__field" data-smrt-part="field">
    <FieldLabel for="{idPrefix}-terms" label={i18n.t(M["planner.copy.default_payment_terms_914757"])} />
    <Input
      id="{idPrefix}-terms"
      type="text"
      list="{idPrefix}-terms-options"
      autocomplete="off"
      placeholder={i18n.t(M["planner.copy.not_set_4895f7"])}
      value={value.paymentTerms}
      oninput={(event) => set({ paymentTerms: event.currentTarget.value })}
    />
    <datalist id="{idPrefix}-terms-options">
      {#each TERMS as term (term)}
        <option value={term}></option>
      {/each}
    </datalist>
  </div>
</div>

<section class="smrt-app-settings__tax-codes" aria-labelledby="{idPrefix}-tax-codes" data-smrt-component="AppSettings">
  <h3 id="{idPrefix}-tax-codes">{i18n.t(M["planner.copy.tax_codes_4794ed"])}</h3>
  <p class="smrt-app-settings__meta" data-smrt-part="meta">
    {i18n.t(M["planner.copy.new_documents_use_48ade2"])} <strong>{fallbackName}</strong> ({fallbackRates}{i18n.t(M["planner.copy.from_the_default_tax_rate_a_line_can_choose_another_cod_ac2c73"])}
  </p>
  <ul>
    {#each others as code (code.id)}
      <li data-tax-code={code.code}>
        <span class="smrt-app-settings__name" data-smrt-part="title">{code.components.length ? code.name : kindLabel(code)}</span>
        <span class="smrt-app-settings__rates" data-smrt-part="description">{rates(code)}</span>
      </li>
    {/each}
  </ul>
  <p class="smrt-app-settings__meta" data-smrt-part="meta">
    {i18n.t(M["planner.copy.the_country_codes_are_smrt_s_examples_check_they_apply__210116"])}
  </p>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-app-settings__root {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: var(--smrt-spacing-4);
    align-items: end;
  }
  .smrt-app-settings__field {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-app-settings__percent {
    display: flex;
    align-items: flex-end;
    gap: var(--smrt-spacing-2);
  }
  .smrt-app-settings__percent :global([data-smrt-component="NumberInput"]) {
    flex: 1;
  }
  .smrt-app-settings__percent-sign {
    padding-bottom: var(--smrt-spacing-2);
  }
  .smrt-app-settings__tax-codes {
    display: grid;
    gap: var(--smrt-spacing-2);
    margin-top: var(--smrt-spacing-4);
  }
  .smrt-app-settings__tax-codes h3,
  .smrt-app-settings__tax-codes p {
    margin: 0;
  }
  .smrt-app-settings__tax-codes ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: var(--smrt-spacing-1) var(--smrt-spacing-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-app-settings__tax-codes li {
    display: grid;
  }
}

@layer smrt.theme {
  .smrt-app-settings__percent-sign {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-app-settings__switch small,
  .smrt-app-settings__meta {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-app-settings__tax-codes .smrt-app-settings__rates {
    font-size: 0.875rem;
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
