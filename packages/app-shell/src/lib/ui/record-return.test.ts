import { describe, expect, it } from 'vitest';
import {
  recordListReturn,
  recordParentHref,
  recordParentReturn,
  recordReturnHref,
  withRecordReturn,
} from './record-return.ts';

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

describe('transaction parent return links', () => {
  const list =
    '/m/Sale?q=A%20Shop&searchField=buyer&sort=date%3Aasc&page=2&where=buyer%3AA';
  const parent = '/m/Sale/sale-1';

  it('preserves the exact parent and its complete list context', () => {
    expect(recordParentReturn('Sale', 'sale-1', parent)).toBe(parent);
    const origin = recordParentHref('Sale', 'sale-1', list);
    expect(recordParentReturn('Sale', 'sale-1', origin)).toBe(origin);
    expect(
      new URL(origin, 'http://localhost').searchParams.get('returnTo'),
    ).toBe(list);
  });

  it.each([
    '//outside.invalid/m/Sale/sale-1',
    '/m/Invoice/sale-1',
    '/m/Sale/other',
    '/m/Sale/sale-1/..',
    '/m/Sale/sale-1#actions',
    '/m/Sale/sale-1?lang=es',
    withRecordReturn(parent, '//outside.invalid/m/Sale'),
    withRecordReturn(parent, '/m/Other?q=A'),
    withRecordReturn(parent, '/m/Sale/another'),
    `${withRecordReturn(parent, list)}&returnTo=%2Fm%2FSale`,
  ])('rejects a mismatched, noncanonical or recursive origin %s', (value) => {
    expect(recordParentReturn('Sale', 'sale-1', value)).toBeUndefined();
  });
});
