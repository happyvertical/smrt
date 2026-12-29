// The owner's session behind a paired phone (#6447): over a real shell.db,
// and through the real phone listener to the real route. The packed test
// (`packed-start.test.ts`) runs it against the whole built server.
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LocalApplicationRuntime } from '@happyvertical/smrt-app-runtime';
import {
  createSmrtSvelteKitRuntime,
  type SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import { resolveApplicationRuntime } from '@happyvertical/smrt-config';
import {
  DEFAULT_ROLE_SLUGS,
  INSTALLATION_OWNER_PERMISSION,
  MembershipCollection,
  MembershipOverrideCollection,
  MembershipStatus,
  PermissionCollection,
  RoleCollection,
  SessionCollection,
  SessionService,
  SessionStatus,
  TenantService,
  UserCollection,
  UserStatus,
} from '@happyvertical/smrt-users';
import { grantInstallationOwner } from '@happyvertical/smrt-users/operator';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readTicketUnverified } from '../../../../smrt-connection-ticket/src/index.ts';
import { connectPinned } from '../../../../smrt-connection-ticket/src/node.ts';
import {
  DELETE as sessionDELETE,
  GET as sessionGET,
} from '../../routes/api/mobile/session/+server.ts';
import { configureShell, resetShell } from './host.ts';
import { isOwner, type Principal } from './owner.ts';
import {
  createPhoneAccessService,
  type PhoneAccessService,
} from './phone-access.ts';
import {
  createPhoneSessions,
  refusePhoneSessionCookie,
} from './phone-sessions.ts';
import { prepareShellSchema } from './schema.ts';
import { openShell, type ShellHarness } from './test-support.ts';

let h: ShellHarness;
let service: PhoneAccessService | undefined;
beforeEach(async () => {
  h = await openShell();
  phone = paired('phone-1');
});
afterEach(async () => {
  await service?.close();
  service = undefined;
  await h.close();
});

const paired = (id: string, by = h.owner) => ({
  id,
  pairedBy: { userId: by.id, tenantId: by.tenantId },
});
let phone: ReturnType<typeof paired>;
const load = async (token: string | null) =>
  (await SessionService.create({ db: h.db })).loadSessionContextByToken(
    token as string,
  );

