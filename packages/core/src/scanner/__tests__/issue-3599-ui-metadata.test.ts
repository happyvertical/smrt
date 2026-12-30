/**
 * #3599: presentation metadata in the manifest — `@field({ ui: { widget } })`,
 * the own-field display label, and `ModuleUISlot.selects` selector bindings —
 * with the build-time validation that stops a declaration no host could honor.
 */
import { describe, expect, it } from 'vitest';
import {
  buildToolDescriptors,
  describeAction,
} from '../../generators/tool-schema.js';
import { buildDomainKnowledgeManifest } from '../../knowledge.js';
import {
  DEFAULT_DISPLAY_LABEL_FIELDS,
  FIELD_UI_WIDGETS,
  findSelectorFor,
  isMoneyFieldUI,
  resolveDisplayLabelField,
} from '../../ui-metadata.js';
import { ManifestGenerator } from '../manifest-generator.js';
import type {
  FieldDefinition,
  ManifestUISelector,
  ScanResult,
} from '../types.js';

const PKG = '@example/sales';

function scan(
  fields: Record<string, FieldDefinition>,
  decoratorConfig: Record<string, unknown> = {},
): ScanResult[] {
  return [
    {
      filePath: 'src/order.ts',
      objects: [
        {
          name: 'order',
          className: 'Order',
          collection: 'orders',
          filePath: 'src/order.ts',
          fields,
          methods: {},
          decoratorConfig: { tableName: 'orders', ...decoratorConfig },
          exportName: 'Order',
          collectionExportName: 'OrderCollection',
        },
      ],
      errors: [],
    },
  ];
}

function generate(
  fields: Record<string, FieldDefinition>,
  decoratorConfig: Record<string, unknown> = {},
) {
  return new ManifestGenerator().generateManifest(
    scan(fields, decoratorConfig),
    { packageName: PKG },
  );
}

const text = (extra: Partial<FieldDefinition> = {}): FieldDefinition => ({
  type: 'text',
  required: false,
  ...extra,
});

describe('@field ui.widget (#3599)', () => {
  it('carries a valid widget in the manifest under _meta.ui', () => {
    const manifest = generate({
      notes: text({ _meta: { ui: { widget: 'textarea', group: 'extra' } } }),
      currency: text({
        default: 'USD',
        _meta: { ui: { widget: 'currency' } },
      }),
    });
    const fields = manifest.objects[`${PKG}:Order`].fields;
    expect(fields.notes._meta?.ui).toEqual({
      widget: 'textarea',
      group: 'extra',
    });
    expect(fields.currency._meta?.ui).toEqual({ widget: 'currency' });
  });

  it.each(
    FIELD_UI_WIDGETS.filter((widget) => widget !== 'currency'),
  )('accepts %s on a text field and rejects it on an integer field', (widget) => {
    expect(() =>
      generate({ f: text({ _meta: { ui: { widget } } }) }),
    ).not.toThrow();
    expect(() =>
      generate({
        f: { type: 'integer', required: false, _meta: { ui: { widget } } },
      }),
    ).toThrow(
      new RegExp(
        `Order\\.f: ui\\.widget "${widget}" needs a field of type text`,
      ),
    );
  });

  it('accepts currency widget on text (ISO 4217 code) and integer (minor-unit money), and rejects decimal (#6627)', () => {
    const manifest = generate({
      currency: text({ _meta: { ui: { widget: 'currency' } } }),
      creditLimit: {
        type: 'integer',
        required: false,
        _meta: { ui: { widget: 'currency' } },
      },
    });
    const fields = manifest.objects[`${PKG}:Order`].fields;
    expect(fields.currency._meta?.ui).toEqual({ widget: 'currency' });
    expect(fields.creditLimit._meta?.ui).toEqual({ widget: 'currency' });
    expect(isMoneyFieldUI('integer', fields.creditLimit._meta?.ui)).toBe(true);
    expect(isMoneyFieldUI('text', fields.currency._meta?.ui)).toBe(false);
    expect(isMoneyFieldUI('integer', { format: 'money' })).toBe(true);

    expect(() =>
      generate({
        total: {
          type: 'decimal',
          required: false,
          _meta: { ui: { widget: 'currency' } },
        },
      }),
    ).toThrow(
      /needs a field of type text or integer, but this field is decimal/,
    );
  });

  it('rejects an unknown widget and names the valid ones', () => {
    expect(() =>
      generate({ f: text({ _meta: { ui: { widget: 'slider' as never } } }) }),
    ).toThrow(/"slider" is not one of textarea, currency, email, url, phone/);
  });

  it('rejects a widget on a relationship field', () => {
    expect(() =>
      generate({
        f: {
          type: 'foreignKey',
          required: false,
          related: 'Customer',
          _meta: { ui: { widget: 'textarea' } },
        },
      }),
    ).toThrow(/needs a field of type text, but this field is foreignKey/);
  });
});

