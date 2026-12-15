import { expect, it, vi } from 'vitest';
import type { AppHost } from '../../engine/host.ts';
import type { InvoiceDraftDescription } from '../../engine/transaction-drafts.ts';
import { SHIPPED_TEMPLATES } from '../templates/shipped.ts';
import type { TransactionDocument } from '../ui/transaction-document.ts';
import { readInvoiceDraftOptions } from './invoice-preparation.ts';

const draft = SHIPPED_TEMPLATES.find(
  ({ id }) => id === 'customers-invoices-cad',
);
if (!draft) throw new Error('The CAD invoice template is required.');
const def = draft.template.definition;
const currency = { currency: 'CAD', scale: 2 };
const money = { ...currency, amountMinor: '125' };
const sale: TransactionDocument = {
  kind: 'sale',
  model: 'Sale',
  id: 'sale-1',
  title: 'Farm sale',
  header: { counterparty: 'Harbor Café' },
  lines: [
    {
      id: 'line-1',
      subject: 'Apples',
      unit: 'bag',
      quantity: 1,
      unitPrice: money,
      amount: money,
    },
  ],
  totals: { total: money },
  issues: [],
  printable: true,
  archived: true,
};
const current = {
  revision: 'a'.repeat(64),
  buyerLabel: 'Harbor Café',
  fields: ['organization'],
  defaults: { organization: 'Juniper Farm' },
  review: {
    currency,
    items: [
      {
        id: 'line-1',
        subject: 'Apples',
        unit: 'bag',
        quantity: 1,
        unitPrice: 125,
        amount: 125,
      },
    ],
  },
} satisfies InvoiceDraftDescription;

function hostWith(description: InvoiceDraftDescription) {
  return {
    def,
    describe: () =>
      ({ models: def.models, transactions: def.transactions }) as ReturnType<
        AppHost['describe']
      >,
    describeInvoiceDraft: vi.fn().mockResolvedValue(description),
  };
}

const owner = { id: 'owner-1', tenantId: 'farm' };

it('offers a destination only for the same authorized source the owner can review', async () => {
  const host = hostWith(current);
  const result = await readInvoiceDraftOptions(host, owner, sale);
  expect(host.describeInvoiceDraft).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ tenantId: 'farm' }),
    {
      source: { model: 'Sale', id: 'sale-1' },
      targetModel: 'Invoice',
    },
  );
  expect(result.invoices).toEqual([
    {
      model: 'Invoice',
      label: 'Invoices',
      revision: current.revision,
      buyerLabel: 'Harbor Café',
      fields: ['organization'],
      defaults: { organization: 'Juniper Farm' },
    },
  ]);
  expect(result.attemptId).toMatch(/^[a-f0-9-]+$/);
});

it('withholds a revision when the authoritative sale changed between the print and save projections', async () => {
  const host = hostWith({
    ...current,
    review: {
      currency,
      items: [{ ...current.review.items[0], unitPrice: 200, amount: 200 }],
    },
  });
  const result = await readInvoiceDraftOptions(host, owner, sale);
  expect(result.invoices).toEqual([]);
  expect(result.attemptId).toBeNull();
});
