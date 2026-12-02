import { describe, expect, it } from 'vitest';
import { canonical } from '../document.js';
import { createCookbookEngine } from '../engine.js';
import { buildNav, withSectionRenamed } from '../nav.js';

const model = {
  id: '@app/test:Extra',
  name: 'Extra',
  packageId: 'test',
  exposed: true,
};
const catalog = { recipes: [], models: [model] };
const doc = {
  $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
  version: 1 as const,
  recipes: [],
  features: [model.id],
  policies: [],
};

describe('generated feature section presentation', () => {
  it('retains code-origin label keys through snapshots without changing canonical names', () => {
    const engine = createCookbookEngine({ catalog, cookbook: doc });
    expect(engine.snapshot().sections[0]).toMatchObject({
      label: 'More',
      labelKey: 'ui.cookbook.features_label',
    });
    expect(engine.cookbook()).toEqual(canonical(doc));
    expect(JSON.stringify(engine.cookbook())).not.toContain('labelKey');
    const renamed = engine.run({
      name: 'rename_section',
      input: { id: engine.snapshot().sections[0].id, label: 'More' },
    });
    expect(renamed.ok && renamed.receipt.changed).toBe(true);
    expect(engine.snapshot().sections[0].labelKey).toBeUndefined();
    expect(engine.cookbook().layout?.sections?.['section:more']?.label).toBe(
      'More',
    );
    if (!renamed.ok || !renamed.receipt.undoId) throw new Error('missing undo');
    expect(
      engine.run({ name: 'undo', input: { undoId: renamed.receipt.undoId } })
        .ok,
    ).toBe(true);
    expect(engine.snapshot().sections[0].labelKey).toBe(
      'ui.cookbook.features_label',
    );
  });
  it('preserves explicit overrides equal to the generated label and permits an explicit reset', () => {
    const section = buildNav(catalog, doc)[0];
    const layout = withSectionRenamed(undefined, section, 'More');
    expect(layout?.sections?.[section.id]?.label).toBe('More');
    expect(buildNav(catalog, { ...doc, layout })[0].labelKey).toBeUndefined();
    const customized = buildNav(catalog, { ...doc, layout })[0];
    const renamed = withSectionRenamed(layout, customized, 'My records');
    const restoredLiteral = withSectionRenamed(
      renamed,
      buildNav(catalog, { ...doc, layout: renamed })[0],
      'More',
    );
    expect(restoredLiteral?.sections?.[section.id]?.label).toBe('More');
    const cleared = withSectionRenamed(
      restoredLiteral,
      buildNav(catalog, { ...doc, layout: restoredLiteral })[0],
      '',
    );
    expect(buildNav(catalog, { ...doc, layout: cleared })[0].labelKey).toBe(
      'ui.cookbook.features_label',
    );
  });
  it('never attributes the shipped key to imported or custom section labels', () => {
    const sections = buildNav(catalog, {
      ...doc,
      layout: {
        version: 1,
        sections: { 'section:more': { label: 'More' } },
        customSections: [{ id: 'my-section', label: 'More' }],
      },
    });
    expect(sections.every((section) => section.labelKey === undefined)).toBe(
      true,
    );
  });
});
