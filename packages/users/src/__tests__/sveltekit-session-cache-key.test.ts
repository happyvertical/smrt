/**
 * #6120: the SvelteKit session/terminal service caches must key a live
 * `DatabaseInterface` by identity. A connected PostgreSQL pool holds Node
 * timers whose pointers are circular, so serializing the handle threw
 * `Converting circular structure to JSON` and every hosted OIDC sign-in
 * failed after provisioning, before a session row was written.
 */

import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDatabase } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import { SessionCollection } from '../collections/SessionCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { dbCacheKey } from '../sveltekit/db-cache-key.js';
import { createSessionCookie } from '../sveltekit/index.js';

describe('dbCacheKey (#6120)', () => {
  it('keys live handles by identity, even when they are circular', () => {
    const a: Record<string, unknown> = { query: async () => ({ rows: [] }) };
    a.self = a;
    const b = { query: async () => ({ rows: [] }) };

    expect(() => dbCacheKey(a)).not.toThrow();
    expect(dbCacheKey(a)).toBe(dbCacheKey(a));
    // Two distinct handles never share a cache entry, even when they would
    // serialize identically.
    expect(dbCacheKey(b)).not.toBe(dbCacheKey(a));
    expect(dbCacheKey({ query: async () => ({ rows: [] }) })).not.toBe(
      dbCacheKey(b),
    );
  });

  it('keeps value keys for config objects and strings', () => {
    expect(dbCacheKey({ type: 'sqlite', url: '/tmp/x.db' })).toBe(
      dbCacheKey({ type: 'sqlite', url: '/tmp/x.db' }),
    );
    expect(dbCacheKey({ type: 'sqlite', url: '/tmp/x.db' })).not.toBe(
      dbCacheKey({ type: 'sqlite', url: '/tmp/y.db' }),
    );
    expect(dbCacheKey('sqlite:/tmp/x.db')).toBe(dbCacheKey('sqlite:/tmp/x.db'));
  });
});

describe('createSessionCookie with a live circular db handle (#6120)', () => {
  const paths: string[] = [];
  afterEach(() => {
    for (const p of paths.splice(0)) rmSync(p, { force: true });
  });

  it('mints the session instead of throwing on the cache key', async () => {
    const url = join(tmpdir(), `smrt-session-cache-key-${randomUUID()}.db`);
    paths.push(url);
    const config = { db: { type: 'sqlite' as const, url } };
    const users = await UserCollection.create(config);
    const user = await users.create({ email: `${randomUUID()}@example.com` });
    await user.save();

    const db = (await getDatabase({ type: 'sqlite', url })) as unknown as {
      query: unknown;
    } & Record<string, unknown>;
    // What a connected pg pool looks like to JSON.stringify.
    const timer: Record<string, unknown> = {};
    timer.next = { prev: timer };
    db.idleTimer = timer;
    expect(() => JSON.stringify(db)).toThrow(/circular/i);

    const set: Array<{ name: string; value: string }> = [];
    const event = {
      cookies: {
        get: () => undefined,
        delete: () => undefined,
        set: (name: string, value: string) => set.push({ name, value }),
      },
      locals: {} as Record<string, unknown>,
      url: new URL('https://app.example.com/auth/x/callback'),
      request: { headers: new Headers() },
    };

    const sessionId = await createSessionCookie(
      event as never,
      user.id as string,
      undefined,
      { db: db as never, authMethod: 'oidc' },
    );

    const sessions = await SessionCollection.create(config);
    expect(set.map((cookie) => cookie.name)).toEqual(['sid']);
    expect(set[0].value).not.toBe(sessionId);
    expect(await sessions.findIdByToken(set[0].value)).toBe(sessionId);
    const found = await sessions.findValidSession(sessionId);
    expect(found?.userId).toBe(user.id);
  });
});
