<script lang="ts">
import {
  ErrorSummary,
  Form,
  FormActionBar,
  FormGroup,
  Input,
  Textarea,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { HTMLFormAttributes } from 'svelte/elements';
import {
  SELLER_IDENTITY_FIELD_NAMES as NAMES,
  SELLER_DETAIL_LIMITS,
} from '../../seller-identity-form.js';
import { M } from '../i18n.js';
import type { PartyFormEnhance, PartyFormTransport } from '../party-types.js';

/** One tax the business may hold a registration number for. */
export interface SellerIdentityTax {
  /** The tax component the number belongs to. */
  taxComponentId: string;
  /** Name printed beside the number, such as GST. */
  label: string;
  /** Current registration number, or blank when there is none. */
  number: string;
}

/** Current seller details shown in the form. */
export interface SellerIdentityFormValues {
  /** Legal name printed on invoices. */
  legalName?: string;
  /** Printed business address, with line breaks. */
  address?: string;
  /** Contact email printed on invoices. */
  email?: string;
  /** Contact phone number printed on invoices. */
  phone?: string;
  /** Default instructions for paying an invoice. */
  paymentInstructions?: string;
}

/** Messages returned by the server. */
export interface SellerIdentityFormErrors {
  /** Message for the whole form. */
  form?: string;
  /** Messages keyed by field. */
  fields?: Partial<Record<keyof SellerIdentityFormValues, string>>;
}

/** Props for the native, SSR-safe seller details form. */
export interface Props {
  /** Current or server-retained values. */
  values?: SellerIdentityFormValues;
  /** Taxes to offer a registration number field for. */
  taxes?: readonly SellerIdentityTax[];
  /** Caller-owned native form action, method, tokens and submit intent. */
  transport?: Pick<
    PartyFormTransport,
    'action' | 'method' | 'hiddenFields' | 'intentName' | 'saveIntent'
  >;
  /** Form and field errors returned by the server. */
  errors?: SellerIdentityFormErrors;
  /** Shows the values without a save button. */
  readOnly?: boolean;
  /** Progressive-enhancement hook such as SvelteKit's `enhance`. */
  enhance?: PartyFormEnhance;
  /** Native submit handler. */
  onsubmit?: HTMLFormAttributes['onsubmit'];
}

const {
  values = {},
  taxes = [],
  transport = {},
  errors = {},
  readOnly = false,
  enhance,
  onsubmit,
}: Props = $props();

const { t } = useI18n();
const errorList = $derived(
  Object.entries(errors.fields ?? {})
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([controlId, message]) => ({ controlId, message })),
);

function attachEnhance(form: HTMLFormElement) {
  const handle = enhance?.(form);
  return () => handle?.destroy?.();
}
</script>

<Form
  class="smrt-seller-identity-form__form"
  action={transport.action}
  method={transport.method ?? 'post'}
  preventDefault={false}
  stagedReview={false}
  {onsubmit}
  {@attach attachEnhance}
>
  {#each Object.entries(transport.hiddenFields ?? {}) as [name, value] (name)}
    <Input interaction={false} type="hidden" {name} {value} />
  {/each}
  {#if errors.form}<p class="smrt-seller-identity-form__error" role="alert" data-smrt-part="error">{errors.form}</p>{/if}
  <ErrorSummary errors={errorList} />

  <FormGroup label={t(M['commerce.seller_identity.legal_name'])} error={errors.fields?.legalName}>
    <Input name={NAMES.legalName} value={values.legalName ?? ''} maxlength={SELLER_DETAIL_LIMITS.legalName} autocomplete="organization" readonly={readOnly} />
  </FormGroup>
  <FormGroup label={t(M['commerce.seller_identity.address'])} error={errors.fields?.address}>
    <Textarea name={NAMES.address} value={values.address ?? ''} rows={4} maxlength={SELLER_DETAIL_LIMITS.address} readonly={readOnly} />
  </FormGroup>
  <div class="smrt-seller-identity-form__grid" data-smrt-part="group">
    <FormGroup label={t(M['commerce.seller_identity.email'])} error={errors.fields?.email}>
      <Input name={NAMES.email} type="email" value={values.email ?? ''} maxlength={SELLER_DETAIL_LIMITS.email} readonly={readOnly} />
    </FormGroup>
    <FormGroup label={t(M['commerce.seller_identity.phone'])} error={errors.fields?.phone}>
      <Input name={NAMES.phone} type="tel" value={values.phone ?? ''} maxlength={SELLER_DETAIL_LIMITS.phone} readonly={readOnly} />
    </FormGroup>
    {#each taxes as tax (tax.taxComponentId)}
      <div data-smrt-part="group">
        <Input interaction={false} type="hidden" name={NAMES.taxComponentId} value={tax.taxComponentId} />
        <Input interaction={false} type="hidden" name={NAMES.taxLabel} value={tax.label} />
        <FormGroup label={t(M['commerce.seller_identity.tax_number'], { tax: tax.label })}>
          <Input name={NAMES.taxNumber} value={tax.number} readonly={readOnly} />
        </FormGroup>
      </div>
    {/each}
  </div>
  <FormGroup label={t(M['commerce.seller_identity.payment_instructions'])} hint={t(M['commerce.seller_identity.payment_instructions_hint'])} error={errors.fields?.paymentInstructions}>
    <Textarea name={NAMES.paymentInstructions} value={values.paymentInstructions ?? ''} rows={4} maxlength={SELLER_DETAIL_LIMITS.paymentInstructions} readonly={readOnly} />
  </FormGroup>

  {#if !readOnly}
    <FormActionBar label={t(M['commerce.seller_identity.actions'])}>
      <Button type="submit" name={transport.intentName ?? 'intent'} value={transport.saveIntent ?? 'save'}>{t(M['commerce.seller_identity.save'])}</Button>
    </FormActionBar>
  {/if}
</Form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  :global(.smrt-seller-identity-form__form) {
    display: grid;
    gap: var(--smrt-spacing-4);
    min-inline-size: 0;
  }
  .smrt-seller-identity-form__grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--smrt-spacing-4);
  }
  .smrt-seller-identity-form__error {
    margin: 0;
    padding: var(--smrt-spacing-4);
  }
  @media (max-width: 42rem) {
    .smrt-seller-identity-form__grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
}

@layer smrt.theme {
  .smrt-seller-identity-form__error {
    border-inline-start: 4px solid var(--smrt-color-error);
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
    border-radius: var(--smrt-radius-small);
  }
}
</style>
