import {
  assertMigrationAccepted,
  migrateSmrtSchemas,
} from '@happyvertical/smrt-core/migrations';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { isPostgresAvailable } from '@happyvertical/smrt-vitest';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ExternalSmsVerification,
  type ExternalSmsVerificationResult,
  VerifiedSmsEndpointDeniedError,
  VerifiedSmsEndpointService,
} from '../index.js';
import { withScratchDatabase } from './helpers/postgres-scratch.js';
import priorEndpointDdl from './helpers/verified-sms-endpoint-6449-postgres-ddl.json';
import { seedVerifiedSmsIdentity } from './helpers/verified-sms-identity.js';

const destination = '+12025550106';
const otherDestination = '+12025550107';
const evidence = 'synthetic-provider-proof-never-stored';
const diagnostic = 'synthetic-provider-diagnostic-never-stored';
const table = 'verified_sms_endpoints';
const tables = [
  'memberships',
  'profiles',
  'profile_types',
  'roles',
  'tenants',
  'users',
  table,
];
const start = vi.fn<ExternalSmsVerification<string>['start']>();
const verify = vi.fn<ExternalSmsVerification<string>['verify']>();
const localVerify = vi.fn(() => true);

function approved({
  attempt,
  reference,
}: Parameters<
  ExternalSmsVerification<string>['verify']
>[0]): ExternalSmsVerificationResult {
  return {
    ...reference,
    channel: attempt.channel,
    destination: attempt.destination,
    status: 'verified',
  };
}

function blockedProviderCheck() {
  let entered = () => {};
  let release = () => {};
  const called = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  verify.mockImplementationOnce(async (request) => {
    entered();
    await blocked;
    return approved(request);
  });
  return { called, release };
}

const describePostgres = isPostgresAvailable() ? describe : describe.skip;

