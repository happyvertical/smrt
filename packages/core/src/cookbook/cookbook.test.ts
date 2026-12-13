import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  COOKBOOK_LEGACY_SCHEMA_URL,
  COOKBOOK_PREVIOUS_HOST_SCHEMA_URL,
  COOKBOOK_SCHEMA_URL,
  parseCookbookText,
  validateCookbook,
} from './index.js';

const dir = join(import.meta.dirname, '__fixtures__');
const fixtures = readdirSync(dir).filter((f) => f.endsWith('.cookbook.json'));
const schema = JSON.parse(
  readFileSync(join(import.meta.dirname, 'v1.schema.json'), 'utf8'),
);
const ajv = new Ajv2020({ strict: true });
const matches = ajv.compile(schema);

describe('cookbook v1', () => {
  it('has the four library fixtures', () => {
    expect(fixtures.length).toBe(4);
  });

  it.each(fixtures)('%s passes schema and validator', (file) => {
    const text = readFileSync(join(dir, file), 'utf8');
    expect(matches(JSON.parse(text)), JSON.stringify(matches.errors)).toBe(
      true,
    );
    const result = parseCookbookText(text);
    expect(result.ok).toBe(true);
  });

  it('migrates the legacy blueprint $schema and defaults features', () => {
    const result = validateCookbook({
      $schema: COOKBOOK_LEGACY_SCHEMA_URL,
      version: 1,
      recipes: ['b', 'a', 'a'],
      policies: [],
    });
    expect(result.ok && result.cookbook).toMatchObject({
      $schema: COOKBOOK_SCHEMA_URL,
      features: [],
      recipes: ['a', 'b'],
    });
  });

  it('migrates the cookbook $schema from the docs site previous host', () => {
    const result = validateCookbook({
      $schema: COOKBOOK_PREVIOUS_HOST_SCHEMA_URL,
      version: 1,
      recipes: [],
      policies: [],
    });
    expect(result.ok && result.cookbook.$schema).toBe(COOKBOOK_SCHEMA_URL);
    expect(result.ok && result.diagnostics.map((d) => d.code)).toContain(
      'migrated_schema',
    );
    expect(
      matches({
        $schema: COOKBOOK_PREVIOUS_HOST_SCHEMA_URL,
        version: 1,
        recipes: [],
        policies: [],
      }),
    ).toBe(true);
  });

  it('keeps unknown top-level keys (additive fields)', () => {
    const result = validateCookbook({
      version: 1,
      recipes: [],
      policies: [],
      x: 1,
    });
    expect(result.ok && (result.cookbook as unknown as { x: number }).x).toBe(
      1,
    );
  });

  it('accepts links to http(s) and in-app places and refuses the rest', () => {
    const doc = (links: unknown) => ({
      version: 1,
      recipes: [],
      policies: [],
      links,
    });
    const good = [
      { id: 'classic', label: 'Classic app', href: 'https://old.test/home' },
      { id: 'help', label: 'Help', href: '/help?tab=1', icon: 'book' },
    ];
    expect(matches(doc(good))).toBe(true);
    const parsed = validateCookbook(doc(good));
    expect(parsed.ok && parsed.cookbook.links).toEqual(good);
    for (const href of [
      'javascript:alert(1)',
      'data:text/html,x',
      '//other.test/x',
      'https://user:secret@old.test/',
      '/a\\b',
      'https://old.test/a b',
      'old.test',
    ]) {
      const bad = doc([{ id: 'a', label: 'A', href }]);
      expect(validateCookbook(bad).ok, href).toBe(false);
      expect(matches(bad), href).toBe(false);
    }
    expect(validateCookbook(doc([good[0], good[0]])).ok).toBe(false);
    expect(validateCookbook(doc([{ id: 'a', href: '/x' }])).ok).toBe(false);
    expect(validateCookbook(doc({})).ok).toBe(false);
  });

  it('accepts bounded custom CSS text and rejects malformed values', () => {
    const css = 'form { max-width: 60ch; }\n';
    const doc = {
      version: 1,
      recipes: [],
      policies: [],
      theme: { customCss: css },
    };
    expect(matches(doc)).toBe(true);
    const parsed = validateCookbook(doc);
    expect(parsed.ok && parsed.cookbook.theme).toEqual({ customCss: css });
    const unicode = { ...doc, theme: { customCss: '😀'.repeat(32769) } };
    expect(matches(unicode)).toBe(true);
    expect(validateCookbook(unicode).ok).toBe(true);
    for (const value of [42, 'x'.repeat(65537)]) {
      const invalid = { ...doc, theme: { customCss: value } };
      expect(matches(invalid)).toBe(false);
      const result = validateCookbook(invalid);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.join(' ')).toContain('theme.customCss');
      }
    }
  });

  it('keeps an independent font key and rejects malformed font values', () => {
    const doc = {
      version: 1,
      recipes: [],
      policies: [],
      theme: { preset: 'glass', fontFamily: 'Georgia' },
    };
    expect(matches(doc)).toBe(true);
    const parsed = validateCookbook(doc);
    expect(parsed.ok && parsed.cookbook.theme).toEqual(doc.theme);
    for (const fontFamily of ['', 42, null]) {
      const invalid = { ...doc, theme: { ...doc.theme, fontFamily } };
      expect(matches(invalid)).toBe(false);
      expect(validateCookbook(invalid).ok).toBe(false);
    }
  });

  it('accepts each radius, density and contrast value and rejects others', () => {
    const base = { version: 1, recipes: [], policies: [] };
    const values = {
      borderRadius: ['none', 'sm', 'md', 'lg', 'xl', 'full'],
      density: ['comfortable', 'compact', 'touch'],
      contrast: ['auto', 'standard', 'more'],
    };
    for (const [key, allowed] of Object.entries(values)) {
      for (const value of allowed) {
        const doc = { ...base, theme: { [key]: value } };
        expect(matches(doc), `${key}=${value}`).toBe(true);
        const parsed = validateCookbook(doc);
        expect(parsed.ok && parsed.cookbook.theme).toEqual({ [key]: value });
      }
      for (const value of ['huge', '', 3, null, 'MORE']) {
        const doc = { ...base, theme: { [key]: value } };
        expect(matches(doc), `${key}=${String(value)}`).toBe(false);
        const result = validateCookbook(doc);
        expect(result.ok).toBe(false);
        expect(JSON.stringify(result)).toContain(`theme.${key}`);
      }
    }
  });

  it('leaves a document without the newer theme fields unchanged', () => {
    const doc = {
      $schema: COOKBOOK_SCHEMA_URL,
      version: 1,
      recipes: [],
      features: [],
      policies: [],
      theme: { preset: 'glass', colorScheme: 'dark' },
    };
    expect(matches(doc)).toBe(true);
    const parsed = validateCookbook(doc);
    expect(parsed.ok && parsed.cookbook).toEqual(doc);
  });

  it('accepts theme.palette as a non-empty string and rejects anything else', () => {
    const doc = (palette: unknown) => ({
      version: 1,
      recipes: [],
      policies: [],
      theme: { palette },
    });
    const parsed = validateCookbook(doc('teal'));
    expect(parsed.ok && parsed.cookbook.theme).toEqual({ palette: 'teal' });
    for (const bad of ['', 7, null]) {
      const result = validateCookbook(doc(bad));
      expect(result.ok).toBe(false);
      expect(
        !result.ok && result.diagnostics.map((issue) => issue.path),
      ).toContain('theme.palette');
    }
    // No palette list means no allowlist: the shape alone decides.
    expect(validateCookbook(doc('forest'), {}).ok).toBe(true);
    expect(
      validateCookbook(doc('forest'), { themePalettes: ['blue'] }).ok,
    ).toBe(false);
  });

  describe('layout item icons', () => {
    const document = (item: Record<string, unknown>) => ({
      version: 1,
      recipes: [],
      policies: [],
      layout: { version: 1, items: { 'item:commerce:Order': item } },
    });

    it.each([
      'receipt',
      'shoppingBag',
      'fileText',
      'host-icon_2',
      'a'.repeat(64),
    ])('retains safe icon %s in schema and validator', (icon) => {
      const doc = document({ label: 'Orders', icon });
      expect(matches(doc)).toBe(true);
      const parsed = validateCookbook(doc);
      expect(parsed.ok && parsed.cookbook.layout).toEqual(doc.layout);
    });

    it.each([
      '',
      'a'.repeat(65),
      '<svg/>',
      'https://example.com/icon.svg',
      'data:image/svg+xml,test',
      'javascript:alert(1)',
      'two words',
      'receipt\n',
      'receipt\r',
      ' receipt',
      '1receipt',
      '😀',
      null,
      42,
      {},
      [],
    ])('rejects unsafe or malformed icon %j in both validators', (icon) => {
      const doc = document({ icon });
      expect(matches(doc)).toBe(false);
      const parsed = validateCookbook(doc);
      expect(parsed.ok).toBe(false);
      expect(parsed.diagnostics).toContainEqual(
        expect.objectContaining({
          code: 'invalid_value',
          path: 'layout.items.item:commerce:Order.icon',
        }),
      );
    });

    it('keeps an existing item without an icon unchanged', () => {
      const doc = document({
        label: 'Orders',
        description: 'Recent orders',
        future: true,
      });
      expect(matches(doc)).toBe(true);
      const parsed = validateCookbook(doc);
      expect(parsed.ok && parsed.cookbook.layout).toEqual(doc.layout);
    });
  });

  it('reports every problem with its path', () => {
    const doc = {
      version: 1,
      recipes: 'nope',
      policies: [{ objectRef: '', fieldName: 'f', scopeType: 'tenant' }],
      layout: { version: 2 },
      theme: { custom: { primary: 'red' } },
    };
    const result = validateCookbook(doc);
    expect(result.ok).toBe(false);
    expect(matches(doc)).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(
        expect.arrayContaining([
          expect.stringContaining('recipes'),
          expect.stringContaining('policies[0].objectRef'),
          expect.stringContaining('policies[0].scopeType'),
          expect.stringContaining('layout'),
          expect.stringContaining('theme.custom.primary'),
        ]),
      );
      expect(result.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            severity: 'error',
            code: 'invalid_type',
            path: 'recipes',
          }),
          expect.objectContaining({
            severity: 'error',
            code: 'invalid_value',
            path: 'theme.custom.primary',
          }),
        ]),
      );
    }
  });

  it('rejects newer versions, bad JSON and non-objects', () => {
    expect(validateCookbook({ version: 2, recipes: [], policies: [] }).ok).toBe(
      false,
    );
    expect(parseCookbookText('{').ok).toBe(false);
    expect(validateCookbook([]).ok).toBe(false);
  });

  it('checks recipe existence only when a catalog is supplied', () => {
    const doc = { version: 1, recipes: ['a', 'zzz'], policies: [] };
    expect(validateCookbook(doc).ok).toBe(true);
    const result = validateCookbook(doc, { recipes: ['a'] });
    expect(!result.ok && result.errors).toEqual([
      'recipes: unknown recipe "zzz"',
    ]);
    expect(!result.ok && result.diagnostics[0]).toMatchObject({
      code: 'unknown_recipe',
      path: 'recipes[1]',
    });
  });

  it('checks theme and every layout reference when host catalogs are supplied', () => {
    const result = validateCookbook(
      {
        version: 1,
        recipes: [],
        policies: [],
        theme: { preset: 'neon', palette: 'neon' },
        layout: {
          version: 1,
          sectionOrder: ['section:known', 'section:ghost'],
          itemOrder: { 'section:known': ['item:known', 'item:ghost'] },
          hidden: ['item:ghost'],
          moved: { 'item:known': 'section:ghost' },
          sections: { 'section:ghost': { label: 'Ghost' } },
          items: { 'item:ghost': { label: 'Ghost' } },
          placements: { 'item:ghost': 'header.end' },
        },
      },
      {
        themePresets: ['smrt'],
        themePalettes: ['blue'],
        layout: {
          sections: ['section:known'],
          items: ['item:known'],
          placementItems: ['item:known'],
        },
      },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('fixture must fail');
    expect(result.diagnostics.map((issue) => issue.code)).toEqual([
      'unknown_theme_preset',
      'unknown_theme_palette',
      'unknown_layout_id',
      'unknown_layout_id',
      'unknown_layout_id',
      'unknown_layout_id',
      'unknown_layout_id',
      'unknown_layout_id',
      'unknown_layout_id',
    ]);
    expect(result.diagnostics.map((issue) => issue.path)).toContain(
      'layout.moved.item:known',
    );
  });

  it('checks placement items against the host catalog and destinations against shell slots', () => {
    const placementItems = ['dock:assistant', 'slot:header.end', 'host:clock'];
    const valid = {
      version: 1,
      recipes: [],
      policies: [],
      layout: {
        version: 1,
        placements: {
          'dock:assistant': 'leftSidebar.footer',
          'slot:header.end': 'footer.end',
          'host:clock': 'header.center',
        },
      },
    };
    expect(validateCookbook(valid, { layout: { placementItems } }).ok).toBe(
      true,
    );
    expect(matches(valid), JSON.stringify(matches.errors)).toBe(true);

    const invalid = {
      ...valid,
      layout: {
        version: 1,
        placements: {
          'host:clock': 'nonexistent.slot',
          'host:missing': 'header.start',
        },
      },
    };
    const result = validateCookbook(invalid, {
      layout: { placementItems },
    });
    expect(result.ok).toBe(false);
    expect(matches(invalid)).toBe(false);
    if (result.ok) throw new Error('fixture must fail');
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'unknown_layout_slot',
          path: 'layout.placements.host:clock',
        }),
        expect.objectContaining({
          code: 'unknown_layout_id',
          path: 'layout.placements.host:missing',
        }),
      ]),
    );
  });

  it('drops and reports invalid overview data and stores host-canonical values', () => {
    const result = validateCookbook(
      {
        version: 1,
        recipes: [],
        policies: [],
        overviews: {
          'section:known': {
            version: 1,
            added: [
              { id: 'valid', type: 'note', span: 2, options: { body: 'Hi' } },
              { id: 'bad id', type: 'note', span: 2, options: {} },
            ],
            changed: { valid: { span: 3 }, broken: { span: 9 } },
          },
          'section:ghost': { version: 1 },
          'section:malformed': { version: 2 },
        },
      },
      {
        overviewIds: ['section:known', 'section:malformed'],
        validateOverview: (id, override) => ({
          ok: true,
          override: {
            ...override,
            added: override.added?.filter((widget) => widget.type === 'note'),
          },
          diagnostics: [
            {
              severity: 'warning',
              code: 'canonicalized_overview',
              path: `overviews.${id}`,
              message: 'Overview was checked against its page definition.',
            },
          ],
        }),
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('fixture must pass');
    expect(Object.keys(result.cookbook.overviews ?? {})).toEqual([
      'section:known',
    ]);
    expect(result.cookbook.overviews?.['section:known']?.added).toHaveLength(1);
    expect(result.cookbook.overviews?.['section:known']?.changed).toEqual({
      valid: { span: 3 },
    });
    expect(result.diagnostics.map((issue) => issue.code)).toEqual([
      'malformed_overview_widget',
      'malformed_overview_change',
      'canonicalized_overview',
      'unknown_overview',
      'malformed_overview',
    ]);
    expect(result.warnings).toHaveLength(5);
  });

  it('retains explicit overview title provenance and null clears, rejecting malformed variables', () => {
    const input = {
      version: 1,
      recipes: [],
      policies: [],
      overviews: {
        'section:known': {
          version: 1,
          added: [
            {
              id: 'generated',
              type: 'note',
              span: 2,
              options: { title: 'Customer records' },
              titleKey: 'overview.records',
              titleVariables: { name: 'Customer' },
            },
          ],
          changed: {
            generated: {
              titleKey: null,
              titleVariables: null,
              options: { title: 'Customer records' },
            },
          },
        },
      },
    };
    const valid = validateCookbook(input);
    expect(valid.ok).toBe(true);
    expect(matches(input)).toBe(true);
    if (!valid.ok) return;
    expect(valid.cookbook.overviews).toEqual(input.overviews);
    const bad = structuredClone(input);
    (
      bad.overviews['section:known'].added[0] as Record<string, unknown>
    ).titleVariables = { name: { nested: true } };
    expect(matches(bad)).toBe(false);
    const result = validateCookbook(bad);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(
        result.cookbook.overviews?.['section:known'].added,
      ).toBeUndefined();
      expect(
        result.diagnostics.some((d) => d.code === 'malformed_overview_widget'),
      ).toBe(true);
    }
  });

  const noteTitle = {
    id: 'authored-note',
    type: 'note',
    span: 2,
    options: { title: 'Original title', body: 'Authored note content' },
  };
  const notePatch = {
    span: 3,
    options: { title: 'Custom title', body: 'Patched note content' },
  };
  const overviewTitles = (
    addedKey?: string | null,
    patchKey?: string | null,
  ) => ({
    version: 1,
    recipes: [],
    policies: [],
    overviews: {
      'section:known': {
        version: 1,
        added: [
          {
            ...noteTitle,
            ...(addedKey === undefined ? {} : { titleKey: addedKey }),
          },
        ],
        changed: {
          existing: {
            ...notePatch,
            ...(patchKey === undefined ? {} : { titleKey: patchKey }),
          },
        },
      },
    },
  });

  it.each([
    '',
    ' ',
    '\t\u00a0\ufeff',
  ])('rejects invalid added and patched overview title keys %j in the schema', (key) => {
    const badAdded = overviewTitles(key, null);
    expect(matches(badAdded)).toBe(false);
    expect(validateCookbook(badAdded)).toMatchObject({
      ok: true,
      diagnostics: [
        {
          severity: 'warning',
          code: 'malformed_overview_widget',
          path: 'overviews.section:known.added[0]',
        },
      ],
      cookbook: {
        overviews: {
          'section:known': {
            changed: { existing: { ...notePatch, titleKey: null } },
          },
        },
      },
    });
    const badPatch = overviewTitles(undefined, key);
    expect(matches(badPatch)).toBe(false);
    expect(validateCookbook(badPatch)).toMatchObject({
      ok: true,
      diagnostics: [
        {
          severity: 'warning',
          code: 'malformed_overview_change',
          path: 'overviews.section:known.changed.existing',
        },
      ],
      cookbook: {
        overviews: { 'section:known': { added: [noteTitle] } },
      },
    });
  });

  it.each([
    overviewTitles(undefined, null),
    overviewTitles(' overview.title ', '稿'),
  ])('preserves valid overview title keys and custom captions', (input) => {
    expect(matches(input)).toBe(true);
    const result = validateCookbook(input);
    if (!result.ok) throw new Error(result.errors.join('; '));
    expect(result.diagnostics).toEqual([]);
    expect(result.cookbook.overviews).toEqual(input.overviews);
  });

  it('rejects a null title key on an added widget', () => {
    const input = overviewTitles(null, null);
    expect(matches(input)).toBe(false);
    expect(validateCookbook(input)).toMatchObject({
      ok: true,
      diagnostics: [{ code: 'malformed_overview_widget' }],
    });
  });

  it('rejects a malformed top-level overviews value', () => {
    const result = validateCookbook({
      version: 1,
      recipes: [],
      policies: [],
      overviews: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('fixture must fail');
    expect(result.diagnostics).toContainEqual({
      severity: 'error',
      code: 'invalid_type',
      path: 'overviews',
      message: 'overviews must map overview ids to overrides',
    });
  });

  it('checks hidden references against whichever layout catalogs are supplied', () => {
    const result = validateCookbook(
      {
        version: 1,
        recipes: [],
        policies: [],
        layout: { version: 1, hidden: ['missing'] },
      },
      { layout: { sections: ['known'] } },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('fixture must fail');
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'unknown_layout_id',
        path: 'layout.hidden[0]',
      }),
    ]);
  });
});

