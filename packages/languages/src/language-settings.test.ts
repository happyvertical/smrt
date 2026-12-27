import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import { LanguageOverrideCollection } from './collections/LanguageOverrideCollection.js';
import { LanguageSettingsService } from './language-settings.js';
import { renderTemplate } from './utils.js';
import './models/LanguagePreferences.js';
import { defineLanguageString } from './language-registry.js';
import { resolveLanguageString } from './language-resolver.js';
import type {
  LanguageCatalog,
  LanguageScope,
  LanguageSettingsOperation,
} from './settings-types.js';

const catalogs: LanguageCatalog[] = [
  {
    packageName: 'test',
    messages: [
      { key: 'test.hello', locale: 'en', template: 'Hello {name}' },
      { key: 'test.hello', locale: 'es', template: 'Hola {name}' },
      { key: 'test.lazy', locale: 'en', template: 'Lazy' },
    ],
  },
];
const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const scopes: LanguageScope[] = [
  { type: 'app' },
  { type: 'tenant', tenantId: A },
  { type: 'tenant', tenantId: B },
];
let db: DatabaseInterface;
afterEach(async () => {
  await db?.close?.();
});
function service(scope: LanguageScope, allow = true, source = catalogs) {
  return LanguageSettingsService.create(
    { db },
    { scope, catalogs: source, authorize: () => allow },
  );
}
async function invoke(
  svc: LanguageSettingsService,
  op: LanguageSettingsOperation,
) {
  switch (op) {
    case 'read':
      return svc.list({ locale: 'es' });
    case 'preview':
      return svc.preview('test.hello', 'es', 'Buenas {name}');
    case 'save':
      return svc.saveOverride('test.hello', 'es', 'Buenas {name}');
    case 'reset':
      return svc.resetOverride('test.hello', 'es');
    case 'review':
      return svc.reviewOverride('test.hello', 'es', 'admin');
    case 'preferences':
      return svc.setPreferences({
        defaultLocale: 'es',
        enabledLocales: ['en', 'es'],
      });
    case 'fill':
      return svc.authorizeOperation('fill');
  }
}
for (const type of ['sqlite', 'duckdb', 'pglite'] as const)
  describe(`settings ${type}`, () => {
    async function setup() {
      db = await getTestDatabase({
        type,
        classes: [
          'LanguageOverride',
          'LanguagePreferences',
          'LanguageMutationRevision',
        ],
      });
    }
    it('persists scope inheritance, exact coverage, reset and package upgrade without side effects', async () => {
      await setup();
      const app = await service(scopes[0]);
      const a = await service(scopes[1]);
      const b = await service(scopes[2]);
      const first = await a.list({ locale: 'es' });
      expect(first.coverage).toEqual({
        total: 2,
        exact: 1,
        missing: 1,
        pendingReview: 0,
      });
      const overrides = await LanguageOverrideCollection.create({ db });
      expect(await overrides.list({})).toHaveLength(0);
      await app.saveOverride('test.hello', 'es', 'App {name}');
      await a.saveOverride('test.hello', 'es', 'Tenant {name}');
      expect(
        (await app.list({ locale: 'es-MX' })).rows[0].inheritedTemplate,
      ).toBe('App {name}');
      expect(
        (await a.list({ locale: 'es-MX' })).rows[0].inheritedTemplate,
      ).toBe('Tenant {name}');
      expect((await a.list({ locale: 'es' })).rows[0]).toMatchObject({
        effectiveTemplate: 'Tenant {name}',
        inheritedTemplate: 'App {name}',
        source: 'tenant',
      });
      expect((await b.list({ locale: 'es' })).rows[0].effectiveTemplate).toBe(
        'App {name}',
      );
      await a.resetOverride('test.hello', 'es');
      expect((await a.list({ locale: 'es' })).rows[0].effectiveTemplate).toBe(
        'App {name}',
      );
      const upgraded = await service(scopes[1], true, [
        {
          ...catalogs[0],
          messages: [
            ...catalogs[0].messages,
            { key: 'test.new', locale: 'es', template: 'Nuevo' },
          ],
        },
      ]);
      expect((await upgraded.list({ locale: 'es' })).rows).toHaveLength(3);
      expect(
        (await upgraded.list({ locale: 'es' })).rows[0].effectiveTemplate,
      ).toBe('App {name}');
      await app.resetOverride('test.hello', 'es');
      expect((await a.list({ locale: 'es' })).rows[0].effectiveTemplate).toBe(
        'Hola {name}',
      );
      expect((await a.list({ locale: 'es-MX' })).rows[0]).toMatchObject({
        exact: false,
        resolvedFromLocale: 'es',
      });
    });
    it('invalidates the original executor cache only after scoped mutations commit', async () => {
      await setup();
      defineLanguageString({
        key: 'test.cache',
        locale: 'es',
        template: 'Original',
      });
      const source = [
        {
          packageName: 'test',
          messages: [{ key: 'test.cache', locale: 'es', template: 'Original' }],
        },
      ];
      const a = await service(scopes[1], true, source);
      const read = (tenantId: string) =>
        resolveLanguageString('test.cache', {
          db,
          tenantId,
          locale: 'es',
          suppressAutoTranslate: true,
        });
      expect((await read(A)).text).toBe('Original');
      expect((await read(B)).text).toBe('Original');
      await a.saveOverride('test.cache', 'es', 'Updated');
      expect((await read(A)).text).toBe('Updated');
      expect((await read(B)).text).toBe('Original');
      await a.resetOverride('test.cache', 'es');
      expect((await read(A)).text).toBe('Original');
    });
    it('validates preferences and placeholders and preserves disabled translations', async () => {
      await setup();
      const app = await service(scopes[0]);
      const a = await service(scopes[1]);
      await app.setPreferences({
        defaultLocale: 'es',
        enabledLocales: ['en', 'es'],
      });
      expect((await a.getPreferences()).defaultLocale).toBe('es');
      await a.setPreferences({ defaultLocale: 'en', enabledLocales: ['en'] });
      await a.saveOverride('test.hello', 'es', 'Custom {name}');
      expect(
        (await (await service(scopes[1])).getPreferences()).enabledLocales,
      ).toEqual(['en']);
      expect((await a.list({ locale: 'es' })).rows[0].effectiveTemplate).toBe(
        'Custom {name}',
      );
      await expect(
        a.setPreferences({ defaultLocale: 'fr', enabledLocales: ['en'] }),
      ).rejects.toThrow();
      await expect(
        a.saveOverride('test.hello', 'es', 'Missing variable'),
      ).rejects.toThrow('placeholders');
      await expect(a.preview('unknown', 'es', 'text')).rejects.toThrow(
        'Unknown',
      );
      await expect(a.list({ locale: 'bad locale' })).rejects.toThrow();
      await a.resetPreferences();
      expect((await a.getPreferences()).defaultLocale).toBe('es');
    });
    it('uses renderer-compatible exact name sets for manual wording, review and reset', async () => {
      await setup();
      const source = 'Hello {name} {first-name} {user.id} {display name}';
      const translated =
        'Hola {display name} {name} {first-name} {name} {user.id}';
      const definitions = [
        {
          packageName: 'test',
          messages: [{ key: 'test.names', locale: 'en', template: source }],
        },
      ];
      for (const scope of scopes) {
        const svc = await service(scope, true, definitions);
        expect(await svc.preview('test.names', 'es', translated)).toEqual({
          template: translated,
        });
        await svc.saveOverride('test.names', 'es', translated);
        expect(
          (await svc.list({ locale: 'es' })).rows[0].overrideTemplate,
        ).toBe(translated);
        expect(
          renderTemplate(translated, {
            name: 'A',
            'first-name': 'B',
            'user.id': 'C',
            'display name': 'D',
          }),
        ).toBe('Hola D A B A C');
        for (const invalid of [
          `${translated} {extra-name}`,
          translated.replace('{first-name}', ''),
          translated.replaceAll('{name}', ''),
        ]) {
          await expect(
            svc.preview('test.names', 'es', invalid),
          ).rejects.toThrow('placeholders');
          await expect(
            svc.saveOverride('test.names', 'es', invalid),
          ).rejects.toThrow('placeholders');
          expect(
            (await svc.list({ locale: 'es' })).rows[0].overrideTemplate,
          ).toBe(translated);
        }
        await svc.resetOverride('test.names', 'es');
        const collection = await LanguageOverrideCollection.create({ db });
        await collection.create({
          key: 'test.names',
          locale: 'es',
          tenantId: scope.type === 'tenant' ? scope.tenantId : null,
          template: translated,
          auto_generated: true,
        });
        await svc.reviewOverride('test.names', 'es', 'verified-reviewer');
        expect((await svc.list({ locale: 'es' })).rows[0].pendingReview).toBe(
          false,
        );
        await svc.resetOverride('test.names', 'es');
        await collection.create({
          key: 'test.names',
          locale: 'es',
          tenantId: scope.type === 'tenant' ? scope.tenantId : null,
          template: `${translated} {extra-name}`,
          auto_generated: true,
        });
        await expect(
          svc.reviewOverride('test.names', 'es', 'verified-reviewer'),
        ).rejects.toThrow('placeholders');
        expect((await svc.list({ locale: 'es' })).rows[0].pendingReview).toBe(
          true,
        );
        await svc.resetOverride('test.names', 'es');
        expect(
          (await svc.list({ locale: 'es' })).rows[0].overrideTemplate,
        ).toBeNull();
      }
    });
    it('enforces actor × ownership × active context for every management operation', async () => {
      await setup();
      for (const actor of ['app-admin', 'tenant-admin', 'member'])
        for (const active of [A, B])
          for (const scope of scopes) {
            const allowed =
              actor === 'app-admin' ||
              (actor === 'tenant-admin' &&
                scope.type === 'tenant' &&
                scope.tenantId === A &&
                active === A);
            const svc = await LanguageSettingsService.create(
              { db },
              {
                scope,
                catalogs,
                authorize: ({ scope: requested }) =>
                  allowed &&
                  JSON.stringify(requested) === JSON.stringify(scope),
              },
            );
            for (const op of [
              'read',
              'preview',
              'save',
              'reset',
              'review',
              'preferences',
              'fill',
            ] as const) {
              if (allowed) {
                if (op === 'review') {
                  const overrides = await LanguageOverrideCollection.create({
                    db,
                  });
                  await overrides.create({
                    key: 'test.hello',
                    locale: 'es',
                    tenantId: scope.type === 'tenant' ? scope.tenantId : null,
                    template: 'AI {name}',
                    auto_generated: true,
                  });
                }
                await invoke(svc, op);
              } else
                await expect(invoke(svc, op)).rejects.toMatchObject({
                  status: 403,
                });
            }
            if (!allowed) {
              await expect(svc.getPreferences()).rejects.toMatchObject({
                status: 403,
              });
              await expect(svc.resetPreferences()).rejects.toMatchObject({
                status: 403,
              });
            }
          }
    });
    it('honors transaction executor affinity and rollback for atomic settings and override writes', async () => {
      await setup();
      if (!db.beginTransaction)
        throw new Error(`${type} transaction support required`);
      const tx = await db.beginTransaction();
      const svc = await LanguageSettingsService.create(
        { db: tx },
        { scope: scopes[0], catalogs, authorize: () => true },
      );
      await svc.setPreferences({ defaultLocale: 'es', enabledLocales: ['es'] });
      // Preferences use this exact transaction executor without nesting transactions.
      await tx.rollback();
      const fresh = await service(scopes[0]);
      expect((await fresh.getPreferences()).defaultLocale).toBe('en');
      expect(
        (await fresh.list({ locale: 'es' })).rows[0].effectiveTemplate,
      ).toBe('Hola {name}');
    });
  });
