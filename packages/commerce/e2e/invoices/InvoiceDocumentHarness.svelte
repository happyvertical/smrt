<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { InvoiceDocumentData } from '../../src/invoice-document-types.js';
import InvoiceDocument from '../../src/svelte/components/InvoiceDocument.svelte';
import SellerIdentityForm from '../../src/svelte/components/SellerIdentityForm.svelte';
setI18nContext(createI18nContext({ locale: 'en-CA' }));
let { paper, lineCount, form }: { paper: 'a4' | 'letter'; lineCount: number; form: boolean } = $props();
const taxNumber = '00000 0000 RT0001';
const work = $derived(Array.from({ length: Math.max(1, lineCount - 1) }, (_, index) => ({ description: `Editorial system, part ${index + 1}`, quantity: 1, unitPriceMinor: 1_200_000, discountMinor: 0, amountMinor: 1_200_000 })));
const subtotalMinor = $derived(work.length * 1_200_000 - 400_000);
const taxMinor = $derived(subtotalMinor / 20);
const data = $derived<InvoiceDocumentData>({
  kind: 'invoice', state: 'issued', number: 'INV-2026-0142', reference: 'PO-7781', creditedInvoiceNumber: '',
  issueDate: '2026-12-20', dueDate: '2027-01-03',
  seller: { legalName: 'Northlight Studio Ltd.', address: '200 Example Street\nEdmonton AB  T5J 0K1', email: 'billing@northlight.example', phone: '780 555 0100', paymentInstructions: 'e-Transfer to billing@northlight.example.\nPut the invoice number in the message.' },
  taxRegistrations: [{ label: 'GST', number: taxNumber }],
  billTo: { name: 'Riverstone Newsroom', address: '88 River Avenue\nEdmonton AB  T5J 0K1', email: 'accounts@riverstone.example' },
  currency: 'CAD', pricesIncludeTax: false,
  lines: [...work, { description: 'Less deposit already billed', quantity: 1, unitPriceMinor: -400_000, discountMinor: 0, amountMinor: -400_000 }],
  subtotalMinor, taxes: [{ name: 'GST', percent: '5', registrationNumber: taxNumber, amountMinor: taxMinor }], taxMinor,
  totalMinor: subtotalMinor + taxMinor,
  payments: [{ date: '2026-12-22', method: 'e_transfer', amountMinor: 200_000 }], paidMinor: 200_000, creditedMinor: 0, holdbackMinor: 0,
  balanceDueMinor: subtotalMinor + taxMinor - 200_000, terms: 'Net 14', message: 'Thank you for your business.',
});
</script>
{#if form}
  <SellerIdentityForm values={data.seller ?? {}} taxes={[{ taxComponentId: 'gst', label: 'GST', number: taxNumber }]} />
{:else}
  <InvoiceDocument document={data} {paper} />
{/if}
