/**
 * #3480: ending a session cannot lose to the session's own activity, and a
 * request that loaded it earlier cannot bring it back.
 * Runs on SQLite, and on PostgreSQL through `pnpm test:pglite`.
 */

import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  CACHE_INVALIDATION_CHANNEL,
  getTestDatabase,
  resetCollectionCache,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionCollection } from '../collections/SessionCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { SessionService } from '../services/SessionService.js';
import { SessionStatus } from '../types/index.js';

const PGLITE = Boolean(process.env.SMRT_TEST_PGLITE);

describe('ending a session (#3480)', () => {
  let db: DatabaseInterface;
  let sessions: SessionCollection;
  let service: SessionService;
  let userId: string;

  beforeEach(async () => {
    db = await getTestDatabase(PGLITE ? { type: 'pglite' } : {});
    sessions = await SessionCollection.create({ db });
    service = await SessionService.create({ db });
    const user = await (await UserCollection.create({ db })).create({
      email: 'revoke@example.com',
    });
    await user.save();
    userId = user.id as string;
  });

  afterEach(async () => {
    vi.useRealTimers();
    resetCollectionCache();
    vi.restoreAllMocks();
    await db.close?.();
  });

  const mint = async () => (await service.createSession(userId)).sessionId;
  const load = async (id: string) => {
    const session = await sessions.get(id, { cache: false });
    if (!session) throw new Error('Expected session');
    return session;
  };

  it('ends a session while its requests keep recording activity', async () => {
    for (let round = 0; round < 10; round += 1) {
      const id = await mint();
      let ended = false;
      const activity = Promise.all(
        Array.from({ length: 8 }, async () => {
          while (!ended) {
            await sessions.touch(id);
            await nextTurn();
          }
        }),
      );
      await nextTurn();
      await expect(
        service.destroySession(id).finally(() => {
          ended = true;
        }),
      ).resolves.toBe(true);
      await activity;
      expect((await load(id)).status).toBe(SessionStatus.REVOKED);
      expect(await sessions.findValidSession(id)).toBeNull();
    }
  });

  it('is not undone by a copy loaded in the same millisecond', async () => {
    const id = await mint();
    const stale = await load(id);
    // The clock stands on the stored revision: a plain `updated_at = now`
    // would leave the stale copy's revision guard matching.
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date(stale.updated_at as Date | string),
    });
    expect(await sessions.revokeSession(id)).toBe(true);
    await expect(stale.recordActivity()).resolves.toBe(false);
    expect((await load(id)).status).toBe(SessionStatus.REVOKED);
  });

  it('moves the revision forward when the stored one is ahead of the clock', async () => {
    const id = await mint();
    const stale = await load(id);
    const stored = new Date(stale.updated_at as Date | string).getTime();
    vi.useFakeTimers({ toFake: ['Date'], now: stored - 60_000 });
    expect(await sessions.revokeSession(id)).toBe(true);
    const after = new Date((await load(id)).updated_at as Date | string);
    expect(after.getTime()).toBeGreaterThan(stored);
    await expect(stale.recordActivity()).resolves.toBe(false);
  });

  it('answers as before for a session that is gone, ended or expired', async () => {
    const id = await mint();
    expect(await sessions.revokeSession(crypto.randomUUID())).toBe(false);
    expect(await sessions.revokeSession(id)).toBe(true);
    const revision = (await load(id)).updated_at;
    expect(await sessions.revokeSession(id)).toBe(true);
    expect((await load(id)).updated_at).toEqual(revision);

    const expired = await load(await mint());
    expired.status = SessionStatus.EXPIRED;
    await expired.save();
    expect(await sessions.revokeSession(expired.id as string)).toBe(true);
    expect((await load(expired.id as string)).status).toBe(
      SessionStatus.EXPIRED,
    );
  });

  it('never reports a revocation the database did not apply', async () => {
    const id = await mint();
    const query = sessions.db.query.bind(sessions.db);
    // What row-level security does to an UPDATE it forbids: no error, no row.
    vi.spyOn(sessions.db, 'query').mockImplementation(
      async (sql: string, ...values: unknown[]) =>
        /^\s*UPDATE/iu.test(sql)
          ? { rows: [], rowCount: 0 }
          : query(sql, ...values),
    );
    await expect(sessions.revokeSession(id)).rejects.toThrow(/still active/u);
  });

  it('drops cached reads of the session', async () => {
    const id = await mint();
    const cached = () =>
      sessions.list({ where: { id }, cache: { ttl: 60_000 } });
    expect((await cached())[0]?.status).toBe(SessionStatus.ACTIVE);
    await sessions.revokeSession(id);
    expect((await cached())[0]?.status).toBe(SessionStatus.REVOKED);
  });

  it('tells peer processes that share cached reads', async () => {
    const notify = vi.fn(async () => 1);
    Object.assign(sessions.db, {
      notifications: { notify, listen: async function* () {} },
    });
    const id = await mint();
    await sessions.revokeSession(id);
    expect(notify).not.toHaveBeenCalled();

    const shared = await mint();
    await sessions.list({
      where: { id: shared },
      cache: { ttl: 60_000, crossProcess: true },
    });
    notify.mockClear();
    await sessions.revokeSession(shared);
    expect(notify).toHaveBeenCalledWith(
      CACHE_INVALIDATION_CHANNEL,
      expect.objectContaining({ table: 'sessions' }),
    );
  });

  it('a sweep tries every session before it reports a failure', async () => {
    const parent = await mint();
    const children: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const { sessionId } = await service.createSession(userId, undefined, {
        parentSessionId: parent,
        authMethod: 'pin',
      });
      children.push(sessionId);
    }
    const [failing] = await sessions
      .findActiveIdsByUser(userId)
      .then((ids) => ids.filter((id) => children.includes(id)));
    const failure = new Error('connection reset');
    const query = sessions.db.query.bind(sessions.db);
    vi.spyOn(sessions.db, 'query').mockImplementation(
      async (sql: string, ...values: unknown[]) => {
        if (/^\s*UPDATE/iu.test(sql) && values.includes(failing)) throw failure;
        return query(sql, ...values);
      },
    );
    await expect(sessions.revokeChildren(parent)).rejects.toBe(failure);
    await expect(
      sessions.revokeUserSessionsByAuthMethod(userId, 'pin'),
    ).rejects.toBe(failure);
    await expect(
      sessions.revokeUserSessions(userId, { exceptSessionId: parent }),
    ).rejects.toBe(failure);
    vi.restoreAllMocks();
    for (const id of children) {
      expect((await load(id)).status).toBe(
        id === failing ? SessionStatus.ACTIVE : SessionStatus.REVOKED,
      );
    }
    expect((await load(parent)).status).toBe(SessionStatus.ACTIVE);
  });
});
