import { getTestDatabase } from '@happyvertical/smrt-core';
import { LanguageSettingsService } from '@happyvertical/smrt-languages';
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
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
  });
}