describe('@field ui.format and relationship role (#3718)', () => {
  it.each([
    ['money', 'integer'],
    ['date', 'datetime'],
    ['datetime', 'datetime'],
    ['percent', 'decimal'],
    ['percent', 'integer'],
  ] as const)('accepts format %s on a %s field', (format, type) => {
    const manifest = generate({
      f: { type, required: false, _meta: { ui: { format } } },
    });
    expect(manifest.objects[`${PKG}:Order`].fields.f._meta?.ui).toEqual({
      format,
    });
  });

  it('rejects money on a decimal or text field and an unknown format', () => {
    expect(() =>
      generate({
        total: {
          type: 'decimal',
          required: false,
          _meta: { ui: { format: 'money' } },
        },
      }),
    ).toThrow(
      /ui\.format "money" needs a field of type integer, but this field is decimal/,
    );
    expect(() =>
      generate({ f: text({ _meta: { ui: { format: 'money' } } }) }),
    ).toThrow(/needs a field of type integer, but this field is text/);
    expect(() =>
      generate({ f: text({ _meta: { ui: { format: 'cents' as never } } }) }),
    ).toThrow(/"cents" is not one of money, date, datetime, percent/);
  });

  it('accepts role items on a reference and rejects it elsewhere', () => {
    expect(() =>
      generate({
        orderId: {
          type: 'foreignKey',
          required: false,
          related: 'Order',
          _meta: { role: 'items' },
        },
      }),
    ).not.toThrow();
    expect(() =>
      generate({ f: text({ _meta: { role: 'items' } as never }) }),
    ).toThrow(/role "items" needs a foreignKey or crossPackageRef field/);
    expect(() =>
      generate({
        orderId: {
          type: 'foreignKey',
          required: false,
          related: 'Order',
          _meta: { role: 'lines' } as never,
        },
      }),
    ).toThrow(/role "lines" is not one of items/);
  });
});

