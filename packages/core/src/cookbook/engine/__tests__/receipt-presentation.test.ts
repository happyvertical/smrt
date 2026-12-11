import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { validateCookbook } from '../../validate.js';
import {
  createCookbookEngine,
  type EngineCatalog,
  formatCommandReceipt,
} from '../index.js';

const engine = () =>
  createCookbookEngine({ catalog: { recipes: [], models: [] } });

describe('receipt presentation provenance', () => {
  it('presents the resolved model of a cookbook-owned list policy', () => {
    const model = '@acme/app:ServiceOrder';
    const customLabel = 'Rush {hours}';
    const e = createCookbookEngine({
      catalog: { recipes: [], models: [] },
      cookbook: {
        version: 1,
        recipes: [],
        features: [model],
        policies: [],
        models: {
          version: 1,
          packageName: '@acme/app',
          fields: {},
          lists: {
            ServiceOrder: {
              label: 'Orders in Progress',
              icon: 'layers',
              displayField: 'name',
              fields: { name: { type: 'text' } },
            },
          },
        },
      },
    });
    const command = {
      name: 'set_policy',
      input: { model, field: 'name', label: customLabel },
    };
    const result = e.run(command);
    if (!result.ok) throw new Error(result.error.message);

    expect(result.receipt.summary).toBe('Updated Service Order name.');
    expect(result.receipt.summaryPresentation?.parts).toEqual([
      {
        key: 'cookbook.receipts.set_policy',
        fallback: result.receipt.summary,
        variables: { model: 'Service Order', field: 'name' },
      },
    ]);
    expect(
      formatCommandReceipt(
        result.receipt,
        (_key, vars) => `Champ ${vars?.field} de ${vars?.model}.`,
      ),
    ).toBe('Champ name de Service Order.');
    expect(e.cookbook().models?.lists.ServiceOrder.label).toBe(
      'Orders in Progress',
    );
    expect(e.cookbook().policies).toEqual([
      {
        objectRef: model,
        fieldName: 'name',
        scopeType: 'app',
        label: customLabel,
      },
    ]);
    const noChange = e.run(command);
    if (!noChange.ok) throw new Error(noChange.error.message);
    expect(noChange.receipt.changed).toBe(false);
    expect(noChange.receipt.summaryPresentation).toBeUndefined();
  });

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
  it('reports a palette change as its own receipt part, not as a preset', () => {
    const e = engine();
    const set = e.run({ name: 'set_theme', input: { palette: 'teal' } });
    if (!set.ok) throw new Error(set.error.message);
    expect(set.receipt.summaryPresentation?.parts).toEqual([
      {
        key: 'cookbook.receipts.theme.palette',
        fallback: 'teal palette',
        variables: { name: 'teal' },
      },
    ]);
    const cleared = e.run({ name: 'set_theme', input: { palette: null } });
    if (!cleared.ok) throw new Error(cleared.error.message);
    expect(
      cleared.receipt.summaryPresentation?.parts.map((p) => p.key),
    ).toEqual(['cookbook.receipts.theme.palette_default']);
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
  it('retains the complete canonical summary when known templates lack required variables', () => {
    const translate = vi.fn(() => 'must not translate');
    for (const variables of [
      undefined,
      {},
      { unrelated: 'value' },
      { name: 12 },
    ]) {
      const receipt = {
        summary: 'Named the app Original.',
        summaryPresentation: {
          parts: [
            {
              key: 'cookbook.receipts.named',
              fallback: 'Named the app Original.',
              ...(variables === undefined ? {} : { variables }),
            },
          ],
        },
      };
      expect(formatCommandReceipt(receipt, translate)).toBe(receipt.summary);
    }
    for (const variables of [
      undefined,
      {},
      { model: 'Invoice' },
      { field: 'name' },
      { model: 'Invoice', field: 12 },
    ]) {
      const receipt = {
        summary: 'Updated Invoice name.',
        summaryPresentation: {
          parts: [
            {
              key: 'cookbook.receipts.set_policy',
              fallback: 'Updated Invoice name.',
              ...(variables === undefined ? {} : { variables }),
            },
          ],
        },
      };
      expect(formatCommandReceipt(receipt, translate)).toBe(receipt.summary);
    }
    for (const variables of [
      undefined,
      {},
      { count: '1' },
      { count: Number.NaN },
      { count: Number.POSITIVE_INFINITY },
    ]) {
      const receipt = {
        summary: 'Imported 1 recipe.',
        summaryPresentation: {
          parts: [
            {
              key: 'cookbook.receipts.import_recipe',
              fallback: 'Imported 1 recipe.',
              ...(variables === undefined ? {} : { variables }),
            },
          ],
        },
      };
      expect(formatCommandReceipt(receipt, translate)).toBe(receipt.summary);
    }
    expect(translate).not.toHaveBeenCalled();
  });
  it('validates all multipart hints before translation and rejects unknown templates', () => {
    const translate = vi.fn(() => 'translated');
    const receipt = {
      summary: 'Added Customers. Updated Invoice name.',
      summaryPresentation: {
        parts: [
          {
            key: 'cookbook.receipts.added',
            fallback: 'Added Customers.',
            variables: { names: 'Customers' },
          },
          {
            key: 'cookbook.receipts.set_policy',
            fallback: 'Updated Invoice name.',
            variables: { model: 'Invoice' },
          },
        ],
      },
    };
    expect(formatCommandReceipt(receipt, translate)).toBe(receipt.summary);
    expect(
      formatCommandReceipt(
        {
          summary: 'User literal.',
          summaryPresentation: {
            parts: [
              {
                key: 'cookbook.receipts.future',
                fallback: 'User literal.',
                variables: { name: 'User literal.' },
              },
            ],
          },
        },
        translate,
      ),
    ).toBe('User literal.');
    expect(translate).not.toHaveBeenCalled();
  });
  it('preserves user values equal to stock copy and safely falls back when a public translator throws', () => {
    const receipt = {
      summary: 'Named the app Hidden..',
      summaryPresentation: {
        parts: [
          {
            key: 'cookbook.receipts.named',
            fallback: 'Named the app Hidden..',
            variables: { name: 'Hidden.' },
          },
        ],
      },
    };
    const canonical = JSON.stringify(receipt);
    expect(
      formatCommandReceipt(
        receipt,
        (_key, variables) => `Nombre: ${variables?.name}`,
      ),
    ).toBe('Nombre: Hidden.');
    expect(
      formatCommandReceipt(receipt, () => {
        throw new Error('catalog failed');
      }),
    ).toBe(receipt.summary);
    expect(JSON.stringify(receipt)).toBe(canonical);
  });
  it('accepts the complete owned template variable contract, including variable-free templates', () => {
    const contracts: [string, Record<string, string | number> | undefined][] = [
      ['named', { name: 'Literal' }],
      ['set_policy', { model: 'Invoice', field: 'name' }],
      ['rename_section', { label: 'More' }],
      ['rename_item', { label: 'Customer' }],
      ['apply_cookbook', { name: 'Bakery' }],
      ['add_cookbook', { name: 'Bakery' }],
      ['import_recipe', { count: 1 }],
      ['import_cookbook', { count: 2 }],
      ['theme.brand', { color: '#abcdef' }],
      ['theme.preset', { name: 'smrt' }],
      ...['added', 'removed', 'kept'].map(
        (key) =>
          [key, { names: 'Customer' }] as [string, Record<string, string>],
      ),
      ...['currency', 'taxRate', 'paymentTerms'].map(
        (key) =>
          [`settings.${key}`, { value: 'literal' }] as [
            string,
            Record<string, string>,
          ],
      ),
      ...[
        'specs',
        'details',
        'entry_restored',
        'hide',
        'show',
        'reset_theme',
        'undo',
        'theme.scheme.light',
        'theme.scheme.dark',
        'settings.taxRounding.line',
        'settings.taxRounding.document',
        'settings.pricesIncludeTax.included',
        'settings.pricesIncludeTax.excluded',
      ].map((key) => [key, undefined] as [string, undefined]),
    ];
    for (const [key, variables] of contracts) {
      const translate = vi.fn(() => 'translated');
      expect(
        formatCommandReceipt(
          {
            summary: 'canonical',
            summaryPresentation: {
              parts: [
                {
                  key: `cookbook.receipts.${key}`,
                  fallback: 'canonical',
                  ...(variables ? { variables } : {}),
                },
              ],
            },
          },
          translate,
        ),
        key,
      ).toBe('translated');
      expect(translate).toHaveBeenCalledExactlyOnceWith(
        `cookbook.receipts.${key}`,
        variables,
      );
    }
  });
});

describe('validated import receipt counts', () => {
  it.each(
    [
      [],
      ['commerce.sales'],
      ['commerce.sales', 'nope.unknown'],
      ['commerce.sales', 'commerce.sales', 'nope.unknown'],
    ].map((recipes) => ({ recipes })),
  )('keeps the validated input count for $recipes before requirements are adopted', ({
    recipes,
  }) => {
    const fixture = JSON.parse(
      readFileSync(
        new URL('../__fixtures__/catalog.json', import.meta.url),
        'utf8',
      ),
    ) as EngineCatalog;
    const sale = fixture.recipes.find(
      (recipe) => recipe.id === 'commerce.sales',
    );
    if (!sale) throw new Error('Sales fixture missing');
    sale.requires = ['commerce.customers', 'commerce.vendors'];
    const document = {
      version: 1,
      name: 'Raw {name}',
      recipes,
      policies: [],
      features: [],
    };
    const checked = validateCookbook(document);
    if (!checked.ok) throw new Error('Valid fixture expected');
    const count = checked.cookbook.recipes.length;
    const e = createCookbookEngine({ catalog: fixture });
    e.run({ name: 'set_name', input: { name: 'Before' } });
    const command = {
      id: 'count-import',
      name: 'import_cookbook',
      input: { document, replace: true },
    };
    const result = e.run(command);
    if (!result.ok) throw new Error(result.error.message);
    const summary = `Imported ${count} ${count === 1 ? 'recipe' : 'recipes'}.`;
    expect(result.receipt.summary).toBe(summary);
    expect(result.receipt.summaryPresentation?.parts).toEqual([
      {
        key:
          count === 1
            ? 'cookbook.receipts.import_recipe'
            : 'cookbook.receipts.import_cookbook',
        fallback: summary,
        variables: { count },
      },
    ]);
    expect(e.cookbook().recipes).toEqual(
      recipes.length
        ? [
            'commerce.customers',
            'commerce.sales',
            'commerce.vendors',
            ...(recipes.includes('nope.unknown') ? ['nope.unknown'] : []),
          ]
        : [],
    );
    expect(e.cookbook().name).toBe('Raw {name}');
    const canonical = JSON.stringify({
      result,
      cookbook: e.cookbook(),
      snapshot: e.snapshot(),
    });
    for (const locale of ['en', 'es', 'en']) {
      expect(
        formatCommandReceipt(result.receipt, (_key, variables) =>
          locale === 'en'
            ? `Imported ${variables?.count} ${count === 1 ? 'recipe' : 'recipes'}.`
            : `Importadas: ${variables?.count}`,
        ),
      ).toBe(locale === 'en' ? summary : `Importadas: ${count}`);
    }
    expect(
      JSON.stringify({
        result,
        cookbook: e.cookbook(),
        snapshot: e.snapshot(),
      }),
    ).toBe(canonical);
    expect(e.run(command)).toMatchObject({ ok: true, receipt: result.receipt });
    const noop = e.run({
      name: 'import_cookbook',
      input: { document, replace: true },
    });
    expect(noop.ok && noop.receipt.summaryPresentation).toBeUndefined();
  });
});
