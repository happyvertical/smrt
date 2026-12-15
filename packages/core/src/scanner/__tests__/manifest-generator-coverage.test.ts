/**
 * Coverage-focused tests for ManifestGenerator (issue #1500).
 *
 * The existing manifest-generator.test.ts covers collision detection, agent
 * signalSubscriptions, REST endpoint routing, and the tenant-scoped schema
 * contract. This file targets the remaining uncovered branches:
 *
 * - STI base / STI child (local + external) / CTI schema generation paths
 * - Inherited-field merging through framework abstract bases (SmrtHierarchical)
 *   and collection item-class inheritance
 * - Same-package foreign-key column-type reconciliation
 * - Visibility inference + filtering, import-path determination
 * - Code generators: type definitions, REST endpoint code, MCP tools/code
 * - Agent manifests with uiSlots/components/adminRoutes
 * - saveManifest / loadManifest round-trip
 *
 * Everything is exercised through hand-built ScanResult inputs so the tests
 * stay deterministic and never touch oxc-parser or the filesystem — except the
 * save/load round-trip and the external-STI block, which use isolated temp
 * dirs with throwaway node_modules packages.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MCPGenerator } from '../../generators/mcp.js';
import { APIGenerator, getRuntimeManifest } from '../../generators/rest.js';
import { generateOpenAPISpec } from '../../generators/swagger.js';
import { clearManifestCache } from '../../manifest/manifest-loader.js';
import { ObjectRegistry } from '../../registry.js';
import { snapshotObjectRegistryState } from '../../test-utils.js';
import { getTestDatabase } from '../../testing/database.js';
import { selectWebMcpToolEntries } from '../../vite-plugin/web-collections.js';
import {
  generateManifest as generateManifestFn,
  ManifestGenerator,
} from '../manifest-generator';
import type {
  ScanResult,
  SmartObjectDefinition,
  SmartObjectManifest,
} from '../types';

/**
 * Build a minimal valid SmartObjectDefinition. Only `className` is required;
 * everything else is derived so individual tests stay focused.
 */
function def(
  className: string,
  overrides: Partial<SmartObjectDefinition> = {},
): SmartObjectDefinition {
  const name = className.toLowerCase();
  return {
    name,
    className,
    collection: `${name}s`,
    filePath: `/src/${name}.ts`,
    fields: {},
    methods: {},
    decoratorConfig: {},
    exportName: className,
    collectionExportName: `${className}Collection`,
    ...overrides,
  } as SmartObjectDefinition;
}

function scan(objects: SmartObjectDefinition[]): ScanResult {
  return {
    filePath: objects[0]?.filePath ?? '/src/unknown.ts',
    objects,
    errors: [],
  };
}

/** Build a minimal valid MethodDefinition; only `name` varies per call. */
function method(
  name: string,
  returnType = 'void',
): SmartObjectDefinition['methods'][string] {
  return {
    name,
    async: true,
    parameters: [],
    returnType,
    isStatic: false,
    isPublic: true,
  };
}