describe('the ./cookbook package export', () => {
  it('names a file the build emits (one dist/<export>.js per entry)', () => {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8'),
    ) as { exports: Record<string, { import: string } | string> };
    const entry = pkg.exports['./cookbook'] as { import: string };
    // vite.config.ts maps `./dist/x.js` to `src/x.ts` and emits `dist/x.js`.
    const source = entry.import
      .replace(/^\.\/dist\//, '')
      .replace(/\.js$/, '.ts');
    expect(readdirSync(join(import.meta.dirname, '..'))).toContain(source);
  });
});

describe('cookbook read-only value metadata', () => {
  it.each([true, false, null])('retains readOnly %s', (readOnly) => {
    const result = validateCookbook({
      version: 1,
      recipes: [],
      policies: [
        {
          objectRef: '@test/pkg:Thing',
          fieldName: 'name',
          scopeType: 'app',
          readOnly,
        },
      ],
    });
    expect(result.ok && result.cookbook.policies[0].readOnly).toBe(readOnly);
  });
  it('rejects malformed readOnly metadata', () => {
    const result = validateCookbook({
      version: 1,
      recipes: [],
      policies: [
        {
          objectRef: '@test/pkg:Thing',
          fieldName: 'name',
          scopeType: 'app',
          readOnly: 'true',
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(' ')).toContain('readOnly');
  });
});
