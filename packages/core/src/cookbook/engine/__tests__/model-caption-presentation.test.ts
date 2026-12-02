import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  modelDescriptionMessageKey,
  modelLabelMessageKey,
  modelPluralLabelMessageKey,
} from '../../../ui-metadata.js';
import { createCookbookEngine } from '../engine.js';
import { buildNav, withItemRenamed } from '../nav.js';

const fixture = JSON.parse(
  readFileSync(
    new URL('../__fixtures__/exposed-model-caption-keys.json', import.meta.url),
    'utf8',
  ),
) as {
  models: { objectRef: string; labelKey: string; descriptionKey?: string }[];
};
const model = {
  id: '@happyvertical/smrt-commerce:Customer',
  name: 'Customer',
  packageId: 'commerce',
  labelKey: 'commerce.models.Customer.label',
  descriptionKey: 'commerce.models.Customer.description',
};
const catalog = { recipes: [], models: [model] };
const doc = {
  $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
  version: 1 as const,
  recipes: [],
  features: [model.id],
  policies: [],
};

describe('qualified model caption conventions', () => {
  it('matches the actual exposed model packet and sourced description count', () => {
    expect(fixture.models).toHaveLength(323);
    expect(fixture.models.filter((model) => model.descriptionKey)).toHaveLength(
      148,
    );
  });
  it.each(
    fixture.models,
  )('maps qualified $objectRef without class or English inference', (model) => {
    expect(modelLabelMessageKey(model.objectRef)).toBe(model.labelKey);
    expect(modelPluralLabelMessageKey(model.objectRef)).toBe(
      model.labelKey.replace(/\.label$/, '.plural_label'),
    );
    if (model.descriptionKey)
      expect(modelDescriptionMessageKey(model.objectRef)).toBe(
        model.descriptionKey,
      );
  });
  it('refuses foreign, bare, malformed and host identities and keeps namespaces distinct', () => {
    for (const id of [
      'Customer',
      'commerce:Customer',
      '@app/store:Customer',
      '@other/smrt-commerce:Customer',
      '@happyvertical/smrt-commerce:Customer.bad',
      '@happyvertical/smrt-commerce:',
    ]) {
      expect(modelLabelMessageKey(id)).toBeUndefined();
      expect(modelDescriptionMessageKey(id)).toBeUndefined();
      expect(modelPluralLabelMessageKey(id)).toBeUndefined();
    }
    expect(modelLabelMessageKey('@happyvertical/smrt-products:Customer')).toBe(
      'products.models.Customer.label',
    );
    expect(modelLabelMessageKey('@happyvertical/smrt-profiles:Customer')).toBe(
      'profiles.models.Customer.label',
    );
  });
});

describe('known-model feature caption provenance', () => {
  it('copies only explicit catalog hints into navigation and snapshots, leaving canonical data unchanged', () => {
    const before = JSON.stringify(catalog);
    const engine = createCookbookEngine({ catalog, cookbook: doc });
    expect(engine.snapshot().sections[0].items[0]).toMatchObject({
      label: 'Customer',
      labelKey: model.labelKey,
    });
    expect(engine.cookbook()).toEqual(doc);
    expect(JSON.stringify(engine.cookbook())).not.toContain('labelKey');
    expect(JSON.stringify(catalog)).toBe(before);
    const unkeyed = {
      recipes: [],
      models: [{ id: model.id, name: model.name, packageId: model.packageId }],
    };
    expect(buildNav(unkeyed, doc)[0].items[0].labelKey).toBeUndefined();
    const host = { ...model, id: '@app/store:Customer', labelKey: undefined };
    expect(
      buildNav(
        { recipes: [], models: [host] },
        { ...doc, features: [host.id] },
      )[0].items[0],
    ).toMatchObject({ label: 'Customer' });
    expect(
      buildNav(catalog, { ...doc, features: ['@app/unknown:Customer'] }),
    ).toEqual([]);
    for (const labelKey of ['', null, false, { future: true }]) {
      const malformed = { ...model, labelKey };
      expect(
        buildNav(
          { recipes: [], models: [malformed] } as unknown as typeof catalog,
          doc,
        )[0].items[0].labelKey,
      ).toBeUndefined();
    }
    const unknown = buildNav(
      { recipes: [], models: [{ ...model, labelKey: 'future.caption' }] },
      doc,
    )[0].items[0];
    expect(unknown.label).toBe('Customer');
    expect(unknown.labelKey).toBe('future.caption');
  });
  it('treats same-English custom edits as literal and restores factory provenance only on explicit reset or undo', () => {
    const engine = createCookbookEngine({ catalog, cookbook: doc });
    const item = buildNav(catalog, doc)[0].items[0];
    const result = engine.run({
      name: 'rename_item',
      input: { id: item.id, label: 'Customer' },
    });
    if (!result.ok || !result.receipt.undoId) throw new Error('missing undo');
    expect(result.receipt.changed).toBe(true);
    expect(engine.cookbook().layout?.items?.[item.id]?.label).toBe('Customer');
    expect(engine.snapshot().sections[0].items[0].labelKey).toBeUndefined();
    const reset = engine.run({
      name: 'rename_item',
      input: { id: item.id, label: null },
    });
    expect(reset.ok).toBe(true);
    expect(engine.snapshot().sections[0].items[0].labelKey).toBe(
      model.labelKey,
    );
    const renamed = engine.run({
      name: 'rename_item',
      input: { id: item.id, label: 'Customer' },
    });
    if (!renamed.ok || !renamed.receipt.undoId) throw new Error('missing undo');
    expect(
      engine.run({ name: 'undo', input: { undoId: renamed.receipt.undoId } })
        .ok,
    ).toBe(true);
    expect(engine.snapshot().sections[0].items[0].labelKey).toBe(
      model.labelKey,
    );
    const unkeyed = {
      ...item,
      labelKey: undefined,
      defaultLabelKey: undefined,
    };
    expect(withItemRenamed(undefined, unkeyed, 'Customer')).toBeUndefined();
  });
  it('does not adopt imported layout or custom cookbook list labels, even equal to defaults', () => {
    const item = buildNav(catalog, doc)[0].items[0];
    const imported = buildNav(catalog, {
      ...doc,
      layout: { version: 1, items: { [item.id]: { label: 'Customer' } } },
    });
    expect(imported[0].items[0].labelKey).toBeUndefined();
    const restored = createCookbookEngine({
      catalog,
      cookbook: {
        ...doc,
        layout: { version: 1, items: { [item.id]: { label: null } } },
      },
    }).snapshot();
    expect(restored.sections[0].items[0].labelKey).toBe(model.labelKey);
    const custom = {
      version: 1 as const,
      packageName: '@happyvertical/smrt-commerce',
      lists: {
        Customer: {
          label: 'Customer',
          icon: 'users',
          displayField: 'name',
          fields: { name: { type: 'text' as const } },
        },
      },
      fields: {},
    };
    const customItem = buildNav(catalog, { ...doc, models: custom })[0]
      .items[0];
    expect(customItem.label).toBe('Customer');
    expect(customItem.labelKey).toBeUndefined();
    const customIdentity = '@app/store:Customer';
    const host = createCookbookEngine({
      catalog: { recipes: [], models: [{ ...model, id: customIdentity }] },
      cookbook: {
        ...doc,
        features: [customIdentity],
        models: { ...custom, packageName: '@app/store' },
      },
    });
    expect(host.snapshot().sections[0].items[0].labelKey).toBeUndefined();
    expect(host.cookbook().models?.lists.Customer.label).toBe('Customer');
  });
});
