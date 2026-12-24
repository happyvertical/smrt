import { expect, it } from 'vitest';
import { importedUnits } from '../cookbook-template/src/lib/imported-units.js';

const row = (productKey: string, unit: string) => ({ productKey, unit });
const products = [
  { key: 'eggs', skuId: 's1' },
  { key: 'honey', skuId: 's2' },
  { key: 'jam', skuId: 's3' },
];

it('suggests the unit each imported product was approved with', () => {
  const preview = {
    opening: [row('eggs', 'dozen'), row('honey', ' jar ')],
    sales: [row('eggs', 'each'), row('jam', '')],
  };
  expect(importedUnits({ preview, receipt: { products } })).toEqual({
    s1: 'dozen',
    s2: 'jar',
  });
});

it('suggests nothing until the import is done', () => {
  const preview = { opening: [row('eggs', 'dozen')], sales: [] };
  expect(importedUnits({ preview, receipt: null })).toEqual({});
  expect(importedUnits(null)).toEqual({});
});
