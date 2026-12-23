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
import { expect, it } from 'vitest';
import {
  generatePostgresPermissionSql,
  PermissionCatalogService,
} from '../services/index.js';

const APP = '@fixture/built-app';
const KEY = `${APP}:BuiltWorkOrder`;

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
