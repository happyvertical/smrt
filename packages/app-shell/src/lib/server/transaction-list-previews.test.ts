import { describe, expect, it, vi } from 'vitest';
import type {
  AppDefinition,
  TransactionBinding,
} from '../../engine/definition.ts';
import { slugFor } from '../../engine/permissions.ts';
import { enginePrincipal } from '../../engine/principal.ts';
import { transactionListPreviews } from './transaction-list-previews.ts';

const binding: TransactionBinding = {
  kind: 'sale',
  model: 'Sale',
  header: {},
  lines: {
    model: 'SaleLine',
    parentField: 'sale',
    subject: 'product',
    quantity: 'qty',
    unit: 'unit',
    unitPrice: 'price',
  },
};
const def: AppDefinition = {
  format: 1,
  name: 'Farm',
  recipes: [],
  transactions: [binding],
  models: {
    Sale: { fields: {} },
    SaleLine: {
      fields: {
        sale: { type: 'reference', ref: 'Sale' },
        product: { type: 'reference', ref: 'Inventory' },
        qty: { type: 'number' },
        unit: { type: 'text' },
        price: { type: 'money', money: { currency: 'CAD', scale: 2 } },
      },
    },
    Inventory: {
      titleField: 'label',
      fields: {
        label: { type: 'text' },
        secret: { type: 'text', hidden: true },
      },
    },
  },
};

function actor(referenceRead = true) {
  return enginePrincipal({
    kind: 'user',
    tenantId: 'test',
    userId: 'reader',
    authenticated: true,
    permissions: [
      slugFor(def, 'Sale', 'get'),
      slugFor(def, 'SaleLine', 'get'),
      slugFor(def, 'SaleLine', 'list'),
      slugFor(def, 'Inventory', 'list'),
      ...(referenceRead ? [slugFor(def, 'Inventory', 'get')] : []),
    ],
  });
}

function fixture() {
  const line = { sale: 'sale-one', product: 'item-one', qty: 1.5, unit: 'kg' };
  return {
    def,
    listRelatedExact: vi.fn(async () => ({
      rows: [line, { ...line, product: 'unread-second-item' }],
      overflow: false,
    })),
    listByIds: vi.fn(async () => [
      { id: 'item-one', label: 'Basil', secret: 'private' },
    ]),
  };
}

describe('authorized transaction list items', () => {
  it('projects one bounded line and batches its authorized product label', async () => {
    const host = fixture();
    const principal = actor();
    expect(
      await transactionListPreviews(
        host,
        principal,
        binding,
        [{ id: 'sale-one' }, { id: 'issued' }],
        ['issued'],
      ),
    ).toEqual({
      'sale-one': {
        subject: 'Basil',
        quantity: 1.5,
        unit: 'kg',
        additional: 1,
      },
    });
    expect(host.listRelatedExact).toHaveBeenCalledExactlyOnceWith(
      principal,
      'SaleLine',
      'sale',
      'sale-one',
      2,
    );
    expect(host.listByIds).toHaveBeenCalledExactlyOnceWith(
      principal,
      'Inventory',
      ['item-one'],
    );
  });

  it('refuses previews when target reads are denied and omits unavailable identifiers', async () => {
    const host = fixture();
    expect(
      await transactionListPreviews(
        host,
        actor(false),
        binding,
        [{ id: 'sale-one' }],
        [],
      ),
    ).toEqual({});
    expect(host.listRelatedExact).not.toHaveBeenCalled();
    expect(host.listByIds).not.toHaveBeenCalled();

    host.listByIds.mockRejectedValueOnce(new Error('not readable'));
    expect(
      await transactionListPreviews(
        host,
        actor(),
        binding,
        [{ id: 'sale-one' }],
        [],
      ),
    ).toEqual({});
  });
});
