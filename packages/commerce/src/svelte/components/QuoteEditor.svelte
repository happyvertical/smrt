<script lang="ts">
import type { CodeSelectOption } from '@happyvertical/smrt-ui/forms';
import {
  CurrencySelect,
  Form,
  FormGroup,
  Input,
  Select,
  Textarea,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { Snippet } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import type { HTMLFormAttributes } from 'svelte/elements';
import { M as B } from '../../i18n/component-messages.js';
import type { MoneyHeaderDisplay } from '../invoices/money-editor.js';
import { Q } from '../quote-i18n.js';
import {
  type QuoteDocumentKind,
  type QuoteDraftValues,
  type QuoteFieldNames,
  quoteFieldNames,
  quoteMinorText,
} from '../quote-types.js';

/** Narrow native attributes and Svelte attachment keys; avoids recursive HTML prop unions. */
export interface QuoteFormAttributes {
  /** Native form identity and encoding. */
  id?: string;
  /** Optional multipart encoding for file controls composed through extensions. */
  enctype?: HTMLFormAttributes['enctype'];
  /** Native autocomplete setting. */
  autocomplete?: HTMLFormAttributes['autocomplete'];
  /** Svelte attachments, including caller-owned form-retry attachment. */
  [key: symbol]: Attachment<HTMLFormElement>;
}

/** Native quotation/estimate editor; caller retains data, authority and retry identity. */
export interface Props {
  /** Explicit domain of the document. */
  kind: QuoteDocumentKind;
  /** Server-rendered values, including rejected input strings. */
  values: QuoteDraftValues;
  /** Available authorized counterparties. */
  counterparties: { id: string; label: string }[];
  /** Native form destination; no routes are supplied by Commerce. */
  action: string;
  /** Native method (POST by default). */
  method?: 'post' | 'get';
  /** Caller-owned repeated hidden values, such as tenant/request/predecessor IDs. */
  hiddenFields?: { name: string; value: string }[];
  /** Override payload field names for existing endpoints. */
  names?: Partial<QuoteFieldNames>;
  /** Field errors keyed by canonical names or line ID plus field (e.g. a.description). */
  errors?: Record<string, string>;
  /** Server failure/uncertain outcome explanation; never clears the form. */
  message?: string;
  /** Presentation capability only; the server must enforce authorization. */
  readonly?: boolean;
  /** Disable writes while the caller handles a request. */
  busy?: boolean;
  /** Native submitter name and action values. Removal appends the stable line ID. */
  intents?: { name: string; save: string; add: string; removePrefix: string };
  /** Text overrides, including Client terminology. */
  labels?: { title?: string; counterparty?: string; save?: string };
  /** Caller-restricted currency choices; omitted uses the shared ISO defaults. */
  currencyOptions?: readonly CodeSelectOption[];
  /** Optional navigation destination. */
  cancelHref?: string;
  /** Caller form enhancement; native submission remains enabled unless handler prevents it. */
  onsubmit?: HTMLFormAttributes['onsubmit'];
  /** Caller-controlled form attributes/attachments (e.g. createAttachmentKey for form-retry). */
  formAttributes?: QuoteFormAttributes;
  /** Domain-specific fields, such as allocation or source-selection controls. */
  extensions?: Snippet;
  /** Authorized attachment composition; this component never loads private files. */
  attachments?: Snippet;
  /** Explicit v2 stored header facts; this editor never recomputes them. */
  money?: MoneyHeaderDisplay;
  /** Native field name for the explicit document mode. */
  moneyFieldName?: string;
}
let {
  kind,
  values,
  counterparties,
  action,
  method = 'post',
  hiddenFields = [],
  names = {},
  errors = {},
  message,
  readonly = false,
  busy = false,
  intents = {
    name: 'intent',
    save: 'save',
    add: 'addLine',
    removePrefix: 'removeLine:',
  },
  labels = {},
  currencyOptions,
  cancelHref,
  onsubmit,
  formAttributes = {},
  extensions,
  attachments,
  money,
  moneyFieldName = 'lineAmountType',
}: Props = $props();
const i18n = useI18n();
const { t } = i18n;
const fields = $derived({ ...quoteFieldNames, ...names });
function lineAmountTypeText(
  lineAmountType: MoneyHeaderDisplay['lineAmountType'],
): string {
  return t(
    Q[
      lineAmountType === 'inclusive'
        ? 'commerce.quote.tax_inclusive'
        : lineAmountType === 'exclusive'
          ? 'commerce.quote.tax_exclusive'
          : 'commerce.quote.no_tax'
    ],
  );
}
function normalizedMoneyText(value: string): string | null {
  if (!/^\d+(?:\.\d+)?$/u.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return `${whole.replace(/^0+(?=\d)/u, '') || '0'}.${fraction.replace(/0+$/u, '') || '0'}`;
}
function calculatedTaxError(
  enteredTax: string,
  hasLines: boolean,
  header: MoneyHeaderDisplay | undefined,
  headerCurrency: string,
): string | undefined {
  if (!header || !hasLines) return undefined;
  const calculatedTax = quoteMinorText({
    currency: headerCurrency,
    minorUnitDigits: header.minorUnitDigits,
    amountMinor: header.taxMinor,
  });
  return normalizedMoneyText(enteredTax) ===
    normalizedMoneyText(calculatedTax ?? '')
    ? undefined
    : t(B['commerce.labels.tax_must_match_calculated_line_tax']);
}
const moneyTaxError = $derived.by(() =>
  calculatedTaxError(
    values.tax,
    values.lines.length > 0,
    money,
    values.currency,
  ),
);
const title = $derived(
  labels.title ??
    t(
      Q[
        kind === 'vendor-quotation'
          ? 'commerce.quote.vendor'
          : 'commerce.quote.estimate'
      ],
    ),
);
</script>

<section class="smrt-quote-editor__root" aria-label={title} data-smrt-component="QuoteEditor">
  <h2>{title}</h2>
  <p>{t(Q[kind === 'vendor-quotation' ? 'commerce.quote.vendor_hint' : 'commerce.quote.estimate_hint'])}</p>
  {#if money}<p>{t(Q['commerce.quote.money_amounts_are'], { amountType: lineAmountTypeText(money.lineAmountType) })}</p>{#if money.lineAmountType === 'inclusive' && money.taxMinor !== 0}<p>{t(Q['commerce.quote.money_includes_tax'], { amount: quoteMinorText({currency: values.currency, minorUnitDigits: money.minorUnitDigits, amountMinor: money.taxMinor}) })}</p>{/if}{/if}
  {#if readonly}<p>{t(Q['commerce.quote.readonly'])}</p>{/if}
  {#if message}<p role="alert">{message}</p>{/if}
  <Form {...formAttributes} {action} {method} {onsubmit} preventDefault={false}>
    {#each hiddenFields as field}<Input type="hidden" name={field.name} value={field.value} />{/each}
    {#if money}<Input type="hidden" name={moneyFieldName} value={money.lineAmountType} />{/if}
    <fieldset disabled={readonly || busy}>
      <legend>{title}</legend>
      {#if !readonly}<div class="smrt-quote-editor__actions" data-smrt-part="actions"><Button type="submit" name={intents.name} value={intents.save} density="touch">{labels.save ?? t(Q['commerce.quote.save'])}</Button></div>{/if}
      <FormGroup label={labels.counterparty ?? t(Q[kind === 'vendor-quotation' ? 'commerce.quote.vendor_party' : 'commerce.quote.customer_party'])} error={errors.counterpartyId} required>
        <Select name={fields.counterpartyId} value={values.counterpartyId} required density="touch">
          <option value="">{t(Q['commerce.quote.choose'])}</option>
          {#if values.counterpartyId && !counterparties.some(party => party.id === values.counterpartyId)}<option value={values.counterpartyId}>{values.counterpartyId}</option>{/if}
          {#each counterparties as party}<option value={party.id}>{party.label}</option>{/each}
        </Select>
      </FormGroup>
      {#each [{key:'reference',label:'commerce.quote.reference'}, {key:'date',label:'commerce.quote.date'}, {key:'validUntil',label:'commerce.quote.expiry'}, {key:'currency',label:'commerce.quote.currency'}, {key:'total',label:'commerce.quote.total'}, {key:'tax',label:'commerce.quote.tax'}] as field}
        <FormGroup label={t(Q[field.label as keyof typeof Q])} error={field.key === 'tax' ? errors.tax ?? moneyTaxError : errors[field.key]}>
          {#if field.key === 'currency'}
            <CurrencySelect name={fields.currency} value={values.currency} options={currencyOptions} locale={i18n.locale} readOnly={readonly} disabled={busy} density="touch" />
          {:else}
            <Input name={fields[field.key as keyof QuoteFieldNames]} value={values[field.key as 'reference']} inputmode={field.key === 'total' || field.key === 'tax' ? 'decimal' : undefined} density="touch" />
          {/if}
        </FormGroup>
      {/each}
      {#each [{key:'scope',label:'commerce.quote.scope'}, {key:'inclusions',label:'commerce.quote.inclusions'}, {key:'exclusions',label:'commerce.quote.exclusions'}, {key:'reason',label:'commerce.quote.reason'}] as field}
        <FormGroup label={t(Q[field.label as keyof typeof Q])} error={errors[field.key]}>
          <Textarea name={fields[field.key as keyof QuoteFieldNames]} value={values[field.key as 'scope']} />
        </FormGroup>
      {/each}
      <h3>{t(Q['commerce.quote.lines'])}</h3>
      {#each values.lines as line, index (line.id)}
        <fieldset>
          <legend>{t(Q['commerce.quote.line'], {number: index + 1})}</legend>
          <Input type="hidden" name={fields.lineId} value={line.id} />
          <FormGroup label={t(Q['commerce.quote.description'])} error={errors[`${line.id}.description`]}><Input name={fields.lineDescription} value={line.description} density="touch" /></FormGroup>
          <FormGroup label={t(Q['commerce.quote.quantity'])} error={errors[`${line.id}.quantity`]}><Input name={fields.lineQuantity} value={line.quantity} inputmode="decimal" density="touch" /></FormGroup>
          <FormGroup label={t(Q['commerce.quote.rate'])} error={errors[`${line.id}.unitRate`]}><Input name={fields.lineUnitRate} value={line.unitRate} inputmode="decimal" density="touch" /></FormGroup>
          {#if !readonly}<Button type="submit" name={intents.name} value={`${intents.removePrefix}${line.id}`} formnovalidate variant="secondary" density="touch">{t(Q['commerce.quote.remove'], {number: index + 1})}</Button>{/if}
        </fieldset>
      {:else}<p>{t(Q['commerce.quote.empty_lines'])}</p>{/each}
      {#if !readonly}<Button type="submit" name={intents.name} value={intents.add} formnovalidate variant="secondary" density="touch">{t(Q['commerce.quote.add'])}</Button>{/if}
      {@render extensions?.()}
    </fieldset>
    {#if cancelHref}<Button href={cancelHref} variant="secondary" density="touch">{t(Q['commerce.quote.cancel'])}</Button>{/if}
  </Form>
  {#if attachments}
    <fieldset class="smrt-quote-editor__attachments" data-smrt-part="group" disabled={readonly || busy}>
      {@render attachments()}
    </fieldset>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-quote-editor__attachments {
    min-width: 0;
    margin: 0;
    padding: 0;
  }
  .smrt-quote-editor__root {
    max-width: 48rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  fieldset {
    min-width: 0;
    margin-block: var(--smrt-spacing-4, 1rem);
    padding: var(--smrt-spacing-4, 1rem);
  }
  .smrt-quote-editor__actions {
    margin-top: var(--smrt-spacing-4, 1rem);
  }
}

@layer smrt.theme {
  .smrt-quote-editor__attachments {
    border: 0;
  }
  .smrt-quote-editor__root {
    color: var(--smrt-color-on-surface);
  }
  fieldset {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md, 0.5rem);
  }
}

</style>
