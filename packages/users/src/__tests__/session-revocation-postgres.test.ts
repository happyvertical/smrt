/** #3480: on PostgreSQL, signing out wins against the same session's other requests. */
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createIsolatedTestDbFromManifest,
  isPostgresAvailable,
} from '@happyvertical/smrt-vitest';
import { describe, expect, it } from 'vitest';
import { SessionCollection } from '../collections/SessionCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { SessionService } from '../services/SessionService.js';
import { SessionStatus } from '../types/index.js';
import { enrollmentTestObjects } from './terminal-enrollment-fixture.js';

const describePostgres = isPostgresAvailable() ? describe : describe.skip;

describePostgres('ending a busy session on PostgreSQL', () => {
  // `updated_at` is `timestamptz` today and `timestamp` on older schemas.
  it.each([
    'timestamptz(6)',
    'timestamp(6)',
  ])('ends it every time, and no request in flight brings it back (%s)', {
    timeout: 60_000,
  }, async (columnType) => {
    const isolated = await createIsolatedTestDbFromManifest({
      includeObjects: enrollmentTestObjects,
    });
    const userId = randomUUID();
    // Its own copy of the tables: other suites share the default schema.
    const schema = `revoke_${randomUUID().replaceAll('-', '')}`;
    const url = new URL(process.env.DATABASE_URL as string);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const options = { db: { ...isolated.config, url: url.toString() } };
    try {
      await isolated.baseDb.query(`CREATE SCHEMA ${schema}`);
      for (const table of ['users', 'sessions'])
        await isolated.baseDb.query(
          `CREATE TABLE ${schema}.${table} (LIKE ${table} INCLUDING ALL)`,
        );
      await isolated.baseDb.query(
        `ALTER TABLE ${schema}.sessions ALTER COLUMN updated_at TYPE ${columnType}`,
      );
      const users = await UserCollection.create(options);
      await users.create({ id: userId, email: `${userId}@example.com` });
      const service = await SessionService.create(options);
      const sessions = await SessionCollection.create(options);
      const { sessionId: device } = await service.createSession(userId);
      for (let round = 0; round < 30; round += 1) {
        const { sessionId, token } = await service.createSession(
          userId,
          undefined,
          { parentSessionId: device, authMethod: 'pin' },
        );
        // The tablet's other requests, already running when it signs out.
        let ended = false;
        const requests = Promise.all(
          Array.from({ length: 8 }, async () => {
            while (!ended) await service.loadSessionContextByToken(token);
          }),
        );
        await delay(10);
        await expect(
          service.destroySession(sessionId).finally(() => {
            ended = true;
          }),
        ).resolves.toBe(true);
        await requests;
        const row = await sessions.get(sessionId, { cache: false });
        expect(row?.status).toBe(SessionStatus.REVOKED);
        expect(await service.loadSessionContextByToken(token)).toBeNull();
      }
      // The race ran on this suite's own table.
      const { rows } = await isolated.baseDb.query(
        `SELECT count(*) AS total FROM ${schema}.sessions`,
      );
      expect(Number(rows[0].total)).toBe(31);
    } finally {
      await isolated.baseDb.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await isolated.cleanup();
    }
  });
});