describePostgres(
  'external SMS endpoint PostgreSQL upgrade',
  { timeout: 120_000 },
  () => {
    const scratch = withScratchDatabase(beforeEach, afterEach);

    it('adds only the nullable binding column to the populated #6449 schema and replays no DDL', async () => {
      const db = scratch.track(
        await getTestDatabase({
          type: 'postgres',
          url: scratch.url(),
          classes: [],
          includeSystemTables: false,
        }),
      );
      const migrate = (name: string, selected: string[]) =>
        migrateSmrtSchemas({
          db,
          name,
          tables: selected,
          packageName: 'verified-sms-external-test',
          postgresSafe: true,
          requireComplete: true,
        });
      // Synthetic releases can run in the same second. Give each stage its own ID.
      assertMigrationAccepted(
        await migrate(
          'verified_sms_external_parents',
          tables.filter((name) => name !== table),
        ),
      );
      // Captured by the normal PostgreSQL migrator on protected main 4f357cf1aa
      // after #6449, with only the verified endpoint and its dependency closure selected.
      for (const statement of priorEndpointDdl) await db.query(statement);
      const subject = (
        await seedVerifiedSmsIdentity(db, 'verified-before-upgrade')
      ).subject;
      const id = crypto.randomUUID();
      const revision = crypto.randomUUID();
      const verifiedUntil = new Date('2027-01-20T00:00:00.000Z');
      await db.query(
        `INSERT INTO verified_sms_endpoints
       (id, slug, tenant_id, user_id, profile_id, revision, verified_destination, verified_until)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        id,
        subject.tenantId,
        subject.userId,
        subject.profileId,
        revision,
        destination,
        verifiedUntil,
      );
      const before = await db.get(table, { id });
      expect(before).toMatchObject({ id, verified_destination: destination });
      expect(before).not.toHaveProperty('external_attempt');

      const upgrade = await migrate('verified_sms_external_upgrade', tables);
      assertMigrationAccepted(upgrade);
      expect(upgrade.statements).toEqual([
        expect.stringMatching(
          /ALTER TABLE .*verified_sms_endpoints.* ADD COLUMN .*external_attempt.*TEXT/iu,
        ),
      ]);
      const after = await db.get(table, { id });
      expect(after).toEqual({ ...before, external_attempt: null });
      const resolver = new VerifiedSmsEndpointService<string>({
        db,
        verify: () => false,
        authorizeResolution: () => true,
        now: () => new Date('2027-01-19T00:00:00.000Z'),
      });
      await expect(
        withTenant({ tenantId: subject.tenantId }, () =>
          resolver.resolve({
            ...subject,
            deliveryTenantId: subject.tenantId,
            revision,
          }),
        ),
      ).resolves.toEqual({
        ...subject,
        channel: 'sms',
        destination,
        revision,
        verifiedUntil,
      });
      const replay = await migrate('verified_sms_external_replay', tables);
      assertMigrationAccepted(replay);
      expect(replay.statements).toEqual([]);
      expect(await db.get(table, { id })).toEqual(after);
    });
  },
);

describePostgres(
  'external SMS attempts on PostgreSQL',
  { timeout: 120_000 },
  () => {
    const scratch = withScratchDatabase(beforeEach, afterEach);
    let db: DatabaseInterface;
    let otherDb: DatabaseInterface;
    let now: number;
    let identity: Awaited<ReturnType<typeof seedVerifiedSmsIdentity>>;

    function service(connection: DatabaseInterface) {
      return new VerifiedSmsEndpointService<string>({
        db: connection,
        verify: localVerify,
        authorizeResolution: () => true,
        externalVerification: { start, verify },
        attemptTtlMs: 5_000,
        now: () => new Date(now),
      });
    }

    function asOwner<T>(run: () => Promise<T>) {
      return withTenant(
        { tenantId: identity.tenantId, userId: identity.userId },
        run,
      );
    }

    function check(
      instance: VerifiedSmsEndpointService<string>,
      revision: string,
    ) {
      return asOwner(() => instance.confirmExternal({ revision, evidence }));
    }

    function resolve(revision: string) {
      return withTenant({ tenantId: identity.buyerTenantId }, () =>
        service(otherDb).resolve({
          ...identity.subject,
          deliveryTenantId: identity.buyerTenantId,
          revision,
        }),
      );
    }

    function getStoredEndpoint() {
      return db.get(table, {
        tenant_id: identity.tenantId,
        user_id: identity.userId,
      });
    }

    beforeEach(async () => {
      db = scratch.track(
        await getTestDatabase({
          type: 'postgres',
          url: scratch.url(),
          classes: [],
          includeSystemTables: false,
        }),
      );
      const { getDatabase } =
        await vi.importActual<typeof import('@happyvertical/sql')>(
          '@happyvertical/sql',
        );
      otherDb = scratch.track(
        await getDatabase({
          type: 'postgres',
          url: scratch.url(),
          cache: false,
        }),
      );
      assertMigrationAccepted(
        await migrateSmrtSchemas({
          db,
          packageName: 'verified-sms-external-test',
          name: 'verified_sms_external_setup',
          postgresSafe: true,
          requireComplete: true,
          tables,
        }),
      );
      identity = await seedVerifiedSmsIdentity(db, 'external-supplier');
      now = 1_800_000_000_000;
      start.mockReset().mockImplementation(({ revision }) => {
        const response = {
          provider: 'synthetic-sms',
          verificationProfileId: 'synthetic-profile',
          attemptId: `attempt-${revision}`,
          diagnostic,
        };
        return response;
      });
      verify.mockReset().mockImplementation((request) => {
        expect(request.evidence).toBe(evidence);
        return approved(request);
      });
      localVerify.mockClear();
    });

    it('refuses transaction-bound provider I/O before a caller can roll back the reservation or claim', async () => {
      const primary = service(db);
      const attempt = await asOwner(() =>
        primary.beginExternal({ destination }),
      );
      const rollback = new Error('fixture rollback');
      await expect(
        otherDb.transaction?.(async (tx) => {
          const scoped = service(tx);
          await expect(check(scoped, attempt.revision)).rejects.toThrow(
            VerifiedSmsEndpointDeniedError,
          );
          await expect(
            asOwner(() =>
              scoped.beginExternal({ destination: otherDestination }),
            ),
          ).rejects.toThrow(VerifiedSmsEndpointDeniedError);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
      expect(start).toHaveBeenCalledTimes(1);
      expect(verify).not.toHaveBeenCalled();
      await expect(
        check(service(otherDb), attempt.revision),
      ).resolves.toMatchObject({ destination });
      expect(verify).toHaveBeenCalledTimes(1);
    });

    it.each([
      'absent',
      'existing',
    ] as const)('admits one protected provider start across connections with an %s row', async (row) => {
      const primary = service(db);
      const replica = service(otherDb);
      if (row === 'existing') {
        await asOwner(() => primary.begin({ destination }));
      }
      let entered = () => {};
      let release = () => {};
      const started = new Promise<void>((done) => {
        entered = done;
      });
      const blocked = new Promise<void>((done) => {
        release = done;
      });
      start.mockImplementationOnce(async ({ revision }) => {
        entered();
        await blocked;
        return {
          provider: 'synthetic-sms',
          verificationProfileId: 'synthetic-profile',
          attemptId: `attempt-${revision}`,
        };
      });
      const first = asOwner(() =>
        primary.beginExternal({ destination, refuseIfPending: true }),
      );
      const firstSettled = first.catch(() => undefined);
      const beginOther = () =>
        asOwner(() =>
          replica.beginExternal({
            destination: otherDestination,
            refuseIfPending: true,
          }),
        );
      try {
        await Promise.race([started, first]);
        expect(await getStoredEndpoint()).toMatchObject({
          external_attempt: 'starting',
        });
        await expect(beginOther()).rejects.toThrow(
          VerifiedSmsEndpointDeniedError,
        );
        expect(start).toHaveBeenCalledTimes(1);
      } finally {
        release();
        await firstSettled;
      }
      const attempt = await first;
      await expect(beginOther()).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      expect(start).toHaveBeenCalledTimes(1);
      expect(await getStoredEndpoint()).toMatchObject({
        revision: attempt.revision,
        pending_destination: destination,
      });
      await expect(check(replica, attempt.revision)).resolves.toMatchObject({
        destination,
      });
      await expect(beginOther()).resolves.toMatchObject({
        destination: otherDestination,
      });
      expect(start).toHaveBeenCalledTimes(2);
    });

    it('keeps failed or ambiguous protected starts reserved until expiry or revocation', async () => {
      const primary = service(db);
      const replica = service(otherDb);
      const begin = (instance: VerifiedSmsEndpointService<string>) =>
        asOwner(() =>
          instance.beginExternal({ destination, refuseIfPending: true }),
        );
      start.mockRejectedValueOnce(new Error(diagnostic));
      await expect(begin(primary)).rejects.toEqual(
        new VerifiedSmsEndpointDeniedError(),
      );
      await expect(begin(replica)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      expect(start).toHaveBeenCalledTimes(1);

      now += 5_000;
      start.mockResolvedValueOnce(null);
      await expect(begin(replica)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      await expect(begin(primary)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      expect(start).toHaveBeenCalledTimes(2);

      await asOwner(() => primary.revoke());
      const attempt = await begin(replica);
      expect(start).toHaveBeenCalledTimes(3);
      await expect(begin(primary)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      now += 5_000;
      const replacement = await begin(primary);
      expect(replacement.revision).not.toBe(attempt.revision);
      await expect(check(replica, attempt.revision)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      expect(verify).not.toHaveBeenCalled();
    });

    it('resumes after restart and checks a claimed attempt only once across connections', async () => {
      const attempt = await asOwner(() =>
        service(db).beginExternal({ destination }),
      );
      expect(start).toHaveBeenCalledExactlyOnceWith(attempt);
      expect(attempt).not.toHaveProperty('attemptId');
      const bound = await getStoredEndpoint();
      const reference = {
        provider: 'synthetic-sms',
        verificationProfileId: 'synthetic-profile',
        attemptId: `attempt-${attempt.revision}`,
      };
      expect(bound).toMatchObject({
        tenant_id: identity.tenantId,
        user_id: identity.userId,
        profile_id: identity.profileId,
        revision: attempt.revision,
        pending_destination: destination,
        external_attempt: JSON.stringify(reference),
      });
      expect(JSON.stringify(bound)).not.toContain(diagnostic);

      const restarted = service(otherDb);
      await expect(
        asOwner(() =>
          restarted.confirm({ revision: attempt.revision, evidence }),
        ),
      ).rejects.toThrow(VerifiedSmsEndpointDeniedError);
      expect(localVerify).not.toHaveBeenCalled();
      const gate = blockedProviderCheck();
      const results = Promise.allSettled([
        check(restarted, attempt.revision),
        check(service(db), attempt.revision),
      ]);
      try {
        await gate.called;
        expect(await getStoredEndpoint()).toMatchObject({
          pending_destination: null,
          attempt_expires_at: null,
          external_attempt: 'claimed',
        });
        await expect(check(service(db), attempt.revision)).rejects.toThrow(
          VerifiedSmsEndpointDeniedError,
        );
        await expect(
          asOwner(() =>
            restarted.confirm({ revision: attempt.revision, evidence }),
          ),
        ).rejects.toThrow(VerifiedSmsEndpointDeniedError);
      } finally {
        gate.release();
      }
      expect((await results).map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(verify).toHaveBeenCalledExactlyOnceWith({
        attempt,
        reference,
        evidence,
      });
      expect(await resolve(attempt.revision)).toMatchObject({
        destination,
        revision: attempt.revision,
      });
      expect(await getStoredEndpoint()).toMatchObject({
        external_attempt: null,
      });
      expect(JSON.stringify(await getStoredEndpoint())).not.toContain(evidence);
      await expect(check(restarted, attempt.revision)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      expect(verify).toHaveBeenCalledTimes(1);
    });

    it.each([
      'revoke',
      'local rebind',
      'external rebind',
      'ownership lost',
      'expiry',
    ] as const)('refuses the delayed provider completion after %s', async (change) => {
      const primary = service(db);
      const replica = service(otherDb);
      const attempt = await asOwner(() =>
        primary.beginExternal({ destination }),
      );
      const gate = blockedProviderCheck();
      const rejected = expect(check(primary, attempt.revision)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      let replacement: string | undefined;
      try {
        await gate.called;
        if (change === 'revoke') {
          await asOwner(() => replica.revoke());
          expect(await getStoredEndpoint()).toMatchObject({
            external_attempt: null,
          });
        } else if (change === 'local rebind') {
          replacement = (await asOwner(() => replica.begin({ destination })))
            .revision;
        } else if (change === 'external rebind') {
          replacement = (
            await asOwner(() =>
              replica.beginExternal({ destination, refuseIfPending: true }),
            )
          ).revision;
        } else if (change === 'ownership lost') {
          await otherDb.update(
            'memberships',
            { user_id: identity.userId, tenant_id: identity.tenantId },
            { status: 'inactive' },
          );
        } else {
          now += 5_000;
        }
      } finally {
        gate.release();
      }
      await rejected;
      expect(await resolve(attempt.revision)).toBeNull();
      await expect(check(replica, attempt.revision)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      expect(verify).toHaveBeenCalledTimes(1);
      if (replacement) {
        expect(await getStoredEndpoint()).toMatchObject({
          revision: replacement,
        });
        if (change === 'external rebind') {
          await expect(check(replica, replacement)).resolves.toMatchObject({
            revision: replacement,
          });
        } else {
          await expect(
            asOwner(() =>
              replica.confirm({ revision: replacement as string, evidence }),
            ),
          ).resolves.toMatchObject({ revision: replacement });
        }
      }
    });

    it('refuses wrong tenant, user, profile, revision, and expired evidence before provider I/O', async () => {
      const primary = service(db);
      const attempt = await asOwner(() =>
        primary.beginExternal({ destination }),
      );
      const input = { revision: attempt.revision, evidence };
      const otherUser = await seedVerifiedSmsIdentity(
        db,
        'different-supplier',
        identity.tenantId,
      );
      await expect(
        withTenant(
          { tenantId: identity.buyerTenantId, userId: identity.userId },
          () => primary.confirmExternal(input),
        ),
      ).rejects.toThrow(VerifiedSmsEndpointDeniedError);
      await expect(
        withTenant(
          { tenantId: identity.tenantId, userId: otherUser.userId },
          () => primary.confirmExternal(input),
        ),
      ).rejects.toThrow(VerifiedSmsEndpointDeniedError);
      await expect(check(primary, crypto.randomUUID())).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      await db.update(
        table,
        { tenant_id: identity.tenantId, user_id: identity.userId },
        { profile_id: otherUser.profileId },
      );
      await expect(check(primary, attempt.revision)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      await db.update(
        table,
        { tenant_id: identity.tenantId, user_id: identity.userId },
        { profile_id: identity.profileId },
      );
      now += 5_000;
      await expect(check(primary, attempt.revision)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      expect(verify).not.toHaveBeenCalled();
    });

    it('consumes mismatches and ambiguous results without repeating provider I/O', async () => {
      const primary = service(db);
      const wrongResults = [
        { provider: 'other-provider' },
        { verificationProfileId: 'other-profile' },
        { attemptId: 'old-attempt' },
        { destination: otherDestination },
        { channel: 'voice' },
        { status: 'pending' },
        null,
      ];
      for (const wrong of wrongResults) {
        const { revision } = await asOwner(() =>
          primary.beginExternal({ destination }),
        );
        verify.mockImplementationOnce(
          (request) =>
            wrong &&
            ({
              ...approved(request),
              ...wrong,
            } as ExternalSmsVerificationResult),
        );
        await expect(check(primary, revision)).rejects.toThrow(
          VerifiedSmsEndpointDeniedError,
        );
        await expect(check(service(otherDb), revision)).rejects.toThrow(
          VerifiedSmsEndpointDeniedError,
        );
        expect(await resolve(revision)).toBeNull();
      }
      const { revision } = await asOwner(() =>
        primary.beginExternal({ destination }),
      );
      verify.mockRejectedValueOnce(new Error(diagnostic));
      await expect(check(primary, revision)).rejects.toEqual(
        new VerifiedSmsEndpointDeniedError(),
      );
      await expect(check(service(otherDb), revision)).rejects.toThrow(
        VerifiedSmsEndpointDeniedError,
      );
      expect(verify).toHaveBeenCalledTimes(wrongResults.length + 1);
      expect(JSON.stringify(await getStoredEndpoint())).not.toContain(
        diagnostic,
      );
    });

    it('never binds a delayed reference to a replacement revision or leaks a start failure', async () => {
      const primary = service(db);
      const replica = service(otherDb);
      let release = () => {};
      let entered = (_revision: string) => {};
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      const called = new Promise<string>((resolve) => {
        entered = resolve;
      });
      start.mockImplementationOnce(async (attempt) => {
        entered(attempt.revision);
        await blocked;
        return {
          provider: 'synthetic-sms',
          verificationProfileId: 'synthetic-profile',
          attemptId: 'attempt-old',
        };
      });
      const failed = expect(
        asOwner(() => primary.beginExternal({ destination })),
      ).rejects.toThrow(VerifiedSmsEndpointDeniedError);
      try {
        const revision = await called;
        await expect(
          asOwner(() => replica.confirm({ revision, evidence })),
        ).rejects.toThrow(VerifiedSmsEndpointDeniedError);
        await expect(check(replica, revision)).rejects.toThrow(
          VerifiedSmsEndpointDeniedError,
        );
        const replacement = await asOwner(() =>
          replica.beginExternal({ destination }),
        );
        expect(await getStoredEndpoint()).toMatchObject({
          revision: replacement.revision,
        });
      } finally {
        release();
      }
      await failed;
      start.mockRejectedValueOnce(new Error(diagnostic));
      await expect(
        asOwner(() => primary.beginExternal({ destination })),
      ).rejects.toEqual(new VerifiedSmsEndpointDeniedError());
      expect(await getStoredEndpoint()).toMatchObject({
        external_attempt: 'starting',
      });
      expect(JSON.stringify(await getStoredEndpoint())).not.toContain(
        diagnostic,
      );
      expect(verify).not.toHaveBeenCalled();
      expect(localVerify).not.toHaveBeenCalled();
    });
  },
);
