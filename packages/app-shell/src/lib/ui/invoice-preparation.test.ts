import { describe, expect, it } from 'vitest';
import { prepareInvoiceDraft } from './invoice-preparation.ts';
import type {
  TransactionDocument,
  TransactionMoney,
} from './transaction-document.ts';

const money = (amountMinor: string): TransactionMoney => ({
  amountMinor,
  currency: 'CAD',
  scale: 2,
});

function farmSale(): TransactionDocument {
  return {
    id: 'sale-41',
    model: 'MarketSale',
    title: 'Saturday market sale',
    kind: 'sale',
    header: {
      counterparty: 'Mara Fields',
      date: '2026-11-21',
      reference: 'S-41',
    },
    lines: [
      {
        id: 'a',
        subject: 'Rye flour',
        quantity: 2,
        unitPrice: money('525'),
        amount: money('1050'),
      },
      {
        id: 'b',
        subject: 'Oat flour',
        quantity: 1,
        unitPrice: money('650'),
        amount: money('650'),
      },
    ],
    totals: { tax: money('120'), total: money('1820') },
    archived: true,
    postingState: 'historical',
    printable: true,
    issues: [],
  };
}

describe('preparing a draft invoice from one saved sale', () => {
  it('reuses exact source items and leaves dates, tax, payment terms and references to the owner', () => {
    const sale = farmSale();
    const original = structuredClone(sale);
    const result = prepareInvoiceDraft(
      sale,
      {
        counterparty: sale.header.counterparty,
        organization: ' Alder Run Farm ',
        terms: '  ',
      },
      'Draft',
    );
    expect(result.document).toMatchObject({
      kind: 'invoice',
      header: {
        status: 'Draft',
        counterparty: 'Mara Fields',
        organization: 'Alder Run Farm',
      },
      lines: sale.lines,
      totals: { subtotal: money('1700') },
    });
    expect(result.document?.header).not.toHaveProperty('date');
    expect(result.document?.header).not.toHaveProperty('reference');
    expect(result.document?.header).not.toHaveProperty('terms');
    expect(Object.keys(result.document?.totals ?? {})).toEqual(['subtotal']);
    expect(sale).toEqual(original);
  });

  it('calculates a total exactly once both entered adjustments are confirmed', () => {
    const sale = farmSale();
    Object.assign(sale.lines[0], {
      unitPrice: money('9007199254740991'),
      quantity: 1,
      amount: money('9007199254740991'),
    });
    expect(
      prepareInvoiceDraft(sale, { tax: '0' }, 'Draft').document?.totals,
    ).toEqual({
      subtotal: money('9007199254741641'),
      tax: money('0'),
    });
    expect(
      prepareInvoiceDraft(sale, { tax: '1.10', discount: '0.15' }, 'Draft')
        .document?.totals,
    ).toEqual({
      subtotal: money('9007199254741641'),
      tax: money('110'),
      discount: money('15'),
      total: money('9007199254741736'),
    });
  });

  it('blocks an unreadable source and refuses invalid adjustments and dates', () => {
    const sale = farmSale();
    expect(
      prepareInvoiceDraft({ ...sale, postingState: 'draft' }, {}, 'Draft'),
    ).toEqual({ problem: 'source' });
    expect(prepareInvoiceDraft(sale, { tax: '1.111' }, 'Draft')).toEqual({
      problem: 'money',
    });
    expect(prepareInvoiceDraft(sale, { discount: '-0.2' }, 'Draft')).toEqual({
      problem: 'money',
    });
    expect(prepareInvoiceDraft(sale, { date: '2026-02-31' }, 'Draft')).toEqual({
      problem: 'date',
    });
    expect(
      prepareInvoiceDraft(
        sale,
        { date: '2026-12-11', dueDate: '2026-12-01' },
        'Draft',
      ),
    ).toEqual({ problem: 'date' });
  });
});
