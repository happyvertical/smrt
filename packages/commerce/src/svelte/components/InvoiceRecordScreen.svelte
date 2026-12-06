<script lang="ts">
/**
 * InvoiceRecordScreen composes the published generic record screen with
 * commerce's stored-money projection and host-authorized credit-note action.
 * The host loads `data` server-side with `loadInvoiceRecordScreenData()`.
 */
import {
  RecordScreen,
  type RecordScreenProps,
} from '@happyvertical/smrt-svelte/screens';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { formatLocalizedDate } from '@happyvertical/smrt-ui/i18n/format';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { InvoiceRecordScreenData } from '../../invoice-record-screen.js';
import { M } from '../i18n.js';

export interface InvoiceRecordScreenProps {
  /** Generic record-screen wiring owned by the host application. */
  screen: Omit<
    RecordScreenProps,
    'lineItemStoredTotals' | 'extraActions' | 'children'
  >;
  /** Tenant-scoped persisted invoice facts from `loadInvoiceRecordScreenData`. */
  data: InvoiceRecordScreenData;
  /** Result of the host's server-side authorization check. */
  canCreateCreditNote?: boolean;
  /** Host-owned navigation or mutation after an authorized click. */
  onCreateCreditNote?: () => void;
}

let {
  screen,
  data,
  canCreateCreditNote = false,
  onCreateCreditNote,
}: InvoiceRecordScreenProps = $props();
const i18n = useI18n();
const { t } = i18n;

const stockCreditStatuses = new Set([
  'draft',
  'sent',
  'viewed',
  'partial',
  'paid',
  'overdue',
  'cancelled',
  'written_off',
]);

function creditStatusLabel(status: string): string {
  if (!stockCreditStatuses.has(status)) return status;
  const key = `commerce.fields.Invoice.status.values.${status}.label`;
  return i18n.hasMessage(key) ? t(key) : status;
}

function creditIssueDay(issueDate: string): string {
  const day = issueDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  return formatLocalizedDate(day, {
    locale: i18n.locale,
    timeZone: 'UTC',
    options: { dateStyle: 'medium' },
    fallback: day,
  });
}

const showCreditAction = $derived(
  data.kind === 'invoice' &&
    canCreateCreditNote &&
    onCreateCreditNote !== undefined,
);
</script>

{#snippet relatedCredits()}
  {#if data.creditNotes.length > 0}
    <section class="smrt-invoice-record-screen__credits" data-smrt-part="body" aria-label={t(M['commerce.invoice_record.credit_notes'])}>
      <h2>{t(M['commerce.invoice_record.credit_notes'])}</h2>
      <ul>
        {#each data.creditNotes as credit (credit.id)}
          <li>
            <strong>{credit.invoiceNumber}</strong>
            <span>{creditStatusLabel(credit.status)}</span>
            <time datetime={credit.issueDate}>{creditIssueDay(credit.issueDate)}</time>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/snippet}

{#if showCreditAction}
  <RecordScreen {...screen} lineItemStoredTotals={() => data.storedTotals}>
    {#snippet extraActions()}
      <Button variant="secondary" onclick={onCreateCreditNote}>
        {t(M['commerce.invoice_actions.create_credit_note'])}
      </Button>
    {/snippet}
    {#snippet children()}
      {@render relatedCredits()}
    {/snippet}
  </RecordScreen>
{:else}
  <RecordScreen {...screen} lineItemStoredTotals={() => data.storedTotals}>
    {#snippet children()}
      {@render relatedCredits()}
    {/snippet}
  </RecordScreen>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-invoice-record-screen__credits {
    display: grid;
    gap: var(--smrt-spacing-sm, 0.5rem);
    margin-block-start: var(--smrt-spacing-md, 1rem);
  }
  .smrt-invoice-record-screen__credits h2 {
    margin: 0;
  }
  .smrt-invoice-record-screen__credits ul {
    display: grid;
    gap: var(--smrt-spacing-xs, 0.25rem);
    margin: 0;
    padding-inline-start: 1.25rem;
  }
  .smrt-invoice-record-screen__credits li {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-sm, 0.5rem);
  }
}

@layer smrt.theme {
  .smrt-invoice-record-screen__credits h2 {
    font: var(--smrt-typography-title-small-font);
  }
  .smrt-invoice-record-screen__credits li {
    color: var(--smrt-color-on-surface);
  }
  .smrt-invoice-record-screen__credits li span, .smrt-invoice-record-screen__credits time {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