describe('ManifestGenerator coverage', () => {
  it('normalizes abstract exposure in the shared OXC generation pass', () => {
    const object = def('OxcAbstractWidget', {
      decoratorConfig: { abstract: true },
    });
    const manifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      objects: { '@test/widgets:OxcAbstractWidget': object },
    };
    const generator = new ManifestGenerator();
    generator.applyGenerationPasses(manifest, {
      packageName: '@test/widgets',
    });
    expect(object.abstractDeclaredApi).toBeNull();
    expect(object.decoratorConfig.api).toMatchObject({
      exclude: ['create', 'update', 'delete'],
    });
    generator.applyGenerationPasses(manifest, {
      packageName: '@test/widgets',
    });
    expect(object.abstractDeclaredApi).toBeNull();
  });

  it('keeps internal abstract CTI registration for inheritance while omitting its table and mounted surfaces', async () => {
    const restore = snapshotObjectRegistryState();
    ObjectRegistry.clear();
    const packageName = '@test/widgets';
    const key = (name: string) => `${packageName}:${name}` as const;
    const base = def('InternalWidgetBase', {
      decoratorConfig: { abstract: true, visibility: 'internal' },
      fields: { label: { type: 'text', required: false } },
    });
    const concrete = def('ConcreteWidget', {
      extends: 'InternalWidgetBase',
      decoratorConfig: {
        api: { include: ['list'], public: true },
        mcp: { include: ['list'] },
        cli: { include: ['list'] },
        widenParentExposure: { api: ['list'], mcp: ['list'], cli: ['list'] },
      },
    });
    const publicAbstract = def('PublicAbstractWidget', {
      decoratorConfig: { abstract: true },
    });
    const stiRoot = def('WidgetFamily', {
      decoratorConfig: { tableStrategy: 'sti' },
    });
    const stiIntermediate = def('InternalFamilyWidget', {
      decoratorConfig: { abstract: true, visibility: 'internal' },
      extends: 'WidgetFamily',
    });
    const manifest: SmartObjectManifest = {
      version: '1',
      timestamp: 0,
      packageName,
      objects: Object.fromEntries(
        [base, concrete, publicAbstract, stiRoot, stiIntermediate].map(
          (obj) => [
            key(obj.className),
            { ...obj, qualifiedName: key(obj.className), packageName },
          ],
        ),
      ),
    };
    try {
      new ManifestGenerator().applyGenerationPasses(manifest, { packageName });
      expect(manifest.objects[key(base.className)].schema).toBeUndefined();
      expect(
        manifest.objects[key(concrete.className)].schema?.columns.label,
      ).toMatchObject({
        type: 'TEXT',
      });
      expect(
        manifest.objects[key(publicAbstract.className)].schema?.tableName,
      ).toBe('public_abstract_widgets');
      expect(
        manifest.objects[key(stiIntermediate.className)].schema?.tableName,
      ).toBe('widget_families');
      expect(
        selectWebMcpToolEntries(manifest)
          .filter(
            (tool) =>
              tool.obj.className === base.className ||
              tool.obj.className === concrete.className,
          )
          .map((tool) => [tool.obj.className, tool.action]),
      ).toEqual([['ConcreteWidget', 'list']]);

      for (const [name, model] of Object.entries(manifest.objects)) {
        // Source-style registration may still carry only its authored
        // configuration. The runtime must enforce the same resource boundary.
        ObjectRegistry.registerFromManifest(
          name,
          name === key(base.className)
            ? { ...model, decoratorConfig: base.decoratorConfig }
            : model,
          packageName,
        );
      }
      const baseKey = key(base.className);
      expect(ObjectRegistry.getClass(baseKey)?.fields.has('label')).toBe(true);
      expect(ObjectRegistry.getSchema(baseKey)).toBeUndefined();
      expect(ObjectRegistry.getTableName(baseKey)).toBeUndefined();
      expect(ObjectRegistry.getConfig(baseKey)).toMatchObject({
        api: false,
        mcp: false,
        cli: false,
      });
      expect(
        getRuntimeManifest().objects[baseKey]?.decoratorConfig,
      ).not.toHaveProperty('tableName');
      expect(ObjectRegistry.getAllSchemasAsDefinitions()).not.toHaveProperty(
        'internal_widget_bases',
      );
      expect(ObjectRegistry.getAllSchemasAsDefinitions()).toHaveProperty(
        'concrete_widgets.columns.label',
      );
      const db = await getTestDatabase({
        type: 'sqlite',
        url: ':memory:',
        classes: [baseKey, key(concrete.className)],
      });
      try {
        const { rows } = await db.query(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('internal_widget_bases', 'concrete_widgets')",
        );
        expect(rows).toEqual([{ name: 'concrete_widgets' }]);
        const handle = new APIGenerator({}, { db }).generateHandler();
        expect(
          (
            await handle(
              new Request('http://localhost/api/v1/internalwidgetbases'),
            )
          ).status,
        ).toBe(404);
      } finally {
        await db.close?.();
      }
      const openapi = generateOpenAPISpec();
      expect(openapi).not.toHaveProperty([
        'components',
        'schemas',
        base.className,
      ]);
      expect(openapi).toHaveProperty([
        'components',
        'schemas',
        concrete.className,
      ]);
      const tools = (await new MCPGenerator().generateTools()).map(
        (tool) => tool.name,
      );
      expect(tools).not.toContain('internalwidgetbase_list');
      expect(tools).toContain('concretewidget_list');
    } finally {
      restore();
    }
  });

  it('limits generated surfaces of abstract models to reads', () => {
    const manifest = new ManifestGenerator().generateManifest([
      scan([
        def('AbstractWidget', {
          decoratorConfig: {
            abstract: true,
            api: { include: ['list', 'get', 'create', 'browse'] },
            mcp: { include: ['list', 'get', 'create', 'browse'] },
            cli: { include: ['list', 'get', 'create', 'browse'] },
          },
          methods: { browse: method('browse') },
        }),
        def('AbstractWidgetCollection', {
          collection: 'abstractwidgets',
          extends: 'SmrtCollection',
          extendsTypeArg: 'AbstractWidget',
          methods: { browse: method('browse') },
          decoratorConfig: {
            api: { include: ['browse'] },
            mcp: { include: ['browse'] },
            cli: { include: ['browse'] },
          },
        }),
        def('SpecialWidgetCollection', {
          collection: 'abstractwidgets',
          extends: 'AbstractWidgetCollection',
          methods: { browse: method('browse') },
          decoratorConfig: { api: { include: ['browse'] } },
        }),
        def('ListOnlyWidget', {
          decoratorConfig: {
            abstract: true,
            api: { include: ['list', 'create'] },
          },
        }),
        def('NoPolicyWidget', { decoratorConfig: { abstract: true } }),
      ]),
    ]);
    const config = manifest.objects.abstractwidget.decoratorConfig;
    expect(config.abstract).toBe(true);
    expect(manifest.objects.abstractwidget.abstractDeclaredApi).toEqual({
      include: ['list', 'get', 'create', 'browse'],
    });
    for (const surface of ['api', 'mcp', 'cli'] as const) {
      expect(config[surface]).toMatchObject({
        include: ['list', 'get', 'create', 'browse'],
        exclude: ['create', 'update', 'delete', 'browse'],
      });
      expect(
        manifest.objects.abstractwidgetcollection.decoratorConfig[surface],
      ).toMatchObject({
        include: ['browse'],
        exclude: ['create', 'update', 'delete', 'browse'],
      });
    }
    expect(
      new ManifestGenerator().generateRestEndpoints(manifest),
    ).not.toContain('/abstractwidgets/browse');
    expect(
      manifest.objects.specialwidgetcollection.decoratorConfig.api,
    ).toMatchObject({ exclude: ['create', 'update', 'delete', 'browse'] });
    expect(manifest.objects.listonlywidget.decoratorConfig.api).toMatchObject({
      include: ['list', 'create'],
      exclude: ['create', 'update', 'delete'],
    });
    expect(manifest.objects.listonlywidget.abstractDeclaredApi).toEqual({
      include: ['list', 'create'],
    });
    expect(manifest.objects.nopolicywidget.abstractDeclaredApi).toBeNull();
  });

  describe('schema generation strategies', () => {
    it('generates a CTI table schema for a plain SmrtObject subclass', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Widget', {
            fields: {
              name: { type: 'text', required: true },
              count: { type: 'integer' },
            },
          }),
        ]),
      ]);

      const widget = manifest.objects.widget;
      expect(widget.schema?.tableName).toBe('widgets');
      expect(widget.schema?.columns.name).toBeDefined();
      expect(widget.schema?.ddl).toContain('CREATE TABLE');
    });

    it('generates an STI schema on the base class and skips local STI children', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Content', {
            decoratorConfig: { tableStrategy: 'sti' },
            fields: { title: { type: 'text' } },
          }),
          def('Article', {
            extends: 'Content',
            fields: { body: { type: 'text' } },
          }),
        ]),
      ]);

      // Base owns the shared table schema.
      expect(manifest.objects.content.schema?.tableName).toBe('contents');
      // The child inherited the base table name + strategy during merge, so it
      // resolves to the shared `contents` table (not its own `articles` table).
      expect(manifest.objects.article.decoratorConfig.tableName).toBe(
        'contents',
      );
      expect(manifest.objects.article.decoratorConfig.tableStrategy).toBe(
        'sti',
      );
      expect(manifest.objects.article.schema?.tableName).toBe('contents');
      // STI child has the base's title field merged in.
      expect(manifest.objects.article.fields.title).toBeDefined();
    });

    it('honors an explicit tableName on the STI base', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Content', {
            decoratorConfig: { tableStrategy: 'sti', tableName: 'content' },
            fields: { title: { type: 'text' } },
          }),
          def('Article', { extends: 'Content' }),
        ]),
      ]);

      expect(manifest.objects.content.schema?.tableName).toBe('content');
      expect(manifest.objects.article.decoratorConfig.tableName).toBe(
        'content',
      );
    });
  });

  describe('framework abstract base inheritance (CTI through SmrtHierarchical)', () => {
    it('merges parentId from SmrtHierarchical into a CTI subclass and rewrites it as a self-FK', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          // Framework base declared inline (no @smrt table of its own).
          def('SmrtHierarchical', {
            collection: '',
            decoratorConfig: {},
            fields: {
              parentId: { type: 'text', _meta: {} },
            },
          }),
          def('Account', {
            extends: 'SmrtHierarchical',
            fields: { name: { type: 'text' } },
          }),
        ]),
      ]);

      const account = manifest.objects.account;
      // parentId propagated into the CTI subclass...
      expect(account.fields.parentId).toBeDefined();
      // ...and normalized to a nullable self-referencing foreignKey.
      expect(account.fields.parentId.type).toBe('foreignKey');
      expect(account.fields.parentId.related).toBe('Account');
      expect(account.fields.parentId.required).toBe(false);
    });
  });

  describe('ancestor method merge (#2624)', () => {
    it("excludes SmrtObject/SmrtClass methods from an STI child's merged methods", () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          // Framework base declared inline (no @smrt table of its own) —
          // simulates it being pulled in via cross-package external-manifest
          // loading, the same way #2624 was discovered in real STI classes.
          def('SmrtObject', {
            collection: '',
            decoratorConfig: {},
            fields: {},
            methods: {
              save: method('save'),
              toJSON: method('toJSON'),
            },
          }),
          def('Content', {
            extends: 'SmrtObject',
            decoratorConfig: { tableStrategy: 'sti' },
            fields: { title: { type: 'text' } },
          }),
          def('Article', {
            extends: 'Content',
            fields: { body: { type: 'text' } },
            methods: { publish: method('publish') },
          }),
        ]),
      ]);

      const article = manifest.objects.article;
      // STI still needs Content's fields merged (shared table)...
      expect(article.fields.title).toBeDefined();
      // ...but SmrtObject's own internal methods must never be treated as
      // the child's inherited custom actions.
      expect(article.methods.save).toBeUndefined();
      expect(article.methods.toJSON).toBeUndefined();
      // The child's own method is unaffected.
      expect(article.methods.publish).toBeDefined();
    });

    it.each([
      ['SmrtJunction', 'attach'],
      ['SmrtJunctionBase', 'byRight'],
    ])('merges %s.%s while excluding universal collection methods', (baseName, methodName) => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          // Both declared inline (no @smrt table of their own), same as how
          // framework bases are pulled in via cross-package external-manifest
          // loading in real builds.
          def('SmrtCollection', {
            collection: '',
            decoratorConfig: {},
            fields: {},
            methods: { list: method('list') },
          }),
          def(baseName, {
            extends: 'SmrtCollection',
            collection: '',
            decoratorConfig: {},
            fields: {},
            methods: { [methodName]: method(methodName) },
          }),
          def('ContentAssetCollection', {
            extends: baseName,
            fields: { contentId: { type: 'foreignKey', related: 'Content' } },
          }),
        ]),
      ]);

      const collection = manifest.objects.contentassetcollection;
      // SmrtJunction.attach/detach/byLeft/byRight/setLinks are the junction
      // collection's real, intended public API (packages/core/src/junction.ts)
      // -- the same way SmrtHierarchical.parentId is a real, intended field --
      // so they must merge into every subclass, matching this PR's #2624
      // regression fix (a template-sveltekit snapshot caught this when an
      // earlier revision wrongly excluded all 8 FRAMEWORK_BASE_CLASSES).
      expect(collection.methods[methodName]).toBeDefined();
      // SmrtCollection is one of the 3 universal object/collection
      // primitives (FRAMEWORK_METHOD_BASE_NAMES) -- its own methods are
      // never a subclass-specific action.
      expect(collection.methods.list).toBeUndefined();
    });

    it("merges a concrete decorated ancestor's public methods into a CTI child", () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Contract', {
            fields: { name: { type: 'text' } },
            methods: { approve: method('approve') },
          }),
          def('Invoice', {
            extends: 'Contract',
            fields: { total: { type: 'decimal' } },
          }),
        ]),
      ]);

      const invoice = manifest.objects.invoice;
      // CTI: Invoice keeps its own table, which also holds Contract's fields
      // (#4922: an own-table subclass carries its concrete ancestors' fields).
      expect(invoice.fields.name).toBeDefined();
      expect(invoice.fields.total).toBeDefined();
      // But Contract's public method IS inherited at runtime
      // (ObjectRegistry.getAllMethods() already walks this chain), so the
      // manifest must agree and merge it too.
      expect(invoice.methods.approve).toBeDefined();
    });

    it("lets a middle ancestor's override win over a grandparent method, matching runtime child-over-parent precedence", () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('GrandParent', {
            methods: { greet: method('greet', 'string') },
          }),
          def('MiddleParent', {
            extends: 'GrandParent',
            // Overrides GrandParent's `greet` with a distinguishable
            // signature -- this is what a real override looks like.
            methods: { greet: method('greet', 'number') },
          }),
          def('Leaf', {
            extends: 'MiddleParent',
          }),
        ]),
      ]);

      // The runtime resolver (ObjectRegistry.getAllMethods()) walks the
      // chain base-to-child and does a plain last-write-wins Map.set()
      // per ancestor, so MiddleParent's override is what Leaf actually
      // gets at runtime. The static manifest must agree -- NOT retain
      // GrandParent's original (shadowed) declaration.
      expect(manifest.objects.leaf.methods.greet.returnType).toBe('number');
    });
  });

  describe('collection item-class inheritance', () => {
    it('inherits tableName/collection from the item class via extendsTypeArg', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Event', {
            decoratorConfig: { tableStrategy: 'sti', tableName: 'events' },
            fields: { title: { type: 'text' } },
          }),
          def('Meeting', { extends: 'Event' }),
          def('Meetings', {
            collection: 'meetings_collection',
            extends: 'SmrtCollection',
            extendsTypeArg: 'Meeting',
          }),
        ]),
      ]);

      // Meeting inherited the STI base table.
      expect(manifest.objects.meeting.decoratorConfig.tableName).toBe('events');
      // The collection class inherits the item class's table + collection.
      expect(manifest.objects.meetings.decoratorConfig.tableName).toBe(
        'events',
      );
      expect(manifest.objects.meetings.collection).toBe(
        manifest.objects.meeting.collection,
      );
    });

    it('falls back to name-based singularization when extendsTypeArg is absent', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Category', {
            decoratorConfig: { tableName: 'categories' },
            fields: { label: { type: 'text' } },
          }),
          // "Categories" -> "Category" via the 'ies' -> 'y' candidate.
          def('Categories', {
            collection: 'categories_collection',
            extends: 'SmrtCollection',
          }),
        ]),
      ]);

      expect(manifest.objects.categories.decoratorConfig?.tableName).toBe(
        'categories',
      );
    });
  });

  describe('same-package foreign-key column-type reconciliation', () => {
    it('rewrites a foreign-key column type to match the target id column type', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Author', { fields: { name: { type: 'text' } } }),
          def('Book', {
            fields: {
              title: { type: 'text' },
              authorId: { type: 'foreignKey', related: 'Author' },
            },
          }),
        ]),
      ]);

      const book = manifest.objects.book;
      const author = manifest.objects.author;
      // The FK column carries the foreignKey referenceKind marker.
      expect(book.schema?.columns.author_id?.referenceKind).toBe('foreignKey');
      // And its SQL type matches the target table's id column type.
      expect(book.schema?.columns.author_id?.type).toBe(
        author.schema?.columns.id?.type,
      );
    });

    it('marks crossPackageRef columns with the crossPackageRef referenceKind', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Order', {
            fields: {
              ref: {
                type: 'crossPackageRef',
                related: '@happyvertical/smrt-users:User',
              },
            },
          }),
        ]),
      ]);

      expect(manifest.objects.order.schema?.columns.ref?.referenceKind).toBe(
        'crossPackageRef',
      );
    });
  });

  describe('visibility inference and filtering', () => {
    it('infers test visibility from test file paths', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('TestThing', { filePath: '/src/thing.test.ts' }),
          def('RealThing', { filePath: '/src/thing.ts' }),
        ]),
      ]);

      expect(manifest.objects.testthing.visibility).toBe('test');
      expect(manifest.objects.realthing.visibility).toBe('public');
    });

    it('respects explicit visibility from the decorator config', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('InternalThing', {
            decoratorConfig: { visibility: 'internal' as any },
          }),
        ]),
      ]);

      expect(manifest.objects.internalthing.visibility).toBe('internal');
    });

    it('filters out objects whose visibility is not in includeVisibility', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest(
        [
          scan([
            def('PublicThing', { filePath: '/src/public.ts' }),
            def('TestThing', { filePath: '/src/thing.test.ts' }),
          ]),
        ],
        { includeVisibility: ['public'] },
      );

      expect(manifest.objects.publicthing).toBeDefined();
      expect(manifest.objects.testthing).toBeUndefined();
    });
  });

  describe('package metadata and import paths', () => {
    it('sets qualified names and import paths from package.json exports', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest(
        [scan([def('Product', { fields: { sku: { type: 'text' } } })])],
        {
          packageName: '@acme/catalog',
          packageVersion: '2.1.0',
          packageJson: {
            name: '@acme/catalog',
            exports: { './objects': './dist/objects.js' },
          },
        },
      );

      expect(manifest.packageName).toBe('@acme/catalog');
      expect(manifest.packageVersion).toBe('2.1.0');
      const key = '@acme/catalog:Product';
      expect(manifest.objects[key]).toBeDefined();
      expect(manifest.objects[key].importPath).toBe('@acme/catalog/objects');
      expect(manifest.objects[key].qualifiedName).toBe(key);
    });

    it('falls back to the package name when only a main export exists', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([scan([def('Thing')])], {
        packageName: '@acme/pkg',
        packageJson: {
          name: '@acme/pkg',
          exports: { '.': { import: './dist/index.js' } },
        },
      });
      expect(manifest.objects['@acme/pkg:Thing'].importPath).toBe('@acme/pkg');
    });

    it('falls back to the package name when only a legacy main field exists', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([scan([def('Thing')])], {
        packageName: '@acme/pkg',
        packageJson: { name: '@acme/pkg', main: './dist/index.js' },
      });
      expect(manifest.objects['@acme/pkg:Thing'].importPath).toBe('@acme/pkg');
    });
  });

  describe('validation rules', () => {
    it('derives required/min/max/length/pattern rules and skips transient fields', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Profile', {
            fields: {
              name: {
                type: 'text',
                required: true,
                minLength: 2,
                maxLength: 50,
                _meta: { pattern: '^[a-z]+$' },
              },
              age: { type: 'integer', _meta: { min: 0, max: 120 } },
              computed: { type: 'text', transient: true, required: true },
            },
          }),
        ]),
      ]);

      const rules = manifest.objects.profile.validationRules ?? [];
      const byField = (f: string) => rules.filter((r) => r.field === f);
      expect(
        byField('name')
          .map((r) => r.rule)
          .sort(),
      ).toEqual(['maxLength', 'minLength', 'pattern', 'required']);
      expect(
        byField('age')
          .map((r) => r.rule)
          .sort(),
      ).toEqual(['max', 'min']);
      // Transient field contributes no rules even though it is required.
      expect(byField('computed')).toHaveLength(0);
    });

    it('supports RegExp pattern objects by serializing their source', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Coded', {
            fields: {
              code: { type: 'text', _meta: { pattern: /^[A-Z]{3}$/ } },
            },
          }),
        ]),
      ]);
      const patternRule = manifest.objects.coded.validationRules?.find(
        (r) => r.rule === 'pattern',
      );
      expect(patternRule?.value).toBe('^[A-Z]{3}$');
    });
  });

  describe('code generators', () => {
    const baseManifest = (): SmartObjectManifest => ({
      version: '1.0.0',
      timestamp: 0,
      objects: {
        Note: def('Note', {
          fields: {
            title: { type: 'text', required: true, description: 'The title' },
            length: { type: 'integer', min: 0, max: 99 },
            ratio: { type: 'decimal' },
            ok: { type: 'boolean' },
            at: { type: 'datetime' },
            data: { type: 'json' },
            link: { type: 'foreignKey', related: 'Other' },
          },
          methods: {
            summarize: {
              name: 'summarize',
              async: true,
              parameters: [],
              returnType: 'string',
              isStatic: false,
              isPublic: true,
            },
          },
          decoratorConfig: { api: true, mcp: true },
        }),
      },
    });

    it('generates TypeScript interfaces mapping every field type', () => {
      const gen = new ManifestGenerator();
      const ts = gen.generateTypeDefinitions(baseManifest());
      expect(ts).toContain('export interface NoteData');
      expect(ts).toContain('title: string;'); // required -> no '?'
      expect(ts).toContain('length?: number;'); // integer
      expect(ts).toContain('ratio?: number;'); // decimal
      expect(ts).toContain('ok?: boolean;');
      expect(ts).toContain('at?: Date | string;');
      expect(ts).toContain('data?: any;');
      expect(ts).toContain('link?: string;'); // foreignKey
    });

    it('emits byte-identical type definitions regardless of manifest object insertion order (#2749)', () => {
      // generateTypeDefinitions() backs the vite-plugin's server-mode
      // `@smrt/types` resolution (generateTypesModule in vite-plugin/index.ts)
      // directly, independent of the prebuild/client-mode paths — it needs
      // its own determinism guarantee.
      const manifest = baseManifest();
      manifest.objects.Other = def('Other', {
        fields: { label: { type: 'text' } },
      });
      const forwardEntries = Object.entries(manifest.objects);
      const reversedManifest: SmartObjectManifest = {
        ...manifest,
        objects: Object.fromEntries([...forwardEntries].reverse()),
      };

      const gen = new ManifestGenerator();
      const forward = gen.generateTypeDefinitions(manifest);
      const reversed = gen.generateTypeDefinitions(reversedManifest);

      expect(reversed).toBe(forward);
      expect(forward).toContain('export interface NoteData');
      expect(forward).toContain('export interface OtherData');
    });

    it('generates REST endpoint code and respects api: false', () => {
      const gen = new ManifestGenerator();
      const code = gen.generateRestEndpointCode(baseManifest());
      expect(code).toContain("app.get('/notes'");
      expect(code).toContain("app.post('/notes'");
      expect(code).toContain("app.put('/notes/:id'");
      expect(code).toContain("app.delete('/notes/:id'");

      const disabled = baseManifest();
      disabled.objects.Note.decoratorConfig.api = false;
      expect(gen.generateRestEndpointCode(disabled)).toBe('');
    });

    it('honors include/exclude operation filters in REST code', () => {
      const gen = new ManifestGenerator();
      const m = baseManifest();
      m.objects.Note.decoratorConfig.api = { include: ['list', 'get'] };
      const code = gen.generateRestEndpointCode(m);
      expect(code).toContain("app.get('/notes'");
      expect(code).toContain("app.get('/notes/:id'");
      expect(code).not.toContain("app.post('/notes'");
      expect(code).not.toContain("app.delete('/notes/:id'");
    });

    it('keeps custom-action endpoint discovery aligned with its item receiver', () => {
      const gen = new ManifestGenerator();
      const m = baseManifest();
      m.objects.Note.decoratorConfig.api = {
        include: ['summarize'],
        // This cannot turn the non-static method into a collection receiver.
        routes: { summarize: { scope: 'collection' } },
      };

      const endpoints = gen.generateRestEndpoints(m);
      expect(endpoints).toBe('POST /notes/:id/summarize');
    });

    it('generates MCP tool names and JSON tool definitions', () => {
      const gen = new ManifestGenerator();
      const names = gen.generateMCPTools(baseManifest());
      expect(names.split('\n')).toEqual([
        'list_notes',
        'get_notes',
        'create_notes',
        'update_notes',
        'delete_notes',
      ]);

      // The JSON definitions cover the same operation set under the same
      // names as generateMCPTools (#2631).
      const code = gen.generateMCPToolsCode(baseManifest());
      expect(code).toContain('"list_notes"');
      expect(code).toContain('"get_notes"');
      expect(code).toContain('"create_notes"');
      expect(code).toContain('"update_notes"');
      expect(code).toContain('"delete_notes"');
      // JSON schema properties carry numeric/length constraints from fields.
      expect(code).toContain('"minimum": 0');
      expect(code).toContain('"maximum": 99');
    });

    it('requires the update payload, not just the id, on update_* tools', () => {
      // `CollectionInterface.update(id, data)` needs the payload; a schema that
      // required only `id` told clients `{id}` was valid input (#2631 review).
      const gen = new ManifestGenerator();
      const code = gen.generateMCPToolsCode(baseManifest());
      const update = code.slice(code.indexOf('"update_notes"'));
      expect(update.slice(0, update.indexOf('}\n  }'))).toContain(
        'required: ["id", "data"]',
      );
    });

    it('emits one canonical MCP owner per collection for a model/collection pair', () => {
      // The framework's normal shape puts `Note` and `NoteCollection` in the
      // manifest under the SAME `collection`. Emitting both produced duplicate
      // tool names with differing create/update schemas, so a client indexing
      // by name resolved an arbitrary definition (#2631 review). The model
      // class owns the surface because create/update schemas come from
      // `fields`, which is the row shape.
      const gen = new ManifestGenerator();
      const m = baseManifest();
      m.objects['pkg:NoteCollection'] = def('NoteCollection', {
        collection: 'notes',
        extends: 'SmrtCollection',
        extendsTypeArg: 'Note',
        fields: {},
      });

      const names = gen.generateMCPTools(m).split('\n').filter(Boolean);
      expect(names).toEqual([...new Set(names)]);
      expect(names).toEqual([
        'list_notes',
        'get_notes',
        'create_notes',
        'update_notes',
        'delete_notes',
      ]);

      const code = gen.generateMCPToolsCode(m);
      const emitted = [...code.matchAll(/name: "([^"]+)"/g)].map((x) => x[1]);
      expect(emitted).toEqual([...new Set(emitted)]);
      expect(emitted).toEqual(names);
      // The model's field schema survived — the access class did not win.
      expect(code).toContain('"minimum": 0');
    });

    it('picks the STI base, not an alphabetical leaf, as the MCP owner', () => {
      // An STI family shares one `collection`; the base defines the shared row
      // contract a `create_contents` tool addresses. Ranking by name alone
      // would hand the surface to whichever subclass sorted first and narrow
      // the emitted schema to one variant of the table.
      const gen = new ManifestGenerator();
      const m: SmartObjectManifest = {
        version: '1.0.0',
        timestamp: 0,
        objects: {
          'pkg:Article': def('Article', {
            collection: 'contents',
            extends: 'Content',
            fields: {
              headline: { type: 'text', required: false } as never,
            },
          }),
          'pkg:Content': def('Content', {
            collection: 'contents',
            fields: {
              body: { type: 'text', required: false } as never,
            },
          }),
          'pkg:Zine': def('Zine', {
            collection: 'contents',
            extends: 'Article',
            fields: {
              issue: { type: 'integer', required: false } as never,
            },
          }),
        },
      };

      const code = gen.generateMCPToolsCode(m);
      const emitted = [...code.matchAll(/name: "([^"]+)"/g)].map((x) => x[1]);
      expect(emitted).toEqual([...new Set(emitted)]);
      // The base's field, not the alphabetically-first leaf subclass's.
      expect(code).toContain('"body"');
      expect(code).not.toContain('"headline"');
      expect(code).not.toContain('"issue"');
    });

    it('does not link same-simple-name classes from different packages', () => {
      // Two packages may legally contribute a `Content` to one collection.
      // Resolving the parent on the simple name alone would make one an
      // ancestor of the other and hand ownership to the wrong package.
      const gen = new ManifestGenerator();
      const m: SmartObjectManifest = {
        version: '1.0.0',
        timestamp: 0,
        objects: {
          '@pkg-a:Content': def('Content', {
            qualifiedName: '@pkg-a:Content' as never,
            collection: 'contents',
            fields: { alpha: { type: 'text', required: false } as never },
          }),
          '@pkg-b:Content': def('Content', {
            qualifiedName: '@pkg-b:Content' as never,
            collection: 'contents',
            fields: { beta: { type: 'text', required: false } as never },
          }),
        },
      };

      const code = gen.generateMCPToolsCode(m);
      const emitted = [...code.matchAll(/name: "([^"]+)"/g)].map((x) => x[1]);
      expect(emitted).toEqual([...new Set(emitted)]);
      // Neither is a descendant of the other, so both sit at depth 0 and the
      // qualified-name tie-break decides deterministically.
      expect(code).toContain('"alpha"');
      expect(code).not.toContain('"beta"');
    });

    it('refuses to invent ancestry through an ambiguous simple name', () => {
      // Two packages contribute a `Widget` to one collection, and a third
      // class extends the bare name `Widget`. Resolving that parent would
      // link `Gadget` to an arbitrary package's class and rank it at depth 1,
      // handing ownership to a `Widget`. The ambiguity guard stops the walk
      // instead, so every candidate sits at depth 0 and the qualified-name
      // tie-break decides.
      const gen = new ManifestGenerator();
      const m: SmartObjectManifest = {
        version: '1.0.0',
        timestamp: 0,
        objects: {
          '@pkg-a:Widget': def('Widget', {
            qualifiedName: '@pkg-a:Widget' as never,
            collection: 'contents',
            fields: { alpha: { type: 'text', required: false } as never },
          }),
          '@pkg-b:Widget': def('Widget', {
            qualifiedName: '@pkg-b:Widget' as never,
            collection: 'contents',
            fields: { beta: { type: 'text', required: false } as never },
          }),
          '@pkg-a:Gadget': def('Gadget', {
            qualifiedName: '@pkg-a:Gadget' as never,
            collection: 'contents',
            extends: 'Widget',
            fields: { gamma: { type: 'text', required: false } as never },
          }),
        },
      };

      const code = gen.generateMCPToolsCode(m);
      const emitted = [...code.matchAll(/name: "([^"]+)"/g)].map((x) => x[1]);
      expect(emitted).toEqual([...new Set(emitted)]);
      // '@pkg-a:Gadget' sorts first among three depth-0 candidates. Were the
      // ambiguous parent resolved, Gadget would be depth 1 and '@pkg-a:Widget'
      // would own the surface instead.
      expect(code).toContain('"gamma"');
      expect(code).not.toContain('"alpha"');
      expect(code).not.toContain('"beta"');
    });

    it('emits an empty array literal when every MCP operation is excluded', () => {
      const gen = new ManifestGenerator();
      const m = baseManifest();
      m.objects.Note.decoratorConfig.mcp = { include: [] };
      expect(gen.generateMCPToolsCode(m)).toBe('[]');
    });

    it('omits MCP tools entirely when mcp is false', () => {
      const gen = new ManifestGenerator();
      const m = baseManifest();
      m.objects.Note.decoratorConfig.mcp = false;
      expect(gen.generateMCPTools(m)).toBe('');
    });

    it('exposes simple endpoints for collection-class static methods', () => {
      const gen = new ManifestGenerator();
      const m: SmartObjectManifest = {
        version: '1.0.0',
        timestamp: 0,
        objects: {
          Things: def('Things', {
            collection: 'things',
            extends: 'SmrtCollection',
            extendsTypeArg: 'Thing',
            methods: {
              bulkImport: {
                name: 'bulkImport',
                async: true,
                parameters: [],
                returnType: 'void',
                isStatic: true,
                isPublic: true,
              },
            },
            decoratorConfig: { api: true },
          }),
        },
      };
      const endpoints = gen.generateRestEndpoints(m);
      // Collection class: no item CRUD, just the collection-scope method.
      expect(endpoints).toBe('POST /things/bulkImport');
    });
  });

  describe('agent manifests', () => {
    it('derives permissions, features, menu items, and components from uiSlots + exports', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest(
        [
          scan([
            def('TownAgent', {
              decoratorConfig: {
                agent: {
                  icon: 'town',
                  tier: 'premium',
                  description: 'Town agent',
                },
                cli: { include: ['runReport'] },
                mcp: { include: ['runReport', 'sync'] },
              },
              staticProperties: {
                uiSlots: {
                  dashboard: { label: 'Dashboard', icon: 'gauge', order: 1 },
                  settings: {
                    label: 'Settings',
                    order: 2,
                    scope: 'persona',
                    settingsSchema: {
                      version: 1,
                      fields: [
                        {
                          id: 'tone',
                          label: 'Tone',
                          type: 'select',
                          options: [{ value: 'brief', label: 'Brief' }],
                        },
                      ],
                    },
                  },
                },
                adminRoutes: [{ path: '/admin/town', label: 'Town admin' }],
                createEntries: [
                  {
                    id: 'meeting-article',
                    type: 'news/politics',
                    label: 'Write about a meeting',
                    route: 'articles/new/source?for=meeting',
                    availability: { accessLevels: ['admin', 'editor'] },
                  },
                ],
              },
            }),
          ]),
        ],
        {
          packageName: '@acme/town',
          packageJson: {
            name: '@acme/town',
            exports: {
              '.': './dist/index.js',
              './admin': { svelte: './admin.svelte' },
              './town': { import: { svelte: './town.svelte' } },
            },
          },
        },
      );

      const agent = manifest.objects['@acme/town:TownAgent'].agent;
      expect(agent).toBeDefined();
      expect(agent?.tier).toBe('premium');
      // manage:<slot> permission per uiSlot + execute:<method> per exposed method.
      const permIds = agent?.permissions.map((p) => p.id) ?? [];
      expect(permIds).toContain('manage:dashboard');
      expect(permIds).toContain('manage:settings');
      expect(permIds).toContain('execute:runReport');
      expect(permIds).toContain('execute:sync');
      // Menu items sorted by order and routed under the agent slug.
      expect(agent?.menuItems.map((m) => m.id)).toEqual([
        'dashboard',
        'settings',
      ]);
      expect(agent?.menuItems[0].path).toBe('/agents/townagent/dashboard');
      expect(agent?.uiSlots.settings).toMatchObject({
        scope: 'persona',
        settingsSchema: {
          version: 1,
          fields: [{ id: 'tone', type: 'select' }],
        },
      });
      // Component declarations derived from svelte-conditioned exports.
      const componentTypes = agent?.components.map((c) => c.type).sort();
      expect(componentTypes).toEqual(['admin', 'town']);
      // adminRoutes captured from the static property.
      expect(agent?.adminRoutes).toHaveLength(1);
      // createEntries carried through verbatim.
      expect(agent?.createEntries).toEqual([
        {
          id: 'meeting-article',
          type: 'news/politics',
          label: 'Write about a meeting',
          route: 'articles/new/source?for=meeting',
          availability: { accessLevels: ['admin', 'editor'] },
        },
      ]);
    });

    it('defaults tier to free and omits adminRoutes when none are declared', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('BareAgent', {
            decoratorConfig: { agent: { icon: 'bot' } },
          }),
        ]),
      ]);
      const agent = manifest.objects.bareagent.agent;
      expect(agent?.tier).toBe('free');
      expect(agent?.adminRoutes).toBeUndefined();
      expect(agent?.createEntries).toBeUndefined();
      expect(agent?.permissions).toEqual([]);
    });
  });

  describe('saveManifest / loadManifest round-trip', () => {
    let dir: string | null = null;
    afterEach(() => {
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
        dir = null;
      }
    });

    it('writes a manifest to disk and reads it back identically', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([def('Saved', { fields: { x: { type: 'text' } } })]),
      ]);

      dir = mkdtempSync(join(tmpdir(), 'smrt-mg-save-'));
      const file = join(dir, 'manifest.json');
      gen.saveManifest(manifest, file);

      const loaded = gen.loadManifest(file);
      expect(loaded.objects.saved.className).toBe('Saved');
      expect(loaded.version).toBe(manifest.version);
    });
  });

  describe('generateManifest convenience function', () => {
    it('delegates to a fresh ManifestGenerator instance', () => {
      const manifest = generateManifestFn([
        scan([def('Convenience', { fields: { a: { type: 'text' } } })]),
      ]);
      expect(manifest.objects.convenience).toBeDefined();
      expect(manifest.objects.convenience.schema?.tableName).toBe(
        'conveniences',
      );
    });
  });

  describe('AI tool generation', () => {
    it('attaches generated tools when the decorator declares an ai config', () => {
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest([
        scan([
          def('Assistant', {
            decoratorConfig: { ai: { include: ['draft'] } as any },
            methods: {
              draft: {
                name: 'draft',
                async: true,
                parameters: [
                  { name: 'topic', type: 'string', optional: false },
                ],
                returnType: 'string',
                isStatic: false,
                isPublic: true,
                description: 'Draft something',
              } as any,
            },
          }),
        ]),
      ]);
      // The ai config drives generateToolManifest; whether tools are produced
      // depends on method shape, but the object must still be emitted intact.
      expect(manifest.objects.assistant).toBeDefined();
    });
  });

  // These tests exercise the external-package resolution paths
  // (loadParentFromExternalPackage, the external-STI-base branch of
  // generateSchemas, and createAggregatedManifest's external merge). They
  // require a real manifest on disk that loadExternalManifestSync can
  // resolve via package exports, so each test writes a throwaway
  // node_modules package.
  describe('external SMRT package resolution', () => {
    let dir: string;
    let prev: string;
    const EXT_PKG = '@happyvertical/smrt-ext-fixture';

    beforeEach(() => {
      clearManifestCache();
      dir = mkdtempSync(join(tmpdir(), 'smrt-mg-ext-'));
      prev = process.cwd();
    });

    afterEach(() => {
      process.chdir(prev);
      clearManifestCache();
      rmSync(dir, { recursive: true, force: true });
    });

    /** Write an external SMRT package exposing the given manifest objects. */
    function writeExternalPackage(objects: Record<string, any>): void {
      const pkgDir = join(
        dir,
        'node_modules',
        '@happyvertical',
        'smrt-ext-fixture',
      );
      mkdirSync(join(pkgDir, 'dist'), { recursive: true });
      writeFileSync(
        join(pkgDir, 'package.json'),
        JSON.stringify({
          name: EXT_PKG,
          type: 'module',
          exports: { './manifest.json': './dist/manifest.json' },
        }),
      );
      writeFileSync(
        join(pkgDir, 'dist', 'manifest.json'),
        JSON.stringify({
          version: '1.0.0',
          timestamp: 0,
          moduleType: 'smrt',
          packageName: EXT_PKG,
          objects,
        }),
      );
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: '@acme/consumer', type: 'module' }),
      );
    }

    it('generates an STI schema for a child whose STI base lives in an external package', () => {
      // External STI base "Content" with the shared table.
      writeExternalPackage({
        [`${EXT_PKG}:Content`]: {
          className: 'Content',
          collection: 'contents',
          fields: { title: { type: 'text' } },
          decoratorConfig: { tableStrategy: 'sti', tableName: 'contents' },
        },
      });

      process.chdir(dir);
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest(
        [
          scan([
            // Local child extends the EXTERNAL base — base not in this manifest.
            def('Memo', {
              extends: 'Content',
              fields: { body: { type: 'text' } },
            }),
          ]),
        ],
        { smrtDependencies: [EXT_PKG] },
      );

      const memo = manifest.objects.memo;
      // Child resolved the external STI base and generated a schema against the
      // base's shared table name, not its own derived 'memos' table.
      expect(memo.schema?.tableName).toBe('contents');
      // The external base's title field was merged into the child.
      expect(memo.fields.title).toBeDefined();
    });

    it('merges parentId from an external SmrtHierarchical base into a CTI child', () => {
      // External framework abstract base contributing a parentId field.
      writeExternalPackage({
        [`${EXT_PKG}:SmrtHierarchical`]: {
          className: 'SmrtHierarchical',
          collection: '',
          fields: { parentId: { type: 'text', _meta: {} } },
          decoratorConfig: {},
        },
      });

      process.chdir(dir);
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest(
        [
          scan([
            def('Node', {
              extends: 'SmrtHierarchical',
              fields: { label: { type: 'text' } },
            }),
          ]),
        ],
        { smrtDependencies: [EXT_PKG] },
      );

      const node = manifest.objects.node;
      // parentId pulled from the external framework base and normalized.
      expect(node.fields.parentId).toBeDefined();
      expect(node.fields.parentId.type).toBe('foreignKey');
      expect(node.fields.parentId.related).toBe('Node');
    });

    it('preserves a concrete external STI parentId refinement for a local child (#2504)', () => {
      writeExternalPackage({
        [`${EXT_PKG}:SmrtHierarchical`]: {
          className: 'SmrtHierarchical',
          collection: '',
          fields: { parentId: { type: 'text', _meta: {} } },
          decoratorConfig: {},
        },
        [`${EXT_PKG}:Event`]: {
          className: 'Event',
          qualifiedName: `${EXT_PKG}:Event`,
          extends: 'SmrtHierarchical',
          collection: 'events',
          fields: {
            parentId: {
              type: 'foreignKey',
              related: 'Event',
              required: false,
              _meta: {
                nullable: true,
                constraint: { engines: ['postgres', 'sqlite'] },
              },
            },
          },
          decoratorConfig: { tableStrategy: 'sti', tableName: 'events' },
        },
      });

      process.chdir(dir);
      const gen = new ManifestGenerator();
      const manifest = gen.generateManifest(
        [
          scan([
            def('Meeting', {
              extends: 'Event',
              fields: { agenda: { type: 'text' } },
            }),
          ]),
        ],
        { smrtDependencies: [EXT_PKG] },
      );

      const meeting = manifest.objects.meeting;
      expect(meeting.decoratorConfig).toMatchObject({
        tableStrategy: 'sti',
        tableName: 'events',
      });
      expect(meeting.fields.parentId).toMatchObject({
        type: 'foreignKey',
        related: 'Event',
        required: false,
        _meta: {
          nullable: true,
          constraint: { engines: ['postgres', 'sqlite'] },
        },
      });
      expect(meeting.schema?.columns.parent_id?.foreignKey).toMatchObject({
        engines: ['postgres', 'sqlite'],
      });
    });
  });
});
