<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { tick, untrack } from 'svelte';
import {
  type InvoiceDraftFacts,
  prepareInvoiceDraft,
} from '#lib/ui/invoice-preparation.js';
import { modelHref } from '#lib/ui/menu.js';
import type { TransactionDocument } from '#lib/ui/transaction-document.js';
import {
  formatTransactionMoney,
  type TransactionPaper,
} from '#lib/ui/transaction-print.js';
import { goto } from '$app/navigation';
import {
  documentDueDate,
  type InvoiceDraftFields,
} from '../../engine/transaction-draft-fields.ts';
import type {
  DraftRecordIdentity,
  ExistingInvoiceDraft,
  InvoiceDraftDescription,
} from '../../engine/transaction-drafts.ts';
import { M } from '../../i18n/messages.js';
import TransactionPrint from './TransactionPrint.svelte';

let {
  sale,
  paper,
  backHref,
  invoices,
  template,
  previewDefaults,
  attemptId,
}: {
  sale: TransactionDocument;
  paper: TransactionPaper;
  backHref: string;
  invoices: ({ model: string; label: string } & Omit<
    InvoiceDraftDescription,
    'review'
  >)[];
  template: { id: string; name: string } | null;
  previewDefaults: Pick<
    InvoiceDraftFields,
    'organization' | 'organizationAddress'
  >;
  attemptId: string | null;
} = $props();

const i18n = useI18n();
const { t } = i18n;
let activePaper = $state(untrack(() => paper));
let target = $state(untrack(() => invoices[0]?.model ?? ''));
const destination = $derived(
  invoices.find((invoice) => invoice.model === target),
);
type DraftOption = Omit<InvoiceDraftDescription, 'review'>;
const defaults = (option: DraftOption | undefined) => ({
  counterparty: sale.header.counterparty ?? '',
  ...(option ? option.defaults : previewDefaults),
});
let facts = $state<InvoiceDraftFacts & InvoiceDraftFields>(
  untrack(() => defaults(destination)),
);
let dueEdited = $state(false);
const dueDate = $derived(
  dueEdited ? facts.dueDate : documentDueDate(facts.date, destination?.dueDays),
);
const selectedBuyer = $derived(
  destination?.customerOptions?.find(({ id }) => id === facts.counterpartyId)
    ?.label,
);
const taxRate = $derived(
  destination?.taxRate === undefined
    ? undefined
    : new Intl.NumberFormat(i18n.locale, {
        style: 'percent',
        maximumFractionDigits: 2,
      }).format(destination.taxRate / 10000),
);
let saving = $state(false);
let clientAttemptId: string | undefined;
let lastPayload: string | undefined;

