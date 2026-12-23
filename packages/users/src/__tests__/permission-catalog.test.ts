import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearCache, setConfig } from '@happyvertical/smrt-config';
import {
  field,
  loadManifestFromPathSync,
  ObjectRegistry,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { mayReadLinkedLabel } from '@happyvertical/smrt-core/generators';
import { Bot, Profile } from '@happyvertical/smrt-profiles';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { snapshotObjectRegistryState } from '../../../core/src/test-utils.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import {
  assertOperationPermission,
  deriveOperationPermissionSlug,
  generatePostgresPermissionSql,
  PermissionCatalogService,
  registerPermissionDefinitions,
  syncPermissionCatalog,
} from '../services/index.js';

@smrt({
  api: { include: ['list', 'create', 'publish'] },
  cli: { include: ['get', 'archive'] },
  collection: 'permission_catalog_records',
  mcp: { include: ['update'] },
  tenantScoped: { mode: 'required' },
})
class PermissionCatalogRecord extends SmrtObject {
  tenantId: string = '';
  title: string = '';

  @field({ readPermission: 'permission_catalog_records.read.internal' })
  internalNote: string = '';

  async publish(): Promise<boolean> {
    return true;
  }

  async archive(): Promise<boolean> {
    return true;
  }

  async internalOnly(): Promise<boolean> {
    return false;
  }
}

@smrt({
  api: { include: ['list'] },
  collection: 'optional_permission_catalog_records',
  tenantScoped: { mode: 'optional' },
})
class OptionalPermissionCatalogRecord extends SmrtObject {
  name: string = '';
  tenantId: string | null = null;
}

@smrt({
  api: false,
  cli: true,
  collection: 'default_exposure_permission_catalog_records',
  mcp: true,
  tenantScoped: { mode: 'required' },
})
class DefaultExposurePermissionCatalogRecord extends SmrtObject {
  tenantId: string = '';
  title: string = '';

  async summarize(): Promise<boolean> {
    return true;
  }

  protected async hidden(): Promise<boolean> {
    return false;
  }
}

@smrt({
  api: { include: ['list', 'create', 'update', 'delete'] },
  collection: 'long_policy_permission_catalog_records',
  tableName:
    'permission_policy_table_name_that_is_far_too_long_for_postgres_identifier_limits',
  tenantScoped: { mode: 'required' },
})
class LongPolicyPermissionCatalogRecord extends SmrtObject {
  tenantId: string = '';
  title: string = '';
}

