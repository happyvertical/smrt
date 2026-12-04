import { describe, expect, it, vi } from 'vitest';
import {
  createCollectionImportExport,
  ExportLimitError,
} from '../collection-adapter.js';
import { buildExportFile } from '../export.js';
import {
  fieldsFromCollectionDefinition,
  humanizeFieldName,
} from '../fields.js';

const definition = {
  name: 'products',
  fields: {
    name: { type: 'text', required: true },
    sku: { type: 'text', required: true, default: 'NEW' },
    priceCents: { type: 'integer', description: 'Minor units' },
    rate: { type: 'decimal', nullable: true, required: true },
    active: { type: 'boolean' },
    launchedAt: { type: 'datetime', ui: { order: 1 } },
    ownerId: { type: 'foreignKey' },
    config: { type: 'json' },
    status: { type: 'text' },
    notes: { type: 'text', ui: { widget: 'textarea' } },
    tenantId: { type: 'foreignKey' },
    createdAt: { type: 'datetime' },
    _meta_type: { type: 'text' },
    internal: { type: 'text' },
    secret: { type: 'text', required: true, default: 'hush' },
  },
} as const;

describe('humanizeFieldName', () => {
  it('splits camel and snake case', () => {
    expect(humanizeFieldName('publishedAt')).toBe('Published At');
    expect(humanizeFieldName('price_cents')).toBe('Price cents');
  });
});

describe('fieldsFromCollectionDefinition', () => {
  it('exports a visible virtual label but never imports or seeds it, even with an unchecked default', () => {
    const definition = {
      fields: { displayLabel: { type: 'text' as const, readonly: true } },
    };
    const fields = fieldsFromCollectionDefinition(definition, {
      policy: {
        displayLabel: {
          label: 'Client name',
          readOnly: false,
          hasDefault: true,
          defaultValue: 'forged',
        },
      },
    });
    expect(fields.find((field) => field.name === 'displayLabel')).toMatchObject(
      { label: 'Client name', importable: false, exportable: true },
    );
    expect(
      fields.find((field) => field.name === 'displayLabel'),
    ).not.toHaveProperty('hasDefault');
    expect(
      fieldsFromCollectionDefinition(definition, {
        policy: { displayLabel: { visibility: 'hidden' } },
      }).find((field) => field.name === 'displayLabel'),
    ).toMatchObject({ importable: false, exportable: false });
  });

  const fields = fieldsFromCollectionDefinition(definition, {
    enums: { status: ['draft', 'live'] },
    unique: ['sku'],
    // The resolver omits `secret` (sensitive / read-gated): it is not on the allowlist.
    policy: {
      internal: { visibility: 'hidden' },
      sku: {},
      priceCents: {},
      rate: {},
      launchedAt: {},
      ownerId: {},
      config: {},
      status: {},
      notes: {},
      tenantId: {},
      active: {
        locked: true,
        hasDefault: true,
        defaultValue: true,
        label: 'Is active',
      },
      name: { label: 'Product name', help: 'Shown to buyers', order: 0 },
    },
  });
  const byName = Object.fromEntries(fields.map((f) => [f.name, f]));

  it('skips system, storage and excluded fields', () => {
    expect(Object.keys(byName)).not.toContain('createdAt');
    expect(Object.keys(byName)).not.toContain('_meta_type');
  });

  it('exposes id as export-only and tenant fields as neither', () => {
    expect(byName.id).toMatchObject({ importable: false, exportable: true });
    expect(byName.tenantId).toMatchObject({
      importable: false,
      exportable: false,
    });
  });

  it('maps manifest types and hints', () => {
    expect(byName.priceCents).toMatchObject({
      type: 'integer',
      help: 'Minor units',
    });
    expect(byName.rate).toMatchObject({ type: 'decimal', required: false });
    expect(byName.ownerId.type).toBe('reference');
    expect(byName.config.type).toBe('json');
    expect(byName.notes.widget).toBe('textarea');
    expect(byName.status).toMatchObject({
      type: 'enum',
      options: ['draft', 'live'],
    });
  });

  it('treats a required field with a default as satisfied and keeps unique', () => {
    expect(byName.sku).toMatchObject({
      required: false,
      hasDefault: true,
      defaultValue: 'NEW',
      unique: true,
    });
    expect(byName.name.required).toBe(true);
  });

  it('applies policy: hidden is neither imported nor exported, locked is not importable but keeps its default', () => {
    expect(byName.internal).toMatchObject({
      importable: false,
      exportable: false,
    });
    expect(byName.active).toMatchObject({
      importable: false,
      exportable: true,
      hasDefault: true,
      defaultValue: true,
      label: 'Is active',
    });
    expect(byName.name).toMatchObject({
      label: 'Product name',
      help: 'Shown to buyers',
    });
  });

  it('treats a supplied policy as an allowlist: omitted fields are not importable or exportable', () => {
    expect(Object.keys(byName)).not.toContain('secret');
    expect(
      fields.some((f) => f.name === 'secret' && (f.importable || f.exportable)),
    ).toBe(false);
    // An empty resolved policy allows nothing but the export-only id.
    expect(
      fieldsFromCollectionDefinition(definition, { policy: {} }).map(
        (f) => f.name,
      ),
    ).toEqual(['id']);
  });

  it('keeps manifest defaults when no policy is supplied', () => {
    const noPolicy = fieldsFromCollectionDefinition(definition);
    const secret = noPolicy.find((f) => f.name === 'secret');
    expect(secret).toMatchObject({
      importable: true,
      exportable: true,
      hasDefault: true,
      defaultValue: 'hush',
    });
  });

  it('marks only policy-locked fields as locked', () => {
    expect(byName.active.locked).toBe(true);
    expect(byName.internal.locked).toBeUndefined();
    expect(byName.tenantId.locked).toBeUndefined();
  });

  it('orders by policy order, then ui order, then declaration, with id first', () => {
    const names = fields.map((f) => f.name);
    expect(names.slice(0, 3)).toEqual(['id', 'name', 'launchedAt']);
    expect(names.indexOf('sku')).toBeLessThan(names.indexOf('priceCents'));
  });
});