function startNewAttempt() {
  // randomUUID requires a secure context. getRandomValues also covers HTTP
  // deployments where the browser exposes only that part of Web Crypto.
  if (typeof crypto.randomUUID === 'function') {
    clientAttemptId = crypto.randomUUID();
  } else {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    clientAttemptId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  lastPayload = undefined;
}
let saveProblem = $state<'failed' | 'stale' | 'removed'>();
let recovered = $state<ExistingInvoiceDraft | null>();
let predecessor = $state<ExistingInvoiceDraft>();
const saveProblemKeys = {
  failed: M['app_shell.invoice_preparation.save_failed'],
  stale: M['app_shell.invoice_preparation.save_stale'],
  removed: M['app_shell.invoice_preparation.origin_removed'],
};
const existing = $derived(
  recovered === null ? undefined : (recovered ?? destination?.existing),
);

function invoiceHref({ model, id }: DraftRecordIdentity) {
  const search = backHref.match(/\?.*$/)?.[0] ?? '';
  return `${modelHref(model)}/${encodeURIComponent(id)}${search}`;
}

function chooseDestination(model: string) {
  target = model;
  facts = defaults(invoices.find((invoice) => invoice.model === model));
  dueEdited = false;
  submitted = false;
  saveProblem = undefined;
  recovered = undefined;
  predecessor = undefined;
}
let preview = $state(false);
let submitted = $state(false);
let heading: HTMLHeadingElement | undefined = $state();
let previewRegion: HTMLDivElement | undefined = $state();
const prepared = $derived(
  prepareInvoiceDraft(
    sale,
    {
      organization: facts.organization,
      organizationAddress: facts.organizationAddress,
      counterparty: destination?.counterpartyModel
        ? (selectedBuyer ?? destination.buyerLabel)
        : facts.counterparty,
      counterpartyAddress: facts.counterpartyAddress,
      reference: facts.reference,
      date: facts.date,
      dueDate,
      terms: facts.terms,
      tax: facts.tax,
      discount: facts.discount,
    },
    t(M['app_shell.invoice_preparation.draft']),
  ),
);
const itemSubtotal = $derived(
  prepareInvoiceDraft(sale, {}, '').document?.totals.subtotal,
);
const sourceAmount = $derived(sale.lines[0]?.amount);
const problemKeys = {
  date: M['app_shell.invoice_preparation.invalid_date'],
  money: M['app_shell.invoice_preparation.invalid_money'],
  source: M['app_shell.invoice_preparation.unavailable'],
};

const fields = [
  {
    key: 'organization',
    id: 'from',
    message: M['app_shell.invoice_preparation.organization'],
    type: 'text',
  },
  {
    key: 'counterparty',
    id: 'to',
    message: M['app_shell.invoice_preparation.customer'],
    type: 'text',
  },
  {
    key: 'organizationAddress',
    id: 'from-address',
    message: M['app_shell.invoice_preparation.organization_address'],
    type: 'textarea',
  },
  {
    key: 'counterpartyAddress',
    id: 'to-address',
    message: M['app_shell.invoice_preparation.customer_address'],
    type: 'textarea',
  },
  {
    key: 'reference',
    id: 'reference',
    message: M['app_shell.invoice_preparation.reference'],
    type: 'text',
  },
  {
    key: 'date',
    id: 'date',
    message: M['app_shell.invoice_preparation.invoice_date'],
    type: 'date',
  },
  {
    key: 'dueDate',
    id: 'due-date',
    message: M['app_shell.invoice_preparation.due_date'],
    type: 'date',
  },
  {
    key: 'terms',
    id: 'terms',
    message: M['app_shell.invoice_preparation.terms'],
    type: 'text',
  },
  {
    key: 'tax',
    id: 'tax',
    message: M['app_shell.invoice_preparation.tax'],
    type: 'decimal',
  },
  {
    key: 'discount',
    id: 'discount',
    message: M['app_shell.invoice_preparation.discount'],
    type: 'decimal',
  },
] as const;

async function openPreview(event: SubmitEvent) {
  event.preventDefault();
  submitted = true;
  if (!prepared.document) return;
  preview = true;
  await tick();
  previewRegion?.focus();
}

async function saveDraft() {
  submitted = true;
  saveProblem = undefined;
  if (
    !destination ||
    !attemptId ||
    !prepared.document ||
    saving ||
    (existing &&
      (!predecessor ||
        predecessor.id !== existing.id ||
        predecessor.generation !== existing.generation))
  )
    return;
  saving = true;
  const { revision, fields } = destination;
  const model = destination.model;
  const values = { ...facts, dueDate };
  const submittedFacts: InvoiceDraftFields = {};
  for (const field of fields) {
    const value = values[field];
    if (value !== undefined) submittedFacts[field] = value;
  }
  try {
    const payload = {
      targetModel: model,
      expectedRevision: revision,
      afterRecordId: predecessor?.id,
      afterGeneration: predecessor?.generation,
      facts: submittedFacts,
    };
    const payloadKey = JSON.stringify(payload);
    if (lastPayload !== undefined && lastPayload !== payloadKey)
      startNewAttempt();
    lastPayload = payloadKey;

    const response = await fetch(
      `/api/shell/invoice-drafts/${encodeURIComponent(sale.model)}/${encodeURIComponent(sale.id)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          attemptId: clientAttemptId ?? attemptId,
        }),
      },
    );
    if (!response.ok) {
      saveProblem = response.status === 409 ? 'stale' : 'failed';
      if (response.status === 409) {
        const conflict = await response.json().catch(() => null);
        if (conflict?.reason === 'invoice-origin-removed') {
          startNewAttempt();
          recovered = null;
          predecessor = undefined;
          saveProblem = 'removed';
        }
      }
      return;
    }
    const result = await response.json();
    if (
      result.model !== model ||
      typeof result.id !== 'string' ||
      !/^[A-Za-z0-9_.:-]{1,128}$/.test(result.id) ||
      ['.', '..', 'new'].includes(result.id)
    ) {
      saveProblem = 'failed';
      return;
    }
    const invoice = { model, id: result.id };
    if (result.reused === true) {
      if (!Number.isSafeInteger(result.generation) || result.generation < 0) {
        saveProblem = 'failed';
        return;
      }
      recovered = { ...invoice, generation: result.generation };
      predecessor = undefined;
      return;
    }
    await goto(invoiceHref(invoice));
  } catch {
    saveProblem = 'failed';
  } finally {
    saving = false;
  }
}

async function editDraft() {
  preview = false;
  await tick();
  heading?.focus();
}
</script>

<svelte:head>
  {#if !preview}<title>{t(M['app_shell.invoice_preparation.title'])}</title>{/if}
</svelte:head>

{#if preview && prepared.document}
  <div bind:this={previewRegion} tabindex="-1" class="smrt-app-shell__invoice-preparation__preview">
    <TransactionPrint
      document={prepared.document}
      kind="invoice"
      issues={prepared.document.issues}
      paper={activePaper}
      {backHref}
      backLabel={t(M['app_shell.invoice_preparation.edit_draft'])}
      onBack={editDraft}
      onPaperChange={(value) => (activePaper = value)}
    />
  </div>
{:else}
  <main class="smrt-app-shell__invoice-preparation smrt-app-shell__transaction-print__screen-only">
    <div class="smrt-app-shell__invoice-preparation__inner">
      <a href={backHref}>{t(M['app_shell.invoice_preparation.back_to_sale'])}</a>
      <header>
        <h1 bind:this={heading} tabindex="-1">{t(M['app_shell.invoice_preparation.title'])}</h1>
        <p>{t(destination ? M['app_shell.invoice_preparation.review_saved'] : M['app_shell.invoice_preparation.review_fields'])}</p>
      </header>
      <div class="smrt-app-shell__invoice-preparation__card">
        <h2>{sale.title}</h2>
        <dl class="smrt-app-shell__invoice-preparation__facts">
          <dt>{t(M['app_shell.invoice_preparation.sale_date'])}</dt>
          <dd>{sale.header.date ?? t(M['app_shell.invoice_preparation.missing'])}</dd>
          <dt>{t(M['app_shell.invoice_preparation.sale_customer'])}</dt>
          <dd>{sale.header.counterparty ?? t(M['app_shell.invoice_preparation.missing'])}</dd>
          {#if itemSubtotal}
            <dt>{t(M['app_shell.invoice_preparation.item_subtotal'])}</dt>
            <dd>{formatTransactionMoney(itemSubtotal, i18n.locale)}</dd>
          {/if}
        </dl>
        <p>{t(M['app_shell.invoice_preparation.source_items'])}</p>
      </div>
      <form class="smrt-app-shell__invoice-preparation__card" onsubmit={openPreview}>
        <h2>{t(M['app_shell.invoice_preparation.review_title'])}</h2>
        {#if invoices.length > 1}
          <div class="smrt-app-shell__invoice-preparation__field">
            <label for="invoice-destination">{t(M['app_shell.invoice_preparation.destination'])}</label>
            <select id="invoice-destination" value={target} disabled={saving} onchange={(event) => chooseDestination(event.currentTarget.value)}>
              {#each invoices as invoice (invoice.model)}
                <option value={invoice.model}>{invoice.label}</option>
              {/each}
            </select>
          </div>
        {/if}
        {#if existing}
          <p role="status">{t(recovered ? M['app_shell.invoice_preparation.recovered'] : M['app_shell.invoice_preparation.existing'])}</p>
          <p><a href={invoiceHref(existing)}>{t(M['app_shell.invoice_preparation.open_existing'])}</a></p>
          {#if !predecessor}
            <button type="button" class="smrt-app-shell__invoice-preparation__submit" onclick={() => {
              startNewAttempt();
              predecessor = existing;
              saveProblem = undefined;
            }}>{t(M['app_shell.invoice_preparation.create_another'])}</button>
          {/if}
        {/if}
        {#if sourceAmount}
          <p id="invoice-draft-amount-help">{t(M['app_shell.invoice_preparation.amount_help'], { currency: sourceAmount.currency })}</p>
        {/if}
        <div class="smrt-app-shell__invoice-preparation__fields">
          {#if destination?.counterpartyModel && destination.customerOptions?.length}
            <div class="smrt-app-shell__invoice-preparation__field">
              <label for="invoice-draft-customer">{t(M['app_shell.invoice_preparation.customer'])}</label>
              <select id="invoice-draft-customer" bind:value={facts.counterpartyId} disabled={saving}>
                <option value="">{t(M['app_shell.invoice_preparation.no_customer_link'])}</option>
                {#each destination.customerOptions as customer (customer.id)}
                  <option value={customer.id}>{customer.label}</option>
                {/each}
              </select>
            </div>
          {/if}
          {#each fields.filter(({ key }) => !destination || (key !== 'reference' && destination.fields.includes(key))) as field (field.key)}
            <div class="smrt-app-shell__invoice-preparation__field">
              <label for={`invoice-draft-${field.id}`}>{t(field.message)}</label>
              {#if field.type === 'textarea'}
                <textarea id={`invoice-draft-${field.id}`} rows="2" maxlength="500" disabled={saving} bind:value={facts[field.key]}></textarea>
              {:else if field.key === 'dueDate'}
                <input id={`invoice-draft-${field.id}`} type="date" value={dueDate ?? ''} disabled={saving} oninput={(event) => {
                  dueEdited = true;
                  facts.dueDate = event.currentTarget.value;
                }} />
              {:else if field.type === 'date'}
                <input id={`invoice-draft-${field.id}`} type="date" disabled={saving} bind:value={facts[field.key]} />
              {:else}
                <input
                  id={`invoice-draft-${field.id}`}
                  type="text"
                  disabled={saving}
                  inputmode={field.type === 'decimal' ? 'decimal' : undefined}
                  maxlength={field.type === 'decimal' ? 24 : 200}
                  aria-describedby={field.type === 'decimal' ? 'invoice-draft-amount-help' : undefined}
                  bind:value={facts[field.key]}
                />
              {/if}
              {#if field.key === 'tax' && taxRate !== undefined}
                <small>{t(M['app_shell.invoice_preparation.tax_basis'], { rate: taxRate })}</small>
              {/if}
            </div>
          {/each}
        </div>
        {#if submitted && prepared.problem}
          <p role="alert">{t(problemKeys[prepared.problem])}</p>
        {/if}
        {#if saveProblem}
          <p role="alert">{t(saveProblemKeys[saveProblem])}</p>
        {/if}
        {#if destination && (!existing || predecessor)}
          <button type="button" class="smrt-app-shell__invoice-preparation__submit" disabled={saving} onclick={saveDraft}>
            {t(saving ? M['app_shell.invoice_preparation.saving'] : M['app_shell.invoice_preparation.save'])}
          </button>
        {/if}
        <button type="submit" class="smrt-app-shell__invoice-preparation__submit" disabled={saving}>{t(M['app_shell.invoice_preparation.preview'])}</button>
        {#if !destination}<p>{t(M['app_shell.invoice_preparation.unsaved_preview'])}</p>{/if}
      </form>
      {#if !destination}
      <section class="smrt-app-shell__invoice-preparation__card">
        <h2>{t(M['app_shell.invoice_preparation.keep_records'])}</h2>
        {#if template}
          <p>{t(M['app_shell.invoice_preparation.add_template'], { template: template.name })}</p>
          <a href={`/templates?template=${encodeURIComponent(template.id)}`}>{t(M['app_shell.invoice_preparation.templates'])}</a>
        {:else}
          <p>
            {sourceAmount
              ? t(M['app_shell.invoice_preparation.incompatible_currency'], { currency: sourceAmount.currency })
              : t(M['app_shell.invoice_preparation.currency_missing'])}
          </p>
        {/if}
      </section>
      {/if}
    </div>
  </main>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__invoice-preparation {
    min-block-size: 100dvh;
    padding: var(--smrt-spacing-lg, 1rem) var(--smrt-spacing-md, 0.75rem) var(--smrt-spacing-2xl, 2rem);
  }
  .smrt-app-shell__invoice-preparation__inner {
    max-inline-size: 44rem;
    margin-inline: auto;
  }
  .smrt-app-shell__invoice-preparation__inner header {
    margin-block: var(--smrt-spacing-lg, 1rem);
  }
  .smrt-app-shell__invoice-preparation :is(h1, h2, p) {
    margin: 0 0 var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-app-shell__invoice-preparation__card {
    padding: clamp(var(--smrt-spacing-md, 0.75rem), 3vw, var(--smrt-spacing-xl, 1.5rem));
    margin-block-end: var(--smrt-spacing-md, 0.75rem);
  }
  .smrt-app-shell__invoice-preparation__facts {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-md, 0.75rem);
  }
  .smrt-app-shell__invoice-preparation__facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .smrt-app-shell__invoice-preparation__fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--smrt-spacing-md, 0.75rem) var(--smrt-spacing-lg, 1rem);
    margin-block-end: var(--smrt-spacing-lg, 1rem);
  }
  .smrt-app-shell__invoice-preparation__field label {
    display: block;
  }
  .smrt-app-shell__invoice-preparation__field :is(input, textarea, select) {
    inline-size: 100%;
    min-block-size: max(var(--smrt-control-height, 2.5rem), var(--smrt-touch-target-min, 2.75rem));
    padding: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-sm, 0.5rem);
    box-sizing: border-box;
  }
  .smrt-app-shell__invoice-preparation__field textarea {
    resize: vertical;
  }
  .smrt-app-shell__invoice-preparation__submit {
    min-block-size: var(--smrt-touch-target-min, 2.75rem);
    margin-block: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-sm, 0.5rem);
    padding: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-md, 0.75rem);
    cursor: pointer;
  }
  @media (max-width: 30rem) {
    .smrt-app-shell__invoice-preparation__fields {
      grid-template-columns: 1fr;
    }
  }
  @media print {
    .smrt-app-shell__invoice-preparation {
      display: none;
    }
  }
}

@layer smrt.theme {
  .smrt-app-shell__invoice-preparation {
    background: var(--smrt-color-surface-container-low, Canvas);
    color: var(--smrt-color-on-surface, CanvasText);
    font: 1rem / 1.5 system-ui, sans-serif;
  }
  .smrt-app-shell__invoice-preparation h1 {
    font-size: clamp(1.6rem, 4vw, 2.2rem);
  }
  .smrt-app-shell__invoice-preparation h2 {
    font-size: 1.2rem;
  }
  .smrt-app-shell__invoice-preparation a {
    color: var(--smrt-color-primary, LinkText);
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }
  .smrt-app-shell__invoice-preparation__card {
    background: var(--smrt-color-surface, Canvas);
    border: thin solid var(--smrt-color-outline-variant, GrayText);
    border-radius: var(--smrt-radius-md, 0.5rem);
  }
  .smrt-app-shell__invoice-preparation__field label {
    font-weight: 600;
  }
  .smrt-app-shell__invoice-preparation__field :is(input, textarea, select) {
    border: thin solid var(--smrt-color-outline, GrayText);
    border-radius: var(--smrt-radius-sm, 0.25rem);
    background: var(--smrt-color-surface, Field);
    color: var(--smrt-color-on-surface, FieldText);
    font: inherit;
  }
  .smrt-app-shell__invoice-preparation__submit {
    border: thin solid transparent;
    border-radius: var(--smrt-radius-sm, 0.25rem);
    background: var(--smrt-color-primary, ButtonFace);
    color: var(--smrt-color-on-primary, ButtonText);
    font: inherit;
  }
  .smrt-app-shell__invoice-preparation__preview:focus {
    outline: none;
  }
}
</style>
