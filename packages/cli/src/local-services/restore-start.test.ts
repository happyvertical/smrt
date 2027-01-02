// A restore through the start of a desktop app: `selectDesktopProfile` first,
// as its server does before it loads the host, then the host's own order. The
// starts are cut off at every change they make to the disk, and the backups
// come from another person's computer: another home, user name, state root, key
// store, data folder and installation of the app. Runs on Windows too
// (`app-runtime-windows.yml`).
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  dataRootSiblingPath,
  initializeLocalApplicationRuntime,
  inspectInstallationCustody,
  prepareApplicationStateRoot,
  recordedVaultWriterStatus,
  resolveLocalRuntimePaths,
} from '@happyvertical/smrt-app-runtime';
import { selectDesktopProfile } from '@happyvertical/smrt-desktop/profile';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { abandonLocks, cutOff, type Step } from './__tests__/cut-off.js';
import type { vaultProduct } from './__tests__/vault-product.js';
import { type BackupService, createBackupService } from './backup.js';
import {
  assertUsableCandidate,
  type CandidateRules,
  readRestoreRequest,
  settlePendingRestore,
  writeRestoreRequest,
} from './backup-restore.js';
import { type BackupPlace, readBackupSettings } from './backup-store.js';
import type { VaultService } from './backup-vault.js';
import { copyTree } from './copy-tree.js';

const APP_ID = 'restore-app';
const TENANT = 'tenant-1';
const DIRECTORY = 'app-runtime';
const rules: CandidateRules = { verify: () => undefined };
const windows = platform() === 'win32';
// The runtime asks PowerShell about access lists, for seconds each time.
vi.setConfig({ testTimeout: windows ? 600_000 : 120_000 });

let root = '';
let services: BackupService[] = [];
const locks = new Set<string>();

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'restore-start-')));
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '0');
  vi.stubEnv('SMRT_APP_ID', undefined);
});

afterEach(async () => {
  for (const service of services) await service.close();
  services = [];
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
  for (const lock of locks) rmSync(lock, { recursive: true, force: true });
  locks.clear();
});

/** Somebody's computer. The app is installed in another place on each. */
interface Computer {
  home: string;
  app: string;
  product: string;
}

function computer(user: string, app: string): Computer {
  const home = join(root, user);
  const made = {
    home,
    app: join(root, app),
    product: join(home, 'AppData', 'product'),
  };
  mkdirSync(made.product, { recursive: true, mode: 0o700 });
  mkdirSync(made.app, { recursive: true });
  writeFileSync(
    join(made.app, 'package.json'),
    JSON.stringify({ name: APP_ID }),
  );
  return made;
}

/** The desktop app's server starts here, up to and with the open database. */
async function start(
  on: Computer,
  service?: VaultService,
  warn?: (line: string) => void,
): Promise<BackupPlace> {
  vi.stubEnv('HOME', on.home);
  vi.stubEnv('USERPROFILE', on.home);
  vi.stubEnv('LOCALAPPDATA', join(on.home, 'AppData'));
  vi.stubEnv('XDG_STATE_HOME', join(on.home, 'state'));
  const { dataDirectory } = await selectDesktopProfile({
    appId: APP_ID,
    legacyDataDirectory: join(on.product, 'runtime'),
    newDirectoryName: DIRECTORY,
    sourceRoot: on.app,
  });
  vi.stubEnv('SMRT_DATA_DIR', dataDirectory);
  const location = { appId: APP_ID, dataDirectory, sourceRoot: on.app };
  const place = {
    ...location,
    dataRoot: resolveLocalRuntimePaths(location).root,
    stateRoot: prepareApplicationStateRoot(location),
  };
  if (!windows)
    locks.add(
      join(
        realpathSync('/tmp'),
        `.smrt-${process.getuid?.()}`,
        createHash('sha256')
          .update(
            platform() === 'darwin'
              ? place.dataRoot.toLowerCase()
              : place.dataRoot,
          )
          .digest('hex')
          .slice(0, 32),
      ),
    );
  await settlePendingRestore(place, { rules, service, warn });
  await open(place);
  return place;
}

async function open(place: BackupPlace): Promise<void> {
  const { runtime } = await initializeLocalApplicationRuntime({
    ...place,
    bindHost: '127.0.0.1',
    createSchema: true,
  } as never);
  await runtime.db.close?.();
}

function serve(place: BackupPlace, vault?: VaultService): BackupService {
  const service = createBackupService({
    place,
    copy: (from, to) => copyTree(from, to, new Set()),
    rules,
    // In the run's output: why a backup did not run, where one fails.
    warn: (line) => console.warn(line),
    ...(vault
      ? {
          vault,
          granted: async () => true,
          writerStatus: async () => recordedVaultWriterStatus(place.stateRoot),
        }
      : {}),
  });
  services.push(service);
  return service;
}

