import { getTestDatabase } from '@happyvertical/smrt-core';
import { LanguageSettingsService } from '@happyvertical/smrt-languages';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import {
  MembershipCollection,
  RoleCollection,
  SessionService,
  TenantCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import { createSessionHandler } from '@happyvertical/smrt-users/sveltekit';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, expect, it, vi } from 'vitest';

// Only the application singleton is replaced: authentication, persisted policy,
// snapshot resolution and the starter's hook/layout are their shipped code.
const state = vi.hoisted(() => ({ db: undefined as unknown, handle: undefined as unknown }));
vi.mock('#lib/server/smrt.js', () => ({ runtime: {
  init: () => {},
  classOptions: () => ({ db: state.db }),
  handle: (input: unknown) => (state.handle as (input: unknown) => unknown)(input),
} }));
vi.mock('#lib/server/settings.js', () => ({ installInferenceOverrides: () => {} }));
import { applicationCatalogs } from '../template/src/lib/i18n/catalog.js';
import { handle } from '../template/src/hooks.server.js';
import { load } from '../template/src/routes/+layout.server.js';

let db: DatabaseInterface;
afterEach(async () => {
  disableTenancy();
  await db?.close();
});

it('keeps real concurrent session tenants and their locale snapshots separate through starter SSR', async () => {
  db = await getTestDatabase({ type: 'sqlite', classes: [
    'User', 'Tenant', 'Role', 'Permission', 'RolePermission', 'Membership',
    'Group', 'GroupMember', 'GroupRole', 'MembershipOverride', 'TenantPermissionOverride',
    'Session', 'LanguageOverride', 'LanguagePreferences', 'LanguageMutationRevision',
  ] });
  state.db = db;
  const options = { db };
  const users = await UserCollection.create(options);
  const tenants = await TenantCollection.create(options);
  const roles = await RoleCollection.create(options);
  const memberships = await MembershipCollection.create(options);
  const sessions = await SessionService.create(options);
  const role = await roles.create({ name: 'SSR reader' });
  await role.save();
  const actors: Array<{ sid: string; sessionId: string; tenantId: string; locale: string; text: string }> = [];
  for (const [name, locale, text] of [['A', 'es', 'Espacio A'], ['B', 'en', 'Workspace B']]) {
    const user = await users.create({ email: `ssr-${name}@example.test` });
    await user.save();
    const tenant = await tenants.create({ name: `SSR ${name}` });
    await tenant.save();
    const membership = await memberships.create({ userId: user.id, tenantId: tenant.id, roleId: role.id });
    await membership.save();
    const service = await LanguageSettingsService.create(options, {
      scope: { type: 'tenant', tenantId: tenant.id! }, catalogs: applicationCatalogs, authorize: () => true,
    });
    await service.saveOverride('app.home.empty', locale, text);
    const { sessionId, token } = await sessions.createSession(user.id!, tenant.id!);
    actors.push({ sid: token, sessionId, tenantId: tenant.id!, locale, text });
  }
  enableTenancy();
  state.handle = createSessionHandler({ ...options, enterTenantContext: true });
  let arrivals = 0;
  let release!: () => void;
  const bothAuthorized = new Promise<void>((resolve) => { release = resolve; });
  const responses = await Promise.all(actors.map(async (actor) => {
    const url = new URL(`https://app.test/?lang=${actor.locale}`);
    const event = {
      locals: {}, url, request: new Request(url),
      cookies: { get: (name: string) => name === 'sid' ? actor.sid : undefined },
    };
    return handle({ event, resolve: async (authorized, options) => {
      expect(authorized.locals.tenantId).toBe(actor.tenantId);
      expect(authorized.locals.sessionId).toBe(actor.sessionId);
      if (++arrivals === actors.length) release();
      await bothAuthorized;
      const data = await load({ ...authorized, depends: () => {} } as never);
      expect(data.i18n.messages['app.home.empty']).toBe(actor.text);
      const html = await options?.transformPageChunk?.({ html: '<html lang="%smrt.locale%" dir="%smrt.direction%">', done: true });
      return new Response(html + data.i18n.messages['app.home.empty']);
    } } as Parameters<typeof handle>[0]);
  }));
  expect(await responses[0].text()).toBe('<html lang="es" dir="ltr">Espacio A');
  expect(await responses[1].text()).toBe('<html lang="en" dir="ltr">Workspace B');
});
