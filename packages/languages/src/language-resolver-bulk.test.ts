import { clearCache, setConfig } from '@happyvertical/smrt-config';
import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageOverrideCollection } from './collections/LanguageOverrideCollection.js';
import {
  resolveLanguageString,
  resolveLanguageStrings,
} from './language-resolver.js';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
let db: DatabaseInterface;
afterEach(async () => {
  vi.restoreAllMocks();
  clearCache();
  await db?.close?.();
});
for (const type of ['sqlite', 'duckdb', 'pglite'] as const) {
  describe(`read-only bulk ${type}`, () => {
    async function setup() {
      clearCache();
      setConfig({
        packages: {
          languages: {
            defaultLocale: 'en',
            overrides: {
              'bulk.layer': { ES: 'Configured' },
              'bulk.config': { es: 'Configured {name}' },
              'bulk.empty': { es: '' },
            },
          },
        },
      });
      db = await getTestDatabase({ type, classes: ['LanguageOverride'] });
      return LanguageOverrideCollection.create({ db });
    }
    it('matches single-key precedence, fallback, interpolation, empty and missing semantics', async () => {
      const overrides = await setup();
      await overrides.create({
        key: 'bulk.layer',
        locale: 'es',
        tenantId: null,
        template: 'App',
      });
      await overrides.create({
        key: 'bulk.layer',
        locale: 'es',
        tenantId: A,
        template: 'Tenant A',
      });
      await overrides.create({
        key: 'bulk.layer',
        locale: 'es',
        tenantId: B,
        template: 'Tenant B',
      });
      await overrides.create({
        key: 'bulk.exact',
        locale: 'en',
        tenantId: A,
        template: 'Fallback tenant',
      });
      const keys = [
        'bulk.layer',
        'bulk.config',
        'bulk.exact',
        'bulk.fallback',
        'bulk.empty',
        'bulk.missing',
      ];
      const codeDefaults = keys
        .filter((key) => key !== 'bulk.missing')
        .flatMap((key) => [
          { key, locale: 'en', template: 'English {name}' },
          ...(key === 'bulk.fallback'
            ? []
            : [{ key, locale: 'es', template: 'Spanish {name}' }]),
        ]);
      const options = {
        db,
        tenantId: A,
        locale: 'es-MX',
        codeDefaults,
        vars: { name: 'Ada' },
        suppressAutoTranslate: true,
      };
      const bulk = await resolveLanguageStrings(keys, options);
      for (const key of keys)
        expect(bulk[key]).toEqual(await resolveLanguageString(key, options));
      expect(bulk['bulk.layer'].template).toBe('Tenant A');
      expect(bulk['bulk.config'].text).toBe('Configured Ada');
      expect(bulk['bulk.exact'].template).toBe('Spanish {name}');
      expect(bulk['bulk.empty'].template).toBe('');
      expect(bulk['bulk.missing'].source).toBe('missing');
      await expect(
        resolveLanguageStrings(['bulk.missing'], { ...options, strict: true }),
      ).rejects.toThrow('has no resolution');
      const query = vi.spyOn(db, 'query');
      expect(await resolveLanguageStrings([], options)).toEqual({});
      await expect(resolveLanguageStrings([' '], options)).rejects.toThrow(
        'non-empty keys',
      );
      expect(
        (
          await resolveLanguageStrings(keys, {
            ...options,
            overrides: { template: 'Runtime {name}' },
          })
        )['bulk.layer'].text,
      ).toBe('Runtime Ada');
      expect(query).not.toHaveBeenCalled();
    });
    it('keeps different catalogs, versions, tenants and locales request-local without cached dictionaries', async () => {
      const overrides = await setup();
      await overrides.create({
        key: 'bulk.shared',
        locale: 'es',
        tenantId: A,
        template: 'A only',
      });
      await overrides.create({
        key: 'bulk.shared',
        locale: 'es',
        tenantId: B,
        template: 'B only',
      });
      const first = [
        { key: 'bulk.shared', locale: 'en', template: 'Version one' },
      ];
      const second = [
        { key: 'bulk.shared', locale: 'en', template: 'Version two' },
        { key: 'bulk.new', locale: 'en', template: 'New key' },
      ];
      const pending = resolveLanguageStrings(['bulk.shared'], {
        db,
        codeDefaults: first,
        tenantId: A,
        locale: 'en',
      });
      first[0].template = 'Changed after request started';
      const [one, two, a, b, anonymous] = await Promise.all([
        pending,
        resolveLanguageStrings(['bulk.shared', 'bulk.new'], {
          db,
          codeDefaults: second,
          tenantId: B,
          locale: 'en',
        }),
        resolveLanguageStrings(['bulk.shared'], {
          db,
          codeDefaults: second,
          tenantId: A,
          locale: 'es-MX',
        }),
        resolveLanguageStrings(['bulk.shared'], {
          db,
          codeDefaults: second,
          tenantId: B,
          locale: 'es',
        }),
        resolveLanguageStrings(['bulk.shared'], {
          db,
          codeDefaults: second,
          tenantId: null,
          locale: 'es',
        }),
      ]);
      expect(one['bulk.shared'].template).toBe('Version one');
      expect(two['bulk.shared'].template).toBe('Version two');
      expect(two['bulk.new'].template).toBe('New key');
      expect(a['bulk.shared'].template).toBe('A only');
      expect(b['bulk.shared'].template).toBe('B only');
      expect(anonymous['bulk.shared'].template).toBe('Version two');
    });
  });
}