const database = (place: BackupPlace) =>
  new DatabaseSync(join(place.dataRoot, 'application.sqlite'));

function write(place: BackupPlace, value: string): void {
  const db = database(place);
  db.exec('CREATE TABLE IF NOT EXISTS note (value TEXT)');
  db.exec('DELETE FROM note');
  db.prepare('INSERT INTO note VALUES (?)').run(value);
  db.close();
}

function note(place: BackupPlace): unknown {
  const db = database(place);
  try {
    return db.prepare('SELECT value FROM note').get()?.value;
  } finally {
    db.close();
  }
}

const custody = async ({ appId, dataDirectory, sourceRoot }: BackupPlace) =>
  (await inspectInstallationCustody({ appId, dataDirectory, sourceRoot }))
    .status;

async function backUp(service: BackupService) {
  await service.run(TENANT);
  return finished(service);
}

async function finished(service: BackupService) {
  await vi.waitFor(
    async () => expect((await service.state(TENANT)).running).toBe(false),
    { timeout: 60_000 },
  );
  return service.state(TENANT);
}

type Kind = 'folder' | 'vault';
type Product = Awaited<ReturnType<typeof vaultProduct>>;

interface Prepared {
  on: Computer;
  from: Computer;
  place: BackupPlace;
  folder: string;
  vault?: VaultService;
}

/**
 * Two people's computers: `from` made a backup of "new", and `on`, which holds
 * "old", has it prepared for its next start.
 */
async function prepared(kind: Kind, product?: Product): Promise<Prepared> {
  const from = computer('al', 'Program');
  const on = computer('María José de la Peña', 'Other place/App 2');
  // A drive both can reach, outside both homes.
  const folder = join(root, 'drive');
  mkdirSync(folder, { mode: 0o700 });
  const target =
    kind === 'folder'
      ? { target: 'folder' as const, folder }
      : { target: 'vault' as const };

  const origin = await start(from);
  write(origin, 'new');
  mkdirSync(join(origin.dataRoot, 'assets', 'deep'), {
    recursive: true,
    mode: 0o700,
  });
  writeFileSync(join(origin.dataRoot, 'assets', 'deep', 'a.bin'), 'asset');
  const first = serve(origin, await product?.device('dev-1'));
  await first.update(TENANT, target);
  const { code } = await first.createCode(TENANT);
  await first.confirmCode(TENANT, code);
  // That starts the first backup.
  expect((await finished(first)).problem).toBeNull();
  await first.close();

  const place = await start(on);
  write(place, 'old');
  const vault = await product?.device('dev-2');
  const second = serve(place, vault);
  await second.prepareRestore(TENANT, {
    source: kind,
    ...(kind === 'folder' ? { folder } : {}),
    code,
    originRetired: true,
  });
  await second.close();
  return { on, from, place, folder, vault };
}

/** Every file below `directory`, with its bytes. */
function files(directory: string): Array<[string, Buffer]> {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => {
      const path = join(parentPath, name);
      return [path, readFileSync(path)];
    });
}

const kinds: Kind[] = ['folder', 'vault'];