describe('own-field display label (#3599)', () => {
  it('stamps the declared label field', () => {
    const manifest = generate(
      { orderNumber: text(), name: text() },
      { display: { label: 'orderNumber' } },
    );
    expect(manifest.objects[`${PKG}:Order`].displayLabelField).toBe(
      'orderNumber',
    );
    expect(manifest.objects[`${PKG}:Order`].decoratorConfig.display).toEqual({
      label: 'orderNumber',
    });
  });

  it('defaults to the first of name, title, label, code', () => {
    expect([...DEFAULT_DISPLAY_LABEL_FIELDS]).toEqual([
      'name',
      'title',
      'label',
      'code',
    ]);
    expect(
      generate({ code: text(), title: text() }).objects[`${PKG}:Order`]
        .displayLabelField,
    ).toBe('title');
    expect(
      generate({ code: text() }).objects[`${PKG}:Order`].displayLabelField,
    ).toBe('code');
  });

  it('skips a sensitive or relationship default candidate', () => {
    const manifest = generate({
      name: text({ sensitive: true }),
      title: { type: 'foreignKey', required: false, related: 'X' },
      label: text(),
    });
    expect(manifest.objects[`${PKG}:Order`].displayLabelField).toBe('label');
  });

  it('is absent when no field qualifies', () => {
    expect(
      generate({ reference: text() }).objects[`${PKG}:Order`].displayLabelField,
    ).toBeUndefined();
  });

  it('fails the build for a missing, sensitive, transient or relationship label', () => {
    expect(() =>
      generate({ name: text() }, { display: { label: 'nope' } }),
    ).toThrow(/display\.label "nope" cannot label a record: it is not a field/);
    expect(() =>
      generate(
        { ssn: text({ sensitive: true }) },
        { display: { label: 'ssn' } },
      ),
    ).toThrow(/it is a sensitive field/);
    expect(() =>
      generate(
        { ssn: text({ _meta: { sensitive: true } }) },
        { display: { label: 'ssn' } },
      ),
    ).toThrow(/it is a sensitive field/);
    expect(() =>
      generate(
        { tmp: text({ transient: true }) },
        { display: { label: 'tmp' } },
      ),
    ).toThrow(/transient/);
    expect(() =>
      generate(
        { customer: { type: 'foreignKey', required: false, related: 'C' } },
        { display: { label: 'customer' } },
      ),
    ).toThrow(/foreignKey field is not the record's own value/);
  });

  it('fails the build for a path into another package or a non-string label', () => {
    expect(() =>
      generate({ name: text() }, { display: { label: 'customer.name' } }),
    ).toThrow(/not a field of this model/);
    expect(() => generate({ name: text() }, { display: { label: 3 } })).toThrow(
      /must be the name of an own field/,
    );
    expect(() => generate({ name: text() }, { display: 'name' })).toThrow(
      /display must be an object/,
    );
  });

  it('is emitted into the knowledge artifact', () => {
    const manifest = generate(
      { orderNumber: text(), name: text() },
      { display: { label: 'orderNumber' } },
    );
    const knowledge = buildDomainKnowledgeManifest({
      manifest,
      rootDir: process.cwd(),
    });
    expect(
      knowledge.objects.find((o) => o.name === 'Order')?.displayLabelField,
    ).toBe('orderNumber');
  });

  it('names the label field in generated tool descriptions, only when there is one', () => {
    expect(describeAction('list', 'Order', 'orderNumber')).toBe(
      'List Order objects with optional filtering. Records are identified by their `orderNumber` field.',
    );
    for (const verb of ['get', 'update', 'delete']) {
      expect(describeAction(verb, 'Order', 'name')).toContain('`name`');
    }
    expect(describeAction('create', 'Order', 'name')).toBe(
      'Create a new Order',
    );
    expect(describeAction('list', 'Order')).toBe(
      'List Order objects with optional filtering',
    );
    const descriptors = buildToolDescriptors({
      className: 'Order',
      fields: [],
      actions: ['list', 'get'],
      displayLabelField: 'orderNumber',
    });
    expect(descriptors.map((d) => d.description)).toEqual([
      expect.stringContaining('`orderNumber`'),
      expect.stringContaining('`orderNumber`'),
    ]);
  });

  it('resolves against runtime field maps', () => {
    expect(resolveDisplayLabelField({ title: { type: 'text' } })).toBe('title');
    expect(resolveDisplayLabelField({ name: { type: 'text' } }, 'name')).toBe(
      'name',
    );
    expect(
      resolveDisplayLabelField({ name: { type: 'text' } }, 'gone'),
    ).toBeUndefined();
  });
});

describe('selector slots (#3599)', () => {
  const selector: ManifestUISelector = {
    slotId: 'customer-select',
    selects: '@example/sales:Customer',
    label: 'Customer',
  };

  it('finds the selector for a model across manifests, or none', () => {
    const manifest = { uiSelectors: { 'customer-select': selector } };
    expect(findSelectorFor(manifest, '@example/sales:Customer')).toBe(selector);
    expect(findSelectorFor([{}, manifest], '@example/sales:Customer')).toBe(
      selector,
    );
    expect(findSelectorFor(manifest, '@example/sales:Vendor')).toBeUndefined();
    expect(findSelectorFor({}, '@example/sales:Customer')).toBeUndefined();
  });

  it('rejects a selector for an own-package model that does not exist', () => {
    const gen = new ManifestGenerator();
    const manifest = gen.generateManifest(scan({ name: text() }), {
      packageName: PKG,
    });
    manifest.uiSelectors = {
      'ghost-select': { slotId: 'ghost-select', selects: `${PKG}:Ghost` },
    };
    expect(() => gen.applyUiMetadata(manifest)).toThrow(
      /UI slot "ghost-select" selects @example\/sales:Ghost, which is not an object of @example\/sales/,
    );
  });

  it('accepts own-package and cross-package targets that resolve or cannot be checked here', () => {
    const gen = new ManifestGenerator();
    const manifest = gen.generateManifest(scan({ name: text() }), {
      packageName: PKG,
    });
    manifest.uiSelectors = {
      'order-select': { slotId: 'order-select', selects: `${PKG}:Order` },
      'party-select': {
        slotId: 'party-select',
        selects: '@example/parties:Party',
      },
    };
    expect(() => gen.applyUiMetadata(manifest)).not.toThrow();
  });
});

describe('one-hop display label', () => {
  function projected(
    label: unknown = {
      via: 'profileId',
      field: 'name',
      fallback: 'Unnamed customer',
    },
    target = text(),
    link: FieldDefinition = {
      type: 'crossPackageRef',
      related: `${PKG}:Profile`,
    },
    own: Record<string, FieldDefinition> = {},
  ) {
    const result = scan({ profileId: link, ...own }, { display: { label } });
    result[0].objects.push({
      ...result[0].objects[0],
      className: 'Profile',
      name: 'profile',
      collection: 'profiles',
      decoratorConfig: {},
      fields: { name: target },
    });
    return new ManifestGenerator().generateManifest(result, {
      packageName: PKG,
    });
  }

  it('carries the projection without inventing a persisted name column', () => {
    const manifest = projected();
    const order = manifest.objects[`${PKG}:Order`];
    expect(order.displayLabelField).toBe('displayLabel');
    expect(order.displayLabelProjection).toEqual({
      via: 'profileId',
      field: 'name',
      fallback: 'Unnamed customer',
    });
    expect(order.fields).not.toHaveProperty('displayLabel');
    expect(order.schema?.columns).not.toHaveProperty('display_label');
  });

  it.each([
    { sensitive: true },
    { transient: true },
    { readPermission: 'profile.read_internal' },
    { _meta: { readPermission: 'profile.read_internal' } },
    { type: 'foreignKey' as const, related: 'Other' },
  ])('refuses non-public/non-scalar target metadata %j', (extra) => {
    expect(() => projected(undefined, text(extra))).toThrow(
      /display.label target/,
    );
  });

  it('rejects missing targets, invalid hops, unknown keys and reserved output collisions', () => {
    expect(() => projected(undefined, text(), { type: 'text' })).toThrow(
      /foreignKey or crossPackageRef/,
    );
    expect(() => projected({ via: 'profileId', field: 'name' })).toThrow(
      /fallback/,
    );
    expect(() =>
      projected({
        via: 'profileId',
        field: 'nested.name',
        fallback: 'Missing',
      }),
    ).toThrow(/one relationship hop/);
    expect(() =>
      projected({
        via: 'profileId',
        field: 'name',
        fallback: 'Missing',
        allowCrossTenant: true,
      }),
    ).toThrow(/one relationship hop/);
    expect(() =>
      projected(undefined, text(), {
        type: 'crossPackageRef',
        related: `${PKG}:Absent`,
      }),
    ).toThrow(/unavailable/);
    expect(() =>
      projected(undefined, text(), undefined, { displayLabel: text() }),
    ).toThrow(/reserved/);
  });
});
