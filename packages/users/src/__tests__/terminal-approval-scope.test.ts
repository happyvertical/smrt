/**
 * Scoped terminal approval (#5927): the ceiling and shorter lifetime an
 * approval stores, and that both are enforced on the resulting bearer.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../models/index.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { PermissionCollection } from '../collections/PermissionCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { RolePermissionCollection } from '../collections/RolePermissionCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { hasOperationPermission } from '../services/OperationPermissionService.js';
import { registerPermissionDefinitions } from '../services/PermissionCatalogService.js';
import { withSessionPermissionContext } from '../services/SessionPermissionContext.js';
import { SessionService } from '../services/SessionService.js';
import {
  type ApproveCliAuthRequestInput,
  TerminalAuthError,
  TerminalAuthService,
} from '../services/TerminalAuthService.js';
import { mountTerminalLoginPage } from '../sveltekit/index.js';

const READ = 'scope_records.read';
const WRITE = 'scope_records.update';
const OTHER = 'scope_records.delete';

describe('scoped terminal approval (#5927)', () => {
  let dbPath: string;
  let options: { db: { type: 'sqlite'; url: string } };
  let service: TerminalAuthService;
  let sessions: SessionCollection;
  let user: { id: string; email: string };
  let tenantId: string;

  beforeEach(async () => {
    dbPath = join(tmpdir(), `smrt-terminal-scope-${randomUUID()}.db`);
    options = { db: { type: 'sqlite', url: dbPath } };
    const users = await UserCollection.create(options);
    const tenants = await TenantCollection.create(options);
    const roles = await RoleCollection.create(options);
    const permissions = await PermissionCollection.create(options);
    const grants = await RolePermissionCollection.create(options);
    const memberships = await MembershipCollection.create(options);

    const person = await users.create({ email: 'scope@example.com' });
    await person.save();
    const tenant = await tenants.create({ name: 'Scope Tenant' });
    await tenant.save();
    const role = await roles.create({ name: 'Editor', slug: 'scope-editor' });
    await role.save();
    // The person holds READ and WRITE, never OTHER.
    for (const slug of [READ, WRITE]) {
      const permission = await permissions.create({ slug, name: slug });
      await permission.save();
      await grants.addPermission(role.id as string, permission.id as string);
    }
    const membership = await memberships.create({
      userId: person.id as string,
      tenantId: tenant.id as string,
      roleId: role.id as string,
    });
    await membership.save();

    user = { id: person.id as string, email: person.email as string };
    tenantId = tenant.id as string;
    service = await TerminalAuthService.create({
      ...options,
      sessionTtlSeconds: 3600,
    });
    sessions = await SessionCollection.create(options);
  });

  afterEach(() => {
    vi.useRealTimers();
    if (existsSync(dbPath)) rmSync(dbPath, { force: true });
  });

  async function login(extra: Partial<ApproveCliAuthRequestInput> = {}) {
    const start = await service.createRequest('https://example.com');
    await service.approveRequest({
      userCode: start.userCode,
      user,
      tenantId,
      ...(extra.approverSessionId ? {} : { withoutApproverSession: true }),
      ...extra,
    } as ApproveCliAuthRequestInput);
    const token = await service.exchangeDeviceCode(start.deviceCode);
    if (token.status !== 'approved') throw new Error(token.status);
    return { ...token, userCode: start.userCode };
  }

  const rowId = async (token: string) =>
    (await sessions.findIdByToken(token)) as string;

  const permissionsOf = async (token: string) =>
    (await service.loadBearerSession(token))?.permissions.sort();

  it('leaves an unscoped approval with the approver’s authority', async () => {
    const token = await login();
    const context = await service.loadBearerSession(token.accessToken);
    expect(context?.permissions.sort()).toEqual([READ, WRITE]);
    expect(context?.permissionCeiling).toBeNull();
    expect(token.expiresIn).toBe(3600);
    const row = await sessions.get(await rowId(token.accessToken));
    expect(row?.data).toEqual({ approvedBy: user.email, kind: 'terminal' });
  });

  it('only ever narrows: listed slugs the person lacks are not granted', async () => {
    const token = await login({ permissionCeiling: [READ, OTHER] });
    expect(await permissionsOf(token.accessToken)).toEqual([READ]);
    const empty = await login({ permissionCeiling: [] });
    expect(await permissionsOf(empty.accessToken)).toEqual([]);
  });

  it('denies outside the ceiling through the operation guard', async () => {
    const token = await login({ permissionCeiling: [READ] });
    const unregister = registerPermissionDefinitions(
      [READ, WRITE].map((slug) => ({ slug, name: slug })),
    );
    const sessionService = await SessionService.create(options);
    const decisions = await withSessionPermissionContext(
      {
        ...options,
        sessionToken: token.accessToken,
        sessionService,
        superAdminBypass: true,
      },
      async () => [
        await hasOperationPermission({
          ...options,
          collection: 'scope_records',
          action: 'get',
        }),
        await hasOperationPermission({
          ...options,
          collection: 'scope_records',
          action: 'update',
        }),
      ],
    );
    unregister();
    expect(decisions).toEqual([true, false]);
  });

  it('keeps the ceiling across tenant-switch rotation', async () => {
    const token = await login({ permissionCeiling: [READ] });
    const sessionService = await SessionService.create(options);
    const switched = await sessionService.switchTenant(
      await rowId(token.accessToken),
      tenantId,
    );
    expect(await permissionsOf(switched.token as string)).toEqual([READ]);
  });

  it.each([
    ['null', null],
    ['a string', READ],
    ['non-strings', [1]],
    ['a blank slug', [' ']],
  ])('refuses a ceiling that is %s without minting anything', async (_l, bad) => {
    const start = await service.createRequest('https://example.com');
    await expect(
      service.approveRequest({
        withoutApproverSession: true,
        userCode: start.userCode,
        user,
        tenantId,
        permissionCeiling: bad as unknown as string[],
      }),
    ).rejects.toThrow(TerminalAuthError);
    expect(await sessions.findActiveIdsByUser(user.id)).toEqual([]);
    expect((await service.getRequestForUserCode(start.userCode))?.status).toBe(
      'pending',
    );
  });

  it('mints nothing when the approval transaction loses', async () => {
    const start = await service.createRequest('https://example.com');
    const request = await service.getRequestForUserCode(start.userCode);
    const original = service.getRequestForUserCode.bind(service);
    vi.spyOn(service, 'getRequestForUserCode').mockImplementationOnce(
      async (code) => {
        const found = await original(code);
        await sessions.db.query(
          "UPDATE users_cli_auth_requests SET status = 'expired' WHERE id = ?",
          request?.id,
        );
        return found;
      },
    );
    await expect(
      service.approveRequest({
        withoutApproverSession: true,
        userCode: start.userCode,
        user,
        tenantId,
        permissionCeiling: [READ],
      }),
    ).rejects.toThrow(TerminalAuthError);
    expect(await sessions.findActiveIdsByUser(user.id)).toEqual([]);
  });

  it('does not rescope an approved request on re-approval', async () => {
    const start = await service.createRequest('https://example.com');
    const input = {
      userCode: start.userCode,
      user,
      tenantId,
      withoutApproverSession: true as const,
    };
    await service.approveRequest({ ...input, permissionCeiling: [READ] });
    await service.approveRequest(input);
    const token = await service.exchangeDeviceCode(start.deviceCode);
    if (token.status !== 'approved') throw new Error(token.status);
    expect(await permissionsOf(token.accessToken)).toEqual([READ]);
    expect(await sessions.findActiveIdsByUser(user.id)).toHaveLength(1);
  });

  it('bounds the new session by the approving session’s ceiling', async () => {
    const { session: approver } = await sessions.createSession({
      userId: user.id,
      tenantId,
      data: { permissionCeiling: [READ] },
    });
    const approverSessionId = approver.id as string;
    const inherited = await login({ approverSessionId });
    expect(await permissionsOf(inherited.accessToken)).toEqual([READ]);
    const widened = await login({
      approverSessionId,
      permissionCeiling: [READ, WRITE],
    });
    expect(await permissionsOf(widened.accessToken)).toEqual([READ]);

    await sessions.revokeSession(approverSessionId);
    await expect(login({ approverSessionId })).rejects.toThrow(
      TerminalAuthError,
    );
  });

  describe('the approver is required (fail closed)', () => {
    it.each([
      ['nothing', {}],
      ['an undefined id', { approverSessionId: undefined }],
      ['an empty id', { approverSessionId: '' }],
      ['an unknown id', { approverSessionId: randomUUID() }],
      ['a false opt-out', { withoutApproverSession: false }],
      [
        'an opt-out with an id',
        { withoutApproverSession: true, approverSessionId: randomUUID() },
      ],
    ])('refuses a direct approval with %s', async (_label, approver) => {
      const start = await service.createRequest('https://example.com');
      await expect(
        service.approveRequest({
          userCode: start.userCode,
          user,
          tenantId,
          ...approver,
        } as unknown as ApproveCliAuthRequestInput),
      ).rejects.toThrow(TerminalAuthError);
      expect(await sessions.findActiveIdsByUser(user.id)).toEqual([]);
      expect(
        (await service.getRequestForUserCode(start.userCode))?.status,
      ).toBe('pending');
    });

    it.each([
      'terminal',
      'mobile',
    ])('does not let a %s session approve past its own expiry', async (method) => {
      const { session: approver } = await sessions.createSession({
        userId: user.id,
        tenantId,
        ttl: 90,
        authMethod: method,
      });
      const child = await login({ approverSessionId: approver.id as string });
      const row = await sessions.get(await rowId(child.accessToken));
      expect(child.expiresIn).toBeLessThanOrEqual(90);
      expect(row?.getAbsoluteExpiry()?.getTime()).toBe(
        new Date(approver.expiresAt).getTime(),
      );
    });

    it('lets a browser sign-in approve a longer terminal session', async () => {
      const { session: approver } = await sessions.createSession({
        userId: user.id,
        tenantId,
        ttl: 90,
        authMethod: 'password',
      });
      const child = await login({ approverSessionId: approver.id as string });
      expect(child.expiresIn).toBe(3600);
    });

    it('refuses a layered approver, live or orphaned', async () => {
      const { session: parent } = await sessions.createSession({
        userId: user.id,
        tenantId,
        ttl: 90,
      });
      const { session: layered } = await sessions.createSession({
        userId: user.id,
        tenantId,
        ttl: 7200,
        authMethod: 'pin',
        parentSessionId: parent.id as string,
      });
      const approverSessionId = layered.id as string;
      await expect(login({ approverSessionId })).rejects.toThrow(
        TerminalAuthError,
      );
      await sessions.revokeSession(parent.id as string);
      await expect(login({ approverSessionId })).rejects.toThrow(
        TerminalAuthError,
      );
      expect(await sessions.findActiveIdsByUser(user.id)).toEqual([
        approverSessionId,
      ]);
    });
  });

  it('ends a shorter-lived session on time however much it is used', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await login({ sessionTtlSeconds: 60 });
    expect(token.expiresIn).toBe(60);
    vi.advanceTimersByTime(40_000);
    expect(await service.loadBearerSession(token.accessToken)).not.toBeNull();
    vi.advanceTimersByTime(30_000);
    expect(await service.loadBearerSession(token.accessToken)).toBeNull();
  });

  it.each([
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    3601,
    '60',
  ])('refuses a per-approval lifetime of %s', async (value) => {
    await expect(login({ sessionTtlSeconds: value as number })).rejects.toThrow(
      TerminalAuthError,
    );
    expect(await sessions.findActiveIdsByUser(user.id)).toEqual([]);
  });

  it('takes scope from the host resolver and the approver from locals', async () => {
    const { session: approver } = await sessions.createSession({
      userId: user.id,
      tenantId,
      data: { permissionCeiling: [READ] },
    });
    const start = await service.createRequest('https://example.com');
    const page = mountTerminalLoginPage({
      ...options,
      resolveUser: () => user,
      resolveTenantId: () => tenantId,
      resolvePermissionCeiling: () => [READ, WRITE],
      resolveSessionTtlSeconds: () => 120,
    });
    const url = new URL('https://example.com/terminal-login');
    const result = await page.approve({
      cookies: { get: () => undefined, set: () => {}, delete: () => {} },
      locals: { sessionId: approver.id },
      request: new Request(url, {
        method: 'POST',
        body: new URLSearchParams({
          userCode: start.userCode,
          permissionCeiling: OTHER,
        }),
      }),
      url,
    });
    expect(result).toMatchObject({ approved: true });
    const token = await service.exchangeDeviceCode(start.deviceCode);
    if (token.status !== 'approved') throw new Error(token.status);
    expect(await permissionsOf(token.accessToken)).toEqual([READ]);
    expect(token.expiresIn).toBeLessThanOrEqual(120);
  });
});