describe('PermissionCatalogService', () => {
  const cleanupFns: Array<() => void> = [];
  const dbPaths: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    clearCache();
    while (cleanupFns.length > 0) {
      cleanupFns.pop()?.();
    }

    for (const dbPath of dbPaths.splice(0, dbPaths.length)) {
      if (existsSync(dbPath)) {
        rmSync(dbPath, { force: true });
      }
    }
  });

  it('keeps shared Profile CRUD bound to Profile rather than the last subtype', () => {
    expect(ObjectRegistry.getClassByConstructor(Bot)).toBeDefined();
    const profile = ObjectRegistry.getClassByConstructor(Profile)!;
    const definitions =
      PermissionCatalogService.create().getCatalog().permissions;
    for (const action of ['read', 'create', 'update', 'delete']) {
      expect(
        definitions.find((entry) => entry.slug === `profiles.${action}`),
      ).toMatchObject({
        className: 'Profile',
        qualifiedName: profile.qualifiedName,
      });
    }
  });

  it.each([
    false,
    true,
  ])('uses the effective STI root in either registry order (replacement: %s)', (replace) => {
    cleanupFns.push(snapshotObjectRegistryState());
    class CatalogRoot extends SmrtObject {}
    class CatalogChild extends CatalogRoot {}
    class CatalogLeaf extends CatalogChild {}
    ObjectRegistry.register(CatalogRoot, {
      packageName: '@fixture/catalog-root',
      tableStrategy: 'sti',
      collection: 'catalog_sti_roots',
      tableName: 'catalog_sti_roots',
    });
    ObjectRegistry.register(CatalogChild, {
      packageName: '@fixture/catalog-root',
    });
    ObjectRegistry.register(CatalogLeaf, {
      packageName: '@fixture/catalog-root',
    });
    const CatalogRootBase = CatalogRoot;
    if (replace) {
      const AppRoot = class CatalogRoot extends CatalogRootBase {};
      ObjectRegistry.register(AppRoot, {
        packageName: '@fixture/catalog-app',
        replaceParent: true,
      });
    }
    function definitions() {
      return PermissionCatalogService.create()
        .getCatalog()
        .permissions.filter((entry) =>
          /^catalog_sti_roots\.(read|create|update|delete)$/.test(entry.slug),
        );
    }
    const root = ObjectRegistry.getClass('@fixture/catalog-root:CatalogRoot')!;
    const original = ObjectRegistry.getAllClasses();
    const expected = definitions();
    vi.spyOn(ObjectRegistry, 'getAllClasses').mockReturnValue(
      new Map([...original].reverse()),
    );
    expect(definitions()).toEqual(expected);
    expect(expected).toHaveLength(4);
    for (const entry of expected)
      expect(entry.qualifiedName).toBe(root.qualifiedName);
  });

  it('derives each current supplied registry snapshot once without metadata or relationship projection', () => {
    class SharedPermissionRecord2802 extends SmrtObject {}
    class OtherPermissionRecord2802 extends SmrtObject {}

    const shared = {
      config: {
        collection: 'catalog_a_2802',
        api: { include: ['list', 'create'] },
        mcp: { include: ['publish', 'hidden'] },
      },
      constructor: SharedPermissionRecord2802,
      fields: new Map([['ignored', { type: 'text' }]]),
      inheritedFields: new Map([
        [
          'inheritedVisible',
          {
            _meta: {
              readPermission: 'catalog_a_2802.read.inherited',
            },
            type: 'text',
          },
        ],
      ]),
      methods: new Map([
        ['publish', { isPublic: true, name: 'publish' }],
        ['hidden', { isPublic: false, name: 'hidden' }],
      ]),
      name: 'SharedPermissionRecord2802',
      packageName: '@catalog/a',
      qualifiedName: '@catalog/a:SharedPermissionRecord2802',
    } as unknown as ReturnType<typeof ObjectRegistry.getAllClasses> extends Map<
      string,
      infer Registered
    >
      ? Registered
      : never;
    const other = {
      config: {
        collection: 'catalog_b_2802',
        api: { include: ['list', 'delete'] },
        mcp: { include: ['publish'] },
      },
      constructor: OtherPermissionRecord2802,
      fields: new Map(),
      methods: new Map([['publish', { isPublic: true, name: 'publish' }]]),
      name: 'SharedPermissionRecord2802',
      packageName: '@catalog/b',
      qualifiedName: '@catalog/b:SharedPermissionRecord2802',
    } as typeof shared;

    const registrations = new Map([
      ['@catalog/a:SharedPermissionRecord2802', shared],
      ['SharedPermissionRecord2802', shared],
      ['@catalog/b:SharedPermissionRecord2802', other],
    ]);
    const getAllClasses = vi
      .spyOn(ObjectRegistry, 'getAllClasses')
      .mockReturnValue(registrations);
    const getAllMetadata = vi
      .spyOn(ObjectRegistry, 'getAllObjectMetadata')
      .mockImplementation(() => {
        throw new Error('catalog must not project all object metadata');
      });
    const getRelationshipMap = vi
      .spyOn(ObjectRegistry, 'getRelationshipMap')
      .mockImplementation(() => {
        throw new Error('catalog must not project relationships');
      });

    const service = PermissionCatalogService.create();
    const first = service.getCatalog().permissions;
    const firstSlugs = first.map((permission) => permission.slug);
    expect(firstSlugs).toEqual(
      expect.arrayContaining([
        'catalog_a_2802.read',
        'catalog_a_2802.read.inherited',
        'catalog_a_2802.create',
        'catalog_a_2802.publish',
        'catalog_b_2802.read',
        'catalog_b_2802.delete',
        'catalog_b_2802.publish',
      ]),
    );
    expect(firstSlugs).not.toContain('catalog_a_2802.hidden');
    expect(
      firstSlugs.filter((slug) => slug === 'catalog_a_2802.read'),
    ).toHaveLength(1);
    expect(
      first.find((permission) => permission.slug === 'catalog_a_2802.read'),
    ).toMatchObject({ qualifiedName: '@catalog/a:SharedPermissionRecord2802' });
    expect(
      first.find((permission) => permission.slug === 'catalog_b_2802.read'),
    ).toMatchObject({ qualifiedName: '@catalog/b:SharedPermissionRecord2802' });
    expect(getAllMetadata).not.toHaveBeenCalled();
    expect(getRelationshipMap).not.toHaveBeenCalled();

    getAllClasses.mockReturnValue(
      new Map([['@catalog/b:SharedPermissionRecord2802', other]]),
    );
    const afterSnapshotChange = service
      .getCatalog()
      .permissions.map((permission) => permission.slug);
    expect(afterSnapshotChange).toContain('catalog_b_2802.read');
    expect(afterSnapshotChange).not.toContain('catalog_a_2802.read');
  });

  it('uses current qualified public registrations for colliding names after registry restoration', () => {
    const restoreBaseline = snapshotObjectRegistryState();
    const register = (
      packageName: string,
      collection: string,
      include: string[],
    ) => {
      ObjectRegistry.registerFromManifest(
        `${packageName}:PermissionCatalogPeer2802`,
        {
          className: 'PermissionCatalogPeer2802',
          decoratorConfig: {
            api: { include },
            collection,
            mcp: { include: ['publish', 'hidden'] },
          },
          fields: {
            visible: {
              _meta: { readPermission: `${collection}.read.inherited` },
              type: 'text',
            },
          },
          methods: {
            hidden: { isPublic: false, name: 'hidden' },
            publish: { isPublic: true, name: 'publish' },
          },
        },
        packageName,
      );
      const registered = ObjectRegistry.getClassByQualifiedName(
        `${packageName}:PermissionCatalogPeer2802`,
      );
      if (!registered) throw new Error('expected registered catalog fixture');
      return registered;
    };

    try {
      const first = register('@catalog/integration-a', 'catalog_real_a_2802', [
        'list',
        'create',
      ]);
      const second = register('@catalog/integration-b', 'catalog_real_b_2802', [
        'list',
        'delete',
      ]);

      const service = PermissionCatalogService.create();
      const initial = service.getCatalog().permissions;
      expect(initial.map((permission) => permission.slug)).toEqual(
        expect.arrayContaining([
          'catalog_real_a_2802.read',
          'catalog_real_a_2802.read.inherited',
          'catalog_real_a_2802.create',
          'catalog_real_a_2802.publish',
          'catalog_real_b_2802.read',
          'catalog_real_b_2802.read.inherited',
          'catalog_real_b_2802.delete',
          'catalog_real_b_2802.publish',
        ]),
      );
      expect(initial.map((permission) => permission.slug)).not.toContain(
        'catalog_real_a_2802.hidden',
      );
      expect(
        initial.find(
          (permission) => permission.slug === 'catalog_real_a_2802.read',
        ),
      ).toMatchObject({ qualifiedName: first.qualifiedName });
      expect(
        initial.find(
          (permission) => permission.slug === 'catalog_real_b_2802.read',
        ),
      ).toMatchObject({ qualifiedName: second.qualifiedName });

      restoreBaseline();
      const restoredPeer = register(
        '@catalog/integration-b',
        'catalog_real_b_2802',
        ['list', 'delete'],
      );
      const newPeer = register(
        '@catalog/integration-c',
        'catalog_real_c_2802',
        ['list'],
      );
      const afterRestore = service
        .getCatalog()
        .permissions.map((permission) => permission.slug);
      expect(afterRestore).toContain('catalog_real_b_2802.read');
      expect(afterRestore).toContain('catalog_real_c_2802.read');
      expect(afterRestore).not.toContain('catalog_real_a_2802.read');
      expect(
        service
          .getCatalog()
          .permissions.find(
            (permission) => permission.slug === 'catalog_real_b_2802.read',
          ),
      ).toMatchObject({ qualifiedName: restoredPeer.qualifiedName });
      expect(
        service
          .getCatalog()
          .permissions.find(
            (permission) => permission.slug === 'catalog_real_c_2802.read',
          ),
      ).toMatchObject({ qualifiedName: newPeer.qualifiedName });
    } finally {
      restoreBaseline();
    }
  });

  it('catalogs collection-class API actions under the item collection (#2977)', () => {
    const restoreBaseline = snapshotObjectRegistryState();
    const packageName = '@catalog/collection-2977';
    const objects = {
      Gizmo2977: {
        className: 'Gizmo2977',
        collection: 'gizmo2977s',
        decoratorConfig: {
          api: false,
          collection: 'gizmos_2977',
          tableName: 'gizmos_2977',
        },
        fields: {},
        methods: {},
        qualifiedName: `${packageName}:Gizmo2977`,
      },
      SpecialGizmo2977Collection: {
        className: 'SpecialGizmo2977Collection',
        collection: 'gizmo2977s',
        decoratorConfig: { api: { include: ['restoreSpecial'] } },
        extends: 'Gizmo2977Collection',
        fields: {},
        methods: {
          restoreSpecial: { isPublic: true, name: 'restoreSpecial' },
        },
        qualifiedName: `${packageName}:SpecialGizmo2977Collection`,
      },
      Gizmo2977Collection: {
        className: 'Gizmo2977Collection',
        collection: 'gizmo2977_collections',
        decoratorConfig: {
          api: { include: ['importBatch', 'restoreAll'] },
          operationPermissions: {
            restoreAll: { action: 'create', databaseActions: ['UPDATE'] },
          },
        },
        extends: 'SmrtCollection',
        extendsTypeArg: 'Gizmo2977',
        fields: {},
        methods: {
          importBatch: { isPublic: true, name: 'importBatch' },
          restoreAll: { isPublic: true, name: 'restoreAll' },
          internalSweep: { isPublic: true, name: 'internalSweep' },
          hidden: { isPublic: false, name: 'hidden' },
        },
        qualifiedName: `${packageName}:Gizmo2977Collection`,
      },
    };
    const manifestDir = mkdtempSync(join(tmpdir(), 'catalog-2977-'));
    const manifestPath = join(manifestDir, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify({ objects, packageName }));
    try {
      loadManifestFromPathSync(manifestPath);
      for (const [name, entry] of Object.entries(objects)) {
        ObjectRegistry.registerFromManifest(
          `${packageName}:${name}`,
          entry as never,
          packageName,
        );
      }

      const slugs = PermissionCatalogService.create()
        .getCatalog()
        .permissions.map((permission) => permission.slug);
      expect(slugs).toContain('gizmos_2977.importBatch');
      expect(slugs).toContain('gizmos_2977.create');
      expect(slugs).not.toContain('gizmos_2977.restoreAll');
      expect(
        PermissionCatalogService.create()
          .getCatalog()
          .permissions.find(
            (permission) => permission.slug === 'gizmos_2977.create',
          )?.postgres?.bindings,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'UPDATE',
            tableName: 'gizmos_2977',
          }),
        ]),
      );
      expect(deriveOperationPermissionSlug('gizmos_2977', 'restoreAll')).toBe(
        'gizmos_2977.create',
      );
      // An inherited collection class (no own type argument) resolves the
      // same item through its ancestry, as the route generator does.
      expect(slugs).toContain('gizmos_2977.restoreSpecial');
      expect(slugs).not.toContain('gizmo2977s.restoreSpecial');
      expect(slugs).not.toContain('gizmo2977s.read');
      expect(slugs).not.toContain('gizmos_2977.internalSweep');
      expect(slugs).not.toContain('gizmos_2977.hidden');
      expect(
        slugs.filter((slug) => slug.startsWith('gizmo2977_collections.')),
      ).toEqual([]);
    } finally {
      restoreBaseline();
      rmSync(manifestDir, { force: true, recursive: true });
    }
  });

  it('catalogs <collection>.read for every way generated surfaces read a collection', async () => {
    const restoreBaseline = snapshotObjectRegistryState();
    const packageName = '@catalog/reads';
    const method = (name: string) => ({ [name]: { isPublic: true, name } });
    const model = (
      className: string,
      collection: string,
      decoratorConfig: Record<string, unknown>,
      rest: Record<string, unknown> = {},
    ) => ({
      className,
      collection,
      decoratorConfig: {
        api: false,
        cli: false,
        mcp: false,
        collection,
        ...decoratorConfig,
      },
      fields: {},
      methods: {},
      qualifiedName: `${packageName}:${className}`,
      ...rest,
    });
    const report = (route: Record<string, unknown>) => ({
      api: { include: ['report'], routes: { report: route } },
    });
    const objects = {
      ListedByMcp: model('ListedByMcp', 'read_mcp', {
        mcp: { include: ['list'] },
      }),
      // No list or get: a read-only action is the only read.
      ReportOnly: model(
        'ReportOnly',
        'read_report',
        report({ method: 'GET' }),
        {
          methods: method('report'),
        },
      ),
      AliasedReport: model(
        'AliasedReport',
        'read_aliased',
        {
          ...report({ method: 'GET' }),
          operationPermissions: { report: { action: 'update' } },
        },
        { methods: method('report') },
      ),
      WriteOnly: model('WriteOnly', 'read_write', report({ method: 'POST' }), {
        methods: method('report'),
      }),
      // No surface of its own; its name labels another model's rows.
      LabelSource: model('LabelSource', 'read_label', {}),
      Labelled: model(
        'Labelled',
        'read_labelled',
        {
          api: { include: ['list'] },
          display: {
            label: { via: 'sourceId', field: 'name', fallback: 'None' },
          },
        },
        {
          fields: {
            sourceId: {
              type: 'foreignKey',
              related: `${packageName}:LabelSource`,
            },
          },
        },
      ),
      // The same through a text field that `display.references` points.
      TextLabelSource: model('TextLabelSource', 'read_text_label', {}),
      TextLabelled: model(
        'TextLabelled',
        'read_text_labelled',
        {
          api: { include: ['list'] },
          display: {
            label: { via: 'sourceKey', field: 'name', fallback: 'None' },
            references: { sourceKey: `${packageName}:TextLabelSource` },
          },
        },
        { fields: { sourceKey: { type: 'text' } } },
      ),
      Closed: model('Closed', 'read_closed', {}),
    };
    const manifestDir = mkdtempSync(join(tmpdir(), 'catalog-reads-'));
    const manifestPath = join(manifestDir, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify({ objects, packageName }));
    try {
      loadManifestFromPathSync(manifestPath);
      for (const [name, entry] of Object.entries(objects)) {
        ObjectRegistry.registerFromManifest(
          `${packageName}:${name}`,
          entry as never,
          packageName,
        );
      }
      const reads = PermissionCatalogService.create()
        .getCatalog()
        .permissions.map((permission) => permission.slug)
        .filter((slug) => slug.startsWith('read_') && slug.endsWith('.read'));
      expect(reads).toEqual([
        'read_label.read',
        'read_labelled.read',
        'read_mcp.read',
        'read_report.read',
        'read_text_label.read',
        'read_text_labelled.read',
      ]);
      // The slug the generated reads ask for before they join the label.
      const labelled = `${packageName}:TextLabelled`;
      const caller = (permissions: string[]) =>
        ({
          tenantId: null,
          allowCrossTenant: false,
          authenticated: true,
          callerKind: 'user',
          permissions,
        }) as const;
      expect(await mayReadLinkedLabel(labelled, caller([]))).toBe(false);
      expect(
        await mayReadLinkedLabel(labelled, caller(['read_text_label.read'])),
      ).toBe(true);
    } finally {
      restoreBaseline();
      rmSync(manifestDir, { force: true, recursive: true });
    }
  });

  it('should derive CRUD and exposed custom permissions from the manifest', () => {
    const catalog = PermissionCatalogService.create().getCatalog();
    const matchingSlugs = catalog.permissions
      .map((permission) => permission.slug)
      .filter((slug) => slug.startsWith('permission_catalog_records.'));

    expect(matchingSlugs).toContain('permission_catalog_records.read');
    expect(matchingSlugs).toContain('permission_catalog_records.read.internal');
    expect(
      matchingSlugs.filter(
        (slug) => slug === 'permission_catalog_records.read',
      ),
    ).toHaveLength(1);
    expect(matchingSlugs).toContain('permission_catalog_records.create');
    expect(matchingSlugs).toContain('permission_catalog_records.update');
    expect(matchingSlugs).toContain('permission_catalog_records.publish');
    expect(matchingSlugs).toContain('permission_catalog_records.archive');
    expect(matchingSlugs).not.toContain('permission_catalog_records.delete');
    expect(matchingSlugs).not.toContain(
      'permission_catalog_records.internalOnly',
    );
  });

  it('should include CLI and MCP custom methods when the transport is enabled without an include list', () => {
    const catalog = PermissionCatalogService.create().getCatalog();
    const matchingSlugs = catalog.permissions
      .map((permission) => permission.slug)
      .filter((slug) =>
        slug.startsWith('default_exposure_permission_catalog_records.'),
      );

    expect(matchingSlugs).toContain(
      'default_exposure_permission_catalog_records.summarize',
    );
    expect(matchingSlugs).not.toContain(
      'default_exposure_permission_catalog_records.hidden',
    );
  });

  it('should merge config and runtime permissions and reject incompatible collisions', () => {
    setConfig({
      packages: {
        users: {
          permissions: {
            custom: [
              {
                category: 'app',
                description: 'Allows managing the application',
                name: 'Manage Application',
                slug: 'app.manage',
              },
            ],
          },
        },
      },
    });

    const unregister = registerPermissionDefinitions([
      {
        category: 'app',
        description: 'Allows exporting the application',
        name: 'Export Application',
        slug: 'app.export',
      },
    ]);
    cleanupFns.push(unregister);

    const catalog = PermissionCatalogService.create().getCatalog();
    expect(catalog.permissions.map((permission) => permission.slug)).toContain(
      'app.manage',
    );
    expect(catalog.permissions.map((permission) => permission.slug)).toContain(
      'app.export',
    );

    setConfig({
      packages: {
        users: {
          permissions: {
            custom: [
              {
                name: 'Config Name',
                slug: 'app.conflict',
              },
            ],
          },
        },
      },
    });

    const unregisterConflict = registerPermissionDefinitions([
      {
        name: 'Runtime Name',
        slug: 'app.conflict',
      },
    ]);
    cleanupFns.push(unregisterConflict);

    expect(() => PermissionCatalogService.create().getCatalog()).toThrow(
      /Conflicting permission metadata/,
    );
  });

  it('should sync permissions by slug and update metadata without deleting stale rows', async () => {
    const dbPath = join(tmpdir(), `smrt-permission-catalog-${Date.now()}.db`);
    dbPaths.push(dbPath);
    const options = { db: { type: 'sqlite' as const, url: dbPath } };

    setConfig({
      packages: {
        users: {
          permissions: {
            custom: [
              {
                category: 'app',
                description: 'First description',
                name: 'Manage Application',
                slug: 'app.manage',
              },
            ],
          },
        },
      },
    });

    const firstSync = await syncPermissionCatalog(options);
    expect(firstSync.created).toContain('app.manage');

    const permissions = await PermissionCollection.create(options);
    const created = await permissions.findBySlug('app.manage');
    expect(created?.name).toBe('Manage Application');
    expect(created?.description).toBe('First description');

    setConfig({
      packages: {
        users: {
          permissions: {
            custom: [
              {
                category: 'app',
                description: 'Updated description',
                name: 'Manage App',
                slug: 'app.manage',
              },
            ],
          },
        },
      },
    });

    const secondSync = await syncPermissionCatalog(options);
    expect(secondSync.updated).toContain('app.manage');

    const updated = await permissions.findBySlug('app.manage');
    expect(updated?.name).toBe('Manage App');
    expect(updated?.description).toBe('Updated description');
  });

  it('should generate Postgres policy SQL for required tenant-scoped tables and explicit bindings', () => {
    const unregister = registerPermissionDefinitions([
      {
        postgres: {
          bindings: [
            {
              action: 'select',
              tableName: 'permission_catalog_records',
            },
          ],
        },
        slug: 'permission_catalog_records.audit',
      },
    ]);
    cleanupFns.push(unregister);

    const result = generatePostgresPermissionSql();
    const target = result.targets.find(
      (item) => item.tableName === 'permission_catalog_records',
    );

    expect(target).toBeDefined();
    expect(target?.actions.SELECT).toContain('permission_catalog_records.read');
    expect(target?.actions.SELECT).toContain(
      'permission_catalog_records.audit',
    );
    expect(result.sql).toContain(
      'CREATE OR REPLACE FUNCTION smrt_has_permission',
    );
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          className: 'OptionalPermissionCatalogRecord',
          reason: expect.stringContaining("tenant mode 'optional'"),
        }),
      ]),
    );
  });

  it('should preserve unique Postgres policy names for long table names across actions', () => {
    const result = generatePostgresPermissionSql();
    const longTableStatements = result.statements.filter(
      (statement) =>
        statement.startsWith('CREATE POLICY') &&
        statement.includes(
          '"permission_policy_table_name_that_is_far_too_long_for_postgres_identifier_limits"',
        ),
    );
    const policyNames = longTableStatements
      .map((statement) => statement.match(/CREATE POLICY "([^"]+)"/)?.[1])
      .filter((name): name is string => Boolean(name));

    expect(policyNames).toHaveLength(4);
    expect(new Set(policyNames).size).toBe(4);
    expect(policyNames.some((name) => name.includes('_select_'))).toBe(true);
    expect(policyNames.some((name) => name.includes('_insert_'))).toBe(true);
    expect(policyNames.some((name) => name.includes('_update_'))).toBe(true);
    expect(policyNames.some((name) => name.includes('_delete_'))).toBe(true);
  });

  describe('scoped to one app schema (#5189)', () => {
    const only = (className: string) => ({
      includeClass: (c: { className: string }) => c.className === className,
    });

    it('addresses tables and helper functions in the given schema, never public', () => {
      const result = generatePostgresPermissionSql(
        {},
        { schemaName: 'app_one', ...only('PermissionCatalogRecord') },
      );
      expect(result.targets.map((t) => t.schemaName)).toEqual(['app_one']);
      expect(result.sql).not.toContain('"public"');
      expect(result.statements).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            'CREATE OR REPLACE FUNCTION "app_one".smrt_rls_bypass()',
          ),
          expect.stringContaining(
            'ALTER TABLE "app_one"."permission_catalog_records" FORCE ROW LEVEL SECURITY',
          ),
        ]),
      );
      // Policies call the helpers through the transaction's search_path, so a
      // schema copied whole keeps its own.
      expect(result.sql).toContain('smrt_rls_bypass() OR');
      expect(result.sql).not.toContain('"app_one".smrt_rls_bypass() OR');
    });

    it('only includes the classes the scope accepts and ignores explicit bindings', () => {
      const unregister = registerPermissionDefinitions([
        {
          postgres: {
            bindings: [
              { action: 'select', tableName: 'permission_catalog_records' },
            ],
          },
          slug: 'permission_catalog_records.audit',
        },
      ]);
      cleanupFns.push(unregister);
      const result = generatePostgresPermissionSql(
        {},
        { schemaName: 'app_one', ...only('PermissionCatalogRecord') },
      );
      expect(result.targets).toHaveLength(1);
      expect(result.targets[0].actions.SELECT).toEqual([
        'permission_catalog_records.read',
      ]);
    });

    it('takes the permission slugs the host names', () => {
      const result = generatePostgresPermissionSql(
        {},
        {
          schemaName: 'app_one',
          ...only('PermissionCatalogRecord'),
          permissionsFor: () => ({
            SELECT: ['t.list', 't.get'],
            INSERT: ['t.create'],
            UPDATE: ['t.update'],
            DELETE: ['t.delete'],
          }),
        },
      );
      expect(result.targets[0].actions.SELECT).toEqual(['t.get', 't.list']);
      expect(result.sql).toContain("smrt_has_permission('t.create')");
    });

    it('names policies differently for the same table in two schemas, and keeps the public names', () => {
      const names = (schemaName: string) =>
        generatePostgresPermissionSql(
          {},
          { schemaName, ...only('PermissionCatalogRecord') },
        )
          .statements.map((x) => x.match(/CREATE POLICY "([^"]+)"/)?.[1])
          .filter(Boolean);
      const a = names('app_one');
      const b = names('app_two');
      expect(a).toHaveLength(4);
      expect(a.filter((n) => b.includes(n))).toEqual([]);
      const unscoped = generatePostgresPermissionSql()
        .statements.filter((x) =>
          x.includes('"public"."permission_catalog_records"'),
        )
        .map((x) => x.match(/CREATE POLICY "([^"]+)"/)?.[1])
        .filter(Boolean);
      // Unscoped names are unchanged by the scope work.
      expect(unscoped.every((n) => !a.includes(n))).toBe(true);
    });

    it('refuses a scope without a usable schema name', () => {
      for (const schemaName of ['', 'Has Space', 'a"b'])
        expect(() =>
          generatePostgresPermissionSql(
            {},
            { schemaName, ...only('PermissionCatalogRecord') },
          ),
        ).toThrow(/schemaName/);
    });

    it('does not call a sibling function from a function body (a copy creates them in name order)', () => {
      const sql = generatePostgresPermissionSql().sql;
      const body = sql.slice(
        sql.indexOf('FUNCTION smrt_has_permission'),
        sql.indexOf('FUNCTION smrt_has_permission') + 600,
      );
      expect(body).not.toContain('SELECT smrt_rls_bypass()');
    });
  });

  it('should reject invalid Postgres permission bindings from config', () => {
    setConfig({
      packages: {
        users: {
          permissions: {
            postgres: {
              bindings: [
                {
                  action: 'archive' as any,
                  permission: 'app.archive',
                  tableName: 'permission_catalog_records',
                },
              ],
            },
          },
        },
      },
    });

    expect(() => generatePostgresPermissionSql()).toThrow(
      /Invalid Postgres permission binding action/,
    );
  });
});

