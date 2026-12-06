<script lang="ts">
import { CurrencyDisplay } from '@happyvertical/smrt-ui';
import { Form, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M as B } from '../../i18n/component-messages.js';
import { presentationMessages as P } from '../../i18n/presentation-messages.js';
import { M } from '../i18n.js';
import {
  calculateMoneyEditorDraft,
  formatMoneyEditorPercent,
  type MoneyEditorProps,
  moneyEditorFieldNames,
} from '../invoices/money-editor.js';
import type { InvoiceEditorProps } from '../invoices/types.js';

/** The invoice editor's form; the v2 money model is the only invoice model. */
export interface Props extends InvoiceEditorProps {}

let {
  action,
  method = 'post',
  money,
  canEdit = true,
  pending = false,
  hiddenFields = [],
  intentField = 'intent',
  saveIntent = 'save',
  saveLabel,
  onsubmit,
}: Props = $props();
const i18n = useI18n();
const { t } = i18n;

const names = $derived({ ...moneyEditorFieldNames, ...money.names });
// The selector owns a local pending choice until the native form submits.
// svelte-ignore state_referenced_locally
let lineAmountType = $state(money.draft.lineAmountType);
// svelte-ignore state_referenced_locally
let lines = $state([...money.draft.lines]);
let modeConfirmed = $state(false);
const frozen = $derived(money.frozen === true);
const editable = $derived(canEdit && !frozen);
// Issued documents display only their server-authoritative snapshot; never recalculate it.
const calculation = $derived(
  frozen
    ? null
    : calculateMoneyEditorDraft(
        { ...money.draft, lineAmountType, lines },
        money.taxCodes,
        (key) => t(P[key as keyof typeof P] ?? key),
      ),
);
const result = $derived(calculation?.valid ? calculation.result : null);
const stored = $derived(money.stored);
const totals = $derived(
  frozen && stored
    ? stored
    : result
      ? {
          lineAmountType,
          roundingScope: money.draft.roundingScope,
          subtotalMinor: result.subtotalMinor,
          discountTotalMinor: result.discountTotalMinor,
          taxMinor: result.taxMinor,
          totalMinor: result.totalMinor,
          taxes: result.taxes.map((tax) => {
            const code = money.taxCodes.find(
              (candidate) => candidate.id === tax.taxCodeId,
            );
            const component = code?.components.find(
              (candidate) => candidate.taxComponentId === tax.taxComponentId,
            );
            return {
              id: `${tax.taxCodeId}:${tax.taxComponentId ?? ''}`,
              taxComponentId: tax.taxComponentId,
              name:
                code?.componentNames?.[tax.taxComponentId ?? ''] ??
                code?.name ??
                code?.code ??
                'Tax',
              percent: component?.percent ?? '0',
              taxableMinor: tax.taxableMinor,
              taxMinor: tax.taxMinor,
            };
          }),
        }
      : null,
);

function inheritedHint(line: MoneyEditorProps['draft']['lines'][number]) {
  const code = money.taxCodes.find(
    (candidate) => candidate.id === line.inheritedTaxCodeId,
  );
  if (!code) return t(B['commerce.money_invoice_editor.no_tax_code']);
  const source =
    line.inheritedTaxCodeSource === 'exempt-customer'
      ? t(B['commerce.money_invoice_editor.tax_source_exempt_customer'])
      : line.inheritedTaxCodeSource === 'customer'
        ? t(B['commerce.money_invoice_editor.tax_source_customer'])
        : line.inheritedTaxCodeSource === 'product'
          ? t(B['commerce.money_invoice_editor.tax_source_product'])
          : t(B['commerce.money_invoice_editor.tax_source_app']);
  return `${code.code} · ${source}`;
}

function groupedTaxes(
  taxes: readonly {
    id: string;
    taxComponentId?: string | null;
    name: string;
    percent: string;
    taxableMinor: number;
    taxMinor: number;
  }[],
) {
  const rows = new Map<
    string,
    {
      id: string;
      taxComponentId?: string | null;
      name: string;
      percent: string;
      taxableMinor: number;
      taxMinor: number;
    }
  >();
  for (const tax of taxes) {
    const key = `${tax.taxComponentId ?? tax.id}\u0000${tax.name}\u0000${tax.percent}`;
    const current = rows.get(key);
    if (current) {
      current.taxableMinor += tax.taxableMinor;
      current.taxMinor += tax.taxMinor;
    } else rows.set(key, { ...tax });
  }
  return [...rows.values()];
}

function patchLine(
  index: number,
  patch: Partial<MoneyEditorProps['draft']['lines'][number]>,
) {
  lines[index] = { ...lines[index], ...patch };
}

function changeDiscount(index: number, event: Event) {
  const discountType = (event.currentTarget as HTMLSelectElement)
    .value as MoneyEditorProps['draft']['lines'][number]['discountType'];
  patchLine(index, { discountType, discountValue: '' });
}