describe('the session of a paired phone', () => {
  it('is the owner’s, never expires, is kept while it works and ends with the phone', async () => {
    const phones = createPhoneSessions();
    const [id, same] = await Promise.all([
      phones.bearerFor(phone),
      phones.bearerFor(phone),
    ]);
    expect(same).toBe(id);
    expect(await phones.bearerFor(phone)).toBe(id);
    expect(await load(id)).toMatchObject({
      user: { id: h.owner.id },
      tenantId: h.owner.tenantId,
      authMethod: 'mobile',
      neverExpires: true,
    });
    const other = await phones.bearerFor(paired('phone-2'));
    expect(other).not.toBe(id);

    await phones.end(phone);
    expect(await load(id)).toBeNull();
    expect(await phones.bearerFor(phone)).toBeNull();
    // Only that phone's.
    expect(await phones.bearerFor(paired('phone-2'))).toBe(other);
  });

  it('is replaced when it ended some other way, because the phone is still paired', async () => {
    const phones = createPhoneSessions();
    const id = (await phones.bearerFor(phone)) as string;
    const sessionId = (await load(id))?.sessionId as string;
    // The bearer is the token; the row's id opens nothing.
    expect(id).not.toBe(sessionId);
    expect(await load(sessionId)).toBeNull();
    await (await SessionService.create({ db: h.db })).destroySession(sessionId);
    const next = await phones.bearerFor(phone);
    expect(next).not.toBe(id);
    expect(await load(next)).not.toBeNull();
  });

  it('a revocation wins over a session being made', async () => {
    let revoked: Promise<void> | undefined;
    const phones = createPhoneSessions(async () => {
      // Revoked while its first session is being made.
      revoked ??= phones.end(phone);
      return h.db;
    });
    const made = await phones.bearerFor(phone);
    expect(made).toBeTruthy();
    await revoked;
    expect(await load(made)).toBeNull();
    expect(await phones.bearerFor(phone)).toBeNull();
  });

  it('leaves nothing of an earlier process usable, and no other session is touched', async () => {
    const before = await createPhoneSessions().bearerFor(phone);
    const sessions = await SessionService.create({ db: h.db });
    const { token: desktop } = await sessions.createSession(
      h.owner.id,
      h.owner.tenantId,
    );
    // Revoked after a restart, before any phone connected.
    await createPhoneSessions().end(phone);
    expect(await load(before)).toBeNull();
    expect(await load(desktop)).not.toBeNull();
  });

  it('is refused for a phone that is tied to nobody, or to anyone but the installation’s owner', async () => {
    for (const other of [
      { id: 'phone-3', pairedBy: null },
      paired('phone-4', h.member),
      paired('phone-5', h.stranger),
      paired('phone-6', { id: h.owner.id, tenantId: 'elsewhere' }),
    ])
      expect(await createPhoneSessions().bearerFor(other)).toBeNull();
    const all = await (await SessionCollection.create({ db: h.db })).list({});
    expect(all).toEqual([]);
  });

  it('waits until its person is an active owner', async () => {
    const memberships = await MembershipCollection.create({ db: h.db });
    const row = await memberships.findByUserAndTenant(
      h.owner.id,
      h.owner.tenantId,
    );
    if (!row) throw new Error('no owner');
    row.status = MembershipStatus.INACTIVE;
    await row.save();
    expect(await createPhoneSessions().bearerFor(phone)).toBeNull();
    const all = await (await SessionCollection.create({ db: h.db })).list({});
    expect(all).toEqual([]);
  });

  it('is refused as a cookie before any route runs', async () => {
    const resolve = vi.fn(async () => new Response('page'));
    const ask = (authMethod: string | null) =>
      refusePhoneSessionCookie({
        event: { locals: { authMethod }, platform: undefined } as never,
        resolve,
      });
    expect((await ask('mobile')).status).toBe(401);
    expect(resolve).not.toHaveBeenCalled();
    for (const method of ['terminal', null])
      expect(await (await ask(method)).text()).toBe('page');
  });
});

