import { mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { getDatabase } from '@happyvertical/sql';
import { expect, it, vi } from 'vitest';
import { hostOwner } from '../../test/engine-principal.ts';
import {
  AppHost,
  exportUserApp,
  importUserApp,
  MemoryVersionStore,
  verifyUserApp,
} from '../index.ts';
import { onPglite } from '../pglite-env.ts';
import { makeRehearsalDir } from '../publish.ts';
import { workerEnv } from '../worker-handle.ts';
import { copyDatabaseTo, sqliteOptions } from './sqlite.ts';

const { verify, builtin, prepareDirectory } = vi.hoisted(() => ({
  verify: vi.fn(),
  builtin: { active: false },
  prepareDirectory: vi.fn(),
}));
vi.mock('./sqlite-storage.ts', async (original) => {
  const actual = await original<typeof import('./sqlite-storage.ts')>();
  return {
    ...actual,
    useWindowsBuiltinSqlite: (
      platform = process.platform,
      arch = process.arch,
    ) => builtin.active || actual.useWindowsBuiltinSqlite(platform, arch),
    prepareSqliteDirectory: (
      path: string,
      options?: Parameters<typeof actual.prepareSqliteDirectory>[1],
    ) => {
      prepareDirectory(path, options);
      actual.prepareSqliteDirectory(path, { ...options, windows: false });
    },
  };
});
vi.mock(
  '@happyvertical/smrt-app-runtime/windows-storage',
  async (original) => ({
    ...(await original<
      typeof import('@happyvertical/smrt-app-runtime/windows-storage')
    >()),
    // Use the host's actual SDK filesystem checks with the Windows branch's
    // options. NTFS ACL and file identity are covered by App Runtime.
    windowsSqliteOptions: (path: string) => ({
      driver: 'node:sqlite',
      custody: 'trusted-parent',
      root: dirname(path),
      windowsCustody: { verify },
    }),
  }),
);

it('opens app.db with the default driver on desktop platforms', () => {
  for (const [platform, arch] of [
    ['darwin', 'arm64'],
    ['linux', 'arm64'],
    ['win32', 'x64'],
  ])
    expect(sqliteOptions('/data/app', platform, {}, arch)).toEqual({
      type: 'sqlite',
      url: join('/data/app', 'app.db'),
    });
});

it('opens app.db inside the private directory on Android', () => {
  // The worker opens it, from the reduced environment it is given.
  const env = workerEnv({ SMRT_APP_PRIVATE_ROOT: '/data/user/0/app' });
  expect(sqliteOptions('/data/user/0/app/smrt/x', 'android', env)).toEqual({
    type: 'sqlite',
    url: join('/data/user/0/app/smrt/x', 'app.db'),
    secureFile: {
      driver: 'node:sqlite',
      custody: 'trusted-parent',
      root: '/data/user/0/app/smrt/x',
      appPrivateRoot: '/data/user/0/app',
    },
  });
});

it('selects the SDK built-in SQLite driver with runtime custody on Windows ARM64', () => {
  expect(sqliteOptions('/data/app', 'win32', {}, 'arm64')).toEqual({
    type: 'sqlite',
    url: join('/data/app', 'app.db'),
    secureFile: {
      driver: 'node:sqlite',
      custody: 'trusted-parent',
      root: join('/data/app'),
      windowsCustody: { verify },
    },
  });
});

// The PostgreSQL harness loads publish.ts before the Windows custody mock.
it.skipIf(onPglite)(
  'prepares storage custody for snapshots made by a Windows SQLite rehearsal worker',
  () => {
    const root = mkdtempSync(
      join(realpathSync(homedir()), 'app-sqlite-rehearsal-'),
    );
    try {
      const snapshots = join(makeRehearsalDir(root, true), 'snapshots');
      expect(prepareDirectory).toHaveBeenCalledWith(snapshots, {
        windows: true,
      });
      expect(statSync(snapshots).isDirectory()).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform === 'win32')(
  'reopens an existing LibSQL app.db, rolls back a rejected write, and copies committed records',
  async () => {
    // The built-in driver requires trusted ancestry; the OS temp path can
    // be publicly writable. realpath also removes any aliases.
    const dir = mkdtempSync(join(realpathSync(homedir()), 'app-sqlite-'));
    try {
      const before = await getDatabase(sqliteOptions(dir, 'linux'));
      try {
        await before.query(
          'CREATE TABLE chores (id INTEGER PRIMARY KEY, name TEXT, priority INTEGER)',
        );
        await before.query('INSERT INTO chores VALUES (?, ?, ?)', [
          1,
          'Existing record',
          Number.MAX_SAFE_INTEGER,
        ]);
      } finally {
        await before.close?.();
      }

      const openBuiltin = () =>
        getDatabase(sqliteOptions(dir, 'win32', {}, 'arm64'));
      const db = await openBuiltin();
      try {
        const transaction = db.transaction?.bind(db);
        if (!transaction) throw new Error('SQLite transactions unavailable');
        await expect(
          transaction(async (tx) => {
            await tx.query('INSERT INTO chores VALUES (?, ?, ?)', [
              2,
              'Rolled back',
              1,
            ]);
            throw new Error('rollback');
          }),
        ).rejects.toThrow('rollback');
        await transaction(async (tx) => {
          await tx.query('INSERT INTO chores VALUES (?, ?, ?)', [
            3,
            'Committed',
            2,
          ]);
        });
        await copyDatabaseTo(db, join(dir, 'snapshot.db'));
      } finally {
        await db.close?.();
      }

      const expected = [
        { id: 1, name: 'Existing record', priority: Number.MAX_SAFE_INTEGER },
        { id: 3, name: 'Committed', priority: 2 },
      ];
      for (const open of [
        openBuiltin,
        () => getDatabase(sqliteOptions(dir, 'linux')),
        () => getDatabase({ type: 'sqlite', url: join(dir, 'snapshot.db') }),
      ]) {
        const reopened = await open();
        try {
          expect(
            (await reopened.query('SELECT * FROM chores ORDER BY id')).rows,
          ).toEqual(expected);
        } finally {
          await reopened.close?.();
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform === 'win32' || onPglite)(
  'verifies a portable restore through the same built-in app.db opener',
  async () => {
    const root = mkdtempSync(
      join(realpathSync(homedir()), 'app-sqlite-portable-'),
    );
    const source = join(root, 'source');
    const target = join(root, 'restored');
    const store = new MemoryVersionStore();
    try {
      const host = await AppHost.open(source, { store });
      try {
        await host.execute(
          hostOwner(host),
          {
            type: 'defineModel',
            name: 'Chore',
            fields: { title: { type: 'text' } },
          },
          { author: 'test' },
        );
        await host.create(hostOwner(host), 'Chore', {
          title: 'Survives restore',
        });
      } finally {
        await host.close();
      }

      // The POSIX worker boots the app normally. Exercise built-in SDK
      // acquisition in the caller where export, restore and verification
      // actually read/write app.db, with the native worker covered by smoke.
      builtin.active = true;
      const bundle = await exportUserApp({
        dataDir: source,
        versions: await store.list(),
      });
      expect((await importUserApp({ dataDir: target, bundle })).status).toBe(
        'imported',
      );
      expect((await verifyUserApp({ dataDir: target, bundle })).ok).toBe(true);
      const reopened = await exportUserApp({
        dataDir: target,
        versions: await store.list(),
      });
      expect(reopened.digest).toBe(bundle.digest);
      expect(
        reopened.tables.find(({ name }) => name.includes('chore'))?.rows,
      ).toEqual([expect.objectContaining({ title: 'Survives restore' })]);
    } finally {
      builtin.active = false;
      rmSync(root, { recursive: true, force: true });
    }
  },
);
