import { createHash, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { UsersCliAuthRequestCollection } from '../collections/CliAuthRequestCollection.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { SessionService } from '../services/SessionService.js';
import {
  generateSessionToken,
  hashSessionToken,
} from '../services/session-token.js';
import {
  TerminalAuthError,
  TerminalAuthService,
  type TerminalAuthServiceOptions,
} from '../services/TerminalAuthService.js';
import { MembershipStatus, SessionStatus } from '../types/index.js';

export const enrollmentTestObjects = [
  'User',
  'Tenant',
  'Role',
  'Membership',
  'Permission',
  'RolePermission',
  'MembershipOverride',
  'TenantPermissionOverride',
  'Group',
  'GroupMember',
  'GroupRole',
  'Session',
  'UsersCliAuthRequest',
  'UsersLoginAttempt',
  'UsersLoginAuditEvent',
];

export async function exerciseDeviceEnrollment(
  options: TerminalAuthServiceOptions,
  useIndependentApprovers = false,
  onCleanup?: (callback: () => Promise<void>) => void,
) {
  const origin = 'https://example.com';
  const audience = 'example:executor';
  const deviceId = 'desktop-alpha';
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const userId = randomUUID();
  const otherUserId = randomUUID();
  const roleId = randomUUID();
  const membershipId = randomUUID();
  const otherMembershipId = randomUUID();
  const replacementId = randomUUID();
  const codes: string[] = [];

  const users = await UserCollection.create(options);
  const tenants = await TenantCollection.create(options);
  const roles = await RoleCollection.create(options);
  const memberships = await MembershipCollection.create(options);
  const requests = await UsersCliAuthRequestCollection.create(options);
  const sessionRows = await SessionCollection.create(options);
  const sessions = await SessionService.create({
    ...options,
    autoExtend: true,
  });
  const terminalOptions = {
    ...options,
    sessionTtlSeconds: 60,
    maxApproveAttempts: 20,
  };
  const terminal = await TerminalAuthService.create({
    ...terminalOptions,
    deviceEnrollmentAudience: audience,
  });
  const disabled = await TerminalAuthService.create(terminalOptions);
  const otherAudience = await TerminalAuthService.create({
    ...terminalOptions,
    deviceEnrollmentAudience: 'example:other',
  });
  const replica = useIndependentApprovers
    ? await TerminalAuthService.create({
        ...terminalOptions,
        deviceEnrollmentAudience: audience,
      })
    : terminal;

  onCleanup?.(async () => {
    for (const code of codes)
      await requests.db.query(
        'DELETE FROM users_cli_auth_requests WHERE user_code = ?',
        code,
      );
    for (const id of [userId, otherUserId]) {
      await sessionRows.db.query('DELETE FROM sessions WHERE user_id = ?', id);
      await memberships.db.query(
        'DELETE FROM memberships WHERE user_id = ?',
        id,
      );
      await users.db.query('DELETE FROM users WHERE id = ?', id);
    }
    await roles.db.query('DELETE FROM roles WHERE id = ?', roleId);
    for (const id of [tenantId, otherTenantId])
      await tenants.db.query('DELETE FROM tenants WHERE id = ?', id);
  });

  for (const id of [userId, otherUserId])
    await (await users.create({ id, email: `${id}@devices.example` })).save();
  for (const id of [tenantId, otherTenantId])
    await (await tenants.create({ id, name: id })).save();
  await (await roles.create({ id: roleId, name: roleId })).save();
  const membership = await memberships.create({
    id: membershipId,
    tenantId,
    userId,
    roleId,
  });
  await membership.save();
  await (
    await memberships.create({
      id: otherMembershipId,
      tenantId: otherTenantId,
      userId: otherUserId,
      roleId,
    })
  ).save();

  let { sessionId: browser } = await sessions.createSession(userId, tenantId, {
    authMethod: 'oidc',
  });
  const { sessionId: otherBrowser } = await sessions.createSession(
    otherUserId,
    otherTenantId,
    { authMethod: 'oidc' },
  );
  // An invalid historical session written around the mint boundary.
  const missingMembership = (
    await sessionRows.create({
      id: randomUUID(),
      userId,
      tenantId: otherTenantId,
      authMethod: 'oidc',
      status: SessionStatus.ACTIVE,
      tokenHash: hashSessionToken(generateSessionToken()),
      expiresAt: new Date(Date.now() + 60_000),
    })
  ).id as string;
  const { sessionId: terminalBrowser, token: terminalToken } =
    await sessions.createSession(userId, tenantId, {
      authMethod: 'terminal',
    });
  const { sessionId: layered } = await sessions.createSession(
    userId,
    tenantId,
    {
      authMethod: 'oidc',
      parentSessionId: browser,
    },
  );

  await expect(
    disabled.createDeviceEnrollmentRequest(origin, { deviceId }),
  ).rejects.toThrow(TerminalAuthError);
  for (const body of [
    undefined,
    {},
    { deviceId: '' },
    { deviceId, audience },
    { deviceId, userId },
    { deviceId, tenantId },
    { deviceId, membershipId },
  ]) {
    await expect(
      terminal.createDeviceEnrollmentRequest(origin, body),
    ).rejects.toThrow(TerminalAuthError);
  }

  async function start(id = deviceId) {
    const result = await terminal.createDeviceEnrollmentRequest(origin, {
      deviceId: id,
    });
    codes.push(result.userCode);
    return result;
  }

  const grant = await start();
  const approvedDevice = { userCode: grant.userCode, deviceId };
  await expect(
    terminal.getDeviceEnrollmentRequest(grant.userCode),
  ).resolves.toEqual({ deviceId });
  await expect(
    otherAudience.getDeviceEnrollmentRequest(grant.userCode),
  ).resolves.toBeNull();
  await expect(
    otherAudience.exchangeDeviceEnrollmentCode(grant.deviceCode),
  ).resolves.toEqual({ status: 'expired' });
  await expect(
    terminal.exchangeDeviceEnrollmentCode(grant.deviceCode),
  ).resolves.toMatchObject({ status: 'pending' });
  await expect(terminal.exchangeDeviceCode(grant.deviceCode)).resolves.toEqual({
    status: 'expired',
  });

  const ordinaryGrant = await terminal.createRequest(origin);
  codes.push(ordinaryGrant.userCode);
  await expect(
    terminal.approveDeviceEnrollment(browser, {
      userCode: ordinaryGrant.userCode,
      deviceId,
    }),
  ).rejects.toThrow(TerminalAuthError);
  await expect(
    terminal.approveRequest({
      userCode: grant.userCode,
      user: { id: userId, email: '' },
      tenantId,
      withoutApproverSession: true,
    }),
  ).rejects.toThrow(TerminalAuthError);
  await expect(
    otherAudience.approveDeviceEnrollment(browser, approvedDevice),
  ).rejects.toThrow(TerminalAuthError);
  await expect(
    terminal.approveDeviceEnrollment(browser, {
      ...approvedDevice,
      deviceId: 'desktop-beta',
    }),
  ).rejects.toThrow(TerminalAuthError);
  await expect(
    terminal.approveDeviceEnrollment(browser, { ...approvedDevice, tenantId }),
  ).rejects.toThrow(TerminalAuthError);
  for (const cookie of [
    'bad-cookie',
    terminalBrowser,
    layered,
    missingMembership,
  ]) {
    await expect(
      terminal.approveDeviceEnrollment(cookie, approvedDevice),
    ).rejects.toThrow(TerminalAuthError);
  }

  // The mint actually writes using the owning transaction before we fail it.
  const mint = SessionCollection.prototype.createPendingSession;
  const injectFailure = vi
    .spyOn(SessionCollection.prototype, 'createPendingSession')
    .mockImplementationOnce(async function (this: SessionCollection, input) {
      await mint.call(this, input);
      throw new Error('mint rollback probe');
    });
  try {
    await expect(
      terminal.approveDeviceEnrollment(browser, approvedDevice),
    ).rejects.toThrow('mint rollback probe');
  } finally {
    injectFailure.mockRestore();
  }
  await expect(requests.findByUserCode(grant.userCode)).resolves.toMatchObject({
    status: 'pending',
    sessionId: null,
  });
  expect(await sessionRows.findActiveIdsByUser(userId)).toHaveLength(4);

  // Simulate authority changing between validation and the final write.
  const loseBrowser = vi
    .spyOn(SessionCollection.prototype, 'createPendingSession')
    .mockImplementationOnce(async function (this: SessionCollection, input) {
      const credential = await mint.call(this, input);
      await this.db.query(
        'UPDATE sessions SET status = ? WHERE id = ?',
        SessionStatus.REVOKED,
        browser,
      );
      return credential;
    });
  try {
    await expect(
      terminal.approveDeviceEnrollment(browser, approvedDevice),
    ).rejects.toThrow(TerminalAuthError);
  } finally {
    loseBrowser.mockRestore();
  }
  expect(await sessionRows.findActiveIdsByUser(userId)).toHaveLength(4);
  await expect(requests.findByUserCode(grant.userCode)).resolves.toMatchObject({
    status: 'pending',
    sessionId: null,
  });

  expect
    .soft((await terminal.getRequestForUserCode(grant.userCode)) === null)
    .toBe(true);

  const approvals = await Promise.allSettled([
    terminal.approveDeviceEnrollment(browser, approvedDevice),
    replica.approveDeviceEnrollment(browser, approvedDevice),
  ]);
  expect(approvals.map((result) => result.status).sort()).toEqual([
    'fulfilled',
    'rejected',
  ]);
  expect(
    approvals.find((result) => result.status === 'rejected'),
  ).toMatchObject({ reason: expect.any(TerminalAuthError) });
  expect(await sessionRows.findActiveIdsByUser(userId)).toHaveLength(5);
  const staged = await requests.findByUserCode(grant.userCode);
  expect(staged?.status).toBe('approved');
  expect(typeof staged?.sessionId).toBe('string');
  // Assert on a boolean so a regression log cannot serialize the bearer row.
  expect
    .soft((await terminal.getRequestForUserCode(grant.userCode)) === null)
    .toBe(true);
  expect
    .soft((await disabled.getRequestForUserCode(grant.userCode)) === null)
    .toBe(true);
  await expect(
    terminal.getDeviceEnrollmentRequest(grant.userCode),
  ).resolves.toBeNull();
  await expect(terminal.exchangeDeviceCode(grant.deviceCode)).resolves.toEqual({
    status: 'expired',
  });
  const exchanges = await Promise.all([
    terminal.exchangeDeviceEnrollmentCode(grant.deviceCode),
    replica.exchangeDeviceEnrollmentCode(grant.deviceCode),
  ]);
  expect(exchanges.map((result) => result.status).sort()).toEqual([
    'approved',
    'expired',
  ]);
  const exchange = exchanges.find((result) => result.status === 'approved');
  if (!exchange) throw new Error('Expected one device credential.');
  const token = exchange.accessToken;
  await expect(requests.findByUserCode(grant.userCode)).resolves.toMatchObject({
    status: 'consumed',
    sessionId: null,
  });
  await expect(
    terminal.exchangeDeviceEnrollmentCode(grant.deviceCode),
  ).resolves.toEqual({ status: 'expired' });

  const approved = approvals.find((result) => result.status === 'fulfilled');
  if (!approved) throw new Error('Expected one approval.');
  const scope = approved.value;
  expect(scope).toEqual({
    audience,
    deviceId,
    userId,
    tenantId,
    membershipId,
    enrollmentId: expect.stringMatching(/^[0-9a-f]{64}$/u),
  });
  expect(scope.enrollmentId).not.toBe(token);
  const secondGrant = await start('desktop-beta');
  const secondScope = await terminal.approveDeviceEnrollment(otherBrowser, {
    userCode: secondGrant.userCode,
    deviceId: 'desktop-beta',
  });
  const second = await terminal.exchangeDeviceEnrollmentCode(
    secondGrant.deviceCode,
  );
  if (second.status !== 'approved')
    throw new Error('Expected the second device credential.');
  expect(secondScope).toMatchObject({
    audience,
    deviceId: 'desktop-beta',
    userId: otherUserId,
    tenantId: otherTenantId,
    membershipId: otherMembershipId,
  });

  await expect(sessions.resolveDeviceEnrollment(token, scope)).resolves.toEqual(
    scope,
  );
  await expect(
    sessions.resolveDeviceEnrollment(second.accessToken, secondScope),
  ).resolves.toEqual(secondScope);
  await expect(
    sessions.resolveDeviceEnrollment(second.accessToken, scope),
  ).resolves.toBeNull();
  for (const expected of [
    { ...scope, audience: 'example:other' },
    { ...scope, deviceId: 'desktop-beta' },
    { ...scope, userId: otherUserId },
    { ...scope, tenantId: otherTenantId },
    { ...scope, membershipId: otherMembershipId },
    { ...scope, enrollmentId: secondScope.enrollmentId },
  ])
    await expect(
      sessions.resolveDeviceEnrollment(token, expected),
    ).resolves.toBeNull();

  await expect(terminal.loadBearerSession(token)).resolves.toBeNull();
  await expect(sessions.loadSessionContextByToken(token)).resolves.toBeNull();
  await expect(sessions.findLiveSessionIdByToken(token)).resolves.toBeNull();
  const enrolled = (await sessionRows.findIdByToken(token)) as string;
  expect(typeof enrolled).toBe('string');
  expect(scope.enrollmentId).toBe(
    createHash('sha256').update(enrolled).digest('hex'),
  );
  // Neither the row id nor the public handle works as the credential.
  for (const reference of [enrolled, scope.enrollmentId])
    await expect(
      sessions.resolveDeviceEnrollment(reference, scope),
    ).resolves.toBeNull();
  await expect(sessions.loadSessionContextById(enrolled)).resolves.toBeNull();
  await expect(sessionRows.findValidSession(enrolled)).resolves.toBeNull();
  await expect(sessions.refreshSession(enrolled)).resolves.toBe(false);
  await expect(sessions.switchTenant(enrolled, null)).resolves.toMatchObject({
    switched: false,
  });
  await expect(
    sessions.switchTenant(enrolled, tenantId),
  ).resolves.toMatchObject({ switched: false });
  await expect
    .soft(sessions.setSessionData(browser, 'deviceEnrollment', scope))
    .resolves.toBe(true);
  const ordinaryCustom = await sessions
    .createSession(userId, tenantId, {
      authMethod: 'device-enrollment',
      data: { deviceEnrollment: scope },
    })
    .catch(() => null);
  expect.soft(typeof ordinaryCustom?.token).toBe('string');
  if (ordinaryCustom) {
    await expect(
      sessions.loadSessionContextByToken(ordinaryCustom.token),
    ).resolves.toMatchObject({ tenantId });
    await expect(
      sessions.resolveDeviceEnrollment(ordinaryCustom.token, {
        ...scope,
        enrollmentId: createHash('sha256')
          .update(ordinaryCustom.sessionId)
          .digest('hex'),
      }),
    ).resolves.toBeNull();
  }
  await expect(sessions.loadSessionContextById(browser)).resolves.toMatchObject(
    {
      tenantId,
    },
  );
  await expect(
    terminal.loadBearerSession(terminalToken),
  ).resolves.toMatchObject({ tenantId });

  membership.status = MembershipStatus.INACTIVE;
  await membership.save();
  await expect(
    sessions.resolveDeviceEnrollment(token, scope),
  ).resolves.toBeNull();
  const denied = await start();
  await expect(
    terminal.approveDeviceEnrollment(browser, {
      userCode: denied.userCode,
      deviceId,
    }),
  ).rejects.toThrow(TerminalAuthError);
  await memberships.db.query(
    'DELETE FROM memberships WHERE id = ?',
    membershipId,
  );
  const replacement = await memberships.create({
    id: replacementId,
    roleId,
    tenantId,
    userId,
  });
  await replacement.save();
  // Membership suspension revoked the prior browser session (#6044); sign in again.
  ({ sessionId: browser } = await sessions.createSession(userId, tenantId, {
    authMethod: 'oidc',
  }));
  await expect(
    sessions.resolveDeviceEnrollment(token, scope),
  ).resolves.toBeNull();
  await expect(
    sessions.resolveDeviceEnrollment(token, {
      ...scope,
      membershipId: replacementId,
    }),
  ).resolves.toBeNull();

  await expect(
    sessions.revokeDeviceEnrollment({ ...secondScope, userId }),
  ).resolves.toBe(false);
  await expect(sessions.revokeDeviceEnrollment(secondScope)).resolves.toBe(
    true,
  );
  await expect(sessions.revokeDeviceEnrollment(secondScope)).resolves.toBe(
    false,
  );
  await expect(
    sessions.resolveDeviceEnrollment(second.accessToken, secondScope),
  ).resolves.toBeNull();

  const expiredGrant = await start();
  await requests.db.query(
    'UPDATE users_cli_auth_requests SET expires_at = ? WHERE user_code = ?',
    new Date(0).toISOString(),
    expiredGrant.userCode,
  );
  await expect(
    terminal.approveDeviceEnrollment(browser, {
      userCode: expiredGrant.userCode,
      deviceId,
    }),
  ).rejects.toThrow(TerminalAuthError);
  const delayed = await start();
  await terminal.approveDeviceEnrollment(browser, {
    userCode: delayed.userCode,
    deviceId,
  });
  await requests.db.query(
    'UPDATE users_cli_auth_requests SET expires_at = ? WHERE user_code = ?',
    new Date(0).toISOString(),
    delayed.userCode,
  );
  await expect(
    terminal.exchangeDeviceEnrollmentCode(delayed.deviceCode),
  ).resolves.toEqual({ status: 'expired' });

  if (useIndependentApprovers) {
    for (const deadline of ['request', 'session'] as const) {
      const grant = await start();
      await terminal.approveDeviceEnrollment(browser, {
        userCode: grant.userCode,
        deviceId,
      });
      const stored = await requests.findByUserCode(grant.userCode);
      if (!stored?.sessionId || !requests.db.transaction) {
        throw new Error(
          'Expected an approved session and transaction support.',
        );
      }

      const beforeExpiry = new Date();
      const expiresAt = new Date(beforeExpiry.getTime() + 60_000);
      const validLater = new Date(beforeExpiry.getTime() + 120_000);
      await requests.db.query(
        'UPDATE users_cli_auth_requests SET expires_at = ? WHERE user_code = ?',
        (deadline === 'request' ? expiresAt : validLater).toISOString(),
        grant.userCode,
      );
      await sessionRows.db.query(
        'UPDATE sessions SET expires_at = ? WHERE id = ?',
        (deadline === 'session' ? expiresAt : validLater).toISOString(),
        stored.sessionId,
      );

      let exchange: Promise<string> | undefined;
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(beforeExpiry);
      try {
        await requests.db.transaction(async (locked) => {
          await locked.query(
            'SELECT id FROM users_cli_auth_requests WHERE user_code = ? FOR UPDATE',
            grant.userCode,
          );
          exchange = replica
            .exchangeDeviceEnrollmentCode(grant.deviceCode)
            .then(
              ({ status }) => status,
              () => 'exchange failed',
            );
          await vi.waitFor(
            async () => {
              const { rows } = await locked.query(
                `SELECT EXISTS (
                SELECT 1 FROM pg_stat_activity
                WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))
              ) AS blocked`,
              );
              expect(rows[0]?.blocked).toBe(true);
            },
            { timeout: 5_000 },
          );
          vi.setSystemTime(new Date(expiresAt.getTime() + 1));
        });
        expect(await exchange, `${deadline} expired while waiting`).toBe(
          'expired',
        );
      } finally {
        await exchange;
        vi.useRealTimers();
      }

      const { rows } = await requests.db.query(
        `SELECT status, session_id IS NOT NULL AS session_attached
         FROM users_cli_auth_requests WHERE user_code = ?`,
        grant.userCode,
      );
      expect(rows[0]).toMatchObject({
        status: 'approved',
        session_attached: true,
      });
    }
  }

  const revokedBeforeExchange = await start();
  const revokedScope = await terminal.approveDeviceEnrollment(browser, {
    userCode: revokedBeforeExchange.userCode,
    deviceId,
  });
  await expect(sessions.revokeDeviceEnrollment(revokedScope)).resolves.toBe(
    true,
  );
  await expect(
    terminal.exchangeDeviceEnrollmentCode(revokedBeforeExchange.deviceCode),
  ).resolves.toEqual({ status: 'expired' });

  for (const observerTtl of [5, 3600]) {
    const observer = await TerminalAuthService.create({
      ...terminalOptions,
      deviceEnrollmentAudience: audience,
      sessionTtlSeconds: observerTtl,
    });
    const lifetimeGrant = await start();
    await terminal.approveDeviceEnrollment(browser, {
      userCode: lifetimeGrant.userCode,
      deviceId,
    });
    const stored = await requests.findByUserCode(lifetimeGrant.userCode);
    if (!stored?.sessionId) throw new Error('Expected the approved session.');

    // Give the row a deadline distinguishable from both the issuer and observer
    // settings. The response must be based on this persisted value.
    const expiry = new Date(Date.now() + 45_000);
    await sessionRows.db.query(
      'UPDATE sessions SET expires_at = ? WHERE id = ?',
      expiry.toISOString(),
      stored.sessionId,
    );
    const before = Date.now();
    const result = await observer.exchangeDeviceEnrollmentCode(
      lifetimeGrant.deviceCode,
    );
    const after = Date.now();
    if (result.status !== 'approved')
      throw new Error('Expected a valid device exchange.');
    expect
      .soft(result.expiresIn, `observer TTL ${observerTtl}`)
      .toBeGreaterThanOrEqual(Math.floor((expiry.getTime() - after) / 1000));
    expect
      .soft(result.expiresIn, `observer TTL ${observerTtl}`)
      .toBeLessThanOrEqual(Math.floor((expiry.getTime() - before) / 1000));
    await expect(
      observer.exchangeDeviceEnrollmentCode(lifetimeGrant.deviceCode),
    ).resolves.toEqual({ status: 'expired' });

    // The pre-existing terminal contract still reports the polling service's
    // configured TTL and the same response shape.
    const ordinary = await terminal.createRequest(origin);
    codes.push(ordinary.userCode);
    await terminal.approveRequest({
      userCode: ordinary.userCode,
      user: { id: userId, email: '' },
      tenantId,
      withoutApproverSession: true,
    });
    await expect(
      observer.exchangeDeviceCode(ordinary.deviceCode),
    ).resolves.toEqual({
      status: 'approved',
      tokenType: 'Bearer',
      accessToken: expect.any(String),
      expiresIn: observerTtl,
    });
  }

  const expires = await start();
  const replacementScope = await terminal.approveDeviceEnrollment(browser, {
    userCode: expires.userCode,
    deviceId,
  });
  const expiring = await terminal.exchangeDeviceEnrollmentCode(
    expires.deviceCode,
  );
  if (expiring.status !== 'approved')
    throw new Error('Expected credential before expiry.');
  await expect(
    sessions.resolveDeviceEnrollment(expiring.accessToken, replacementScope),
  ).resolves.toEqual(replacementScope);
  await expect(
    sessions.resolveDeviceEnrollment(token, replacementScope),
  ).resolves.toBeNull();
  // Membership inactivation (#6044) already revoked the original enrollment session.
  await expect(sessions.revokeDeviceEnrollment(scope)).resolves.toBe(false);
  await sessionRows.db.query(
    'UPDATE sessions SET expires_at = ? WHERE token_hash = ?',
    new Date(0).toISOString(),
    hashSessionToken(expiring.accessToken),
  );
  await expect(
    sessions.resolveDeviceEnrollment(expiring.accessToken, replacementScope),
  ).resolves.toBeNull();
  await (
    await memberships.create({ tenantId: otherTenantId, userId, roleId })
  ).save();
  const legacyBinding = {
    audience,
    deviceId,
    tenantId,
    userId,
    membershipId: replacementId,
  };
  for (const authMethod of ['oidc', 'device-enrollment']) {
    const legacyId = randomUUID();
    const legacyToken = generateSessionToken();
    const now = new Date().toISOString();
    // A row from before enrollments had their own column, which is absent here.
    await sessionRows.db.query(
      `INSERT INTO sessions (
        id, slug, user_id, tenant_id, status, expires_at, last_accessed_at,
        auth_method, data, created_at, updated_at, token_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      legacyId,
      legacyId,
      userId,
      tenantId,
      SessionStatus.ACTIVE,
      new Date(Date.now() + 3600_000).toISOString(),
      now,
      authMethod,
      JSON.stringify({ deviceEnrollment: legacyBinding }),
      now,
      now,
      hashSessionToken(legacyToken),
    );
    const forgedScope = {
      ...legacyBinding,
      enrollmentId: createHash('sha256').update(legacyId).digest('hex'),
    };
    await expect
      .soft(disabled.loadBearerSession(legacyToken))
      .resolves.toMatchObject({ authMethod, tenantId });
    expect
      .soft(
        (await sessions.resolveDeviceEnrollment(legacyToken, forgedScope)) ===
          null,
      )
      .toBe(true);
    await expect
      .soft(sessions.revokeDeviceEnrollment(forgedScope))
      .resolves.toBe(false);
    const rotated = await sessions
      .switchTenant(legacyId, otherTenantId)
      .catch(() => null);
    expect.soft(rotated?.switched).toBe(true);
    if (!rotated?.sessionId) continue;
    expect(rotated).toMatchObject({ rotated: true });
    expect(rotated.sessionId).not.toBe(legacyId);
    await expect(sessions.loadSessionContextById(legacyId)).resolves.toBeNull();
    await expect(
      sessions.loadSessionContextById(rotated.sessionId),
    ).resolves.toMatchObject({
      authMethod,
      tenantId: otherTenantId,
    });
    await expect(
      sessions.getSessionData(rotated.sessionId, 'deviceEnrollment'),
    ).resolves.toEqual(legacyBinding);
  }
}