// Over a real local installation: its recorded owner, and `smrt app recover`.
describe('a phone when the owners of the installation change', () => {
  let runtime: SmrtSvelteKitRuntime;
  let local: LocalApplicationRuntime;
  let owner: Principal;
  let root: string;
  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'phone-owner-')));
    const sourceRoot = join(root, 'source');
    mkdirSync(sourceRoot);
    writeFileSync(
      join(sourceRoot, 'package.json'),
      JSON.stringify({ name: '@test/phone-owner' }),
    );
    runtime = createSmrtSvelteKitRuntime({
      sourceRoot,
      dataDirectory: join(root, 'data'),
      runtime: resolveApplicationRuntime({ profile: 'local' }),
      env: { NODE_ENV: 'development' },
      prepareDatabase: async (db) => {
        await prepareShellSchema(db);
      },
    });
    await runtime.init();
    local = await runtime.localRuntime();
    const claim = await local.claimOwner({
      token: (await local.rotateBootstrapInvitation()).token,
      name: 'Owner',
      email: 'owner@example.test',
    });
    owner = { id: claim.userId, tenantId: claim.tenantId };
    configureShell({
      db: async () => local.db,
      dataRoot: async () => local.paths.root,
      installationOwner: async (person) =>
        (await local.mcpTokens?.isOwnerSession?.(person, {
          ignoreRequestLimits: true,
        })) === true,
    });
  });
  afterEach(async () => {
    await resetShell();
    await local.db.close?.();
    rmSync(root, { recursive: true, force: true });
  });

  const loadHere = async (token: string | null) =>
    (await SessionService.create({ db: local.db })).loadSessionContextByToken(
      token as string,
    );
  const roleId = async (slug: string) =>
    (
      await (
        await RoleCollection.create({ db: local.db })
      ).findSystemRoleBySlug(slug)
    )?.id as string;

  /** Another person with the owner role, in the installation's own tenant. */
  async function secondOwner(): Promise<Principal> {
    const users = await UserCollection.create({ db: local.db });
    const user = await users.create({
      email: 'second@example.test',
      status: UserStatus.ACTIVE,
    });
    await user.save();
    const memberships = await MembershipCollection.create({ db: local.db });
    const row = await memberships.create({
      userId: user.id as string,
      tenantId: owner.tenantId,
      roleId: await roleId(DEFAULT_ROLE_SLUGS.OWNER),
      status: MembershipStatus.ACTIVE,
    });
    await row.save();
    return { id: user.id as string, tenantId: owner.tenantId };
  }

  /** Somebody who owns a tenant of their own, and nothing here. */
  async function otherTenantOwner(): Promise<Principal> {
    const users = await UserCollection.create({ db: local.db });
    const user = await users.create({ email: 'elsewhere@example.test' });
    const service = await TenantService.create({ db: local.db });
    const { tenant } = await service.createTenantWithOwnership(
      user.id as string,
      'Elsewhere',
    );
    return { id: user.id as string, tenantId: tenant.id as string };
  }

  /** What ends ownership, each while the person's user row stays. */
  const endings = {
    'is denied the permission': async () => {
      const permission = await (
        await PermissionCollection.create({ db: local.db })
      ).findBySlug(INSTALLATION_OWNER_PERMISSION);
      const membership = await (
        await MembershipCollection.create({ db: local.db })
      ).findByUserAndTenant(owner.id, owner.tenantId);
      await (
        await MembershipOverrideCollection.create({ db: local.db })
      ).denyPermission(membership?.id as string, permission?.id as string);
    },
    'is no longer an owner': async () => {
      const memberships = await MembershipCollection.create({ db: local.db });
      const row = await memberships.findByUserAndTenant(
        owner.id,
        owner.tenantId,
      );
      if (!row) throw new Error('no owner');
      row.roleId = await roleId(DEFAULT_ROLE_SLUGS.MEMBER);
      await row.save();
    },
    'left the workspace': async () => {
      const memberships = await MembershipCollection.create({ db: local.db });
      await (
        await memberships.findByUserAndTenant(owner.id, owner.tenantId)
      )?.delete();
    },
    'is suspended': async () => {
      const users = await UserCollection.create({ db: local.db });
      const user = await users.get(owner.id);
      if (!user) throw new Error('no owner');
      user.status = UserStatus.SUSPENDED;
      await user.save();
    },
  };

  it('serves each owner of the installation as themselves, and no other person', async () => {
    const phones = createPhoneSessions();
    const mine = paired('mine', owner);
    const before = await phones.bearerFor(mine);
    const second = await secondOwner();
    expect(await phones.bearerFor(mine)).toBe(before);
    expect((await loadHere(before))?.user.id).toBe(owner.id);
    // Also a phone that connects for the first time now.
    const late = await createPhoneSessions().bearerFor(mine);
    expect((await loadHere(late))?.user.id).toBe(owner.id);
    const theirs = await phones.bearerFor(paired('theirs', second));
    expect((await loadHere(theirs))?.user.id).toBe(second.id);
    // Owning some other tenant is not owning the installation.
    const elsewhere = await otherTenantOwner();
    expect(await phones.bearerFor(paired('elsewhere', elsewhere))).toBeNull();

    service = createPhoneAccessService({
      directory: join(root, 'lan'),
      handler: (() => undefined) as never,
      port: 0 as never,
      interfaces: () => ({
        en: [{ address: '192.168.1.20', internal: false }] as never,
      }),
    });
    await service.update('t', { enabled: true });
    await expect(service.createTicket(elsewhere)).rejects.toMatchObject({
      status: 403,
    });
    for (const person of [owner, second])
      await expect(service.createTicket(person)).resolves.toMatchObject({
        ticket: expect.any(String),
      });
  });

  it.each(
    Object.entries(endings),
  )('stops once the recorded owner %s', async (_, end) => {
    const phones = createPhoneSessions();
    const mine = paired('mine', owner);
    const before = await phones.bearerFor(mine);
    expect(await loadHere(before)).not.toBeNull();
    await secondOwner();
    await end();
    expect(await phones.bearerFor(mine)).toBeNull();
    expect(await loadHere(before)).toBeNull();
    const rows = await (await SessionCollection.create({ db: local.db })).list({
      where: { authMethod: 'mobile', status: SessionStatus.ACTIVE },
    });
    expect(rows).toEqual([]);
  });

  it('opens the shell to a holder of the permission, not to the owner of another tenant', async () => {
    const elsewhere = await otherTenantOwner();
    expect(await isOwner(owner)).toBe(true);
    expect(await isOwner(elsewhere)).toBe(false);
    // Also when the request comes with one of their keys, limited to a scope.
    const byKey = (person: Principal) =>
      runtime.runAsPrincipal({ ...person, scopes: ['accounts.read'] }, () =>
        isOwner(person),
      );
    expect(await byKey(owner)).toBe(true);
    expect(await byKey(elsewhere)).toBe(false);
    await endings['is suspended']();
    expect(await isOwner(owner)).toBe(false);
    expect(await isOwner(elsewhere)).toBe(false);

    // An ordinary member of the main tenant, given the permission.
    const member = await secondOwner();
    const memberships = await MembershipCollection.create({ db: local.db });
    const row = await memberships.findByUserAndTenant(
      member.id,
      member.tenantId,
    );
    if (!row) throw new Error('no member');
    row.roleId = await roleId(DEFAULT_ROLE_SLUGS.MEMBER);
    await row.save();
    expect(await isOwner(member)).toBe(false);
    await grantInstallationOwner(local.db, {
      userId: member.id,
      mainTenantId: member.tenantId,
    });
    expect(await isOwner(member)).toBe(true);
  });

  it('neither goes on as the old owner nor passes to the new one after a recovery', async () => {
    const phones = createPhoneSessions();
    const mine = paired('mine', owner);
    const before = await phones.bearerFor(mine);
    const second = await secondOwner();
    await endings['is no longer an owner']();
    const { token } = await local.rotateBootstrapInvitation({
      existingOwner: true,
    });
    const recovered = await local.signInOwner?.({ recoveryToken: token });
    expect(recovered?.userId).toBe(second.id);

    expect(await phones.bearerFor(mine)).toBeNull();
    expect(await loadHere(before)).toBeNull();
    // Also after a restart. The new owner pairs their own phone.
    expect(await createPhoneSessions().bearerFor(mine)).toBeNull();
    const theirs = await phones.bearerFor(paired('theirs', second));
    expect((await loadHere(theirs))?.user.id).toBe(second.id);
  });

  it('is refused as a cookie by the real session step', async () => {
    const token = (await createPhoneSessions().bearerFor(
      paired('mine', owner),
    )) as string;
    const signedIn = await local.signInOwner?.({});
    const page = vi.fn(async () => new Response('page'));
    const ask = async (value: string) => {
      const event = {
        url: new URL('http://127.0.0.1:5173/'),
        request: new Request('http://127.0.0.1:5173/'),
        locals: {} as Record<string, unknown>,
        route: { id: '/' },
        params: {},
        cookies: {
          get: (name: string) =>
            name === runtime.sessionCookie.name ? value : undefined,
          getAll: () => [],
          set: () => undefined,
          delete: () => undefined,
        },
        setHeaders: () => undefined,
        getClientAddress: () => '127.0.0.1',
      } as never;
      return runtime.handle({
        event,
        resolve: async (next) =>
          refusePhoneSessionCookie({ event: next, resolve: page }),
      });
    };
    expect((await ask(signedIn?.sessionToken as string)).status).toBe(200);
    expect(page).toHaveBeenCalledTimes(1);
    expect((await ask(token)).status).toBe(401);
    expect(page).toHaveBeenCalledTimes(1);
  });
});

