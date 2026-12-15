import { describe, expect, it } from 'vitest';
import { orderDetail } from '../cookbook-template/src/routes/m/[pkg]/[model]/[[key]]/order-detail.js';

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