@smrt({
  tableName: 'alias_permission_records',
  collection: 'alias_permission_records',
  tenantScoped: { mode: 'required', field: 'ownerId' },
  api: {
    include: ['list', 'create', 'run', 'archive'],
    routes: {
      run: { method: 'POST' },
      archive: { method: 'POST' },
    },
  },
  mcp: { include: ['list', 'run', 'archive'] },
  cli: { include: ['list', 'run', 'archive'] },
  operationPermissions: {
    run: { action: 'read' },
    archive: { action: 'create', databaseActions: ['SELECT', 'UPDATE'] },
  },
})
class AliasPermissionRecord extends SmrtObject {
  ownerId = '';
  async run(): Promise<boolean> {
    return true;
  }
  async archive(): Promise<boolean> {
    return true;
  }
}

@smrt({
  api: { include: ['archive'] },
  collection: 'shared_alias_permission_records',
  operationPermissions: { archive: { action: 'create' } },
})
class SharedAliasedPermissionRecord extends SmrtObject {
  async archive(): Promise<boolean> {
    return true;
  }
}

@smrt({
  api: { include: ['archive'] },
  collection: 'shared_alias_permission_records',
})
class SharedUnaliasedPermissionRecord extends SmrtObject {
  async archive(): Promise<boolean> {
    return true;
  }
}

