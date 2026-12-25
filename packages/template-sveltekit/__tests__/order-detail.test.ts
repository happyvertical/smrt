import { describe, expect, it } from 'vitest';
import { orderDetail, saleTasks } from '../cookbook-template/src/routes/m/[pkg]/[model]/[[key]]/order-detail.js';
import { productDetail } from '../cookbook-template/src/routes/m/[pkg]/[model]/[[key]]/product-detail.js';

describe('stored order summary', () => {
  it('preserves package money and fractional quantities without calculating an invoice', () => {
    const result = orderDetail(
      { id: 'order', reference: 'PO-1', currency: 'CAD', totalAmount: 123 },
      [{ id: 'line', quantity: 1.5, unitPrice: 100, description: 'Produce' }],
      'Supplier', true,
    );
    expect(result).toMatchObject({ purchase: true, reference: 'PO-1', total: 123, party: 'Supplier' });
    expect(result.lines).toEqual([{ id: 'line', description: 'Produce', quantity: 1.5, unit: null, unitPrice: 100 }]);
  });
  it('keeps unavailable or invalid fields unavailable instead of inventing money', () => {
    const result = orderDetail({ id: 'order', currency: '', totalAmount: 1.2 }, [{ id: 'line' }], null, false);
    expect(result).toMatchObject({ reference: 'order', currency: null, total: null, party: null, status: null });
    expect(result.lines[0]).toMatchObject({ quantity: null, unitPrice: null, description: null });
  });
});

it('offers only what a sale allows: a draft is changed, a posted one is undone', () => {
  expect(saleTasks.draft).toEqual(['postMarketSale', 'changeDraftOrder', 'cancelDraftOrder']);
  expect(saleTasks.accepted).toEqual(['reverseMarketSale']);
  expect(Object.keys(saleTasks)).toEqual(['draft', 'accepted']);
});

it('shows each stock item of a product with its own code and hidden state', () => {
  const known = (id: string, hidden: boolean) => ({ unit: id === 'a' ? 'each' : null, unitLocked: id === 'a', tasks: [{ title: hidden ? 'Show' : 'Hide', href: id }] });
  expect(productDetail('Shirt', [
    { id: 'a', name: 'Shirt', code: 'S-1', active: true }, { id: 'b', name: '', code: '', active: false },
  ], known)).toEqual({ name: 'Shirt', items: [
    { id: 'a', name: 'Shirt', code: 'S-1', hidden: false, unit: 'each', unitLocked: true, tasks: [{ title: 'Hide', href: 'a' }] },
    { id: 'b', name: 'Shirt', code: null, hidden: true, unit: null, unitLocked: false, tasks: [{ title: 'Show', href: 'b' }] },
  ] });
});
