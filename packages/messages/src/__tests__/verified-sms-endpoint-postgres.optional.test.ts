import {
  assertMigrationAccepted,
  migrateSmrtSchemas,
} from '@happyvertical/smrt-core/migrations';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { isPostgresAvailable } from '@happyvertical/smrt-vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MessagingEndpoint,
  type VerifiedSmsEndpointAttempt,
  VerifiedSmsEndpointService,
} from '../index.js';
import { withScratchDatabase } from './helpers/postgres-scratch.js';
import { seedVerifiedSmsIdentity } from './helpers/verified-sms-identity.js';

const describePostgres = isPostgresAvailable() ? describe : describe.skip;

describePostgres(
  'verified SMS endpoint PostgreSQL migration',
  { timeout: 120_000 },
  () => {
    const scratch = withScratchDatabase(beforeEach, afterEach);

    it('adds the protected table to a populated schema without changing legacy rows, and confirms once across connections', async () => {
      const db = scratch.track(
        await getTestDatabase({
          type: 'postgres',
          url: scratch.url(),
          classes: [],
          includeSystemTables: false,
        }),
      );
      const legacyTables = [
        'messaging_endpoints',
        'memberships',
        'profiles',
        'profile_types',
        'roles',
        'tenants',
        'users',
      ];
      const migrations = {
        db,
        packageName: 'verified-sms-endpoint-test',
        postgresSafe: true,
        requireComplete: true,
      };
      // Fixture releases can run within one second. Distinct migration IDs keep
      // the legacy and upgrade SQL from sharing the default timestamp name.
      assertMigrationAccepted(
        await migrateSmrtSchemas({
          ...migrations,
          name: 'verified_sms_endpoint_legacy',
          tables: legacyTables,
        }),
      );
      const identity = await seedVerifiedSmsIdentity(db, 'postgres-supplier');
      const { tenantId, userId, profileId } = identity;
      const destination = '+12025550103';
      const actor = <T>(run: () => Promise<T>) =>
        withTenant({ tenantId, userId }, run);
      const legacy = await actor(async () => {
        const endpoint = new MessagingEndpoint({
          db,
          tenantId,
          profileId,
          label: 'Legacy route',
          channel: 'sms',
          address: JSON.stringify({ phoneNumber: destination }),
          verifiedAt: new Date('2026-01-01T00:00:00Z'),
        });
        await endpoint.initialize();
        return endpoint.save();
      });
      const oldRow = await db.get('messaging_endpoints', { id: legacy.id });

      const tables = [...legacyTables, 'verified_sms_endpoints'];
      const upgraded = await migrateSmrtSchemas({
        ...migrations,
        name: 'verified_sms_endpoint_upgrade',
        tables,
      });
      assertMigrationAccepted(upgraded);
      expect(
        upgraded.statements.some((statement) =>
          statement.includes('verified_sms_endpoints'),
        ),
      ).toBe(true);
      expect(await db.get('messaging_endpoints', { id: legacy.id })).toEqual(
        oldRow,
      );
      const replay = await migrateSmrtSchemas({
        ...migrations,
        name: 'verified_sms_endpoint_replay',
        tables,
      });
      assertMigrationAccepted(replay);
      expect(replay.statements).toEqual([]);

      const { getDatabase } =
        await vi.importActual<typeof import('@happyvertical/sql')>(
          '@happyvertical/sql',
        );
      const other = scratch.track(
        await getDatabase({
          type: 'postgres',
          url: scratch.url(),
          cache: false,
        }),
      );
      let release = () => {};
      const bothVerifying = new Promise<void>((done) => {
        release = done;
      });
      let arrivals = 0;
      const verify = async ({
        evidence,
        attempt,
      }: {
        evidence: string;
        attempt: VerifiedSmsEndpointAttempt;
      }) => {
        if (++arrivals === 2) release();
        await bothVerifying;
        return evidence === attempt.revision;
      };
      const first = new VerifiedSmsEndpointService({
        db,
        verify,
        authorizeResolution: () => true,
      });
      const second = new VerifiedSmsEndpointService({
        db: other,
        verify,
        authorizeResolution: () => true,
      });
      const resolve = (revision: string) =>
        withTenant({ tenantId }, () =>
          first.resolve({
            tenantId,
            userId,
            profileId,
            deliveryTenantId: tenantId,
            revision,
          }),
        );
      expect(await resolve(crypto.randomUUID())).toBeNull();
      const attempt = await actor(() => first.begin({ destination }));
      const proof = { revision: attempt.revision, evidence: attempt.revision };
      const results = await Promise.allSettled([
        actor(() => first.confirm(proof)),
        actor(() => second.confirm(proof)),
      ]);
      expect(
        results.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
      expect(await resolve(attempt.revision)).toMatchObject({
        destination,
        profileId,
        revision: attempt.revision,
      });
    });
  },
);
