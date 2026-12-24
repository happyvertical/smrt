import { JSDOM } from 'jsdom';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { InvoiceDocumentData } from '../../invoice-document-types.js';
import InvoiceDocument from '../components/InvoiceDocument.svelte';
import SellerIdentityForm from '../components/SellerIdentityForm.svelte';

const invoice: InvoiceDocumentData = {
  kind: 'invoice',
  state: 'issued',
  number: 'INV-7',
  reference: '',
  creditedInvoiceNumber: '',
  issueDate: '2026-12-20',
  dueDate: '2027-01-03',
  seller: {
    legalName: 'Northlight Studio Ltd.',
    address: '200 Example Street',
    email: 'billing@northlight.example',
    phone: '',
    paymentInstructions: 'Send an e-Transfer',
  },
  taxRegistrations: [
    { label: 'GST', number: 'RT0001' },
    { label: 'PST', number: 'P-22' },
  ],
  billTo: { name: 'Riverstone <Newsroom>' },
  currency: 'CAD',
  pricesIncludeTax: false,
  lines: [
    {
      description: 'Final milestone',
      quantity: 1,
      unitPriceMinor: 10000,
      discountMinor: 0,
      amountMinor: 10000,
    },
    {
      description: 'Less deposit already billed',
      quantity: 1,
      unitPriceMinor: -4000,
      discountMinor: 0,
      amountMinor: -4000,
    },
  ],
  subtotalMinor: 6000,
  taxes: [
    {
      name: 'GST',
      percent: '5',
      registrationNumber: 'RT0001',
      amountMinor: 300,
    },
  ],
  taxMinor: 300,
  totalMinor: 6300,
  payments: [{ date: '2026-12-21', method: 'e_transfer', amountMinor: 1000 }],
  paidMinor: 1000,
  creditedMinor: 0,
  holdbackMinor: 0,
  balanceDueMinor: 5300,
  terms: '',
  message: '',
};

/** The visible words, with `|` wherever one element ends and another starts. */
function visibleText(html: string): string {
  const { document, NodeFilter } = new JSDOM(html).window;
  const { body } = document;
  const collect = (filter: number) => {
    const walker = document.createTreeWalker(body, filter);
    const nodes: Node[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  };
  for (const comment of collect(NodeFilter.SHOW_COMMENT))
    comment.parentNode?.removeChild(comment);
  body.normalize();
  const words = collect(NodeFilter.SHOW_TEXT)
    .map((node) => node.textContent?.trim())
    .filter(Boolean);
  return `|${words.join('|')}|`;
}

function text(
  overrides: Partial<InvoiceDocumentData> = {},
  paper?: 'a4' | 'letter',
) {
  const { body } = render(InvoiceDocument, {
    props: { document: { ...invoice, ...overrides }, paper },
  });
  return {
    body,
    text: visibleText(body),
  };
}

describe('InvoiceDocument', () => {
  it('prints supplied amounts, a negative line and the tax number once', () => {
    const result = text();
    for (const part of [
      'Northlight Studio Ltd.',
      '-CA$40.00',
      'GST 5%',
      'Registration no. RT0001',
      'PST no. P-22',
      'Total (CAD)',
      'e-Transfer',
      '-CA$10.00',
      'Balance due|',
      'CA$53.00',
      'Send an e-Transfer',
      'Dec 20, 2026',
    ])
      expect(result.text).toContain(part);
    expect(result.text.split('RT0001')).toHaveLength(2);
    expect(result.body).not.toContain('<Newsroom>');
    expect(result.body).toContain('data-paper="letter"');
    expect(text({}, 'a4').body).toContain('data-paper="a4"');
  });

  it('shows no seller or payment details when none were stamped', () => {
    const result = text({ seller: null }).text;
    expect(result).not.toContain('How to pay');
    expect(result).not.toContain('null');
    expect(result).toContain('INV-7');
  });

  it('asks for payment only while money is due', () => {
    expect(text({ balanceDueMinor: 0 }).text).not.toContain('How to pay');
    const cancelled = text({ state: 'cancelled', balanceDueMinor: 0 }).text;
    expect(cancelled).toContain('Cancelled');
    expect(cancelled).not.toContain('Balance due');
    const credit = text({
      kind: 'credit_note',
      creditedInvoiceNumber: 'INV-3',
    }).text;
    expect(credit).toContain('Credit note');
    expect(credit).toContain('INV-3');
    expect(credit).not.toContain('Balance due');
    expect(credit).not.toContain('How to pay');
    expect(text({ state: 'draft' }).text).toContain('Draft');
  });

  it('names unknown payment methods and unnamed tax plainly', () => {
    const result = text({
      payments: [{ date: '', method: 'custom_rail', amountMinor: 1000 }],
      taxes: [
        { name: '', percent: '', registrationNumber: '', amountMinor: 300 },
      ],
    }).text;
    expect(result).toContain('|Payment|');
    expect(result).toContain('|Tax|');
    expect(result).not.toContain('custom_rail');
  });
});

describe('SellerIdentityForm', () => {
  it('renders every detail and one number field per tax', () => {
    const { body } = render(SellerIdentityForm, {
      props: {
        values: invoice.seller ?? {},
        taxes: [{ taxComponentId: 'gst-id', label: 'GST', number: 'RT0001' }],
        transport: { action: '?/save' },
        errors: { fields: { email: 'Enter an email address' } },
      },
    });
    for (const name of [
      'legalName',
      'address',
      'email',
      'phone',
      'paymentInstructions',
      'taxComponentId',
      'taxLabel',
      'taxNumber',
    ])
      expect(body).toContain(`name="${name}"`);
    expect(body).toContain('GST number');
    expect(body).toContain('Enter an email address');
    expect(body).toContain('Save details');
    const readOnly = render(SellerIdentityForm, { props: { readOnly: true } });
    expect(readOnly.body).not.toContain('type="submit"');
  });
});
