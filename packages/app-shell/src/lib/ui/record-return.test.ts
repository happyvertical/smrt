import { describe, expect, it } from 'vitest';
import { recordListReturn, recordReturnHref } from './record-return.ts';

describe('record return links', () => {
  it('preserves the same-model list path, filters, encoding, sort and page', () => {
    const list =
      '/m/Sale?q=Juniper%20Kitchen&searchField=buyer&sort=soldOn%3Aasc&page=2&where=buyer%3AA&lang=es&embed=1';
    const context = recordListReturn(
      new URL(
        `https://app.example${list}&task=unrelated&next=https://elsewhere.test`,
      ),
    );
    expect(context).toBe(list);
    expect(recordReturnHref('Sale', context)).toBe(list);
    expect(recordReturnHref('Sale', '/m/Sale?sort=soldOn%3Adesc')).toBe(
      '/m/Sale?sort=soldOn%3Adesc',
    );
  });

  it.each([
    'https://elsewhere.test/m/Sale?q=test',
    '//elsewhere.test/m/Sale?q=test',
    '//app.example/m/Sale?q=test',
    '/m/Invoice?q=test',
    '/m/Sale/another?q=test',
    '/m/Sale/../Invoice?q=test',
    '/m/Sale?q=test#anchor',
    '/m/Sale?q=test&next=%2Fm%2FInvoice',
    '/m/Sale??q=test',
  ])('falls back to the same model for an invalid context %s', (value) => {
    expect(recordReturnHref('Sale', value)).toBe('/m/Sale');
  });
});
