import { cp, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeLocalApplicationRuntime } from '@happyvertical/smrt-app-runtime';
import { expect, it, vi } from 'vitest';
import { readDesktopConnection } from './index.js';

it('binds choices to verified tenant membership and refuses an unclaimed copy', async () => {
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '0');
  const root = await mkdtemp(join(await realpath(tmpdir()), 'host-shell-'));
  const sourceRoot = join(root, 'app');
  const dataDirectory = join(root, 'data');
  const appId = 'host-shell';
  await mkdir(sourceRoot);
  try {
    const { runtime } = await initializeLocalApplicationRuntime({
      appId,
      sourceRoot,
      dataDirectory,
    });
    try {
      const read = () =>
        readDesktopConnection({
          runtime,
          appId,
          sourceRoot,
          sessionToken: 'cookie',
          contract: 'v1',
        });
      // The packed smoke exercises a real owner. Vary the same session's
      // admission here without writing membership rows out of band.
      type Session = NonNullable<
        Awaited<ReturnType<typeof runtime.restoreSession>>
      >;
      const session = {
        user: { id: 'owner' } as Session['user'],
        sessionId: 'row',
        tenantId: 'one',
        tenantAuthorization: {
          membershipId: 'membership',
          inheritedFromTenantId: null,
        },
        expiresAt: new Date(Date.now() + 60_000),
        permissions: ['notes.read'],
      };
      const restore = vi
        .spyOn(runtime, 'restoreSession')
        .mockResolvedValue(session);
      const first = await read();
      expect(first?.connection).toMatchObject({
        target: 'local',
        tenant: 'one',
        principal: 'owner',
      });
      expect(first?.scope.server).toBe(first?.connection.installation);
      expect(first?.expiresAt).toBe(session.expiresAt.getTime());
      restore.mockResolvedValueOnce({ ...session, sessionId: 'renewal' });
      const renewed = await read();
      expect(renewed?.connection).toEqual(first?.connection);
      expect(renewed?.scope.authorization).not.toBe(first?.scope.authorization);
      restore.mockResolvedValueOnce({ ...session, tenantId: 'two' });
      expect((await read())?.connection.id).not.toBe(first?.connection.id);
      for (const denied of [
        null,
        { ...session, tenantId: null },
        { ...session, tenantAuthorization: null },
        { ...session, expiresAt: new Date(0) },
      ]) {
        restore.mockResolvedValueOnce(denied);
        expect(await read()).toBeUndefined();
      }

      const copy = join(root, 'copy');
      await cp(dataDirectory, copy, { recursive: true });
      restore.mockClear();
      const copied = Object.create(runtime, {
        paths: { value: { ...runtime.paths, root: copy } },
      });
      expect(
        await readDesktopConnection({
          runtime: copied,
          appId,
          sourceRoot,
          sessionToken: 'cookie',
          contract: 'v1',
        }),
      ).toBeUndefined();
      expect(restore).not.toHaveBeenCalled();
    } finally {
      await runtime.db.close?.();
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { force: true, recursive: true });
  }
}, 180_000);
