<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B } from '../../i18n/component-messages.js';

const { t } = useI18n();

/**
 * LeadCreateForm — host-driven manual Lead intake surface.
 *
 * The host supplies source and owner choices, handles persistence and dedupe,
 * and reports any duplicate or service error back through props.
 */
import { Form, FormGroup, Input, Select } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import type {
  LeadCreateDraft,
  LeadListItemView,
  LeadSourceOptionView,
  SalesRepOptionView,
} from '../types.js';

/** Props for {@link LeadCreateForm}. */
export interface Props {
  /** Representatives available for initial assignment. */
  reps?: SalesRepOptionView[];
  /** Open-string acquisition source choices supplied by the host. */
  sourceOptions?: LeadSourceOptionView[];
  /** Disable submission and editing during a host mutation. */
  busy?: boolean;
  /** Host-reported create failure. */
  error?: string;
  /** Possible duplicate returned by host dedupe. */
  duplicate?: LeadListItemView;
  /** Create a lead using the validated form draft. */
  onSubmit?: (draft: LeadCreateDraft) => void;
  /** Cancel intake. */
  onCancel?: () => void;
}

let {
  reps = [],
  sourceOptions = [],
  busy = false,
  error,
  duplicate,
  onSubmit,
  onCancel,
}: Props = $props();

let name = $state('');
let email = $state('');
let contactName = $state('');
let phone = $state('');
let organizationName = $state('');
let sourceKind = $state('');
let sourceId = $state('');
let ownerRepId = $state('');
let validationError = $state('');

const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

function submit() {
  if (busy) return;
  const normalizedName = name.trim();
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedName) {
    validationError = B['sales.lead_create_form.name_is_required'];
    return;
  }
  if (!normalizedEmail && !phone.trim()) {
    validationError =
      B['sales.lead_create_form.enter_an_email_address_or_phone_number'];
    return;
  }
  if (normalizedEmail && !validEmail(normalizedEmail)) {
    validationError = B['sales.lead_create_form.enter_a_valid_email_address'];
    return;
  }
  validationError = '';
  onSubmit?.({
    name: normalizedName,
    email: normalizedEmail || undefined,
    contactName: contactName.trim() || undefined,
    phone: phone.trim() || undefined,
    organizationName: organizationName.trim() || undefined,
    sourceKind: sourceKind || sourceOptions[0]?.value || 'manual',
    sourceId: sourceId.trim() || undefined,
    ownerRepId: ownerRepId || undefined,
  });
}
</script>

<section class="smrt-lead-create-form__root" aria-label={t(B["sales.lead_create_form.create_lead"])} data-smrt-component="LeadCreateForm">
  <Form class="sales-lead-create__form" onsubmit={submit}>
    <FormGroup label={t(B["sales.lead_create_form.lead_name"])} required>
      <Input value={name} required disabled={busy} oninput={(event) => (name = event.currentTarget.value)} />
    </FormGroup>
    <FormGroup label={t(B["sales.lead_create_form.email"])}>
      <Input type="email" value={email} disabled={busy} oninput={(event) => (email = event.currentTarget.value)} />
    </FormGroup>
    <FormGroup label={t(B["sales.lead_create_form.phone"])}>
      <Input type="tel" value={phone} disabled={busy} oninput={(event) => (phone = event.currentTarget.value)} />
    </FormGroup>
    <FormGroup label={t(B["sales.lead_create_form.contact_name"])}>
      <Input value={contactName} disabled={busy} oninput={(event) => (contactName = event.currentTarget.value)} />
    </FormGroup>
    <FormGroup label={t(B["sales.lead_create_form.organization"])}>
      <Input value={organizationName} disabled={busy} oninput={(event) => (organizationName = event.currentTarget.value)} />
    </FormGroup>
    {#if sourceOptions.length > 0}
      <FormGroup label={t(B["sales.lead_create_form.source"])}>
        <Select value={sourceKind || sourceOptions[0].value} disabled={busy} onchange={(event) => (sourceKind = event.currentTarget.value)}>
          {#each sourceOptions as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </Select>
      </FormGroup>
    {/if}
    <FormGroup label={t(B["sales.lead_create_form.source_reference"])}>
      <Input value={sourceId} disabled={busy} oninput={(event) => (sourceId = event.currentTarget.value)} />
    </FormGroup>
    {#if reps.length > 0}
      <FormGroup label={t(B["sales.lead_create_form.owner"])}>
        <Select value={ownerRepId} disabled={busy} onchange={(event) => (ownerRepId = event.currentTarget.value)}>
          <option value="">{t(B["sales.lead_create_form.unassigned"])}</option>
          {#each reps as rep (rep.id)}
            <option value={rep.id}>{rep.name}</option>
          {/each}
        </Select>
      </FormGroup>
    {/if}
    {#if validationError || error}
      <p class="smrt-lead-create-form__error" data-smrt-part="message" role="alert">{validationError ? t(validationError) : error}</p>
    {/if}
    {#if duplicate}
      <p class="smrt-lead-create-form__duplicate" data-smrt-part="message" role="status">{t(B["sales.lead_create_form.possible_duplicate"])} {duplicate.name}</p>
    {/if}
    <div class="smrt-lead-create-form__actions" data-smrt-part="actions">
      {#if onCancel}
        <Button type="button" variant="secondary" disabled={busy} onclick={() => onCancel?.()}>{t(B["sales.lead_create_form.cancel"])}</Button>
      {/if}
      <Button type="submit" variant="primary" disabled={busy}>{t(B["sales.lead_create_form.create_lead"])}</Button>
    </div>
  </Form>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  :global(.sales-lead-create__form) {
    display: grid;
    gap: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-lead-create-form__actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-lead-create-form__error {
    margin: 0;
  }
  .smrt-lead-create-form__duplicate {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-lead-create-form__error {
    color: var(--smrt-color-error);
  }
  .smrt-lead-create-form__duplicate {
    color: var(--smrt-color-warning);
  }
}

</style>
