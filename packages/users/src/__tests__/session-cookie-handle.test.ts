import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDatabase } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import '../models/index.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { createSessionCookie } from '../sveltekit/index.js';

describe('session cookies over a live database handle', () => {
  const dbPath = join(tmpdir(), `smrt-session-handle-${randomUUID()}.db`);

  afterEach(() => {
    if (existsSync(dbPath)) rmSync(dbPath, { force: true });
  });

  it('accepts a handle that does not serialize', async () => {
    const options = { db: { type: 'sqlite' as const, url: dbPath } };
    const users = await UserCollection.create(options);
    const user = await users.create({ email: 'handle@example.com' });
    await user.save();
    const sessions = await SessionCollection.create(options);
    const db = await getDatabase(options.db);
    // Handles can hold cycles.
    (db as unknown as Record<string, unknown>).self = db;
    const event = {
      cookies: { get: () => undefined, set: () => {}, delete: () => {} },
      locals: {},
      url: new URL('https://example.com/'),
      request: new Request('https://example.com/'),
    };
    const mint = () =>
      createSessionCookie(event, user.id as string, undefined, { db });

    const first = await mint();
    const second = await mint();

    expect(first).not.toBe(second);
    expect(await sessions.findValidSession(second)).not.toBeNull();
    await db.close?.();
  });
});
