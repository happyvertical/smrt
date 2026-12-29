/**
 * A built app registers its own classes from the manifest inlined into its
 * bundle; no package manifest is loaded for them. The catalog and the Postgres
 * policies must still name the collection the generated routes check, or every
 * role lacks the reads and writes of a model with a two-word name.
 */
import {
  ObjectRegistry,
  type SmartObjectManifest,
  SmrtObject,
} from '@happyvertical/smrt-core';
import { TenantScoped } from '@happyvertical/smrt-tenancy';
import { afterEach, expect, it } from 'vitest';
import {
  generatePostgresPermissionSql,
  PermissionCatalogService,
  registerPermissionDefinitions,
} from '../services/index.js';

const APP = '@fixture/built-app';
const KEY = `${APP}:BuiltWorkOrder`;

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

class BuiltWorkOrder extends SmrtObject {
  tenantId = '';
}

it('catalogues a bundled two-word model under its route collection', () => {
  TenantScoped({ mode: 'required' })(BuiltWorkOrder);
  ObjectRegistry.register(BuiltWorkOrder, {
    name: 'BuiltWorkOrder',
    packageName: APP,
    api: { include: ['list', 'update'] },
    _manifestKey: KEY,
    _manifest: {
      version: '1',
      timestamp: 0,
      packageName: APP,
      objects: {
        [KEY]: {
          name: 'builtworkorder',
          className: 'BuiltWorkOrder',
          qualifiedName: KEY,
          packageName: APP,
          filePath: 'src/lib/objects/BuiltWorkOrder.ts',
          collection: 'builtworkorders',
          fields: { tenantId: { type: 'text' } },
          methods: {},
          decoratorConfig: {
            api: { include: ['list', 'update'] },
            tenantScoped: { mode: 'required', field: 'tenantId' },
          },
          schema: { tableName: 'built_work_orders', columns: {}, indexes: [] },
        },
      },
    } as unknown as SmartObjectManifest,
  });

  const slugs = PermissionCatalogService.create()
    .getCatalog()
    .permissions.map(({ slug }) => slug)
    .filter((slug) => /^built_?work_?orders\./.test(slug));
  expect(slugs).toContain('builtworkorders.read');
  expect(slugs).toContain('builtworkorders.update');
  expect(slugs.filter((slug) => slug.startsWith('built_'))).toEqual([]);

  const target = generatePostgresPermissionSql().targets.find(
    ({ tableName }) => tableName === 'built_work_orders',
  );
  expect(target?.actions.SELECT).toEqual(['builtworkorders.read']);
});

const readSlug = () =>
  PermissionCatalogService.create()
    .getCatalog()
    .permissions.find(({ slug }) => slug === 'builtworkorders.read');

it('labels a model permission as its package declares it', () => {
  const generated = readSlug();
  expect(generated).toMatchObject({ category: 'builtworkorders' });
  cleanup.push(
    registerPermissionDefinitions([
      {
        slug: 'builtworkorders.read',
        name: 'Read work orders',
        description: 'Read the work orders of this workspace.',
        category: 'operations',
      },
    ]),
  );
  expect(readSlug()).toEqual({
    ...generated,
    name: 'Read work orders',
    description: 'Read the work orders of this workspace.',
    category: 'operations',
  });
});

it('still refuses two declarations of a model permission that disagree', () => {
  for (const category of ['operations', 'sales']) {
    cleanup.push(
      registerPermissionDefinitions([
        { slug: 'builtworkorders.read', category },
      ]),
    );
  }
  expect(readSlug).toThrow(/'category': 'operations' !== 'sales'/);
});

it('still refuses a declaration that names another class or collection', () => {
  for (const identity of [
    { className: 'OtherOrder' },
    { collection: 'otherorders' },
    { qualifiedName: '@fixture/other:BuiltWorkOrder' },
  ]) {
    const dispose = registerPermissionDefinitions([
      { slug: 'builtworkorders.read', ...identity },
    ]);
    try {
      expect(readSlug).toThrow(/Conflicting permission metadata/);
    } finally {
      dispose();
    }
  }
});