function changeTaxCode(index: number, event: Event) {
  const taxCodeId = (event.currentTarget as HTMLSelectElement).value;
  patchLine(index, {
    taxCodeId: taxCodeId || null,
    taxMode: taxCodeId ? 'override' : 'inherit',
  });
}

function changeMode(event: Event) {
  const next = (event.currentTarget as HTMLSelectElement)
    .value as typeof lineAmountType;
  if (next === lineAmountType) return;
  if (
    money.draft.lines.length > 0 &&
    !modeConfirmed &&
    typeof window !== 'undefined' &&
    !window.confirm(
      t(
        B[
          'commerce.money_invoice_editor.keep_the_prices_as_typed_and_recompute_tax'
        ],
      ),
    )
  ) {
    (event.currentTarget as HTMLSelectElement).value = lineAmountType;
    return;
  }
  modeConfirmed = true;
  lineAmountType = next;
}
</script>

<section class="smrt-money-invoice-editor__root" aria-label={t(M['commerce.invoice_money.aria_label'])} data-smrt-component="MoneyInvoiceEditor" data-money-model="v2">
  {#if frozen}
    <p role="status">{t(B["commerce.money_invoice_editor.frozen"])}{money.status ? ` · ${money.status}` : ''}</p>
    {#if money.kind !== 'credit_note'}
      <Button
        type="button"
        disabled={!money.onCreateCreditNote}
        title={money.onCreateCreditNote ? undefined : t(B["commerce.labels.credit_notes_are_not_available_yet"])}
        onclick={money.onCreateCreditNote}
      >{t(M['commerce.invoice_actions.create_credit_note'])}</Button>
    {/if}
  {/if}
  {#if money.sellerTaxRegistrations?.length || money.partyTaxId}
    <p class="smrt-money-invoice-editor__tax-registrations" data-smrt-part="meta">
      {#each money.sellerTaxRegistrations ?? [] as registration}{registration}{#if money.partyTaxId || registration !== money.sellerTaxRegistrations?.at(-1)} · {/if}{/each}
      {#if money.partyTaxId}{money.partyTaxId}{/if}
    </p>
  {/if}
  <Form {action} {method} preventDefault={false} stagedReview={false} {onsubmit} aria-busy={pending}>
    {#each hiddenFields as field}<Input type="hidden" name={field.name} value={field.value} interaction={false} />{/each}
    <fieldset disabled={!editable || pending}>
      <label>
        {t(M['commerce.invoice_money.amounts_are'])}
        <Select name={names.lineAmountType} value={lineAmountType} onchange={changeMode}>
          <option value="exclusive">{t(M['commerce.invoice_money.tax_exclusive'])}</option>
          <option value="inclusive">{t(M['commerce.invoice_money.tax_inclusive'])}</option>
          <option value="none">{t(M['commerce.invoice_money.no_tax'])}</option>
        </Select>
      </label>
      <Input type="hidden" name={names.roundingScope} value={money.draft.roundingScope} interaction={false} />
      {#if money.customerTaxExempt && lineAmountType === 'inclusive'}<p>{t(M['commerce.invoice_money.exempt_inclusive'])}</p>{/if}
      {#each lines as line, index (line.id)}
        <fieldset class="smrt-money-invoice-editor__line" data-smrt-part="group">
          <legend>{t(M['commerce.invoice_money.line'], { number: index + 1 })}</legend>
          <Input type="hidden" name={names.lineId} value={line.id} interaction={false} />
          <label>{t(B["commerce.money_invoice_editor.description"])} <Input name={names.lineDescription} value={line.description} oninput={(event) => patchLine(index, { description: (event.currentTarget as HTMLInputElement).value })} /></label>
          <label>{t(B["commerce.money_invoice_editor.quantity"])} <Input name={names.lineQuantity} value={line.quantity} inputmode="decimal" oninput={(event) => patchLine(index, { quantity: (event.currentTarget as HTMLInputElement).value })} /></label>
          <label>{t(M['commerce.invoice_money.unit_price'])} <Input name={names.lineUnitPrice} value={line.unitPrice} inputmode="decimal" oninput={(event) => patchLine(index, { unitPrice: (event.currentTarget as HTMLInputElement).value })} /></label>
          <label>{t(M['commerce.invoice_money.discount_type'])}
            <Select name={names.lineDiscountType} value={line.discountType} onchange={(event) => changeDiscount(index, event)}>
              <option value="none">{t(B["commerce.money_invoice_editor.none"])}</option><option value="percent">%</option><option value="amount">$</option>
            </Select>
          </label>
          <label>{t(B["commerce.money_invoice_editor.discount"])} <Input name={names.lineDiscountValue} value={line.discountValue} inputmode="decimal" oninput={(event) => patchLine(index, { discountValue: (event.currentTarget as HTMLInputElement).value })} /></label>
          <label>{t(M['commerce.invoice_money.tax_code'])}
            <Select name={names.lineTaxCodeId} value={line.taxMode === 'override' ? line.taxCodeId ?? '' : ''} onchange={(event) => changeTaxCode(index, event)}>
              <option value="">{inheritedHint(line)}</option>
              {#each money.taxCodes as code}<option value={code.id}>{code.code}</option>{/each}
            </Select>
          </label>
          <Input type="hidden" name={names.lineTaxMode} value={line.taxMode} interaction={false} />
          {#if money.customerTaxExempt && line.taxMode === 'override'}<p role="status">{t(M['commerce.invoice_money.exempt_override'])}</p>{/if}
        </fieldset>
      {/each}
    </fieldset>
    {#if editable}<Button type="submit" name={intentField} value={saveIntent} disabled={pending}>{saveLabel ?? t(B["commerce.defaults.save_invoice_draft"])}</Button>{/if}
  </Form>
  {#if !totals}
    <p role="alert">{calculation?.valid || frozen ? t(B["commerce.money_invoice_editor.stored_totals_are_required_for_a_frozen_document"]) : calculation?.message}</p>
  {:else}
    <dl class="smrt-money-invoice-editor__summary" data-smrt-part="summary" aria-live="polite">
      {#if totals.lineAmountType !== 'inclusive' || totals.taxMinor === 0}
        <div><dt>{t(B["commerce.money_invoice_editor.subtotal"])}</dt><dd><CurrencyDisplay amount={totals.subtotalMinor} currency={money.draft.currency} unit="cents" /></dd></div>
      {/if}
      {#if totals.discountTotalMinor !== 0}<div class="smrt-money-invoice-editor__muted" data-smrt-part="row"><dt>{t(M['commerce.invoice_money.includes_discounts'])} <CurrencyDisplay amount={Math.abs(totals.discountTotalMinor)} currency={money.draft.currency} unit="cents" /></dt></div>{/if}
      {#each groupedTaxes(totals.taxes).filter((tax) => tax.taxMinor !== 0) as tax (tax.id)}
        <div class:smrt-money-invoice-editor__muted={totals.lineAmountType === 'inclusive'} data-smrt-part="meta">
          <dt>{totals.lineAmountType === 'inclusive' ? t(B["commerce.money_invoice_editor.includes_name_percent_of"], {name: tax.name, percent: formatMoneyEditorPercent(tax.percent,i18n.locale)}) : t(B["commerce.money_invoice_editor.name_percent_on"], {name: tax.name, percent: formatMoneyEditorPercent(tax.percent,i18n.locale)})} <CurrencyDisplay amount={totals.lineAmountType === 'inclusive' ? tax.taxMinor : tax.taxableMinor} currency={money.draft.currency} unit="cents" /></dt>
          {#if totals.lineAmountType !== 'inclusive'}<dd><CurrencyDisplay amount={tax.taxMinor} currency={money.draft.currency} unit="cents" /></dd>{/if}
        </div>
      {/each}
      {#if totals.roundingScope === 'document'}<div class="smrt-money-invoice-editor__muted" data-smrt-part="row"><dt>{t(M['commerce.invoice_money.rounded_document'])}</dt></div>{/if}
      <div class="smrt-money-invoice-editor__total" data-smrt-part="row"><dt>{t(B["commerce.money_invoice_editor.total"])}</dt><dd><CurrencyDisplay amount={totals.totalMinor} currency={money.draft.currency} unit="cents" /></dd></div>
      {#if totals.lineAmountType === 'inclusive' && totals.taxMinor !== 0 && money.showNetSubtotal}<div><dt>{t(B["commerce.money_invoice_editor.subtotal_excl_tax"])}</dt><dd><CurrencyDisplay amount={totals.subtotalMinor} currency={money.draft.currency} unit="cents" /></dd></div>{/if}
    </dl>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-money-invoice-editor__root, .smrt-money-invoice-editor__root :global([data-smrt-component="Form"]), fieldset, .smrt-money-invoice-editor__line {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-width: 0;
  }
  .smrt-money-invoice-editor__root {
    max-width: 48rem;
    overflow-wrap: anywhere;
  }
  .smrt-money-invoice-editor__summary {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-money-invoice-editor__summary > div {
    display: flex;
    justify-content: space-between;
    gap: var(--smrt-spacing-4);
  }
  .smrt-money-invoice-editor__summary .smrt-money-invoice-editor__total {
    padding-top: var(--smrt-spacing-2);
  }
  dd {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-money-invoice-editor__summary .smrt-money-invoice-editor__muted {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
  .smrt-money-invoice-editor__summary .smrt-money-invoice-editor__total {
    border-top: var(--smrt-hairline-strong);
    font-weight: var(--smrt-typography-weight-semibold);
  }
}

</style>
