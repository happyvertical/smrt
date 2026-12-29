import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DATA_ROOT_SWAP_JOURNAL,
  dataRootSiblingPath,
  defaultLocalVaultKeyDirectory,
  initializeLocalApplicationRuntime,
  prepareApplicationStateRoot,
  RESTORE_REQUEST_FILENAME,
  resolveLocalRuntimePaths,
} from '@happyvertical/smrt-app-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { selectDesktopProfile } from './index.js';

const filesystem = vi.hoisted(() => ({
  failPublish: false,
  unreadableDirectory: undefined as string | undefined,
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs,
    readdir: (...args: Parameters<typeof fs.readdir>) => {
      if (String(args[0]) === filesystem.unreadableDirectory) {
        return Promise.reject(new Error('permission denied'));
      }
      return Reflect.apply(fs.readdir, fs, args);
    },
    link: (...args: Parameters<typeof fs.link>) => {
      if (
        filesystem.failPublish &&
        String(args[1]).endsWith('-profile-v1.json')
      ) {
        return Promise.reject(new Error('interrupted before publication'));
      }
      return fs.link(...args);
    },
  };
});

let scratch: string;
let sourceRoot: string;
let product: string;
let legacyDataDirectory: string;
let newDataDirectory: string;
// Each runtime initialization runs the PowerShell ACL inspector on Windows,
// which takes several seconds on a hosted runner.
if (process.platform === 'win32') vi.setConfig({ testTimeout: 180_000 });

const appId = 'profile-fixture';
const newDirectoryName = 'cookbook-runtime';
const refusal = /data profile could not be safely selected/;
const directoryLink = process.platform === 'win32' ? 'junction' : 'dir';

beforeEach(async () => {
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '0');
  scratch = await mkdtemp(
    join(await realpath(tmpdir()), 'smrt-desktop-profile-'),
  );
  sourceRoot = join(scratch, 'app');
  product = join(scratch, 'product');
  legacyDataDirectory = join(product, 'runtime');
  newDataDirectory = join(product, newDirectoryName);
  await mkdir(sourceRoot);
});

afterEach(async () => {
  filesystem.failPublish = false;
  filesystem.unreadableDirectory = undefined;
  vi.unstubAllEnvs();
  await rm(scratch, { force: true, recursive: true });
});

const choose = (
  override?: Partial<Parameters<typeof selectDesktopProfile>[0]>,
) =>
  selectDesktopProfile({
    appId,
    legacyDataDirectory,
    newDirectoryName,
    sourceRoot,
    ...override,
  });

async function initialize(
  directory: string,
  fixtureRow?: string,
  fixtureAppId = appId,
) {
  const { runtime } = await initializeLocalApplicationRuntime({
    appId: fixtureAppId,
    sourceRoot,
    dataDirectory: directory,
    // Runtime custody evidence and a synthetic host-specific row, if needed.
    async prepareDatabase(db) {
      if (!fixtureRow) return;
      await db.query('CREATE TABLE fixture (value TEXT NOT NULL)');
      await db.query('INSERT INTO fixture (value) VALUES (?)', fixtureRow);
    },
  });
  await runtime.db.close?.();
}

