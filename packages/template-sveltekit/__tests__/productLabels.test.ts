import { expect, it, vi } from 'vitest';
import { distinctProducts } from '../cookbook-template/src/lib/server/product-labels.js';

const rows = [
  { id: 'a', name: 'Mug', code: 'M1' },
  { id: 'b', name: 'mug', code: 'SKU-0123456789ABCDEF' },
  { id: 'c', name: 'Bowl', code: 'B1' },
];
const options = rows.map(({ id, name }) => ({ id, label: name }));
function surface(levels = true) {
  return {
    stockUnits: vi.fn(async () => new Map([['a', 'each'], ['b', 'box']])),
    modelPage: vi.fn(async () => {
      if (!levels) throw new Error('not allowed');
      return { rows: [
        { id: '1', skuId: 'a', state: 'available', qty: 3 }, { id: '2', skuId: 'a', state: 'available', qty: 2 },
        { id: '3', skuId: 'a', state: 'allocated', qty: 9 }, { id: '4', skuId: 'b', state: 'available', qty: 1.5 },
      ], more: false };
    }),
  };
}

it('tells products with one name apart by code, stock and unit', async () => {
  const labels = await distinctProducts(surface() as never, {}, rows, options);
  expect(labels.map(({ label }) => label)).toEqual(['Mug (M1, 5 each)', 'mug (1.5 box)', 'Bowl']);
});

it('leaves different names alone, and still works when stock cannot be read', async () => {
  const only = surface();
  expect(await distinctProducts(only as never, {}, rows.slice(1), options.slice(1))).toEqual(options.slice(1));
  expect(only.modelPage).not.toHaveBeenCalled();
  const labels = await distinctProducts(surface(false) as never, {}, rows, options);
  expect(labels.map(({ label }) => label)).toEqual(['Mug (M1, each)', 'mug (box)', 'Bowl']);
});
