import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  createOperationWebMcpTools,
  type OperationContext,
  parseOperationCommand,
} from '@happyvertical/smrt-core/operation-surface';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LanguageCatalog } from './settings-types.js';
import {
  createLanguageSwitchSurface,
  LANGUAGE_SWITCH_OPERATIONS,
  languageSettingsRecipeSurface,
} from './switching.js';

const catalogsFor = (...locales: string[]): LanguageCatalog[] => [
  {
    packageName: 'test',
    messages: locales.map((locale) => ({
      key: 'test.hello',
      locale,
      template: 'Hello',
    })),
  },
];
const catalogs = catalogsFor('en', 'es', 'fr');
const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const ALICE = '00000000-0000-4000-8000-00000000000a';
const BOB = '00000000-0000-4000-8000-00000000000b';
const person = (tenantId: string, id: string): OperationContext => ({
  tenantId,
  actor: { type: 'user', id },
});

for (const type of ['sqlite', 'pglite'] as const)
  describe(`language switching ${type}`, () => {
    let db: DatabaseInterface;
    beforeEach(async () => {
      db = await getTestDatabase({
        type,
        classes: ['LanguagePreferences'],
      });
    });
    afterEach(async () => {
      await db?.close?.();
    });
    it('describes itself for a host mount', async () => {
      const definition = languageSettingsRecipeSurface({ catalogs });
      expect(definition.permissions.map((entry) => entry.slug).sort()).toEqual(
        [
          ...new Set(
            LANGUAGE_SWITCH_OPERATIONS.map((entry) => entry.permission),
          ),
        ].sort(),
      );
      const mounted = await definition.create(
        { database: async () => db, secretMasterKey: async () => null },
        { permit: () => true },
      );
      await expect(
        mounted.invoke('get', person(A, ALICE)),
      ).resolves.toHaveProperty('locale');
    });
    const surface = (permit: () => boolean = () => true) =>
      createLanguageSwitchSurface({
        database: () => ({ db }),
        catalogs,
        defaults: { defaultLocale: 'en', enabledLocales: ['en', 'es'] },
        permit,
      });

    it.each([
      'en',
      'fr',
    ])('starts with only %s and permits that personal choice when it is the only catalog locale', async (locale) => {
      const alice = person(A, ALICE);
      const s = createLanguageSwitchSurface({
        database: () => ({ db }),
        catalogs: catalogsFor(locale),
        permit: () => true,
      });

      expect(await s.invoke('get', alice)).toMatchObject({
        locale,
        source: 'default',
        preferences: { defaultLocale: locale, enabledLocales: [locale] },
        availableLocales: [locale],
      });
      expect(await s.invoke('setMine', alice, { locale })).toMatchObject({
        locale,
        source: 'user',
        userLocale: locale,
      });
    });

    it('keeps explicit host defaults even when English is offered', async () => {
      const defaults = { defaultLocale: 'fr', enabledLocales: ['fr'] };
      const s = createLanguageSwitchSurface({
        database: () => ({ db }),
        catalogs,
        defaults,
        permit: () => true,
      });

      expect(await s.invoke('get', person(A, ALICE))).toMatchObject({
        locale: 'fr',
        source: 'default',
        preferences: defaults,
        availableLocales: ['en', 'es', 'fr'],
      });
    });

    it('keeps the settings service fallback when there are no catalog messages', async () => {
      const s = createLanguageSwitchSurface({
        database: () => ({ db }),
        catalogs: [],
        permit: () => true,
      });

      expect(await s.invoke('get', person(A, ALICE))).toMatchObject({
        locale: 'en',
        source: 'default',
        preferences: { defaultLocale: 'en', enabledLocales: ['en', 'es'] },
        availableLocales: [],
      });
    });

    it('resets the tenant to the sorted and canonical catalog policy', async () => {
      const alice = person(A, ALICE);
      const s = createLanguageSwitchSurface({
        database: () => ({ db }),
        catalogs: catalogsFor('fr-ca', 'en', 'FR-CA', 'de'),
        permit: () => true,
      });

      expect(
        await s.invoke('setTenant', alice, {
          defaultLocale: 'fr-CA',
          enabledLocales: ['fr-CA'],
        }),
      ).toMatchObject({ locale: 'fr-CA', source: 'tenant' });
      expect(await s.invoke('resetTenant', alice)).toMatchObject({
        locale: 'en',
        source: 'default',
        preferences: {
          defaultLocale: 'en',
          enabledLocales: ['de', 'en', 'fr-CA'],
        },
        availableLocales: ['de', 'en', 'fr-CA'],
      });
    });

    it('resolves a user choice over the tenant default, per tenant and user', async () => {
      const s = surface();
      const alice = person(A, ALICE);
      expect(await s.invoke('get', alice)).toMatchObject({
        locale: 'en',
        source: 'default',
        userLocale: null,
        availableLocales: ['en', 'es', 'fr'],
      });
      await s.invoke('setTenant', alice, {
        defaultLocale: 'es',
        enabledLocales: ['en', 'es', 'fr'],
      });
      expect(await s.invoke('setMine', alice, { locale: 'fr' })).toMatchObject({
        locale: 'fr',
        source: 'user',
      });
      // Same tenant, another user; same user id, another tenant.
      expect(await s.invoke('get', person(A, BOB))).toMatchObject({
        locale: 'es',
        source: 'tenant',
        userLocale: null,
      });
      expect(await s.invoke('get', person(B, ALICE))).toMatchObject({
        locale: 'en',
        source: 'default',
        userLocale: null,
      });
      // A choice the tenant stops offering is ignored, not lost.
      await s.invoke('setTenant', alice, {
        defaultLocale: 'en',
        enabledLocales: ['en'],
      });
      expect(await s.invoke('get', alice)).toMatchObject({
        locale: 'en',
        source: 'tenant',
        userLocale: 'fr',
      });
      expect(await s.invoke('setMine', alice, { locale: null })).toMatchObject({
        userLocale: null,
      });
      expect(await s.invoke('resetTenant', alice)).toMatchObject({
        preferencesSource: 'default',
      });
    });

    it('fails closed and refuses what is not offered', async () => {
      const alice = person(A, ALICE);
      const closed = createLanguageSwitchSurface({
        database: () => ({ db }),
        catalogs,
      });
      for (const operation of LANGUAGE_SWITCH_OPERATIONS) {
        await expect(
          closed.invoke(operation.name, alice, {}),
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(
          surface(() => false).invoke(operation.name, alice, {}),
        ).rejects.toMatchObject({ code: 'forbidden' });
        await expect(
          surface().invoke(operation.name, null, {}),
        ).rejects.toMatchObject({ code: 'unauthenticated' });
      }
      const s = surface();
      for (const input of [
        { locale: 'fr' },
        { locale: 'de' },
        { locale: '!!' },
        { locale: 'es', tenantId: B },
      ])
        await expect(s.invoke('setMine', alice, input)).rejects.toMatchObject({
          code: 'invalid',
        });
      await expect(
        s.invoke('setTenant', alice, {
          defaultLocale: 'de',
          enabledLocales: ['de'],
        }),
      ).rejects.toMatchObject({ code: 'invalid' });
      await expect(
        s.invoke(
          'setMine',
          { tenantId: A, actor: { type: 'agent', id: 'robot' } },
          { locale: 'es' },
        ),
      ).rejects.toMatchObject({ code: 'forbidden' });
    });

    it('serves the same operations over REST, MCP, CLI and WebMCP', async () => {
      const s = surface();
      const alice = person(A, ALICE);
      const post = (path: string, body: unknown, type = 'application/json') =>
        s.rest(
          new Request(`http://app.test${path}`, {
            method: 'POST',
            headers: { 'content-type': type },
            body: JSON.stringify(body),
          }),
          { path, context: alice },
        );
      const saved = await post('/language-settings/mine', { locale: 'es' });
      expect(await saved.json()).toMatchObject({ locale: 'es' });
      expect(saved.headers.get('cache-control')).toBe('no-store');
      expect(
        (await post('/language-settings/mine', {}, 'text/plain')).status,
      ).toBe(400);
      expect(
        (
          await s.rest(new Request('http://app.test/language-settings'), {
            path: '/language-settings',
            context: null,
          })
        ).status,
      ).toBe(401);

      const tools = s.mcpTools({ context: () => alice });
      const get = tools.find((tool) => tool.name === 'language_settings_get');
      expect(
        await get?.handler({ arguments: {}, principal: { tenantId: A } }),
      ).toMatchObject({ locale: 'es' });
      await expect(
        get?.handler({ arguments: {}, principal: { tenantId: B } }),
      ).rejects.toMatchObject({ code: 'unauthenticated' });
      await expect(
        get?.handler({ arguments: {}, principal: null }),
      ).rejects.toMatchObject({ code: 'unauthenticated' });
      expect(Object.keys(s.toolScopes())).toEqual(
        LANGUAGE_SWITCH_OPERATIONS.map((operation) => operation.tool),
      );

      const command = await parseOperationCommand(LANGUAGE_SWITCH_OPERATIONS, [
        'set-mine',
        '--locale',
        'null',
      ]);
      expect(command.input).toEqual({ locale: null });
      expect(
        await s.invoke(command.operation.name, alice, command.input),
      ).toMatchObject({ userLocale: null });

      const web = createOperationWebMcpTools(LANGUAGE_SWITCH_OPERATIONS, {
        call: (name, input) => s.invoke(name, alice, input),
        confirm: () => false,
      });
      expect(web.map((tool) => tool.name)).toEqual(
        tools.map((tool) => tool.name),
      );
      await expect(web[1].execute({ locale: 'es' })).rejects.toMatchObject({
        code: 'forbidden',
      });
      expect(JSON.parse(await web[0].execute({}))).toMatchObject({
        userLocale: null,
      });
    });
  });