describe('desktop profile selection', () => {
  it('converges on one complete choice under concurrent first launch and resumes before host startup', async () => {
    const settings = Array.from({ length: 8 }, () => choose());
    const expected = { profile: 'new', dataDirectory: newDataDirectory };
    expect(await Promise.all(settings)).toEqual(settings.map(() => expected));
    expect(await readdir(product)).toEqual(['.runtime-profile-v1.json']);
    expect(await choose()).toEqual(expected);
    await initialize(newDataDirectory);
    expect(await choose()).toEqual(expected);
  });

  it.each([
    undefined,
    'synthetic legacy row',
  ])('retains a real initialized legacy database, including an unclaimed profile (%s)', async (fixtureRow) => {
    await initialize(legacyDataDirectory, fixtureRow);
    const database = join(legacyDataDirectory, 'application.sqlite');
    const bytes = await readFile(database);
    const expected = { profile: 'legacy', dataDirectory: legacyDataDirectory };
    expect(await choose()).toEqual(expected);
    expect(await choose()).toEqual(expected);
    expect(await readFile(database)).toEqual(bytes);
    expect(await readdir(product)).not.toContain(newDirectoryName);
  });

  it('allows replay after a publication interruption without creating either host root', async () => {
    filesystem.failPublish = true;
    await expect(choose()).rejects.toThrow(refusal);
    expect(await readdir(product)).toEqual([]);
    filesystem.failPublish = false;
    await expect(choose()).resolves.toMatchObject({ profile: 'new' });
  });

  it('preserves new data if a downgraded executable opens its fixed legacy path', async () => {
    expect(await choose()).toEqual({
      profile: 'new',
      dataDirectory: newDataDirectory,
    });
    await initialize(newDataDirectory, 'synthetic cookbook row');
    const database = join(newDataDirectory, 'application.sqlite');
    const bytes = await readFile(database);
    // The old sidecar always opens the manifest path, regardless of the choice.
    await initialize(legacyDataDirectory, 'simulated downgrade wrote here');
    expect(await readFile(database)).toEqual(bytes);
    await expect(choose()).rejects.toThrow(refusal);
  });

  it('rejects marker identity drift and directory names that alias or escape', async () => {
    await choose();
    await expect(choose({ appId: 'another-app' })).rejects.toThrow(refusal);
    await expect(choose({ newDirectoryName: 'RUNTIME' })).rejects.toThrow(
      refusal,
    );
    await expect(choose({ newDirectoryName: '../other' })).rejects.toThrow(
      refusal,
    );
  });

  it('rejects a valid legacy database that belongs to another product', async () => {
    await initialize(legacyDataDirectory, 'other owner', 'different-product');
    await expect(choose()).rejects.toThrow(refusal);
    expect(await readdir(product)).not.toContain('.runtime-profile-v1.json');
  });

  it('does not treat unreadable legacy storage as empty', async () => {
    await mkdir(legacyDataDirectory, { recursive: true });
    filesystem.unreadableDirectory = legacyDataDirectory;
    await expect(choose()).rejects.toThrow(refusal);
    expect(await readdir(product)).toEqual(['runtime']);
  });

  it('rejects a damaged legacy root and does not write a choice', async () => {
    await mkdir(legacyDataDirectory, { recursive: true });
    await writeFile(
      join(legacyDataDirectory, 'application.sqlite-wal'),
      'orphaned artifact',
    );
    await expect(choose()).rejects.toThrow(refusal);
    expect(await readdir(product)).toEqual(['runtime']);
  });

  it('does not infer a fresh profile from a missing database when vault files survive', async () => {
    const vault = defaultLocalVaultKeyDirectory(legacyDataDirectory);
    await mkdir(vault, { recursive: true });
    await writeFile(join(vault, 'synthetic-vault-item'), '');
    await expect(choose()).rejects.toThrow(refusal);
    expect(await readdir(product)).toEqual(['.smrt-keys-runtime']);
  });

  it('does not trust an initialized alternate root without a choice', async () => {
    await initialize(newDataDirectory);
    await expect(choose()).rejects.toThrow(refusal);
    expect(await readdir(product)).not.toContain('.runtime-profile-v1.json');
  });

  it('refuses a linked storage directory', async () => {
    await mkdir(product);
    await symlink(sourceRoot, legacyDataDirectory, directoryLink);
    await expect(choose()).rejects.toThrow(refusal);
  });

  it('does not create a profile through a linked ancestor', async () => {
    await symlink(sourceRoot, product, directoryLink);
    await expect(
      selectDesktopProfile({
        appId,
        legacyDataDirectory: join(product, 'nested', 'runtime'),
        sourceRoot,
      }),
    ).rejects.toThrow(refusal);
    expect(await readdir(sourceRoot)).toEqual([]);
  });

  it('rejects an incomplete choice instead of silently selecting a host', async () => {
    await mkdir(product);
    await writeFile(join(product, '.runtime-profile-v1.json'), '{"version":', {
      mode: 0o600,
    });
    await expect(choose()).rejects.toThrow(refusal);
  });

  describe('reason codes', () => {
    const reason = async (promise: Promise<unknown>) => {
      const error = await promise.then(
        () => undefined,
        (caught: unknown) => caught as Error & { code?: string },
      );
      expect(error?.message).toMatch(refusal);
      // A code never carries a path or a host message.
      expect(error?.message).not.toContain(scratch);
      expect(error?.message).toMatch(/\([a-z0-9-]+\)$/i);
      return error?.code;
    };

    it('names invalid options and names', async () => {
      expect(await reason(choose({ appId: 'Bad App' }))).toBe(
        'invalid-options',
      );
      expect(await reason(choose({ newDirectoryName: 'RUNTIME' }))).toBe(
        'invalid-names',
      );
    });

    it('names marker drift, damage and conflicting roots', async () => {
      await mkdir(product);
      await writeFile(join(product, '.runtime-profile-v1.json'), '{"v', {
        mode: 0o600,
      });
      expect(await reason(choose())).toBe('marker-mismatch');
      await rm(join(product, '.runtime-profile-v1.json'));
      await initialize(newDataDirectory);
      expect(await reason(choose())).toBe('selection-conflict');
    });

    it('names a legacy root that belongs to another product', async () => {
      await initialize(legacyDataDirectory, 'other owner', 'different-product');
      expect(await reason(choose())).toMatch(
        /^custody-(invalid-configuration|not-recoverable)$/,
      );
    });

    it('names orphaned key material and a conflicting downgrade', async () => {
      const vault = defaultLocalVaultKeyDirectory(legacyDataDirectory);
      await mkdir(vault, { recursive: true });
      await writeFile(join(vault, 'synthetic-vault-item'), '');
      expect(await reason(choose())).toBe('orphaned-key-material');
    });

    it('keeps only a fixed-shape errno for unexpected failures', async () => {
      filesystem.failPublish = true;
      expect(await reason(choose())).toBe('unexpected-publish');
    });

    it('names a linked parent', async () => {
      await symlink(sourceRoot, product, directoryLink);
      expect(
        await reason(
          selectDesktopProfile({
            appId,
            legacyDataDirectory: join(product, 'runtime'),
            sourceRoot,
          }),
        ),
      ).toBe('parent-not-directory');
    });
  });

  describe.runIf(process.platform === 'win32')('Windows hosts', () => {
    // A process started from an extended-length cwd reports `\\?\C:\...`.
    const extended = () => `\\\\?\\${sourceRoot}`;

    it('selects a new profile for an extended-length sourceRoot', async () => {
      expect(await choose({ sourceRoot: extended() })).toEqual({
        profile: 'new',
        dataDirectory: newDataDirectory,
      });
    });

    it('retains a populated legacy root for an extended-length sourceRoot', async () => {
      await initialize(legacyDataDirectory, 'synthetic legacy row');
      expect(await choose({ sourceRoot: extended() })).toEqual({
        profile: 'legacy',
        dataDirectory: legacyDataDirectory,
      });
    });

    it('accepts the unresolved temp path of the host (8.3 short names)', async () => {
      // Hosted runners report a short-name user directory here (RUNNER~1).
      const raw = await mkdtemp(join(tmpdir(), 'smrt-desktop-short-'));
      try {
        await mkdir(join(raw, 'app'));
        const legacy = join(raw, 'product', 'runtime');
        expect(
          await selectDesktopProfile({
            appId,
            legacyDataDirectory: legacy,
            newDirectoryName,
            sourceRoot: join(raw, 'app'),
          }),
        ).toEqual({
          profile: 'new',
          dataDirectory: join(raw, 'product', newDirectoryName),
        });
      } finally {
        await rm(raw, { force: true, recursive: true });
      }
    });

    it('refuses a junction named like a short alias', async () => {
      // `ABC~1` is alias-shaped but is a junction to another directory at the
      // same depth, which stat identity cannot distinguish from an alias. The
      // parent below it exists, so only the ancestor walk can refuse it.
      const raw = await mkdtemp(join(tmpdir(), 'smrt-desktop-junction-'));
      try {
        await mkdir(join(raw, 'elsewhere', 'product'), { recursive: true });
        await symlink(join(raw, 'elsewhere'), join(raw, 'ABC~1'), 'junction');
        await expect(
          selectDesktopProfile({
            appId,
            legacyDataDirectory: join(raw, 'ABC~1', 'product', 'runtime'),
            newDirectoryName,
            sourceRoot: raw,
          }),
        ).rejects.toMatchObject({ code: 'parent-not-canonical' });
      } finally {
        await rm(raw, { force: true, recursive: true });
      }
    });

    it('retains a legacy root the shell pre-populated before the sidecar starts', async () => {
      await mkdir(legacyDataDirectory, { recursive: true });
      await initialize(legacyDataDirectory);
      await mkdir(join(legacyDataDirectory, 'assets'), { recursive: true });
      expect(await choose()).toMatchObject({ profile: 'legacy' });
    });
  });
});