describe('createCollectionImportExport', () => {
  it('creates through the fetchers and unwraps error envelopes', async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce({ data: { id: '1' } })
      .mockResolvedValueOnce({ error: 'nope' });
    const io = createCollectionImportExport({
      definition,
      fetchers: { list: vi.fn(), create },
    });
    await expect(io.createRecord({ name: 'a' })).resolves.toEqual({ id: '1' });
    await expect(io.createRecord({ name: 'b' })).rejects.toThrow(/nope/);
  });

  it('pages through list until a short page', async () => {
    const list = vi.fn(async (params?: Record<string, unknown>) => {
      const offset = Number(params?.offset ?? 0);
      const total = 5;
      return {
        items: Array.from(
          { length: Math.max(0, Math.min(2, total - offset)) },
          (_, i) => ({
            id: String(offset + i),
          }),
        ),
      };
    });
    const io = createCollectionImportExport({
      definition,
      fetchers: { list, create: vi.fn() },
    });
    const rows = await io.loadRows({ pageSize: 2, query: { orderBy: 'name' } });
    expect(rows.map((r) => r.id)).toEqual(['0', '1', '2', '3', '4']);
    expect(list).toHaveBeenCalledWith({ orderBy: 'name', limit: 2, offset: 4 });
  });

  it('refuses to silently truncate past maxRows', async () => {
    const list = vi.fn(async () => ({ items: [{ id: 'a' }, { id: 'b' }] }));
    const io = createCollectionImportExport({
      definition,
      fetchers: { list, create: vi.fn() },
    });
    await expect(
      io.loadRows({ pageSize: 2, maxRows: 3 }),
    ).rejects.toBeInstanceOf(ExportLimitError);
  });

  it('does not export a field the resolved policy omits, even when loadRows returns it', async () => {
    const io = createCollectionImportExport({
      definition,
      fetchers: {
        list: vi.fn(async () => ({
          items: [{ id: '1', name: 'Widget', secret: 'hunter2' }],
        })),
        create: vi.fn(),
      },
      fieldOptions: { policy: { name: {} } },
    });
    const rows = await io.loadRows();
    const file = buildExportFile({ fields: io.fields, rows });
    expect(file.content).toContain('Widget');
    expect(file.content).not.toContain('hunter2');
    expect(file.content).not.toContain('secret');
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const io = createCollectionImportExport({
      definition,
      fetchers: { list: vi.fn(async () => ({ items: [] })), create: vi.fn() },
    });
    await expect(io.loadRows({ signal: controller.signal })).rejects.toThrow();
  });
});

it('preserves literal canonical labels when resolved code policy only inherits a display hint', () => {
  const definition = {
    fields: {
      literal: {
        type: 'text' as const,
        label: 'Unknown item',
        labelKey: 'fixture.literal',
      },
      sameEnglish: {
        type: 'text' as const,
        label: 'Customer note',
        labelKey: 'fixture.note',
      },
    },
  };
  const fields = fieldsFromCollectionDefinition(definition, {
    policy: {
      literal: { label: null, labelKey: 'fixture.literal' },
      sameEnglish: { label: null, labelKey: 'fixture.note' },
    },
  });
  expect(
    fields
      .filter((field) => field.name !== 'id')
      .map(({ name, label, labelKey }) => ({ name, label, labelKey })),
  ).toEqual([
    { name: 'literal', label: 'Unknown item', labelKey: undefined },
    { name: 'sameEnglish', label: 'Customer note', labelKey: undefined },
  ]);
  const overridden = fieldsFromCollectionDefinition(definition, {
    policy: {
      literal: { label: 'Host caption' },
      sameEnglish: { label: 'Customer note', labelKey: 'fixture.note' },
    },
  });
  expect(overridden.find((field) => field.name === 'literal')?.label).toBe(
    'Host caption',
  );
  expect(
    overridden.find((field) => field.name === 'literal')?.labelKey,
  ).toBeUndefined();
  expect(
    overridden.find((field) => field.name === 'sameEnglish')?.labelKey,
  ).toBe('fixture.note');
});

it('honors explicit hidden synthetic ID in the exported CSV and preserves omitted-policy defaults', async () => {
  const fetchers = {
    list: async () => ({
      items: [{ id: 'private-row-id', name: 'Visible name' }],
    }),
  };
  for (const [visibility, hasId] of [
    ['hidden', false],
    ['basic', true],
    [undefined, true],
  ] as const) {
    const io = createCollectionImportExport({
      definition,
      fetchers,
      fieldOptions: {
        policy: { name: {}, ...(visibility ? { id: { visibility } } : {}) },
      },
    });
    const rows = await io.loadRows();
    const file = buildExportFile({ fields: io.fields, rows });
    expect.soft(file.content.includes('private-row-id')).toBe(hasId);
    expect
      .soft(file.content.replace(/^\uFEFF/, '').startsWith('id,'))
      .toBe(hasId);
    expect(file.content).toContain('Visible name');
    expect(
      io.fields.some((field) => field.name === 'id' && field.importable),
    ).toBe(false);
  }
});
