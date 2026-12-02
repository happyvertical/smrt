import { describe, expect, it } from 'vitest';
import { createCookbookEngine, formatCommandReceipt } from '../index.js';

const engine = () =>
  createCookbookEngine({ catalog: { recipes: [], models: [] } });

describe('receipt presentation provenance', () => {
  it('preserves canonical user values, retry and storage while rerendering locales', () => {
    const e = engine();
    const result = e.run({
      id: 'name-1',
      name: 'set_name',
      input: { name: 'Hidden.' },
    });
    if (!result.ok) throw new Error(result.error.message);
    const canonical = JSON.stringify(result);
    expect(result.receipt.summary).toBe('Named the app Hidden..');
    expect(result.receipt.summaryPresentation?.parts[0]).toEqual({
      key: 'cookbook.receipts.named',
      fallback: 'Named the app Hidden..',
      variables: { name: 'Hidden.' },
    });
    expect(
      formatCommandReceipt(result.receipt, (_key, vars) => `FR ${vars?.name}`),
    ).toBe('FR Hidden.');
    expect(
      formatCommandReceipt(result.receipt, (_key, vars) => `DE ${vars?.name}`),
    ).toBe('DE Hidden.');
    expect(JSON.stringify(result)).toBe(canonical);
    expect(e.cookbook().name).toBe('Hidden.');
    const retry = e.run({
      id: 'name-1',
      name: 'set_name',
      input: { name: 'Hidden.' },
    });
    expect(retry.ok && retry.receipt).toEqual(result.receipt);
    const restored = createCookbookEngine({
      catalog: { recipes: [], models: [] },
      state: e.state(),
    });
    expect(
      restored.run({
        id: 'name-1',
        name: 'set_name',
        input: { name: 'Hidden.' },
      }),
    ).toEqual(retry);
    const noop = e.run({ name: 'set_name', input: { name: 'Hidden.' } });
    expect(noop.ok && noop.receipt.summaryPresentation).toBeUndefined();
  });
  it('keeps unknown, malformed, missing and user-authored hints literal', () => {
    const t = (key: string) => key;
    expect(formatCommandReceipt({ summary: 'Hidden.' }, t)).toBe('Hidden.');
    for (const hint of [
      null,
      [],
      {},
      { parts: [] },
      { parts: [null] },
      { parts: [{ key: 'foreign.key', fallback: 'x' }] },
      {
        parts: [
          {
            key: 'cookbook.receipts.future',
            fallback: 'x',
            variables: { value: {} },
          },
        ],
      },
      { parts: [{ key: 'cookbook.receipts.future', fallback: 'x' }] },
    ]) {
      expect(
        formatCommandReceipt(
          { summary: 'literal', summaryPresentation: hint },
          t,
        ),
      ).toBe('literal');
    }
  });
  it('exposes stable variable hints for settings without translating persisted inputs', () => {
    const e = engine();
    const result = e.run({
      name: 'set_settings',
      input: { currency: 'CAD', paymentTerms: 'Net 37' },
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.receipt.summaryPresentation?.parts.map((p) => p.key)).toEqual(
      [
        'cookbook.receipts.settings.currency',
        'cookbook.receipts.settings.paymentTerms',
      ],
    );
    expect(
      formatCommandReceipt(
        result.receipt,
        (key, vars) => `${key}:${vars?.value}`,
      ),
    ).toContain('Net 37');
  });
  it('uses explicit theme and rounding enum keys while retaining authored values', () => {
    const e = engine();
    const result = e.run({
      name: 'set_theme',
      input: { primary: '#abcdef', colorScheme: 'dark' },
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.receipt.summaryPresentation?.parts.map((p) => p.key)).toEqual(
      ['cookbook.receipts.theme.brand', 'cookbook.receipts.theme.scheme.dark'],
    );
    expect(result.receipt.summaryPresentation?.parts[0].variables).toEqual({
      color: '#abcdef',
    });
    const settings = e.run({
      name: 'set_settings',
      input: { taxRounding: 'document' },
    });
    if (!settings.ok) throw new Error(settings.error.message);
    expect(settings.receipt.summaryPresentation?.parts[0].key).toBe(
      'cookbook.receipts.settings.taxRounding.document',
    );
  });
});
