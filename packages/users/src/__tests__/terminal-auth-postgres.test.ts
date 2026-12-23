import { randomUUID } from 'node:crypto';
import {
  createIsolatedTestDbFromManifest,
  type IsolatedTestDbResult,
  isPostgresAvailable,
} from '@happyvertical/smrt-vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UsersCliAuthRequestCollection } from '../collections/CliAuthRequestCollection.js';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { expireUnhashedSessions } from '../migrations/expireUnhashedSessions.js';
import {
  TerminalAuthError,
  TerminalAuthRateLimitError,
  TerminalAuthService,
} from '../services/TerminalAuthService.js';

import {
  enrollmentTestObjects,
  exerciseDeviceEnrollment,
} from './terminal-enrollment-fixture.js';

const describePostgres = isPostgresAvailable() ? describe : describe.skip;

describePostgres('TerminalAuthService on PostgreSQL', () => {
  let isolated: IsolatedTestDbResult | undefined;
  let userIds: string[] = [];
  let tenantIdForCleanup: string | undefined;
  let roleIdForCleanup: string | undefined;
  let userCodeForCleanup: string | undefined;

  afterEach(async () => {
    try {
      // Service instances intentionally open independent connections. Their
      // committed writes are outside isolated.db's rollback transaction.
      if (isolated) {
        if (userCodeForCleanup)
          await isolated.baseDb.query(
            'DELETE FROM users_cli_auth_requests WHERE user_code = ?',
            userCodeForCleanup,
          );
        for (const id of userIds) {
          await isolated.baseDb.query(
            'DELETE FROM users_cli_auth_requests WHERE user_id = ?',
            id,
          );
          await isolated.baseDb.query(
            'DELETE FROM sessions WHERE user_id = ?',
            id,
          );
          // Limiter rows are keyed by hashed subject/source (#3273); the
          // test subjects are unique per run, so sweep anything stale.
          await isolated.baseDb.query(
            'DELETE FROM users_login_attempts WHERE updated_at < ?',
            new Date(Date.now() + 60_000).toISOString(),
          );
          await isolated.baseDb.query(
            'DELETE FROM memberships WHERE user_id = ?',
            id,
          );
          await isolated.baseDb.query('DELETE FROM users WHERE id = ?', id);
        }
        if (tenantIdForCleanup)
          await isolated.baseDb.query(
            'DELETE FROM tenants WHERE id = ?',
            tenantIdForCleanup,
          );
        if (roleIdForCleanup)
          await isolated.baseDb.query(
            'DELETE FROM roles WHERE id = ?',
            roleIdForCleanup,
          );
      }
    } finally {
      await isolated?.cleanup();
      isolated = undefined;
      userIds = [];
      tenantIdForCleanup = undefined;
      roleIdForCleanup = undefined;
      userCodeForCleanup = undefined;
    }
  });

  it('ends no session, and records nothing, under row-level security that could hide some', async () => {
    // A root handle, as the command opens; its schema keeps other suites apart.
    const { getDatabase } =
      await vi.importActual<typeof import('@happyvertical/sql')>(
        '@happyvertical/sql',
      );
    const schema = `expire_${randomUUID().replaceAll('-', '')}`;
    const url = new URL(process.env.SMRT_TEST_POSTGRES_URL as string);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const db = await getDatabase({
      type: 'postgres',
      url: url.toString(),
      cache: false,
    } as never);
    try {
      for (const statement of [
        `CREATE SCHEMA ${schema}`,
        'CREATE TABLE sessions (id TEXT, token_hash TEXT, status TEXT, expires_at TIMESTAMPTZ, updated_at TIMESTAMPTZ)',
        'CREATE TABLE users_cli_auth_requests (id TEXT, session_id TEXT, status TEXT, updated_at TIMESTAMPTZ)',
        "INSERT INTO sessions VALUES ('old', NULL, 'active')",
        // The test role owns the table and does not bypass row-level security.
        'ALTER TABLE sessions ENABLE ROW LEVEL SECURITY',
        'ALTER TABLE sessions FORCE ROW LEVEL SECURITY',
      ])
        await db.query(statement);
      for (let run = 0; run < 2; run += 1)
        await expect(expireUnhashedSessions(db)).rejects.toThrow(
          'sessions: row-level security applies to this database role',
        );
      await db.query('ALTER TABLE sessions NO FORCE ROW LEVEL SECURITY');
      expect(await expireUnhashedSessions(db)).toMatchObject({
        ran: true,
        sessions: 1,
      });
    } finally {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.close?.();
    }
  });

  it('only grants the exact approved device enrollment scope under concurrent approval', async () => {
    isolated = await createIsolatedTestDbFromManifest({
      includeObjects: enrollmentTestObjects,
    });
    if (isolated.config.type !== 'postgres')
      throw new Error('Expected PostgreSQL.');
    let cleanup: (() => Promise<void>) | undefined;
    try {
      await exerciseDeviceEnrollment(
        { db: isolated.config },
        true,
        (callback) => {
          cleanup = callback;
        },
      );
    } finally {
      await cleanup?.();
    }
  });

  it.each([
    1, 2,
  ])('uses UUID references and permits exactly one concurrent token exchange (fixture cycle %i)', async () => {
    isolated = await createIsolatedTestDbFromManifest({
      includeObjects: [
        'User',
        'Tenant',
        'Session',
        'Membership',
        'Role',
        'UsersCliAuthApproveLimit',
        'UsersCliAuthRequest',
        'UsersLoginAttempt',
        'UsersLoginAuditEvent',
      ],
    });
    if (isolated.config.type !== 'postgres') {
      throw new Error('Expected a PostgreSQL test database.');
    }
    const options = { db: isolated.config };
    const users = await UserCollection.create(options);
    const tenants = await TenantCollection.create(options);
    const requests = await UsersCliAuthRequestCollection.create(options);
    const sessions = await SessionCollection.create(options);
    const service = await TerminalAuthService.create({
      ...options,
      requestTtlSeconds: 60,
      sessionTtlSeconds: 3600,
    });

    userIds = [randomUUID(), randomUUID()];
    tenantIdForCleanup = randomUUID();
    const user = await users.create({
      id: userIds[0],
      email: 'terminal-postgres@example.com',
    });
    await user.save();
    const tenant = await tenants.create({
      id: tenantIdForCleanup,
      name: 'Terminal PostgreSQL',
    });
    await tenant.save();
    const userId = user.id;
    const tenantId = tenant.id;
    if (!userId || !tenantId) {
      throw new Error('Expected persisted terminal user and tenant.');
    }
    const role = await (await RoleCollection.create(options)).create({
      name: randomUUID(),
    });
    roleIdForCleanup = role.id as string;
    await (await MembershipCollection.create(options)).create({
      userId,
      tenantId,
      roleId: roleIdForCleanup,
    });
    const started = await service.createRequest('https://example.com');
    userCodeForCleanup = started.userCode;
    const approvals = await Promise.all(
      Array.from({ length: 8 }, () =>
        service.approveRequest({
          withoutApproverSession: true,
          userCode: started.userCode,
          user: { id: userId, email: user.email },
          tenantId,
        }),
      ),
    );
    expect(new Set(approvals.map((approval) => approval.sessionId))).toEqual(
      new Set([approvals[0]?.sessionId]),
    );
    // One approved session waits for its token; it signs nobody in until then.
    expect(await sessions.list({ where: { userId } })).toHaveLength(1);
    expect(await sessions.findByUser(userId)).toHaveLength(0);

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        service.exchangeDeviceCode(started.deviceCode),
      ),
    );
    expect(
      results.filter((result) => result.status === 'approved'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'expired'),
    ).toHaveLength(7);
    expect(await sessions.findByUser(userId)).toHaveLength(1);
    const stored = await requests.findByUserCode(started.userCode);
    expect(stored?.userId).toBe(userId);
    expect(stored?.tenantId).toBe(tenantId);
    expect(stored?.status).toBe('consumed');
    expect(stored?.sessionId).toBeNull();

    const limitedA = await TerminalAuthService.create({
      ...options,
      maxApproveAttempts: 3,
      approveAttemptWindowSeconds: 60,
    });
    const limitedB = await TerminalAuthService.create({
      ...options,
      maxApproveAttempts: 3,
      approveAttemptWindowSeconds: 60,
    });
    const attacker = await users.create({
      id: userIds[1],
      email: 'terminal-postgres-attacker@example.com',
    });
    await attacker.save();
    const attackerId = attacker.id;
    if (!attackerId) throw new Error('Expected persisted attacker user.');

    const attackResults = await Promise.allSettled(
      Array.from({ length: 10 }, (_, index) =>
        (index % 2 === 0 ? limitedA : limitedB).approveRequest({
          withoutApproverSession: true,
          userCode: 'BOGUS-PARALLEL-CODE',
          user: { id: attackerId, email: attacker.email },
          tenantId,
        }),
      ),
    );
    const attackErrors = attackResults.map((result) =>
      result.status === 'rejected' ? result.reason : null,
    );
    expect(
      attackErrors.filter((error) => error instanceof TerminalAuthError),
    ).toHaveLength(10);
    expect(
      attackErrors.filter(
        (error) => error instanceof TerminalAuthRateLimitError,
      ),
    ).toHaveLength(7);
    expect(await sessions.findByUser(attackerId)).toHaveLength(0);
  });
});
