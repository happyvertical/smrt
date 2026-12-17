import { describe, expect, it, vi } from 'vitest';
import type { AppDefinition } from '../../engine/definition.ts';
import type { EnginePrincipal } from '../../engine/principal.ts';
import { protectedSaleLockedIds } from './sale-record-locks.ts';

const binding: NonNullable<AppDefinition['salePosting']> = {
  sale: { model: 'Ledger', gross: 'settledTotal', request: 'request' },
  line: {
    model: 'LedgerPart',
    sale: 'owner',
    product: 'item',
    quantity: 'units',
    unitPrice: 'price',
  },
  stock: { model: 'Stock', onHand: 'quantity' },
};
const principal = {} as EnginePrincipal;

describe('protected sale record actions', () => {
  function app() {
    return {
      def: { salePosting: binding } as AppDefinition,
      listByIds: vi.fn(async () => [
        { id: 'posted', settledTotal: 0 },
        { id: 'draft', settledTotal: null },
      ]),
    };
  }

  it('uses the stored protected amount even on a zero-value historical sale', async () => {
    const host = app();
    const rows = [
      { id: 'posted', settledTotal: 0, status: 'Unpaid' },
      { id: 'draft', settledTotal: null, status: 'Posted' },
    ];
    expect(
      await protectedSaleLockedIds(host, principal, 'Ledger', rows),
    ).toEqual(['posted']);
    expect(
      await protectedSaleLockedIds(host, principal, 'Order', rows),
    ).toEqual([]);
    expect(host.listByIds).not.toHaveBeenCalled();
  });

  it('checks exact parent ids in one caller-scoped read', async () => {
    const host = app();
    const rows = [
      { id: 'line-1', owner: 'posted' },
      { id: 'line-2', owner: 'draft' },
      { id: 'line-3', owner: 'posted' },
      { id: 'line-4', owner: 'unavailable' },
    ];
    expect(
      await protectedSaleLockedIds(host, principal, 'LedgerPart', rows),
    ).toEqual(['line-1', 'line-3', 'line-4']);
    expect(host.listByIds).toHaveBeenCalledExactlyOnceWith(
      principal,
      'Ledger',
      ['posted', 'draft', 'unavailable'],
    );
  });
});