describe.each(kinds)('a restore from the %s', (kind) => {
  let product: Product | undefined;
  beforeEach(async () => {
    // Loaded here: the relay's sources must not stop the folder tests.
    product =
      kind === 'vault'
        ? await (await import('./__tests__/vault-product.js')).vaultProduct()
        : undefined;
  });
  afterEach(() => product?.relay.close());

  /** The start is cut off right after the step `dies` picks. */
  async function interrupted(
    { on, place, vault }: Prepared,
    dies: (step: Step, index: number) => boolean,
  ) {
    const { died, steps } = await cutOff(
      (step, index) => {
        const now = dies(step, index);
        if (now && product) product.net.down = true;
        return now;
      },
      () => start(on, vault),
    );
    if (product) product.net.down = false;
    if (died) abandonLocks(place.stateRoot);
    return { died, steps };
  }

  async function expectRestored({ on, vault }: Prepared): Promise<BackupPlace> {
    const place = await start(on, vault);
    expect(note(place)).toBe('new');
    expect(await custody(place)).toBe('in-custody');
    expect(await readRestoreRequest(place.stateRoot)).toBeNull();
    const { saved } = await readBackupSettings(place.stateRoot);
    expect(saved).toMatchObject({
      target: kind,
      restored: { problem: null },
    });
    // What it replaced is kept, and the page says where.
    const kept = saved.restored?.previous as string;
    expect(note({ ...place, dataRoot: kept })).toBe('old');
    return place;
  }

  it('moves to a computer with another user name and data folder', async () => {
    const state = await prepared(kind, product);
    const { from, on, vault } = state;
    const old = resolveLocalRuntimePaths({
      appId: APP_ID,
      dataDirectory: join(from.product, DIRECTORY),
      sourceRoot: from.app,
    }).root;
    const asset = join('assets', 'deep', 'a.bin');
    // The old computer is out of use.
    rmSync(from.home, { recursive: true });

    const { steps } = await cutOff(
      () => false,
      () => expectRestored(state),
    );
    const place = await expectRestored(state);
    // The longest data and state folders Windows allows are 130 characters.
    // Everything a restore puts beside or into them must stay within 240.
    const parent = dirname(place.dataRoot);
    const beside = 130 - DIRECTORY.length - 1;
    const touched = [
      ...steps.flatMap(({ from, to }) => [from, to]),
      ...files(on.home).map(([path]) => path),
    ];
    for (const path of touched) {
      const { base, length } = path.startsWith(place.stateRoot)
        ? { base: place.stateRoot, length: 130 }
        : { base: parent, length: beside };
      if (path.startsWith(base))
        expect(length + path.length - base.length, path).toBeLessThanOrEqual(
          240,
        );
    }
    expect(readFileSync(join(place.dataRoot, asset), 'utf8')).toBe('asset');
    write(place, 'written here');
    const service = serve(place, vault);
    expect(await backUp(service)).toMatchObject({ problem: null });
    await service.close();
    await start(on, vault);
    expect(note(place)).toBe('written here');

    // Neither path of the first computer is anywhere on the second one: not in
    // the data and its database, nor in the settings, state or keys.
    const all = files(on.home);
    expect(all.length).toBeGreaterThan(5);
    const spellings = [old, from.home, from.app].flatMap((path) => [
      path,
      JSON.stringify(path).slice(1, -1),
      path.replaceAll('\\', '/'),
    ]);
    for (const [path, bytes] of all)
      for (const text of spellings)
        for (const encoding of ['utf8', 'utf16le'] as const)
          expect(
            bytes.includes(Buffer.from(text, encoding)),
            `${path} names the first computer`,
          ).toBe(false);
  });

  it('goes on after a start cut off between the two renames', async () => {
    const state = await prepared(kind, product);
    const { place } = state;
    const { died } = await interrupted(
      state,
      ({ op, from }) => op === 'rename' && from === place.dataRoot,
    );
    expect(died).toBe(true);
    expect(existsSync(place.dataRoot)).toBe(false);
    await expectRestored(state);
  });

  it('goes on after a start cut off before custody was taken', async () => {
    const state = await prepared(kind, product);
    const { place } = state;
    const journal = join(place.stateRoot, 'data-root-swap.json');
    const { died } = await interrupted(
      state,
      ({ op, from }) => op === 'rm' && from === journal,
    );
    expect(died).toBe(true);
    expect(await custody(place)).toBe('diverged');
    await expectRestored(state);
  });

  // Copies whole computers, which on Windows would lose the access lists.
  it.skipIf(windows)(
    'goes on wherever the start was cut off',
    async () => {
      const state = await prepared(kind, product);
      const { on } = state;
      const kept = join(root, 'kept');
      cpSync(on.home, kept, { recursive: true });
      const failures: string[] = [];
      let index = 0;
      for (let died = true; died; ) {
        index += 1;
        rmSync(on.home, { recursive: true });
        cpSync(kept, on.home, { recursive: true });
        // Earlier Node 26 releases apply the default umask to copied directories.
        chmodSync(on.home, 0o700);
        for (const entry of readdirSync(on.home, {
          recursive: true,
          withFileTypes: true,
        })) {
          if (entry.isDirectory())
            chmodSync(join(entry.parentPath, entry.name), 0o700);
        }
        let steps: Step[];
        ({ died, steps } = await interrupted(state, (_, n) => n === index));
        const last = steps.at(-1);
        try {
          await expectRestored(state);
        } catch (error) {
          failures.push(
            `${index} ${last?.op} ${last?.from.slice(-60)} -> ${last?.to.slice(-40)}: ${String(error).split('\n')[0]}`,
          );
        }
      }
      expect(failures).toEqual([]);
      expect(index).toBeGreaterThan(15);
    },
    600_000,
  );
});