// The whole path, with a real restore and real cut-offs, is in smrt-cli's
// `restore-start.test.ts`. This is what the selector lets through.
describe('a data root in the middle of its own restore', () => {
  const location = () => ({
    appId,
    sourceRoot,
    dataDirectory: newDataDirectory,
  });
  const live = () => resolveLocalRuntimePaths(location()).root;
  const reason = () =>
    choose().then(
      () => 'accepted',
      (error: { code: string }) => error.code,
    );
  let stateRoot: string;
  let previous: string;

  /** This location's own data, chosen and used. */
  beforeEach(async () => {
    await choose();
    await initialize(newDataDirectory);
    stateRoot = prepareApplicationStateRoot(location());
    previous = dataRootSiblingPath(live(), 'previous');
  });

  const record = (name: string, value: unknown, mode = 0o600) =>
    writeFile(
      join(stateRoot, name),
      typeof value === 'string' ? value : JSON.stringify(value),
      { mode },
    );
  const journal = (dataRoot: string, phase = 'prepared') => ({
    schemaVersion: 1,
    phase,
    live: dataRoot,
    candidate: dataRootSiblingPath(dataRoot, 'restore'),
    previous,
    keepPrevious: true,
  });
  const request = (dataRoot: string, change = {}) => ({
    v: 1,
    dataRoot,
    attempts: 1,
    installed: { previous, installationId: 'a', replacedId: 'b' },
    ...change,
  });

  /** Another installation's folder in this place; its access lists move along. */
  async function replaced() {
    const elsewhere = join(scratch, 'elsewhere', newDirectoryName);
    await mkdir(join(scratch, 'elsewhere'));
    await initialize(elsewhere);
    await rename(newDataDirectory, previous);
    await rename(elsewhere, newDataDirectory);
  }

  it('starts the host between the renames only with a journal and the old root', async () => {
    await rename(newDataDirectory, previous);
    expect(await reason()).toBe('orphaned-key-material');
    // A request alone does not explain a missing root.
    await record(RESTORE_REQUEST_FILENAME, request(live()));
    expect(await reason()).toBe('orphaned-key-material');
    await record(DATA_ROOT_SWAP_JOURNAL, '{');
    expect(await reason()).toBe('orphaned-key-material');
    await record(DATA_ROOT_SWAP_JOURNAL, journal(join(product, 'other')));
    expect(await reason()).toBe('orphaned-key-material');
    await record(DATA_ROOT_SWAP_JOURNAL, journal(live()));
    expect(await choose()).toEqual({
      profile: 'new',
      dataDirectory: newDataDirectory,
    });
    await rm(previous, { recursive: true });
    expect(await reason()).toBe('orphaned-key-material');
  });

  it('starts the host on replaced data only with a record that names it', async () => {
    await replaced();
    expect(await reason()).toBe('custody-not-recoverable');
    for (const value of [
      '{',
      'null',
      '[]',
      request(join(product, 'other')),
      // Prepared, but nothing was put in place yet.
      request(live(), { attempts: 0 }),
      request(live(), { installed: undefined }),
      request(live(), { installed: { previous: join(scratch, 'elsewhere') } }),
      request(live(), { v: 2 }),
    ]) {
      await record(RESTORE_REQUEST_FILENAME, value);
      expect(await reason(), JSON.stringify(value)).toBe(
        'custody-not-recoverable',
      );
    }
    await record(RESTORE_REQUEST_FILENAME, request(live()));
    expect(await reason()).toBe('accepted');
    await rm(join(stateRoot, RESTORE_REQUEST_FILENAME));

    await record(DATA_ROOT_SWAP_JOURNAL, journal(join(product, 'other')));
    expect(await reason()).toBe('custody-not-recoverable');
    await record(DATA_ROOT_SWAP_JOURNAL, journal(live(), 'swapped'));
    expect(await reason()).toBe('accepted');
  });

  it.skipIf(process.platform === 'win32')(
    'does not go by a record others can write',
    async () => {
      await replaced();
      await record(RESTORE_REQUEST_FILENAME, request(live()), 0o644);
      expect(await reason()).toBe('custody-not-recoverable');
    },
  );
});
