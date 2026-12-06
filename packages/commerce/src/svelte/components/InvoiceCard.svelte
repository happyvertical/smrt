<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as B, localizeStatus } from '../../i18n/component-messages.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * InvoiceCard - Invoice list/grid card
 * refactored for Material 3
 *
 * Compact card view for displaying invoices in lists.
 */

import { ripple } from '@happyvertical/smrt-ui';
import type { Snippet } from 'svelte';
import {
  formatInvoiceMinorUnits,
  type RetainedInvoiceCardView,
} from '../invoice-display.js';
import type { InvoiceData } from '../types.js';

/** Props for InvoiceCard component */
export interface LegacyInvoiceCardProps {
  /** Invoice data */
  invoice: InvoiceData;
  /** Currency code */
  currency?: 'CAD' | 'USD';
  /** Navigation href */
  href?: string;
  /** Click handler */
  onclick?: () => void;
}

/** Exact retained card branch. */
export interface RetainedInvoiceCardProps {
  /** Caller-authoritative retained card. */
  retained: RetainedInvoiceCardView;
  /** Navigation href. */
  href?: string;
  /** Renders caller-owned retained evidence. */
  details?: Snippet<[RetainedInvoiceCardView]>;
}

/** Legacy decimal-major card or exact retained card. */
export type Props = LegacyInvoiceCardProps | RetainedInvoiceCardProps;

const props: Props = $props();
const retained = $derived('retained' in props ? props.retained : null);
const invoice = $derived(retained ?? (props as LegacyInvoiceCardProps).invoice);
const currency = $derived(
  retained?.currency ?? (props as LegacyInvoiceCardProps).currency ?? 'CAD',
);
const href = $derived(props.href);
const onclick = $derived('onclick' in props ? props.onclick : undefined);
const details = $derived('details' in props ? props.details : undefined);