describe('the start after a restore that could not finish', () => {
  /** Cut off before custody was taken; then a third computer's folder is put there. */
  async function foreignInPlace() {
    const state = await prepared('folder');
    const { on, place } = state;
    const journal = join(place.stateRoot, 'data-root-swap.json');
    const { died } = await cutOff(
      ({ op, from }) => op === 'rm' && from === journal,
      () => start(on),
    );
    expect(died).toBe(true);
    abandonLocks(place.stateRoot);
    const third = await start(computer('third', 'Program 3'));
    write(third, 'foreign');
    rmSync(place.dataRoot, { recursive: true });
    renameSync(third.dataRoot, place.dataRoot);
    const { installed } = (await readRestoreRequest(place.stateRoot)) ?? {};
    return { ...state, replaced: installed?.previous as string };
  }

  it('never adopts another folder that was put there meanwhile', async () => {
    const { on, place } = await foreignInPlace();
    await start(on);
    expect(note(place)).toBe('old');
    expect(await custody(place)).toBe('in-custody');
    expect(
      (await readBackupSettings(place.stateRoot)).saved.restored,
    ).toMatchObject({ problem: 'failed' });
    // It is not this app's to delete.
    const kept = readdirSync(dirname(place.dataRoot))
      .filter((name) => name.includes('.previous-') && !name.endsWith('-aside'))
      .map((name) =>
        note({ ...place, dataRoot: join(dirname(place.dataRoot), name) }),
      );
    expect(kept).toEqual(['foreign']);
  });

  it('leaves the runtime the last word when there is nothing to put back', async () => {
    const { on, place, replaced } = await foreignInPlace();
    rmSync(replaced, { recursive: true });
    // The record lets the host start; the runtime still refuses the folder.
    await expect(start(on)).rejects.toThrow(/custody/i);
    expect(note(place)).toBe('foreign');
    // And from then on nothing explains it any more.
    await expect(start(on)).rejects.toMatchObject({
      code: 'custody-not-recoverable',
    });
  });

  it('gives up without locking the app after too many cut-off starts', async () => {
    const state = await prepared('folder');
    const { on, place } = state;
    const request = await readRestoreRequest(place.stateRoot);
    if (!request) throw new Error('nothing prepared');
    writeRestoreRequest(place.stateRoot, { ...request, attempts: 3 });
    await start(on);
    expect(note(place)).toBe('old');
    expect(await custody(place)).toBe('in-custody');
    expect(
      (await readBackupSettings(place.stateRoot)).saved.restored,
    ).toMatchObject({ problem: 'failed' });
  });

  it('does not follow a request for another data folder', async () => {
    const state = await prepared('folder');
    const { on, place } = state;
    const request = await readRestoreRequest(place.stateRoot);
    if (!request) throw new Error('nothing prepared');
    writeRestoreRequest(place.stateRoot, {
      ...request,
      dataRoot: join(dirname(place.dataRoot), 'other'),
    });
    await start(on);
    expect(note(place)).toBe('old');
  });
});

it('puts an older backup of the same installation back without a question', async () => {
  const state = await prepared('folder');
  const { on, folder } = state;
  let place = await start(on);
  write(place, 'later');
  // Made before the installation moved here; it is still the same one.
  const service = serve(place);
  const { sets } = await service.look(folder);
  await service.prepareRestore(TENANT, {
    source: 'folder',
    folder,
    snapshot: sets[0].snapshots.at(-1)?.id,
  });
  await service.close();
  place = await start(on);
  expect(note(place)).toBe('new');
  expect(await custody(place)).toBe('in-custody');
});

it('asks again when another computer has taken the installation over', async () => {
  const state = await prepared('folder');
  const { on, from, folder } = state;
  const second = serve(await start(on));
  expect((await backUp(second)).problem).toBeNull();
  await second.close();
  // The first computer still has the same installation, but not custody.
  const first = await start(from);
  const service = serve(first);
  const choice = { source: 'folder' as const, folder };
  await expect(service.prepareRestore(TENANT, choice)).rejects.toMatchObject({
    code: 'other_computer',
  });
  await service.prepareRestore(TENANT, { ...choice, originRetired: true });
  await service.close();
  expect(await custody(await start(from))).toBe('in-custody');
});

describe('a backup with long file names', () => {
  it('is refused for its length on Windows, before anything is replaced', async () => {
    const candidate = dataRootSiblingPath(join(root, 'data'), 'restore');
    const on = computer('b', 'Program');
    const place = await start(on);
    cpSync(place.dataRoot, candidate, { recursive: true });
    const check = (dataRoot: string, system: NodeJS.Platform) =>
      assertUsableCandidate(
        candidate,
        { ...place, dataRoot },
        true,
        rules,
        system,
      );
    const deep = join(candidate, 'assets', 'x'.repeat(100));
    mkdirSync(deep, { recursive: true });
    // 6 + 1 + 100 + 1 + 5 below the root: it has 126 characters left of 240.
    writeFileSync(join(deep, 'a.bin'), '');
    const at = (length: number) => `C:\\${'d'.repeat(length - 3)}`;
    await check(at(126), 'win32');
    await expect(check(at(127), 'win32')).rejects.toMatchObject({
      problem: 'path_too_long',
    });
    await check(at(127), 'linux');
  });
});
