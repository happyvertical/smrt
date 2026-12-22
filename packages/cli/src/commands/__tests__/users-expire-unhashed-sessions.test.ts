import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearCache, setConfig } from '@happyvertical/smrt-config';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  SessionCollection,
  UserCollection,
  UsersCliAuthRequestCollection,
} from '@happyvertical/smrt-users';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requireCommandHandler } from '../../__tests__/command-handler.js';
import { usersExpireUnhashedSessionsCommand } from '../users-expire-unhashed-sessions.js';
import { utilityCommands } from '../utilities.js';

describe('users:expire-unhashed-sessions command', () => {
  let dbUrl: string;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  const text = (spy: ReturnType<typeof vi.spyOn>) =>
    spy.mock.calls.map((call: unknown[]) => call.join(' ')).join('\n');
  const run = () =>
    requireCommandHandler(usersExpireUnhashedSessionsCommand)([], {});

  beforeEach(() => {
    process.exitCode = undefined;
    dbUrl = join(
      tmpdir(),
      `smrt-expire-sessions-${Date.now()}-${Math.random().toString(36).slice(2)}.db`,
    );
    clearCache();
    setConfig({
      packages: { cli: { database: { type: 'sqlite', url: dbUrl } } },
    } as never);
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearCache();
    process.exitCode = undefined;
    rmSync(dbUrl, { force: true });
  });

  it('is registered', () => {
    expect(utilityCommands['users:expire-unhashed-sessions']).toBe(
      usersExpireUnhashedSessionsCommand,
    );
  });

  it('ends sessions without a stored token hash, once', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: dbUrl });
    try {
      await UsersCliAuthRequestCollection.create({ db });
      const users = await UserCollection.create({ db });
      const user = await users.create({ email: 'person@example.test' });
      const sessions = await SessionCollection.create({ db });
      const userId = user.id as string;
      const { session: kept } = await sessions.createSession({ userId });
      const { session: old } = await sessions.createSession({ userId });
      await db.query(
        'UPDATE sessions SET token_hash = NULL WHERE id = ?',
        old.id,
      );

      await run();
      expect(text(errorSpy)).toBe('');
      expect(process.exitCode).toBeUndefined();
      expect(text(logSpy)).toContain('Ended 1 session(s)');
      expect((await sessions.get(old.id as string))?.status).toBe('expired');
      expect((await sessions.get(kept.id as string))?.status).toBe('active');

      logSpy.mockClear();
      await run();
      expect(text(logSpy)).toContain('nothing to do');
    } finally {
      await db.close?.();
    }
  });

  it('exits non-zero without a configured database', async () => {
    clearCache();
    setConfig({
      packages: { cli: { database: { type: 'sqlite', url: ':memory:' } } },
    } as never);
    await run();
    expect(process.exitCode).toBe(1);
    expect(text(errorSpy)).toContain('Database configuration required');
  });
});
