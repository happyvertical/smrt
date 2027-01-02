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
  ])('ends it every time, and no request in flight brings it back (%s)', async (columnType) => {
    const isolated = await createIsolatedTestDbFromManifest({
      includeObjects: enrollmentTestObjects,
    });
    const options = { db: isolated.config };
    const userId = randomUUID();
    try {
      const users = await UserCollection.create(options);
      await users.create({ id: userId, email: `${userId}@example.com` });
      const service = await SessionService.create(options);
      const sessions = await SessionCollection.create(options);
      await isolated.baseDb.query(
        `ALTER TABLE sessions ALTER COLUMN updated_at TYPE ${columnType}`,
      );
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
    } finally {
      await isolated.baseDb.query(
        'DELETE FROM sessions WHERE user_id = ?',
        userId,
      );
      await isolated.baseDb.query('DELETE FROM users WHERE id = ?', userId);
      await isolated.cleanup();
    }
  });
});