// This legacy InvoiceData display contract uses major-unit amounts.
// Convert integer minor-unit model values in the caller adapter.
function formatMoney(amount: number): string {
  return new Intl.NumberFormat(i18n.locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(amount);
}

const amountText = $derived(
  retained
    ? formatInvoiceMinorUnits(retained.totalMinor, retained.currency)
    : formatMoney((invoice as InvoiceData).totalAmount),
);

// Format date
function formatDate(date: Date | string | null | undefined): string {
  if (!date) return '';
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat(i18n.locale, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

// Map status to M3 classes
const statusClass = $derived.by(() => {
  switch (invoice.status) {
    case 'paid':
      return 'smrt-invoice-card__status-paid';
    case 'overdue':
      return 'smrt-invoice-card__status-error';
    case 'sent':
      return 'smrt-invoice-card__status-info';
    case 'viewed':
      return 'smrt-invoice-card__status-info';
    case 'cancelled':
      return 'smrt-invoice-card__status-error';
    default:
      return 'smrt-invoice-card__status-default';
  }
});

// Check if overdue
const isOverdue = $derived.by(() => {
  if (retained) return false;
  if (invoice.status === 'paid' || invoice.status === 'cancelled') return false;
  if (!invoice.dueDate) return false;
  const due =
    typeof invoice.dueDate === 'string'
      ? new Date(invoice.dueDate)
      : invoice.dueDate;
  return due < new Date();
});
const statusLabel = $derived(
  retained?.statusLabel ??
    (isOverdue || invoice.status === 'overdue'
      ? t(B['commerce.invoice_card.overdue'])
      : localizeStatus(invoice.status, t)),
);
</script>

{#if href}
  <a class="smrt-invoice-card__root" {href} use:ripple data-smrt-component="InvoiceCard">
    <div class="smrt-invoice-card__header" data-smrt-part="header">
      <span class="smrt-invoice-card__title" data-smrt-part="title">{invoice.invoiceNumber}</span>
      <span class="smrt-invoice-card__status {isOverdue ? 'smrt-invoice-card__status-error' : statusClass}" data-smrt-part="status">
        {statusLabel}
      </span>
    </div>

    <div class="smrt-invoice-card__body" data-smrt-part="body">
      {#if invoice.customerName}
        <span class="smrt-invoice-card__customer" data-smrt-part="label">{invoice.customerName}</span>
      {/if}
      <span class="smrt-invoice-card__amount" data-smrt-part="value">{amountText}</span>
    </div>

    <div class="smrt-invoice-card__footer" data-smrt-part="footer">
      <span class="smrt-invoice-card__issue-date" data-smrt-part="meta">{formatDate(invoice.issueDate)}</span>
      {#if invoice.dueDate}
        <span class="smrt-invoice-card__due-date" data-smrt-part="meta" class:smrt-invoice-card__overdue={isOverdue}>
          {t(B["commerce.invoice_card.due"])} {formatDate(invoice.dueDate)}
        </span>
      {/if}
    </div>
    {#if retained}{@render details?.(retained)}{/if}
  </a>
{:else if retained}
  <article class="smrt-invoice-card__root" data-smrt-component="InvoiceCard">
    <div class="smrt-invoice-card__header" data-smrt-part="header">
      <span class="smrt-invoice-card__title" data-smrt-part="title">{invoice.invoiceNumber}</span>
      <span class="smrt-invoice-card__status {statusClass}" data-smrt-part="status">{retained.statusLabel}</span>
    </div>
    <div class="smrt-invoice-card__body" data-smrt-part="body">
      {#if invoice.customerName}<span class="smrt-invoice-card__customer" data-smrt-part="label">{invoice.customerName}</span>{/if}
      <span class="smrt-invoice-card__amount" data-smrt-part="value">{amountText}</span>
    </div>
    <div class="smrt-invoice-card__footer" data-smrt-part="footer">
      <span class="smrt-invoice-card__issue-date" data-smrt-part="meta">{formatDate(invoice.issueDate)}</span>
      {#if invoice.dueDate}<span class="smrt-invoice-card__due-date" data-smrt-part="meta">{t(B["commerce.invoice_card.due"])} {formatDate(invoice.dueDate)}</span>{/if}
    </div>
    {@render details?.(retained)}
  </article>
{:else}
  <!-- raw-primitive-allow: large pressable invoice card wrapping rich header/body/footer content with use:ripple, a structural selection control no Button primitive should own (mirrors the href anchor branch) -->
  <button type="button" class="smrt-invoice-card__root" onclick={onclick} use:ripple data-smrt-component="InvoiceCard">
    <div class="smrt-invoice-card__header" data-smrt-part="header">
      <span class="smrt-invoice-card__title" data-smrt-part="title">{invoice.invoiceNumber}</span>
      <span class="smrt-invoice-card__status {isOverdue ? 'smrt-invoice-card__status-error' : statusClass}" data-smrt-part="status">
        {statusLabel}
      </span>
    </div>

    <div class="smrt-invoice-card__body" data-smrt-part="body">
      {#if invoice.customerName}
        <span class="smrt-invoice-card__customer" data-smrt-part="label">{invoice.customerName}</span>
      {/if}
      <span class="smrt-invoice-card__amount" data-smrt-part="value">{amountText}</span>
    </div>

    <div class="smrt-invoice-card__footer" data-smrt-part="footer">
      <span class="smrt-invoice-card__issue-date" data-smrt-part="meta">{formatDate(invoice.issueDate)}</span>
      {#if invoice.dueDate}
        <span class="smrt-invoice-card__due-date" data-smrt-part="meta" class:smrt-invoice-card__overdue={isOverdue}>
          {t(B["commerce.invoice_card.due"])} {formatDate(invoice.dueDate)}
        </span>
      {/if}
    </div>
  </button>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-invoice-card__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-4);
    cursor: pointer;
    width: 100%;
    position: relative;
    overflow: hidden;
  }
  .smrt-invoice-card__header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .smrt-invoice-card__status {
    display: inline-flex;
    padding: 0 var(--smrt-spacing-2);
    height: 20px;
    align-items: center;
  }
  .smrt-invoice-card__body {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
  }
  .smrt-invoice-card__footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
}

@layer smrt.theme {
  .smrt-invoice-card__root {
    background-color: var(--smrt-color-surface-container-low);
    border-radius: var(--smrt-radius-large);
    text-decoration: none;
    color: var(--smrt-color-on-surface);
    transition: 
      background-color var(--smrt-duration-normal, 200ms) var(--smrt-easing-standard, cubic-bezier(0.2, 0, 0, 1)),
      box-shadow var(--smrt-duration-normal, 200ms) var(--smrt-easing-standard, cubic-bezier(0.2, 0, 0, 1));
    text-align: left;
    border: none;
    box-shadow: var(--smrt-elevation-1);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-invoice-card__root {
      transition: none;
    }
  }
  .smrt-invoice-card__root:hover {
    background-color: var(--smrt-color-surface-container-high);
    box-shadow: var(--smrt-elevation-2);
  }
  .smrt-invoice-card__title {
    font: var(--smrt-typography-label-large-font);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    color: var(--smrt-color-on-surface);
  }
  .smrt-invoice-card__status {
    font: var(--smrt-typography-label-small-font);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    border-radius: var(--smrt-radius-full);
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }
  /* Status Badge Colors */
  .smrt-invoice-card__status-default {
    background-color: var(--smrt-color-surface-variant);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-invoice-card__status-paid {
    background-color: var(--smrt-color-secondary-container);
    color: var(--smrt-color-on-secondary-container);
  }
  .smrt-invoice-card__status-info {
    background-color: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-invoice-card__status-error {
    background-color: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
  }
  .smrt-invoice-card__customer {
    font: var(--smrt-typography-body-small-font);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-invoice-card__amount {
    font: var(--smrt-typography-headline-small-font);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    color: var(--smrt-color-on-surface);
    font-variant-numeric: tabular-nums;
  }
  .smrt-invoice-card__footer {
    font: var(--smrt-typography-body-small-font);
    color: var(--smrt-color-on-surface-variant);
    opacity: 0.8;
  }
  .smrt-invoice-card__due-date.smrt-invoice-card__overdue {
    color: var(--smrt-color-error);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
}

</style>
