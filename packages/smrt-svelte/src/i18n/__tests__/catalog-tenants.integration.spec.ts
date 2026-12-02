import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  LanguageOverrideCollection,
  LanguageSettingsService,
} from '@happyvertical/smrt-languages';
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildI18nSnapshot } from '../server.js';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const key = 'scaffold.concurrent.title';
const catalog: ApplicationMessageCatalog = {
  packageName: 'scaffold-test',
  messages: [
    { key, locale: 'en', template: 'Shipped English' },
    { key, locale: 'es', template: 'Español incluido' },
  ],
};
let db: DatabaseInterface;
afterEach(async () => {
  vi.restoreAllMocks();
  await db?.close();
});
for (const type of ['sqlite', 'duckdb', 'pglite'] as const) {
  describe(`request snapshots against ${type}`, () => {
    async function setup() {
      db = await getTestDatabase({
        type,
        classes: [
          'LanguageOverride',
          'LanguagePreferences',
          'LanguageMutationRevision',
        ],
      });
      const create = (
        scope: { type: 'app' } | { type: 'tenant'; tenantId: string },
      ) =>
        LanguageSettingsService.create(
          { db },
          { scope, catalogs: [catalog], authorize: () => true },
        );
      return {
        app: await create({ type: 'app' }),
        a: await create({ type: 'tenant', tenantId: A }),
        b: await create({ type: 'tenant', tenantId: B }),
      };
    }
    it('isolates concurrent tenant/locale requests, including regional fallback', async () => {
      const services = await setup();
      await services.app.saveOverride(key, 'es', 'Aplicación');
      await services.a.saveOverride(key, 'es', 'Espacio A');
      await services.b.saveOverride(key, 'en', 'Workspace B');
      const [a, b, otherLocale, anonymous] = await Promise.all([
        buildI18nSnapshot({ db, catalog, tenantId: A, locale: 'es-MX' }),
        buildI18nSnapshot({ db, catalog, tenantId: B, locale: 'en' }),
        buildI18nSnapshot({ db, catalog, tenantId: B, locale: 'es' }),
        buildI18nSnapshot({ db, catalog, locale: 'es' }),
      ]);
      expect(a.messages[key]).toBe('Espacio A');
      expect(b.messages[key]).toBe('Workspace B');
      expect(otherLocale.messages[key]).toBe('Aplicación');
      expect(anonymous.messages[key]).toBe('Aplicación');
      expect(a.locale).toBe('es-MX');
    });
    it('resolves resets, persisted default fallback and upgraded keys on the next request', async () => {
      const services = await setup();
      await services.app.saveOverride(key, 'es', 'Aplicación');
      await services.a.saveOverride(key, 'es', 'Espacio A');
      await services.a.resetOverride(key, 'es');
      expect(
        (
          await buildI18nSnapshot({
            db,
            catalog,
            tenantId: A,
            locale: 'fr',
            defaultLocale: 'es',
          })
        ).messages[key],
      ).toBe('Aplicación');
      await services.app.resetOverride(key, 'es');
      const upgraded = {
        ...catalog,
        messages: [
          ...catalog.messages,
          { key: 'scaffold.concurrent.new', locale: 'en', template: 'New key' },
        ],
      };
      const snapshot = await buildI18nSnapshot({
        db,
        catalog: upgraded,
        tenantId: A,
        locale: 'es',
      });
      expect(snapshot.messages[key]).toBe('Español incluido');
      expect(snapshot.messages['scaffold.concurrent.new']).toBe('New key');
    });
    it('bounds full-inventory reads to the same scoped queries as one key, including anonymous requests', async () => {
      await setup();
      const large = {
        packageName: 'full-inventory',
        messages: Array.from({ length: 1500 }, (_, i) => [
          {
            key: `bulk.inventory.${i}`,
            locale: 'en',
            template: `English ${i}`,
          },
          {
            key: `bulk.inventory.${i}`,
            locale: 'es',
            template: `Spanish ${i}`,
          },
        ]).flat(),
      };
      const overrides = await LanguageOverrideCollection.create({ db });
      await overrides.create({
        key: 'bulk.inventory.1499',
        locale: 'es',
        tenantId: null,
        template: 'App last row',
      });
      await overrides.create({
        key: 'bulk.inventory.0',
        locale: 'es',
        tenantId: A,
        template: 'Tenant A first row',
      });
      await overrides.create({
        key: 'bulk.inventory.0',
        locale: 'es',
        tenantId: B,
        template: 'Tenant B first row',
      });
      const query = vi.spyOn(db, 'query');
      const reads = () =>
        query.mock.calls.filter(([sql]) =>
          /\bFROM\s+["`]?_smrt_language_overrides\b/i.test(sql),
        );
      await buildI18nSnapshot({
        db,
        catalog: large,
        tenantId: A,
        locale: 'es',
        keys: ['bulk.inventory.0'],
      });
      const oneKey = reads().length;
      query.mockClear();
      const full = await buildI18nSnapshot({
        db,
        catalog: large,
        tenantId: A,
        locale: 'es',
      });
      const fullCount = reads().length;
      expect(Object.keys(full.messages)).toHaveLength(1500);
      expect(full.messages['bulk.inventory.0']).toBe('Tenant A first row');
      expect(full.messages['bulk.inventory.1499']).toBe('App last row');
      expect(fullCount).toBe(2);
      expect(fullCount).toBe(oneKey);
      query.mockClear();
      const anonymous = await buildI18nSnapshot({
        db,
        catalog: large,
        locale: 'es',
      });
      expect(anonymous.messages['bulk.inventory.0']).toBe('Spanish 0');
      expect(anonymous.messages['bulk.inventory.1499']).toBe('App last row');
      expect(reads()).toHaveLength(1);
      process.stdout.write(
        `snapshot-query-bound ${type}: one-key=${oneKey}, 1500-keys=${fullCount}, anonymous=${reads().length}\n`,
      );
    });
  });
}