describe('custom action permission aliases (#3878)', () => {
  it('keeps one grant vocabulary across classes, strings, guards and SQL policies', async () => {
    const catalog = PermissionCatalogService.create().getCatalog();
    expect(
      catalog.permissions
        .filter((entry) => entry.collection === 'alias_permission_records')
        .map((entry) => entry.slug)
        .sort(),
    ).toEqual([
      'alias_permission_records.create',
      'alias_permission_records.read',
    ]);
    expect(deriveOperationPermissionSlug(AliasPermissionRecord, 'run')).toBe(
      'alias_permission_records.read',
    );
    expect(
      deriveOperationPermissionSlug('alias_permission_records', 'archive'),
    ).toBe('alias_permission_records.create');
    await expect(
      assertOperationPermission({
        collection: AliasPermissionRecord,
        action: 'run',
        userId: 'actor',
        tenantId: 'tenant',
        permissionSet: ['alias_permission_records.read'],
        catalog,
      }),
    ).resolves.toBeDefined();
    await expect(
      assertOperationPermission({
        collection: AliasPermissionRecord,
        action: 'archive',
        userId: 'actor',
        tenantId: 'tenant',
        permissionSet: ['alias_permission_records.read'],
        catalog,
      }),
    ).rejects.toThrow();
    const policy = generatePostgresPermissionSql();
    expect(
      policy.targets.find(
        (entry) => entry.tableName === 'alias_permission_records',
      )?.tenantField,
    ).toBe('owner_id');
    expect(
      policy.targets.find(
        (entry) => entry.tableName === 'alias_permission_records',
      )?.actions.UPDATE,
    ).toContain('alias_permission_records.create');
    expect(
      policy.targets.find(
        (entry) => entry.tableName === 'alias_permission_records',
      )?.actions.SELECT,
    ).toContain('alias_permission_records.create');
  });

  it('uses constructor-specific aliases and rejects ambiguous shared-collection strings', () => {
    expect(
      deriveOperationPermissionSlug(SharedAliasedPermissionRecord, 'archive'),
    ).toBe('shared_alias_permission_records.create');
    expect(
      deriveOperationPermissionSlug(SharedUnaliasedPermissionRecord, 'archive'),
    ).toBe('shared_alias_permission_records.archive');
    expect(() =>
      deriveOperationPermissionSlug(
        'shared_alias_permission_records',
        'archive',
      ),
    ).toThrow('Ambiguous operation permission alias');
  });
});