describe('GET and DELETE /api/mobile/session', () => {
  const routes: Record<string, (event: never) => unknown> = {
    GET: sessionGET as never,
    DELETE: sessionDELETE as never,
  };
  let bearers: (string | undefined)[];

  /** What adapter-node does with a request, for this one route. */
  async function app(request: IncomingMessage, response: ServerResponse) {
    bearers.push(request.headers.authorization);
    const answer = (await routes[request.method as string]({
      request: new Request('http://127.0.0.1/api/mobile/session', {
        method: request.method,
        headers: request.headers as Record<string, string>,
      }),
      platform: { req: request },
    } as never)) as Response;
    response.writeHead(answer.status);
    response.end(await answer.text());
  }

  it('answer a paired phone as the owner until it is revoked', async () => {
    bearers = [];
    service = createPhoneAccessService({
      directory: join(h.dir, 'lan'),
      handler: app as never,
      sessions: createPhoneSessions(),
      port: 0 as never,
      interfaces: () => ({
        en: [{ address: '192.168.1.20', internal: false }] as never,
      }),
    });
    const { port } = await service.update('t', { enabled: true });
    const { ticket } = await service.createTicket(h.owner);
    const { pin } = readTicketUnverified(ticket);
    const send = async (method: string, path: string, more: string) => {
      const socket: Socket = await connectPinned({
        host: '127.0.0.1',
        port: port as number,
        pin,
      });
      socket.write(
        `${method} ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n${more}`,
      );
      let text = '';
      for await (const chunk of socket) text += chunk;
      return { status: Number(text.split(' ')[1]), text };
    };
    const body = JSON.stringify({ ticket, deviceName: 'Pixel' });
    const paired = await send(
      'POST',
      '/api/mobile/pair',
      `Content-Length: ${body.length}\r\n\r\n${body}`,
    );
    const token = /"accessToken":"([^"]+)"/.exec(paired.text)?.[1];
    const ask = (method = 'GET', credential = token) =>
      send(
        method,
        '/api/mobile/session',
        `Authorization: Bearer ${credential}\r\n\r\n`,
      );

    const opened = await ask();
    expect(opened.status, opened.text).toBe(200);
    expect(opened.text).toContain(`"${h.owner.id}"`);
    expect(opened.text).toContain(`"${h.owner.tenantId}"`);
    const session = bearers[0]?.replace('Bearer ', '') as string;
    // The phone never sees the session it acts with, and cannot use it.
    expect(opened.text).not.toContain(session);
    expect((await ask('GET', session)).status).toBe(401);

    // Signing out ends the session, not the pairing.
    expect((await ask('DELETE')).status).toBe(200);
    expect(await load(session)).toBeNull();
    expect((await ask()).status).toBe(200);
    const next = bearers.at(-1)?.replace('Bearer ', '') as string;
    expect(next).not.toBe(session);

    const [{ id }] = (await service.state('t')).phones;
    const reached = bearers.length;
    await service.revoke('t', id);
    expect((await ask()).status).toBe(401);
    expect(bearers).toHaveLength(reached);
    expect(await load(next)).toBeNull();
  });

  it('are a 404 for any request that did not come from the phone listener', async () => {
    const id = await createPhoneSessions().bearerFor(phone);
    for (const method of ['GET', 'DELETE'])
      for (const platform of [undefined, {}, { req: { headers: {} } }]) {
        const answer = (await routes[method]({
          request: new Request('http://127.0.0.1/api/mobile/session', {
            method,
            headers: { authorization: `Bearer ${id}` },
          }),
          platform,
        } as never)) as Response;
        expect(answer.status).toBe(404);
      }
    expect(await load(id)).not.toBeNull();
  });
});
