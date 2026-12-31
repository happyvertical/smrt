// Backup and restore through the shared service (#6445): real local
// installations, real encrypted snapshots, the real vault relay, and the real
// swap at the start of the app. The app shell's packed test
// (`packed-start.test.ts`) runs the folder path against the built server.
import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import type { Socket } from 'node:net';
import { platform, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  acquireWriterLease,
  admitVaultWrite,
  clearVaultWriterRecord,
  dataRootSiblingPath,
  dataRootSwapPending,
  initializeLocalApplicationRuntime,
  inspectDataRootInstallation,
  leaveVaultAccount,
  prepareApplicationStateRoot,
  readVaultWriterRecord,
  recordedVaultWriterStatus,
  requireVaultRestore,
} from '@happyvertical/smrt-app-runtime';
import { signDeviceEntitlementSnapshot } from '@happyvertical/smrt-app-runtime/device-entitlements';
import { createServiceAccountClient } from '@happyvertical/smrt-app-runtime/service-account';
import { SessionService } from '@happyvertical/smrt-users';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readTicketUnverified } from '../../../smrt-connection-ticket/src/index.js';
import { connectPinned } from '../../../smrt-connection-ticket/src/node.js';
import {
  createHarness,
  type Harness,
  RELAY,
  registerDevice,
  vaultProduct,
} from './__tests__/vault-product.js';
import {
  type BackupRefusal,
  type BackupService,
  type BackupServiceOptions,
  type BackupState,
  createBackupService,
  nextRun,
  parseBackupChanges,
  parseRestoreChoice,
  vaultGrantedTo,
} from './backup.js';
import {
  type CandidateRules,
  RestoreRefused,
  readRestoreRequest,
  settlePendingRestore,
  writeRestoreRequest,
} from './backup-restore.js';
import {
  BACKUP_SETTINGS_FILENAME,
  type BackupPlace,
  backupKeyStore,
  changeBackupSettings,
  readBackupSettings,
  readRecoveryCode,
  setDirname,
  UNSET_BACKUP,
} from './backup-store.js';
import {
  type VaultService,
  vaultServiceFromEnv,
  vaultWriterConnection,
} from './backup-vault.js';
import { copyTree } from './copy-tree.js';
import { BACKUP_VAULT_FEATURE, GRANT_SOURCE_SLOT } from './feature-grants.js';
import {
  createPhoneAccessService,
  type PhoneAccessService,
} from './phone-access.js';
import type { LocalServiceOwner } from './refusal.js';
import { onServiceAccountChange } from './service-account.js';
import {
  installVaultBackupHost,
  type VaultAccountRecords,
  type VaultBackupHost,
} from './vault-backup-host.js';
import {
  admitAppWrite,
  followChosenVault,
  leaveVault,
  stopFollowing,
  vaultStatusNow,
  vaultWriterAtStart,
} from './vault-follow.js';

/** What a product registers through smrt-features. */
const setFeatureGrantSource = (source: unknown) => {
  (globalThis as Record<symbol, unknown>)[Symbol.for(GRANT_SOURCE_SLOT)] =
    source;
};

const APP_ID = 'backup-test-app';
const TENANT = 'tenant-1';
const ENV = ['HOME', 'SMRT_DATA_DIR', 'XDG_STATE_HOME', 'SMRT_APP_ID'] as const;
const DAY = 24 * 60 * 60_000;

let root = '';
let app = '';
let services: BackupService[] = [];
let listeners: PhoneAccessService[] = [];
let locks: string[] = [];
const saved: Record<string, string | undefined> = {};
/** The services' clock. */
let clock = 0;

beforeEach(() => {
  for (const key of ENV) saved[key] = process.env[key];
  root = realpathSync(mkdtempSync(join(tmpdir(), 'shell-backup-')));
  app = join(root, 'app');
  mkdirSync(app);
  mkdirSync(join(root, 'home'), { mode: 0o700 });
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: APP_ID }));
  process.env.HOME = join(root, 'home');
  process.env.XDG_STATE_HOME = join(root, 'home', 'state');
  delete process.env.SMRT_APP_ID;
  clock = Date.now();
});

afterEach(async () => {
  for (const listener of listeners) await listener.close();
  listeners = [];
  for (const service of services) await service.close();
  services = [];
  setFeatureGrantSource(undefined);
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  rmSync(root, { recursive: true, force: true });
  for (const lock of locks) rmSync(lock, { recursive: true, force: true });
  locks = [];
});

/** A computer: its own data root, state root and key store. */
function computer(name: string): BackupPlace {
  const dataRoot = join(root, name, 'data');
  mkdirSync(dirname(dataRoot), { recursive: true });
  process.env.SMRT_DATA_DIR = dataRoot;
  const identity = platform() === 'darwin' ? dataRoot.toLowerCase() : dataRoot;
  locks.push(
    join(
      realpathSync('/tmp'),
      `.smrt-${process.getuid?.()}`,
      createHash('sha256').update(identity).digest('hex').slice(0, 32),
    ),
  );
  const location = { appId: APP_ID, dataDirectory: dataRoot, sourceRoot: app };
  return {
    ...location,
    dataRoot,
    stateRoot: prepareApplicationStateRoot(location),
  };
}

/** This app's snapshots are the ones without a cookbook host's table. */
const rules: CandidateRules = {
  verify: (_candidate, db) => {
    const otherKind = db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = '_smrt_cookbook_host'",
      )
      .get();
    if (otherKind) throw new RestoreRefused('other_kind');
  },
};

/** The app starts here, as `hooks.server.ts` does, and stops again. */
async function boot(place: BackupPlace, service?: VaultService): Promise<void> {
  process.env.SMRT_DATA_DIR = place.dataRoot;
  await settlePendingRestore(place, { rules, service });
  const { runtime } = await initializeLocalApplicationRuntime({
    ...place,
    dataDirectory: place.dataRoot,
    bindHost: '127.0.0.1',
    createSchema: true,
  } as never);
  await runtime.db.close?.();
}

/** What the app does with its access while it runs here, then it stops. */
async function whileOpen<T>(
  place: BackupPlace,
  run: (app: {
    issue(options?: { fixed?: number; holder?: string }): Promise<{
      id: string;
      token: string;
    }>;
    revoke(id: string): Promise<unknown>;
    /** Whether the running app accepts the bearer. */
    accepts(token: string): Promise<boolean>;
    signIn(): Promise<string>;
    signOut(session: string): Promise<unknown>;
    signedIn(session: string): Promise<boolean>;
    /** What the bearer and the session may do now; null when refused. */
    rights(issued: { token: string; session: string }): Promise<{
      token: readonly string[] | null;
      session: readonly string[] | null;
    }>;
  }) => Promise<T>,
  now?: () => Date,
): Promise<T> {
  process.env.SMRT_DATA_DIR = place.dataRoot;
  const { runtime } = await initializeLocalApplicationRuntime({
    ...place,
    dataDirectory: place.dataRoot,
    bindHost: '127.0.0.1',
    createSchema: false,
    now,
  } as never);
  try {
    const tokens = runtime.mcpTokens as NonNullable<typeof runtime.mcpTokens>;
    const signIn = async () =>
      (await runtime.signInOwner?.({ name: 'Owner' }))?.sessionToken as string;
    const scope = async () => {
      if (!(await tokens.list()).length) await signIn();
      const { rows } = await runtime.db.query(
        `SELECT slug FROM permissions WHERE id IN (
           SELECT permission_id FROM role_permissions
           WHERE role_id = (SELECT id FROM roles WHERE slug = 'owner'))
         AND id NOT IN (
           SELECT permission_id FROM role_permissions WHERE role_id = ${VIEWER})
         LIMIT 1`,
      );
      return (rows[0] as { slug: string }).slug;
    };
    return await run({
      issue: async ({ fixed, holder } = {}) =>
        tokens.issue({
          scopes: [await scope()],
          ...(fixed ? { expiresInSeconds: fixed } : {}),
          ...(holder ? { holder } : {}),
        }),
      revoke: (id) => tokens.revoke(id),
      accepts: async (token) => (await tokens.verify(token)) !== null,
      signIn,
      signOut: async (id) => {
        const sessions = await SessionService.create({ db: runtime.db });
        return sessions.destroySessionByToken(id);
      },
      signedIn: async (id) => (await runtime.restoreSession(id)) !== null,
      rights: async ({ token, session }) => ({
        token: (await tokens.verify(token))?.scopes ?? null,
        session: (await runtime.restoreSession(session))?.permissions ?? null,
      }),
    });
  } finally {
    await runtime.db.close?.();
  }
}

const database = (place: BackupPlace) =>
  new DatabaseSync(join(place.dataRoot, 'application.sqlite'));

const VIEWER = "(SELECT id FROM roles WHERE slug = 'viewer')";

/** Change the data of a stopped app. */
function change(place: BackupPlace, sql: string): void {
  const db = database(place);
  db.exec(`PRAGMA foreign_keys = OFF; ${sql}`);
  db.close();
}

/** Put `from`'s user, tenant and membership in `to` too, as a viewer there. */
function sharePerson(from: BackupPlace, to: BackupPlace): void {
  const [source, target] = [database(from), database(to)];
  const other = { email: 'other@example.com', slug: 'other' };
  for (const table of ['users', 'tenants', 'memberships'])
    for (const row of source.prepare(`SELECT * FROM ${table}`).all()) {
      for (const [name, value] of Object.entries(other))
        if (name in row) row[name] = value;
      const names = Object.keys(row);
      target
        .prepare(
          `INSERT INTO ${table} (${names.map((name) => `"${name}"`)})
           VALUES (${names.map(() => '?')})`,
        )
        .run(...Object.values(row));
    }
  const { id } = source.prepare('SELECT id FROM users').get() as { id: string };
  target.exec(`UPDATE memberships SET role_id = ${VIEWER}
    WHERE user_id = '${id}'`);
  source.close();
  target.close();
}

function write(place: BackupPlace, value: string): void {
  const db = database(place);
  db.exec('CREATE TABLE IF NOT EXISTS note (value TEXT)');
  db.exec('DELETE FROM note');
  db.prepare('INSERT INTO note VALUES (?)').run(value);
  db.close();
}

function note(place: BackupPlace): string | undefined {
  const db = database(place);
  try {
    return (db.prepare('SELECT value FROM note').get() as { value: string })
      ?.value;
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}

function serve(
  place: BackupPlace,
  options: Partial<BackupServiceOptions> = {},
): BackupService {
  process.env.SMRT_DATA_DIR = place.dataRoot;
  const service = createBackupService({
    place,
    now: () => clock,
    // The app is stopped here: its files are whole. Each host's own
    // tests copy a running one.
    copy: (from, to) => copyTree(from, to, new Set()),
    rules,
    ...options,
  });
  services.push(service);
  return service;
}

const settled = async (service: BackupService): Promise<BackupState> => {
  await vi.waitFor(
    async () => expect((await service.state(TENANT)).running).toBe(false),
    { timeout: 30_000 },
  );
  return service.state(TENANT);
};

const refusal = (code: string) =>
  expect.objectContaining({ code }) as unknown as BackupRefusal;

/** Choose `folder`, create the code and confirm it; the first backup runs. */
async function enrolFolder(service: BackupService, folder: string) {
  await service.update(TENANT, { target: 'folder', folder });
  const { code } = await service.createCode(TENANT);
  await service.confirmCode(TENANT, code);
  return { code, state: await settled(service) };
}

const setIn = (folder: string) =>
  join(
    folder,
    readdirSync(folder).find((n) => n.startsWith('smrt-backup-')) as string,
  );
const snapshots = (folder: string) =>
  readdirSync(setIn(folder)).filter((name) => name.endsWith('.hvsnap'));

/** The person who owns the app of `place`; the first sign-in makes them. */
async function ownerOf(place: BackupPlace): Promise<LocalServiceOwner> {
  const read = () => {
    const db = database(place);
    try {
      return db
        .prepare('SELECT user_id AS id, tenant_id AS tenantId FROM memberships')
        .get() as unknown as LocalServiceOwner | undefined;
    } finally {
      db.close();
    }
  };
  if (!read()) await whileOpen(place, (app) => app.signIn());
  return read() as LocalServiceOwner;
}

/** Phone access as this computer's app starts it: a real HTTPS listener. */
async function phonesOf(place: BackupPlace) {
  const owner = await ownerOf(place);
  const service = createPhoneAccessService({
    isOwner: async ({ userId }) => userId === owner.id,
    directory: join(place.dataRoot, 'lan'),
    handler: ((_request: unknown, response: { end(text: string): void }) =>
      response.end('from the app')) as never,
    port: 0 as never,
    // The address a ticket names; the tests dial loopback.
    interfaces: () => ({
      home: [{ address: '192.168.7.7', internal: false }] as never,
    }),
  });
  listeners.push(service);
  await service.restore();
  const send = async (
    method: string,
    target: string,
    headers: string,
    body = '',
  ) => {
    const { port } = await service.state(TENANT);
    const { pin } = readTicketUnverified(
      (await service.createTicket(owner)).ticket,
    );
    const socket = (await connectPinned({
      host: '127.0.0.1',
      port: port as number,
      pin,
    } as never)) as unknown as Socket;
    socket.write(
      `${method} ${target} HTTP/1.1\r\nHost: desktop.lan\r\nConnection: close\r\n${headers}Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    );
    const chunks: Buffer[] = [];
    for await (const chunk of socket) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('utf8');
  };
  return {
    state: () => service.state(TENANT),
    turnOn: () => service.update(TENANT, { enabled: true }),
    revoke: (id: string) => service.revoke(TENANT, id),
    /** The computer's public key, which every paired phone pins. */
    identity: async () =>
      readTicketUnverified((await service.createTicket(owner)).ticket).pin,
    async pair(deviceName: string) {
      const { ticket } = await service.createTicket(owner);
      const raw = await send(
        'POST',
        '/api/mobile/pair',
        'Content-Type: application/json\r\n',
        JSON.stringify({ ticket, deviceName }),
      );
      const credential = /"accessToken":"([^"]+)"/.exec(raw)?.[1] as string;
      const { phones } = await service.state(TENANT);
      const id = phones.find(({ name }) => name === deviceName)?.id as string;
      expect(credential).toBeTruthy();
      return { id, credential };
    },
    /** The status a phone gets for its credential. */
    async asks(credential: string) {
      const raw = await send(
        'GET',
        '/api/mobile/hello',
        `Authorization: Bearer ${credential}\r\n`,
      );
      return Number(/^HTTP\/1\.1 (\d{3})/.exec(raw)?.[1]);
    },
    async close() {
      await service.close();
      listeners = listeners.filter((listener) => listener !== service);
    },
  };
}

describe('back up to a folder', () => {
  it('starts with nothing chosen, and says nothing about a vault', async () => {
    const service = serve(computer('one'));
    expect(await service.state(TENANT)).toEqual({
      account: null,
      target: null,
      folder: null,
      schedule: 'daily',
      vaultOffered: false,
      code: null,
      running: false,
      nextRunAt: null,
      last: null,
      problem: null,
      vault: null,
      restore: { prepared: null, result: null, vault: null },
    });
    await service.tick();
    await expect(service.run(TENANT)).rejects.toEqual(refusal('no_target'));
    await expect(service.update(TENANT, { target: 'vault' })).rejects.toEqual(
      refusal('vault_not_offered'),
    );
  });

  it('shows the recovery code once, backs up only after it was typed back, and never stores it', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'first');
    const folder = join(root, 'drive');
    const service = serve(place);
    expect(
      await service.update(TENANT, { target: 'folder', folder }),
    ).toMatchObject({
      target: 'folder',
      folder,
      code: 'create',
      nextRunAt: null,
    });
    await expect(service.run(TENANT)).rejects.toEqual(refusal('code_not_kept'));

    const lost = await service.createCode(TENANT);
    // Shown again only as another code: the first one is not kept anywhere.
    const { code } = await service.createCode(TENANT);
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(code).not.toBe(lost.code);
    for (const typed of [undefined, '', 'nope', lost.code])
      await expect(service.confirmCode(TENANT, typed)).rejects.toEqual(
        refusal('code_wrong'),
      );
    expect((await service.state(TENANT)).last).toBeNull();

    // As a person types it: lower case, no dashes, letters for digits.
    await service.confirmCode(
      TENANT,
      ` ${code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o')} `,
    );
    const state = await settled(service);
    expect(state).toMatchObject({
      code: 'kept',
      problem: null,
      last: { target: 'folder', byteSize: expect.any(Number) },
      nextRunAt: new Date(clock + DAY).toISOString(),
    });
    expect(state.last?.byteSize).toBeGreaterThan(1000);
    expect(snapshots(folder)).toHaveLength(1);
    await expect(service.createCode(TENANT)).rejects.toEqual(
      refusal('code_exists'),
    );

    // Neither the code nor the app's data is readable in anything it wrote.
    const secrets = [code, code.replaceAll('-', '')];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile())
          for (const secret of secrets)
            expect(readFileSync(path).includes(secret), path).toBe(false);
      }
    };
    walk(root);
    const settings = join(place.stateRoot, BACKUP_SETTINGS_FILENAME);
    expect(statSync(settings).mode & 0o777).toBe(0o600);
    // The private copy the snapshot was made from is gone.
    expect(
      readdirSync(dirname(place.dataRoot)).filter((n) =>
        n.includes('.restore-'),
      ),
    ).toEqual([]);
  });

  it('runs daily by itself, after a restart and after a sleep, and keeps the newest', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'first');
    const folder = join(root, 'drive');
    const first = serve(place);
    await enrolFolder(first, folder);
    await first.close();

    const again = serve(place);
    await again.tick();
    expect(snapshots(folder)).toHaveLength(1);
    clock += DAY - 1;
    await again.tick();
    expect(snapshots(folder)).toHaveLength(1);
    // Asleep for five days: one backup at the next look, not five.
    clock += 5 * DAY;
    await again.tick();
    await again.tick();
    expect(snapshots(folder)).toHaveLength(2);

    await again.update(TENANT, { schedule: 'weekly' });
    clock += 2 * DAY;
    await again.tick();
    expect(snapshots(folder)).toHaveLength(2);
    await again.update(TENANT, { schedule: 'off' });
    clock += 30 * DAY;
    await again.tick();
    expect(snapshots(folder)).toHaveLength(2);
    expect((await again.state(TENANT)).nextRunAt).toBeNull();
    await again.run(TENANT);
    await settled(again);
    expect(snapshots(folder)).toHaveLength(3);
  });

  it('says why a backup failed, tries again later and later, and recovers', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'first');
    const folder = join(root, 'drive');
    const service = serve(place);
    await enrolFolder(service, folder);

    rmSync(folder, { recursive: true });
    clock += DAY;
    await service.tick();
    let state = await service.state(TENANT);
    expect(state.problem).toEqual({
      code: 'folder_unusable',
      at: new Date(clock).toISOString(),
    });
    // The last good backup is still told, and the drive was not made up.
    expect(state.last).not.toBeNull();
    expect(existsSync(folder)).toBe(false);
    expect(state.nextRunAt).toBe(new Date(clock + 5 * 60_000).toISOString());
    clock += 5 * 60_000;
    await service.tick();
    state = await service.state(TENANT);
    expect(state.nextRunAt).toBe(new Date(clock + 10 * 60_000).toISOString());

    mkdirSync(folder, { mode: 0o700 });
    clock += 10 * 60_000;
    await service.tick();
    expect(await service.state(TENANT)).toMatchObject({
      problem: null,
      nextRunAt: new Date(clock + DAY).toISOString(),
    });
    expect(snapshots(folder)).toHaveLength(1);
  });

  it('does one thing at a time and tells the second one', async () => {
    const place = computer('one');
    await boot(place);
    const folder = join(root, 'drive');
    let go = () => {};
    const gate = new Promise<void>((resolve) => {
      go = resolve;
    });
    const service = serve(place, {
      copy: async (from, to) => {
        await gate;
        await copyTree(from, to, new Set());
      },
    });
    await service.update(TENANT, { target: 'folder', folder });
    const { code } = await service.createCode(TENANT);
    expect(await service.confirmCode(TENANT, code)).toMatchObject({
      code: 'kept',
    });
    await vi.waitFor(async () =>
      expect((await service.state(TENANT)).running).toBe(true),
    );
    await expect(service.run(TENANT)).rejects.toEqual(refusal('busy'));
    await expect(service.update(TENANT, { schedule: 'off' })).rejects.toEqual(
      refusal('busy'),
    );
    go();
    expect((await settled(service)).last).not.toBeNull();
  });

  it('refuses a folder it cannot use, and one inside the app’s own data', async () => {
    const place = computer('one');
    await boot(place);
    const service = serve(place);
    writeFileSync(join(root, 'file'), '');
    for (const folder of [
      '',
      'relative',
      join(root, 'missing', 'parent'),
      join(root, 'file'),
      join(place.dataRoot, 'backups'),
      join(place.stateRoot, 'backups'),
    ])
      await expect(
        service.update(TENANT, { target: 'folder', folder }),
        folder,
      ).rejects.toEqual(refusal('folder_unusable'));
    expect((await service.state(TENANT)).target).toBeNull();
  });

  it('leaves damaged settings in place and does nothing until the owner chooses again', async () => {
    const place = computer('one');
    await boot(place);
    const path = join(place.stateRoot, BACKUP_SETTINGS_FILENAME);
    writeFileSync(path, '{"v":1', { mode: 0o600 });
    const service = serve(place);
    await service.tick();
    expect(await service.state(TENANT)).toMatchObject({
      target: null,
      problem: { code: 'settings_damaged', at: null },
    });
    expect(readFileSync(path, 'utf8')).toBe('{"v":1');
    const { state } = await enrolFolder(service, join(root, 'drive'));
    expect(state).toMatchObject({ problem: null, code: 'kept' });
  });

  it('plans the next run from the saved results alone', () => {
    const at = (ms: number) => new Date(ms).toISOString();
    const now = Date.UTC(2026, 11, 22);
    const kept = { accountId: 'a', deviceId: 'd', confirmed: true };
    const base = {
      ...UNSET_BACKUP,
      target: 'folder' as const,
      accounts: { folder: kept },
    };
    expect(nextRun(UNSET_BACKUP, now)).toBeNull();
    expect(nextRun(base, now)).toBe(now);
    const last = { at: at(now - 1000), byteSize: 1, target: 'folder' as const };
    expect(nextRun({ ...base, last }, now)).toBe(now - 1000 + DAY);
    // The clock was set back: a date to come does not stop backups.
    expect(
      nextRun({ ...base, last: { ...last, at: at(now + 90 * DAY) } }, now),
    ).toBe(now);
    const failure = { at: at(now), problem: 'failed' as const, count: 40 };
    expect(nextRun({ ...base, last, failure }, now)).toBe(
      now + 6 * 60 * 60_000,
    );
    // Another target has had no backup yet.
    expect(nextRun({ ...base, last: { ...last, target: 'vault' } }, now)).toBe(
      now,
    );
  });
});

describe('restore from a folder', () => {
  it('refuses legacy builder data when only the main database is verified', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'current');
    const builder = join(place.dataRoot, 'user-app');
    mkdirSync(builder, { mode: 0o700 });
    writeFileSync(join(builder, 'app.db'), 'invalid builder database', {
      mode: 0o600,
    });
    const folder = join(root, 'drive');
    const service = serve(place);
    await enrolFolder(service, folder);

    await expect(
      service.prepareRestore(TENANT, { source: 'folder', folder }),
    ).rejects.toEqual(refusal('backup_damaged'));
    expect(await readRestoreRequest(place.stateRoot)).toBeNull();
    expect(note(place)).toBe('current');
  });

  it('puts an earlier backup back at the next start and keeps what it replaced', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'first');
    const folder = join(root, 'drive');
    const service = serve(place);
    await enrolFolder(service, folder);
    write(place, 'second');

    const found = await service.look(folder);
    expect(found.sets).toEqual([
      {
        id: expect.any(String),
        needsCode: false,
        snapshots: [expect.anything()],
      },
    ]);
    const state = await service.prepareRestore(TENANT, {
      source: 'folder',
      folder,
    });
    expect(state.restore.prepared).toEqual({
      snapshotAt: found.sets[0].snapshots[0].at,
      restarts: false,
    });
    // Nothing changed yet, and nothing scheduled runs over it.
    expect(note(place)).toBe('second');
    clock += 2 * DAY;
    await service.tick();
    expect(snapshots(folder)).toHaveLength(1);
    await service.close();

    await boot(place);
    expect(note(place)).toBe('first');
    const after = await serve(place).state(TENANT);
    expect(after).toMatchObject({
      target: 'folder',
      code: 'kept',
      restore: { prepared: null, result: { problem: null } },
    });
    const previous = after.restore.result?.previous as string;
    expect(existsSync(join(previous, 'application.sqlite'))).toBe(true);
  });

  it('leaves a prepared restore alone while another instance of the app holds the data', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'first');
    const folder = join(root, 'drive');
    const service = serve(place);
    await enrolFolder(service, folder);
    write(place, 'second');
    await service.prepareRestore(TENANT, { source: 'folder', folder });
    await service.close();

    // The first instance is still running: a second launch cannot own it.
    // The lease of another live process, as the first instance wrote it.
    const lease = join(place.stateRoot, 'writer.lease');
    writeFileSync(
      lease,
      `${JSON.stringify({ schemaVersion: 1, pid: process.ppid, instance: 'a'.repeat(32) })}\n`,
      { mode: 0o600 },
    );
    const warnings: string[] = [];
    try {
      await settlePendingRestore(place, {
        rules,
        warn: (line) => warnings.push(line),
      });
    } finally {
      rmSync(lease, { force: true });
    }
    expect(warnings).toHaveLength(1);
    expect(await readRestoreRequest(place.stateRoot)).not.toBeNull();
    expect(note(place)).toBe('second');
    expect(
      (await readBackupSettings(place.stateRoot)).saved.restored ?? null,
    ).toBe(null);

    await boot(place);
    expect(note(place)).toBe('first');
    expect(await readRestoreRequest(place.stateRoot)).toBeNull();
  });

  it('can be cancelled', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'first');
    const folder = join(root, 'drive');
    const service = serve(place);
    await enrolFolder(service, folder);
    write(place, 'second');
    await service.prepareRestore(TENANT, { source: 'folder', folder });
    expect((await service.cancelRestore(TENANT)).restore.prepared).toBeNull();
    expect(
      readdirSync(dirname(place.dataRoot)).filter((n) =>
        n.includes('.restore-'),
      ),
    ).toEqual([]);
    await service.close();
    await boot(place);
    expect(note(place)).toBe('second');
  });

  it('restores on a new computer with the code, and carries on backing up to the same place', async () => {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const folder = join(root, 'drive');
    const { code } = await enrolFolder(serve(one), folder);

    const two = computer('two');
    await boot(two);
    const service = serve(two);
    expect((await service.look(folder)).sets[0].needsCode).toBe(true);
    const choice = { source: 'folder' as const, folder };
    await expect(service.prepareRestore(TENANT, choice)).rejects.toEqual(
      refusal('code_needed'),
    );
    const wrong = `${code.slice(0, -1)}${code.endsWith('A') ? 'B' : 'A'}`;
    await expect(
      service.prepareRestore(TENANT, { ...choice, code: wrong }),
    ).rejects.toEqual(refusal('code_wrong'));
    // The installation moves here only when the person says the other is retired.
    await expect(
      service.prepareRestore(TENANT, { ...choice, code }),
    ).rejects.toEqual(refusal('other_computer'));
    expect((await service.state(TENANT)).restore.prepared).toBeNull();
    await service.prepareRestore(TENANT, {
      ...choice,
      code,
      originRetired: true,
    });
    // Until it is in place, this computer's own data never joins that set.
    expect(await service.cancelRestore(TENANT)).toMatchObject({ target: null });
    // The code was given once; the key is held now.
    await service.prepareRestore(TENANT, { ...choice, originRetired: true });
    await service.close();

    await boot(two);
    expect(note(two)).toBe('mine');
    const after = serve(two);
    expect(await after.state(TENANT)).toMatchObject({
      target: 'folder',
      folder,
      code: 'kept',
      restore: { result: { problem: null } },
    });
    // No second set, and a higher number than the first computer used.
    await after.run(TENANT);
    expect((await settled(after)).problem).toBeNull();
    expect(readdirSync(folder)).toHaveLength(1);
    expect(snapshots(folder)).toHaveLength(2);
  });

  it('refuses a damaged backup and a folder without one, and changes nothing', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'first');
    const folder = join(root, 'drive');
    const service = serve(place);
    await enrolFolder(service, folder);
    const path = join(setIn(folder), snapshots(folder)[0]);
    const bytes = readFileSync(path);
    bytes[bytes.length - 40] ^= 1;
    writeFileSync(path, bytes);
    const choice = { source: 'folder' as const, folder };
    await expect(service.prepareRestore(TENANT, choice)).rejects.toEqual(
      refusal('backup_damaged'),
    );
    await expect(
      service.prepareRestore(TENANT, { ...choice, snapshot: '../x' }),
    ).rejects.toEqual(refusal('no_backups'));
    mkdirSync(join(root, 'empty'));
    await expect(service.look(join(root, 'empty'))).rejects.toEqual(
      refusal('no_backups'),
    );
    await expect(service.look(join(root, 'nowhere'))).rejects.toEqual(
      refusal('folder_unusable'),
    );
    expect(await readRestoreRequest(place.stateRoot)).toBeNull();
    expect(note(place)).toBe('first');
  });

  it('refuses a whole backup of another kind of app before anything is replaced', async () => {
    const other = computer('one');
    await boot(other);
    const db = database(other);
    db.exec('CREATE TABLE _smrt_cookbook_host (tenant_id TEXT)');
    db.close();
    const folder = join(root, 'drive');
    const { code } = await enrolFolder(serve(other), folder);

    const place = computer('two');
    await boot(place);
    write(place, 'mine');
    const service = serve(place);
    await expect(
      service.prepareRestore(TENANT, {
        source: 'folder',
        folder,
        code,
        originRetired: true,
      }),
    ).rejects.toEqual(refusal('other_kind'));
    expect((await service.state(TENANT)).restore.prepared).toBeNull();
    await service.close();
    await boot(place);
    expect(note(place)).toBe('mine');
    expect((await serve(place).state(TENANT)).restore.result).toBeNull();
  });

  it('opens on the old data when a prepared restore cannot be done, and says so', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'mine');
    writeRestoreRequest(place.stateRoot, {
      v: 1,
      dataRoot: place.dataRoot,
      attempts: 0,
      snapshotAt: null,
      originRetired: false,
      source: {
        kind: 'folder',
        candidate: dataRootSiblingPath(place.dataRoot, 'restore'),
      },
    });
    await boot(place);
    expect(note(place)).toBe('mine');
    expect((await serve(place).state(TENANT)).restore).toMatchObject({
      prepared: null,
      result: { problem: 'backup_damaged', previous: null },
    });
    // Said once; the next start has nothing to do.
    expect(await readRestoreRequest(place.stateRoot)).toBeNull();
    // A request nobody can read is not followed either.
    writeFileSync(join(place.stateRoot, 'restore-request.json'), '{', {
      mode: 0o600,
    });
    await boot(place);
    expect(note(place)).toBe('mine');
  });

  it('gives up on a restore that keeps ending the app', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'mine');
    writeRestoreRequest(place.stateRoot, {
      v: 1,
      dataRoot: place.dataRoot,
      attempts: 3,
      snapshotAt: null,
      originRetired: false,
      source: {
        kind: 'folder',
        candidate: dataRootSiblingPath(place.dataRoot, 'restore'),
      },
    });
    await boot(place);
    expect(
      (await readBackupSettings(place.stateRoot)).saved.restored,
    ).toMatchObject({
      problem: 'failed',
    });
  });

  it('restores the data and no phone: revoked ones stay revoked and phone access is off', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'first');
    const before = await phonesOf(place);
    await before.turnOn();
    const lost = await before.pair('Lost');
    expect(await before.asks(lost.credential)).toBe(200);
    const identity = await before.identity();
    const folder = join(root, 'drive');
    const service = serve(place);
    await enrolFolder(service, folder);

    // Prepared first, revoked after: the start must judge it as it is then.
    await service.prepareRestore(TENANT, { source: 'folder', folder });
    const request = await readRestoreRequest(place.stateRoot);
    const candidate =
      request?.source.kind === 'folder' ? request.source.candidate : '';
    // A backup of a stopped app, as this one, holds the phones.
    expect(
      readFileSync(join(candidate, 'lan', 'lan-devices.json'), 'utf8'),
    ).toContain(lost.id);
    await before.revoke(lost.id);
    const kept = await before.pair('Kept');
    write(place, 'second');
    await service.close();
    await before.close();

    await boot(place);
    expect(note(place)).toBe('first');
    // Cut off after the swap, before it was recorded: the next start repeats it.
    writeRestoreRequest(place.stateRoot, {
      ...(request as NonNullable<typeof request>),
      attempts: 1,
    });
    await boot(place);
    expect(note(place)).toBe('first');

    const after = await phonesOf(place);
    expect(await after.state()).toMatchObject({
      enabled: false,
      running: false,
      port: null,
      problem: null,
      phones: [{ id: kept.id }],
    });
    await after.turnOn();
    expect(await after.identity()).toEqual(identity);
    expect((await after.state()).phones).toHaveLength(1);
    expect(await after.asks(lost.credential)).toBe(401);
    expect(await after.asks(kept.credential)).toBe(200);
  });

  it('restores no app token and no session: only what is in use here now works', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'first');
    const [lost, kept, brief] = await whileOpen(place, async (app) => {
      const issued = [
        await app.issue(),
        await app.issue(),
        await app.issue({ fixed: 60 }),
      ];
      for (const { token } of issued)
        expect(await app.accepts(token)).toBe(true);
      return issued;
    });
    const [signedOut, signedIn] = await whileOpen(place, async (app) => [
      await app.signIn(),
      await app.signIn(),
    ]);
    const old = await whileOpen(place, (app) => app.issue({ holder: 'x' }));
    const folder = join(root, 'drive');
    const service = serve(place);
    await enrolFolder(service, folder);

    // Prepared first, revoked after: the start must judge it as it is then.
    await service.prepareRestore(TENANT, { source: 'folder', folder });
    const request = await readRestoreRequest(place.stateRoot);
    await service.close();
    const [rotated, later] = await whileOpen(place, async (app) => {
      await app.revoke(lost.id);
      await app.signOut(signedOut);
      return [await app.issue({ holder: 'x' }), await app.issue()];
    });
    write(place, 'second');

    const check = () =>
      whileOpen(
        place,
        async (app) => {
          expect({
            revoked: await app.accepts(lost.token),
            replaced: await app.accepts(old.token),
            expired: await app.accepts(brief.token),
            signedOut: await app.signedIn(signedOut),
            kept: await app.accepts(kept.token),
            rotated: await app.accepts(rotated.token),
            later: await app.accepts(later.token),
            signedIn: await app.signedIn(signedIn),
          }).toEqual({
            revoked: false,
            replaced: false,
            expired: false,
            signedOut: false,
            kept: true,
            rotated: true,
            later: true,
            signedIn: true,
          });
        },
        () => new Date(Date.now() + 61_000),
      );
    await boot(place);
    expect(note(place)).toBe('first');
    await check();
    // Cut off after the swap, before it was recorded: the next start repeats it.
    writeRestoreRequest(place.stateRoot, {
      ...(request as NonNullable<typeof request>),
      attempts: 1,
    });
    await boot(place);
    expect(note(place)).toBe('first');
    await check();
  });

  it.each([
    ['does not know its person', false],
    ['has the same ids for its person', true],
  ])('keeps no access when the backup is of another app and %s', async (_name, shared) => {
    const [one, two] = [computer('one'), computer('two')];
    const mine: { token: string; session: string }[] = [];
    for (const place of [one, two]) {
      await boot(place);
      mine.push(
        await whileOpen(place, async (app) => {
          const issued = {
            session: await app.signIn(),
            token: (await app.issue()).token,
          };
          const rights = await app.rights(issued);
          expect(rights.token).toHaveLength(1);
          expect(rights.session?.length).toBeGreaterThan(1);
          return issued;
        }),
      );
    }
    write(one, 'theirs');
    if (shared) sharePerson(two, one);
    const folder = join(root, 'drive');
    const { code } = await enrolFolder(serve(one), folder);
    const service = serve(two);
    await service.prepareRestore(TENANT, {
      source: 'folder',
      folder,
      code,
      originRetired: true,
    });
    await service.close();
    await boot(two);
    expect(note(two)).toBe('theirs');
    await whileOpen(two, async (app) => {
      for (const issued of mine)
        expect(await app.rights(issued)).toEqual({
          token: null,
          session: null,
        });
      // The owner of the restored data signs in and issues their own.
      expect(await app.signedIn(await app.signIn())).toBe(true);
      expect(await app.accepts((await app.issue()).token)).toBe(true);
    });
  });

  it.each([
    ['a viewer', `UPDATE memberships SET role_id = ${VIEWER}`, 'viewer'],
    [
      'no active member',
      "UPDATE memberships SET status = 'suspended'",
      'refused',
    ],
    ['suspended', "UPDATE users SET status = 'suspended'", 'refused'],
    ['unknown', 'DELETE FROM memberships; DELETE FROM users', 'refused'],
  ])('what is kept may do no more than the backup lets its person: %s', async (_name, then, expected) => {
    const place = computer('one');
    await boot(place);
    const mine = await whileOpen(place, async (app) => ({
      session: await app.signIn(),
      token: (await app.issue()).token,
    }));
    const file = join(place.dataRoot, 'application.sqlite');
    const now = readFileSync(file);
    const db = database(place);
    const viewer = db
      .prepare(
        `SELECT p.slug FROM permissions p
         JOIN role_permissions r ON r.permission_id = p.id
         WHERE r.role_id = ${VIEWER}`,
      )
      .all()
      .map(({ slug }) => String(slug));
    db.close();
    // The token's one scope is the owner's only.
    const before = await whileOpen(place, (app) => app.rights(mine));
    expect(before.token).toHaveLength(1);
    expect(viewer).not.toContain(before.token?.[0]);
    expect(before.session?.length).toBeGreaterThan(viewer.length);

    change(place, then);
    write(place, 'restored');
    const folder = join(root, 'drive');
    const service = serve(place);
    await enrolFolder(service, folder);
    writeFileSync(file, now);
    await service.prepareRestore(TENANT, { source: 'folder', folder });
    await service.close();
    await boot(place);
    expect(note(place)).toBe('restored');
    const after = await whileOpen(place, (app) => app.rights(mine));
    expect({
      token: after.token,
      session: after.session && [...after.session].sort(),
    }).toEqual(
      expected === 'viewer'
        ? // An app token needs its person to own the installation.
          { token: null, session: viewer.sort() }
        : { token: null, session: null },
    );
  });

  it('a restore that is refused leaves app tokens and sessions as they were', async () => {
    const place = computer('one');
    await boot(place);
    const mine = await whileOpen(place, async (app) => {
      const session = await app.signIn();
      const revoked = await app.issue();
      await app.revoke(revoked.id);
      return { session, revoked, token: (await app.issue()).token };
    });
    const service = serve(place);
    await enrolFolder(service, join(root, 'drive'));
    await service.prepareRestore(TENANT, {
      source: 'folder',
      folder: join(root, 'drive'),
    });
    await service.close();
    const request = await readRestoreRequest(place.stateRoot);
    const candidate =
      request?.source.kind === 'folder' ? request.source.candidate : '';
    writeFileSync(join(candidate, 'application.sqlite'), 'damaged');
    await boot(place);
    const { saved } = await readBackupSettings(place.stateRoot);
    expect(saved.restored).toMatchObject({ problem: 'backup_damaged' });
    await whileOpen(place, async (app) => {
      expect(await app.accepts(mine.token)).toBe(true);
      expect(await app.accepts(mine.revoked.token)).toBe(false);
      expect(await app.signedIn(mine.session)).toBe(true);
    });
  });

  it('a restore that cannot be done leaves phone access as it was', async () => {
    const place = computer('one');
    await boot(place);
    const before = await phonesOf(place);
    await before.turnOn();
    const phone = await before.pair('Mine');
    await before.close();
    writeRestoreRequest(place.stateRoot, {
      v: 1,
      dataRoot: place.dataRoot,
      attempts: 0,
      snapshotAt: null,
      originRetired: false,
      source: {
        kind: 'folder',
        candidate: dataRootSiblingPath(place.dataRoot, 'restore'),
      },
    });
    await boot(place);
    const after = await phonesOf(place);
    expect(await after.state()).toMatchObject({ enabled: true, running: true });
    expect(await after.asks(phone.credential)).toBe(200);
  });

  it('settles a swap that was cut off before anything opens the data', async () => {
    const place = computer('one');
    await boot(place);
    write(place, 'mine');
    // The state after the first rename: no live root, only the journal knows.
    const candidate = dataRootSiblingPath(place.dataRoot, 'restore');
    const previous = dataRootSiblingPath(place.dataRoot, 'previous');
    mkdirSync(candidate);
    const { renameSync } = await import('node:fs');
    renameSync(place.dataRoot, previous);
    writeFileSync(
      join(place.stateRoot, 'data-root-swap.json'),
      `${JSON.stringify({ schemaVersion: 1, phase: 'prepared', live: place.dataRoot, candidate, previous, keepPrevious: true })}\n`,
      { mode: 0o600 },
    );
    expect(() => acquireWriterLease(place.stateRoot)).toThrow();
    await boot(place);
    expect(dataRootSwapPending(place.stateRoot)).toBe(false);
    expect(note(place)).toBe('mine');
  });
});

// ---------- the vault

describe('the vault', () => {
  let product: Awaited<ReturnType<typeof vaultProduct>>;
  beforeEach(async () => {
    product = await vaultProduct();
  });
  afterEach(() => product.relay.close());

  const granted = async () => true;
  const vaultOf = (place: BackupPlace, vault: VaultService) =>
    serve(place, {
      vault,
      granted,
      writerStatus: async () => recordedVaultWriterStatus(place.stateRoot),
    });

  it('is offered only with a relay, an account host and the plan, and the last answer stands', async () => {
    const service = await product.device('dev-1');
    expect(
      vaultServiceFromEnv({ SMRT_APP_SHELL_VAULT_URL: RELAY }),
    ).toBeUndefined();
    const remove = installVaultBackupHost(service.host);
    try {
      expect(() => installVaultBackupHost(service.host)).toThrow();
      expect(vaultServiceFromEnv({})).toBeUndefined();
      expect(vaultServiceFromEnv({ SMRT_APP_SHELL_VAULT_URL: RELAY })).toEqual(
        service,
      );
    } finally {
      remove();
    }
    expect(await vaultGrantedTo(TENANT)).toBe(false);
    setFeatureGrantSource({
      getGrants: async () => ({
        planKey: 'p',
        featureKeys: [BACKUP_VAULT_FEATURE],
      }),
    } as never);
    expect(await vaultGrantedTo(TENANT)).toBe(true);

    let answer: boolean | undefined = false;
    const place = computer('one');
    await boot(place);
    const backup = serve(place, {
      vault: service,
      granted: async () => {
        if (answer === undefined) throw new Error('offline');
        return answer;
      },
    });
    expect((await backup.state(TENANT)).vaultOffered).toBe(false);
    await expect(backup.update(TENANT, { target: 'vault' })).rejects.toEqual(
      refusal('vault_not_offered'),
    );
    answer = true;
    expect((await backup.state(TENANT)).vaultOffered).toBe(true);
    answer = undefined;
    expect((await backup.state(TENANT)).vaultOffered).toBe(true);
  });

  it('enrols, backs up, and restores on another computer after this one is wiped', async () => {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const first = await product.device('dev-1');
    const service = vaultOf(one, first);
    expect(await service.update(TENANT, { target: 'vault' })).toMatchObject({
      code: 'create',
      vault: { chain: 'unfollowed', fingerprint: null, writable: true },
    });
    expect(await vaultWriterConnection(one, first)).toBeUndefined();
    // Unreadable is not "elsewhere": the relay's last answer stands.
    const damaged = { ...one, stateRoot: join(root, 'damaged') };
    mkdirSync(damaged.stateRoot, { mode: 0o700 });
    writeFileSync(join(damaged.stateRoot, BACKUP_SETTINGS_FILENAME), '{', {
      mode: 0o600,
    });
    expect(await vaultWriterConnection(damaged, first)).toBeUndefined();
    const { code } = await service.createCode(TENANT);
    // An account nobody can recover yet is not published.
    expect(product.published.records).toBeUndefined();
    await service.confirmCode(TENANT, code);
    const done = await settled(service);
    expect(done).toMatchObject({
      code: 'kept',
      problem: null,
      last: { target: 'vault' },
      vault: {
        chain: 'followed',
        fingerprint: expect.stringMatching(
          /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/,
        ),
        pending: false,
        writable: true,
      },
    });
    expect(JSON.stringify(product.published.records)).not.toContain(
      code.replaceAll('-', ''),
    );
    // The running app now holds the writer lease through the same account.
    expect(await vaultWriterConnection(one, first)).toMatchObject({
      accountId: 'acct-a',
    });
    await service.close();
    rmSync(join(root, 'one'), { recursive: true });

    const two = computer('two');
    await boot(two);
    const second = await product.device('dev-2');
    const other = vaultOf(two, second);
    const choice = { source: 'vault' as const, originRetired: true };
    await expect(other.prepareRestore(TENANT, choice)).rejects.toEqual(
      refusal('code_needed'),
    );
    await expect(
      other.prepareRestore(TENANT, { ...choice, code: 'A'.repeat(32) }),
    ).rejects.toEqual(refusal('code_wrong'));
    expect(
      (
        await other.prepareRestore(TENANT, {
          ...choice,
          code,
          expectHead: done.vault?.fingerprint as string,
        })
      ).restore.prepared,
    ).toEqual({ snapshotAt: null, restarts: false });
    // The request on disk holds no secret.
    expect(
      readFileSync(join(two.stateRoot, 'restore-request.json'), 'utf8'),
    ).not.toContain(readRecoveryCode(code));
    await other.close();

    await boot(two, second);
    expect(note(two)).toBe('mine');
    const after = vaultOf(two, second);
    expect(await after.state(TENANT)).toMatchObject({
      target: 'vault',
      code: 'kept',
      restore: { prepared: null, result: { problem: null } },
      vault: {
        chain: 'followed',
        fingerprint: done.vault?.fingerprint,
        writable: true,
        action: null,
      },
    });
    write(two, 'later');
    await after.run(TENANT);
    expect(await settled(after)).toMatchObject({ problem: null });
  });

  it('joins an account that has data as read-only until it is restored, and says what to do', async () => {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const service = vaultOf(one, await product.device('dev-1'));
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    await settled(service);

    const two = computer('two');
    await boot(two);
    const second = await product.device('dev-2');
    const other = vaultOf(two, second);
    expect(await other.update(TENANT, { target: 'vault' })).toMatchObject({
      code: 'enter',
    });
    await expect(other.createCode(TENANT)).rejects.toEqual(
      refusal('code_needed'),
    );
    await other.confirmCode(TENANT, code);
    const state = await settled(other);
    expect(state).toMatchObject({
      code: 'kept',
      vault: { writable: false, action: 'restore-first' },
      problem: { code: 'restore_first' },
    });
    expect(readVaultWriterRecord(two.stateRoot)).toMatchObject({
      state: 'must-restore',
    });
  });

  it('is followed from the moment it is chosen, without a restart', async () => {
    const follower = (place: BackupPlace, vault: VaultService) => {
      const runtime = {
        applicationStateRoot: () => place.stateRoot,
        vaultWriterStatus: async () =>
          recordedVaultWriterStatus(place.stateRoot),
        admitVaultWrite: () => admitVaultWrite({ stateRoot: place.stateRoot }),
      };
      return {
        write: () => admitAppWrite(runtime),
        service: serve(place, {
          vault,
          granted,
          writerStatus: () => vaultStatusNow(runtime),
          follow: () =>
            followChosenVault(place, () => vaultWriterConnection(place, vault)),
        }),
      };
    };
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const first = follower(one, await product.device('dev-1'));
    await first.service.update(TENANT, { target: 'vault' });
    const { code } = await first.service.createCode(TENANT);
    // Chosen, but nobody could recover it yet: nothing to follow.
    expect(readVaultWriterRecord(one.stateRoot)).toBeNull();
    await first.service.confirmCode(TENANT, code);
    try {
      expect(readVaultWriterRecord(one.stateRoot)).toMatchObject({
        state: 'held',
      });
      // The first backup publishes under that same lease, so what the running
      // app wrote meanwhile counts as unpublished.
      expect(await settled(first.service)).toMatchObject({
        problem: null,
        last: { target: 'vault' },
        vault: { pending: true, writable: true },
      });
      await first.write();
      expect(await first.service.state(TENANT)).toMatchObject({
        vault: { pending: true, writable: true },
      });
      // The relay does not answer: the last known writer keeps writing.
      product.net.down = true;
      await first.write();
      product.net.down = false;
    } finally {
      await stopFollowing();
    }

    // Chosen again later, with the code confirmed long ago.
    await first.service.update(TENANT, { target: null });
    expect(readVaultWriterRecord(one.stateRoot)).toBeNull();
    await first.service.update(TENANT, { target: 'vault' });
    try {
      expect(readVaultWriterRecord(one.stateRoot)).toMatchObject({
        state: 'held',
      });
    } finally {
      await stopFollowing();
    }

    // A second computer joins the account: read-only at once, by the relay.
    const two = computer('two');
    await boot(two);
    const second = follower(two, await product.device('dev-2'));
    await second.write();
    await second.service.update(TENANT, { target: 'vault' });
    await second.service.confirmCode(TENANT, code);
    try {
      await expect(second.write()).rejects.toMatchObject({
        code: 'must_restore_first',
      });
      expect(await settled(second.service)).toMatchObject({
        vault: { writable: false, action: 'restore-first' },
      });
    } finally {
      await stopFollowing();
    }
  });

  /**
   * Computer one backed up; computer two restored that and backed up since. One
   * asked the relay again and is refused.
   */
  async function refusedComputer() {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const vault = await product.device('dev-1');
    const runtime = {
      applicationStateRoot: () => one.stateRoot,
      vaultWriterStatus: async () => recordedVaultWriterStatus(one.stateRoot),
      admitVaultWrite: () => admitVaultWrite({ stateRoot: one.stateRoot }),
      leaveVaultAccount: async () =>
        leaveVaultAccount({ stateRoot: one.stateRoot }),
    };
    const options = {
      vault,
      granted: async () => product.plan.active,
      writerStatus: () => vaultStatusNow(runtime),
      follow: () =>
        followChosenVault(one, () => vaultWriterConnection(one, vault)),
      leave: () => leaveVault(runtime),
    };
    const first = vaultOf(one, vault);
    await first.update(TENANT, { target: 'vault' });
    const { code } = await first.createCode(TENANT);
    await first.confirmCode(TENANT, code);
    await settled(first);
    await first.close();

    const two = computer('two');
    await boot(two);
    const second = await product.device('dev-2');
    const other = vaultOf(two, second);
    await other.prepareRestore(TENANT, {
      source: 'vault',
      code,
      originRetired: true,
    });
    await other.close();
    await boot(two, second);
    write(two, 'theirs');
    const after = vaultOf(two, second);
    await after.run(TENANT);
    expect(await settled(after)).toMatchObject({ problem: null });
    await after.close();

    const service = serve(one, options);
    await options.follow();
    const save = () => admitAppWrite(runtime);
    await expect(save()).rejects.toMatchObject({ vaultState: 'must-restore' });
    return { one, vault, service, save };
  }

  it.each([
    ['a folder', 'folder'],
    ['nothing', null],
  ] as const)('is written again at once when the owner moves to %s, and coming back is like joining', async (_name, target) => {
    const { one, vault, service, save } = await refusedComputer();
    try {
      const folder = join(root, 'drive');
      expect(await service.update(TENANT, { target, folder })).toMatchObject({
        target,
        vault: null,
        // The way back to the vault's data stays open, without the code.
        restore: { vault: { needsCode: false } },
      });
      await save();
      // Also for a CLI command, and for the next start of the app.
      expect(readVaultWriterRecord(one.stateRoot)).toBeNull();
      expect(recordedVaultWriterStatus(one.stateRoot).writable).toBe(true);
      expect(await vaultWriterConnection(one, vault)).toBeNull();
      expect(await vaultWriterConnection(one, undefined)).toBeNull();

      expect(await service.update(TENANT, { target: 'vault' })).toMatchObject({
        vault: {
          chain: 'followed',
          writable: false,
          action: 'restore-first',
          pending: true,
        },
      });
      await expect(save()).rejects.toMatchObject({
        vaultState: 'must-restore',
      });
      expect(note(one)).toBe('mine');
    } finally {
      await stopFollowing();
    }
  });

  it('is followed again in the same session after leaving a vault it started with', async () => {
    const one = computer('one');
    await boot(one);
    const vault = await product.device('dev-1');
    const service = vaultOf(one, vault);
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    await settled(service);
    const remove = installVaultBackupHost(vault.host);
    vi.stubEnv('SMRT_APP_SHELL_VAULT_URL', RELAY);
    try {
      expect(await vaultWriterAtStart(one)).toMatchObject({
        accountId: 'acct-a',
      });
      // The runtime has it: nothing to do here.
      await followChosenVault(one);
      expect(readVaultWriterRecord(one.stateRoot)).toBeNull();
      await leaveVault({
        leaveVaultAccount: async () =>
          leaveVaultAccount({ stateRoot: one.stateRoot }),
      });
      await followChosenVault(one);
      expect(readVaultWriterRecord(one.stateRoot)).toMatchObject({
        state: 'held',
      });
    } finally {
      await stopFollowing();
      vi.unstubAllEnvs();
      remove();
    }
  });

  it('offers both ways out of a refusal after the plan ended, and both work', async () => {
    const { one, vault, service, save } = await refusedComputer();
    product.plan.active = false;
    try {
      expect(await service.state(TENANT)).toMatchObject({
        target: 'vault',
        vaultOffered: false,
        vault: { writable: false, action: 'restore-first' },
        restore: { vault: { needsCode: false } },
      });
      expect(
        await service.update(TENANT, {
          target: 'folder',
          folder: join(root, 'drive'),
        }),
      ).toMatchObject({
        vaultOffered: false,
        vault: null,
        restore: { vault: { needsCode: false } },
      });
      await save();
      write(one, 'only here');
      // The relay keeps restores open for a while.
      await service.prepareRestore(TENANT, {
        source: 'vault',
        originRetired: true,
      });
    } finally {
      await stopFollowing();
    }
    await service.close();
    await boot(one, vault);
    expect(note(one)).toBe('theirs');
    const state = await vaultOf(one, vault).state(TENANT);
    expect(state).toMatchObject({ target: 'folder' });
    const { result } = state.restore;
    expect(result).toMatchObject({ problem: null });
    expect(note({ ...one, dataRoot: result?.previous as string })).toBe(
      'only here',
    );
  });

  it('shows a refusal and its ways out whatever the target is', async () => {
    const one = computer('one');
    await boot(one);
    const service = vaultOf(one, await product.device('dev-1'));
    requireVaultRestore(one.stateRoot, 'acct-a');
    product.plan.active = false;
    expect(await service.state(TENANT)).toMatchObject({
      target: null,
      vault: { writable: false, action: 'restore-first' },
      restore: { vault: { needsCode: true } },
    });
  });

  it('restores no phone, on this computer or another, and leaves phone access off', async () => {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const phones = await phonesOf(one);
    await phones.turnOn();
    const lost = await phones.pair('Lost');
    const kept = await phones.pair('Kept');
    const identity = await phones.identity();
    const first = await product.device('dev-1');
    const service = vaultOf(one, first);
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    expect((await settled(service)).problem).toBeNull();
    await phones.revoke(lost.id);
    await phones.close();
    await service.close();

    // Another computer: no phone was ever paired with it.
    const two = computer('two');
    await boot(two);
    const second = await product.device('dev-2');
    const other = vaultOf(two, second);
    await other.prepareRestore(TENANT, {
      source: 'vault',
      code,
      originRetired: true,
    });
    await other.close();
    await boot(two, second);
    expect(note(two)).toBe('mine');
    const there = await phonesOf(two);
    expect(await there.state()).toMatchObject({
      enabled: false,
      running: false,
      phones: [],
    });
    await there.turnOn();
    expect(await there.identity()).not.toEqual(identity);
    expect(await there.asks(lost.credential)).toBe(401);
    expect(await there.asks(kept.credential)).toBe(401);
    await there.close();

    // The first computer again, after the other one published something newer.
    write(two, 'later');
    const newer = vaultOf(two, second);
    await newer.run(TENANT);
    expect((await settled(newer)).problem).toBeNull();
    await newer.close();
    const again = vaultOf(one, first);
    await again.prepareRestore(TENANT, {
      source: 'vault',
      originRetired: true,
    });
    await again.close();
    await boot(one, first);
    expect(note(one)).toBe('later');
    const here = await phonesOf(one);
    expect(await here.state()).toMatchObject({
      enabled: false,
      running: false,
      phones: [{ id: kept.id }],
    });
    await here.turnOn();
    expect(await here.asks(lost.credential)).toBe(401);
    expect(await here.asks(kept.credential)).toBe(200);
  });

  it('restores no app token and no session, on this computer or another', async () => {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const { lost, kept, session, signedOut } = await whileOpen(
      one,
      async (app) => ({
        signedOut: await app.signIn(),
        session: await app.signIn(),
        lost: await app.issue(),
        kept: await app.issue(),
      }),
    );
    const first = await product.device('dev-1');
    const service = vaultOf(one, first);
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    expect((await settled(service)).problem).toBeNull();
    await service.close();
    await whileOpen(one, async (app) => {
      await app.revoke(lost.id);
      await app.signOut(signedOut);
    });

    // Another computer: nothing issued on the first one opens it.
    const two = computer('two');
    await boot(two);
    const second = await product.device('dev-2');
    const other = vaultOf(two, second);
    await other.prepareRestore(TENANT, {
      source: 'vault',
      code,
      originRetired: true,
    });
    await other.close();
    await boot(two, second);
    expect(note(two)).toBe('mine');
    await whileOpen(two, async (app) => {
      for (const { token } of [lost, kept])
        expect(await app.accepts(token)).toBe(false);
      for (const id of [signedOut, session])
        expect(await app.signedIn(id)).toBe(false);
      // The owner is not locked out: they sign in and issue their own.
      expect(await app.signedIn(await app.signIn())).toBe(true);
      expect(await app.accepts((await app.issue()).token)).toBe(true);
    });

    // The first computer again, after the other one published something newer.
    write(two, 'later');
    const newer = vaultOf(two, second);
    await newer.run(TENANT);
    expect((await settled(newer)).problem).toBeNull();
    await newer.close();
    const again = vaultOf(one, first);
    await again.prepareRestore(TENANT, {
      source: 'vault',
      originRetired: true,
    });
    await again.close();
    await boot(one, first);
    expect(note(one)).toBe('later');
    await whileOpen(one, async (app) => {
      expect(await app.accepts(lost.token)).toBe(false);
      expect(await app.accepts(kept.token)).toBe(true);
      expect(await app.signedIn(signedOut)).toBe(false);
      expect(await app.signedIn(session)).toBe(true);
    });
  });

  it('puts back nothing that was revoked since, when a start has to undo a restore the app already ran on', async () => {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const { lost, kept } = await whileOpen(one, async (app) => ({
      lost: await app.issue(),
      kept: await app.issue(),
    }));
    const first = await product.device('dev-1');
    const service = vaultOf(one, first);
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    expect((await settled(service)).problem).toBeNull();
    await service.close();

    // Another computer publishes something newer, so the first has a restore.
    const two = computer('two');
    await boot(two);
    const second = await product.device('dev-2');
    const other = vaultOf(two, second);
    await other.prepareRestore(TENANT, {
      source: 'vault',
      code,
      originRetired: true,
    });
    await other.close();
    await boot(two, second);
    write(two, 'later');
    const newer = vaultOf(two, second);
    await newer.run(TENANT);
    expect((await settled(newer)).problem).toBeNull();
    await newer.close();

    const again = vaultOf(one, first);
    await again.prepareRestore(TENANT, {
      source: 'vault',
      originRetired: true,
    });
    await again.close();
    const request = await readRestoreRequest(one.stateRoot);
    if (!request) throw new Error('no restore was prepared');
    await boot(one, first);
    expect(note(one)).toBe('later');
    const { restored } = (await readBackupSettings(one.stateRoot)).saved;
    expect(restored).toMatchObject({ problem: null });
    const previous = restored?.previous ?? null;
    expect(previous).not.toBeNull();
    // As a start leaves it whose result could not be saved: the data is in
    // place and the request still says so.
    const installationId = (root: string) =>
      inspectDataRootInstallation(join(root, 'secrets')).installationId;
    writeRestoreRequest(one.stateRoot, {
      ...request,
      attempts: 1,
      installed: {
        previous,
        installationId: installationId(one.dataRoot),
        replacedId: installationId(previous as string),
      },
    });

    // The app runs on the restored data, and the owner revokes a token.
    await whileOpen(one, async (app) => {
      expect(await app.accepts(lost.token)).toBe(true);
      await app.revoke(lost.id);
    });
    write(one, 'written since');
    // As the running app does at its first write.
    await admitVaultWrite({ stateRoot: one.stateRoot });

    // The next start finds local writes the vault does not have, and undoes
    // the restore.
    await boot(one, first);
    expect(await readRestoreRequest(one.stateRoot)).toBeNull();
    // The old data is back, with the access of now, not of then.
    expect(note(one)).toBe('mine');
    await whileOpen(one, async (app) => {
      expect(await app.accepts(lost.token)).toBe(false);
      expect(await app.accepts(kept.token)).toBe(true);
    });
    // What was written on the restored data is set aside, not deleted.
    const beside = dirname(one.dataRoot);
    const setAside = readdirSync(beside)
      .filter((name) => name.includes('.previous-'))
      .filter((name) => statSync(join(beside, name)).isDirectory())
      .map((name) => note({ ...one, dataRoot: join(beside, name) }));
    expect(setAside).toContain('written since');
  });

  it('a restore from the vault leaves a computer that backs up to a folder writable', async () => {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const service = vaultOf(one, await product.device('dev-1'));
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    await settled(service);

    const two = computer('two');
    await boot(two);
    const other = vaultOf(two, await product.device('dev-2'));
    await other.update(TENANT, {
      target: 'folder',
      folder: join(root, 'drive'),
    });
    await other.prepareRestore(TENANT, {
      source: 'vault',
      code,
      originRetired: true,
    });
    await other.cancelRestore(TENANT);
    expect(recordedVaultWriterStatus(two.stateRoot).writable).toBe(true);
  });

  it('stays writable when the relay does not answer the vault that was just chosen', async () => {
    const one = computer('one');
    await boot(one);
    const vault = await product.device('dev-1');
    const runtime = {
      applicationStateRoot: () => one.stateRoot,
      vaultWriterStatus: async () => recordedVaultWriterStatus(one.stateRoot),
      admitVaultWrite: () => admitVaultWrite({ stateRoot: one.stateRoot }),
    };
    const service = serve(one, {
      vault,
      granted,
      writerStatus: () => vaultStatusNow(runtime),
      follow: () =>
        followChosenVault(one, () => vaultWriterConnection(one, vault)),
    });
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    product.net.down = true;
    await service.confirmCode(TENANT, code);
    try {
      await admitAppWrite(runtime);
      // And the page does not claim that another device has newer data.
      // Nor would the next start, still without an answer.
      expect(recordedVaultWriterStatus(one.stateRoot).writable).toBe(true);
      expect((await settled(service)).vault).toMatchObject({
        writable: true,
        action: null,
        issue: 'relay-unavailable',
      });
    } finally {
      await stopFollowing();
      product.net.down = false;
    }
  });

  it('keeps what a joined computer wrote before the relay first answered, and says so', async () => {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const service = vaultOf(one, await product.device('dev-1'));
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    await settled(service);
    await service.close();

    const two = computer('two');
    await boot(two);
    const vault = await product.device('dev-2');
    const runtime = {
      applicationStateRoot: () => two.stateRoot,
      vaultWriterStatus: async () => recordedVaultWriterStatus(two.stateRoot),
      admitVaultWrite: () => admitVaultWrite({ stateRoot: two.stateRoot }),
    };
    const follow = () =>
      followChosenVault(two, () => vaultWriterConnection(two, vault));
    const other = serve(two, {
      vault,
      granted,
      writerStatus: () => vaultStatusNow(runtime),
    });
    await other.update(TENANT, { target: 'vault' });
    await other.confirmCode(TENANT, code);
    await settled(other);
    // As if nobody had seen yet that the account has data.
    clearVaultWriterRecord(two.stateRoot);
    product.net.down = true;
    try {
      await follow();
      await admitAppWrite(runtime);
      write(two, 'only here');
    } finally {
      await stopFollowing();
      product.net.down = false;
    }
    // The next start reaches the relay.
    try {
      await follow();
      await expect(admitAppWrite(runtime)).rejects.toMatchObject({
        vaultState: 'must-restore',
      });
      expect((await other.state(TENANT)).vault).toMatchObject({
        chain: 'unfollowed',
        writable: false,
        action: 'restore-first',
        pending: true,
      });
      expect(note(two)).toBe('only here');
      await other.prepareRestore(TENANT, {
        source: 'vault',
        originRetired: true,
      });
    } finally {
      await stopFollowing();
    }
    await other.close();
    await boot(two, vault);
    expect(note(two)).toBe('mine');
    // The page names the place of what was replaced.
    const { result } = (await vaultOf(two, vault).state(TENANT)).restore;
    expect(result).toMatchObject({ problem: null });
    expect(note({ ...two, dataRoot: result?.previous as string })).toBe(
      'only here',
    );
  });

  it('refuses another head and an undeclared move, and treats an unreachable relay as a state', async () => {
    const one = computer('one');
    await boot(one);
    write(one, 'mine');
    const vault = await product.device('dev-1');
    const service = vaultOf(one, vault);
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    await settled(service);

    const two = computer('two');
    await boot(two);
    write(two, 'theirs');
    const second = await product.device('dev-2');
    const other = vaultOf(two, second);
    await other.prepareRestore(TENANT, {
      source: 'vault',
      code,
      originRetired: true,
      expectHead: 'AAAA-AAAA-AAAA',
    });
    await other.close();
    await boot(two, second);
    expect(note(two)).toBe('theirs');
    expect(
      (await vaultOf(two, second).state(TENANT)).restore.result,
    ).toMatchObject({ problem: 'head_mismatch' });

    // Without the declaration nothing is swapped in either.
    const third = vaultOf(two, second);
    await third.prepareRestore(TENANT, { source: 'vault' });
    await third.close();
    await boot(two, second);
    expect(note(two)).toBe('theirs');
    expect(
      (await vaultOf(two, second).state(TENANT)).restore.result,
    ).toMatchObject({ problem: 'other_computer' });

    // The relay goes away: a state, not a stop. Local work goes on.
    product.net.down = true;
    clock += DAY;
    process.env.SMRT_DATA_DIR = one.dataRoot;
    const start = Date.now();
    await service.tick();
    expect(Date.now() - start).toBeLessThan(30_000);
    expect(await service.state(TENANT)).toMatchObject({
      problem: { code: 'vault_unreachable' },
      vault: { writable: true },
    });
    await expect(
      service.prepareRestore(TENANT, { source: 'vault' }),
    ).rejects.toEqual(refusal('vault_unreachable'));
    write(one, 'still writing');
    expect(note(one)).toBe('still writing');
  });
});

describe('the vault’s history', () => {
  let product: Awaited<ReturnType<typeof vaultProduct>>;
  beforeEach(async () => {
    product = await vaultProduct();
  });
  afterEach(() => product.relay.close());
  const open = (place: BackupPlace, vault: VaultService) =>
    serve(place, { vault, granted: async () => true });
  async function enrol(place: BackupPlace, vault: VaultService) {
    await boot(place);
    write(place, 'one');
    const service = open(place, vault);
    await service.update(TENANT, { target: 'vault' });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    expect((await settled(service)).problem).toBeNull();
    return { service, code };
  }

  it('an older or another history is refused now and at the start, whatever was accepted', async () => {
    const one = computer('one');
    const first = await product.device('dev-1');
    const { service, code } = await enrol(one, first);
    write(one, 'two');
    await service.run(TENANT);
    expect((await settled(service)).problem).toBeNull();
    const refused = async (reason: string, sequence: number) => {
      process.env.SMRT_DATA_DIR = one.dataRoot;
      const now = open(one, first);
      await expect(
        now.prepareRestore(TENANT, {
          source: 'vault',
          acceptUnverifiedHead: true,
          originRetired: true,
        }),
      ).rejects.toEqual(refusal(reason));
      await now.close();
      // As if it had passed the first look: the start judges it again.
      writeRestoreRequest(one.stateRoot, {
        v: 1,
        dataRoot: one.dataRoot,
        attempts: 0,
        snapshotAt: null,
        originRetired: false,
        source: {
          kind: 'vault',
          accountId: 'acct-a',
          sequence,
          acceptUnverifiedHead: true,
        },
      });
      await boot(one, first);
      expect(note(one)).toBe('two');
      expect(
        (await readBackupSettings(one.stateRoot)).saved.restored,
      ).toMatchObject({ problem: reason });
    };
    await service.close();
    await product.relay.relay.resetHighWater('acct-a', 1, {
      removeSnapshotsAbove: true,
    });
    await refused('head_rolled_back', 1);

    // Another device goes on from there: the same number, another history.
    const two = computer('two');
    await boot(two);
    const second = await product.device('dev-2');
    const other = open(two, second);
    await other.prepareRestore(TENANT, {
      source: 'vault',
      code,
      originRetired: true,
    });
    await other.close();
    await boot(two, second);
    expect(note(two)).toBe('one');
    write(two, 'elsewhere');
    const after = open(two, second);
    await after.run(TENANT);
    expect((await settled(after)).problem).toBeNull();
    await after.close();
    await refused('head_forked', 2);
  });

  it('makes a backup that a key change still owes, even with no schedule', async () => {
    const one = computer('one');
    const { service } = await enrol(one, await product.device('dev-1'));
    await service.update(TENANT, { schedule: 'off' });
    const before = (await service.state(TENANT)).last?.at;
    expect((await service.state(TENANT)).nextRunAt).toBeNull();
    // The marker the CLI leaves when a rotation was cut off.
    const marker = join(one.stateRoot, 'vault-backup-owed.json');
    writeFileSync(marker, '{"schemaVersion":1,"publishOwed":true}\n', {
      mode: 0o600,
    });
    clock += 60_000;
    product.published.records = undefined;
    product.net.down = true;
    await service.tick();
    expect(existsSync(marker)).toBe(true);
    expect((await service.state(TENANT)).nextRunAt).toBe(
      new Date(clock + 5 * 60_000).toISOString(),
    );
    product.net.down = false;
    clock += 5 * 60_000;
    await service.tick();
    expect(existsSync(marker)).toBe(false);
    expect(product.published.records).toBeDefined();
    const state = await service.state(TENANT);
    expect(state).toMatchObject({ problem: null, nextRunAt: null });
    expect(state.last?.at).not.toBe(before);
  });
});

describe('the request bodies', () => {
  it('take the owner’s choices and nothing else', () => {
    for (const body of [
      {},
      { target: 'drive' },
      { folder: 1 },
      { schedule: 'hourly' },
      { code: 'x' },
    ])
      expect(() => parseBackupChanges(body)).toThrow();
    expect(parseBackupChanges({ target: null })).toEqual({ target: null });
    for (const body of [
      {},
      { source: 'folder' },
      { source: 'vault', discardLocal: true },
      { source: 'vault', originRetired: 'yes' },
    ])
      expect(() => parseRestoreChoice(body)).toThrow();
  });

  it('name each account’s own directory', async () => {
    expect(setDirname('a')).not.toBe(setDirname('b'));
    // Two changes at once are both kept.
    const place = computer('one');
    await Promise.all([
      changeBackupSettings(place.stateRoot, () => ({ schedule: 'weekly' })),
      changeBackupSettings(place.stateRoot, () => ({ vaultGranted: true })),
    ]);
    expect((await readBackupSettings(place.stateRoot)).saved).toMatchObject({
      schedule: 'weekly',
      vaultGranted: true,
    });
  });
});

describe('the hosted service', () => {
  const ORIGIN = 'https://service.example';
  const issuer = generateKeyPairSync('ed25519');
  let relay: Harness;
  /** One-time codes and the account each of them opens. */
  let codes: Map<string, string>;
  let features: string[];
  let records: Map<string, { value: string; revision: number }>;
  let sent: string[];
  let down: boolean;
  /** Runs once, before the next records are published. */
  let meanwhile: (() => Promise<unknown>) | undefined;

  beforeEach(async () => {
    relay = await createHarness({
      entitled: ['acct-a', 'acct-b'],
      policy: {
        quota: { maxBytes: 50_000_000, maxSnapshots: 20 },
        retention: { keepLast: 10, keepWithinMs: 0 },
        limits: {
          maxChunkBytes: 8 * 1024 * 1024,
          uploadTtlMs: 60_000,
          maxClockSkewMs: 30_000,
          leaseTtlMs: 30_000,
        },
      },
    });
    codes = new Map([
      ['CODE-1', 'acct-a'],
      ['CODE-2', 'acct-a'],
      ['CODE-3', 'acct-a'],
      ['CODE-NEW', 'acct-b'],
    ]);
    features = [BACKUP_VAULT_FEATURE];
    records = new Map();
    sent = [];
    down = false;
    meanwhile = undefined;
  });
  afterEach(() => relay.close());

  /** The account service's contract; the relay checks the signatures. */
  const account = (async (input, init) => {
    const { pathname } = new URL(String(input));
    const headers = new Headers(init?.headers);
    const method = init?.method ?? 'GET';
    sent.push(`${method} ${pathname}`);
    if (down) throw new TypeError('fetch failed');
    const body = init?.body
      ? JSON.parse(Buffer.from(init.body as Uint8Array).toString('utf8'))
      : {};
    if (pathname === '/account/v1/enrol') {
      const accountId = codes.get(body.code);
      if (!accountId)
        return Response.json({ error: 'enrolment_refused' }, { status: 403 });
      codes.delete(body.code);
      await registerDevice(relay, { accountId, ...body });
      return Response.json(
        {
          accountId,
          deviceId: body.deviceId,
          vaultUrl: ORIGIN,
          entitlementKeyId: 'key-1',
        },
        { status: 201 },
      );
    }
    const accountId = headers.get('x-vault-account') as string;
    if (pathname === '/account/v1/entitlements')
      return Response.json(
        signDeviceEntitlementSnapshot(
          {
            accountId,
            deviceId: headers.get('x-vault-device') as string,
            featureKeys: features,
            issuedAt: Date.now(),
            expiresAt: Date.now() + 86_400_000,
            keyId: 'key-1',
          },
          issuer.privateKey,
        ),
      );
    if (method === 'PUT') {
      const other = meanwhile;
      meanwhile = undefined;
      await other?.();
    }
    const held = records.get(accountId);
    if (method === 'GET')
      return held
        ? Response.json({
            records: JSON.parse(held.value),
            revision: held.revision,
          })
        : Response.json({ error: 'no_records' }, { status: 404 });
    const value = JSON.stringify(body.records);
    if (held?.value === value)
      return Response.json({ revision: held.revision });
    if (body.baseRevision !== (held?.revision ?? 0))
      return Response.json({ error: 'records_conflict' }, { status: 409 });
    records.set(accountId, { value, revision: body.baseRevision + 1 });
    return Response.json({ revision: body.baseRevision + 1 });
  }) as typeof fetch;

  /** One computer with the app: the real client, as the host wires it. */
  async function open(name: string) {
    const place = computer(name);
    await boot(place);
    const client = createServiceAccountClient({
      origin: ORIGIN,
      trustedKeys: {
        'key-1': issuer.publicKey
          .export({ format: 'pem', type: 'spki' })
          .toString(),
      },
      keyStore: backupKeyStore(place),
      stateDirectory: place.stateRoot,
      fetch: account,
    });
    const vault: VaultService = {
      url: RELAY,
      host: {
        ...client,
        fetch: (async (input, init) => {
          relay.clock.now = Date.now();
          return relay.relay.handle(
            new Request(String(input), init as RequestInit),
          );
        }) as typeof fetch,
      },
    };
    const reopen = () =>
      serve(place, {
        vault,
        account: () => client,
        granted: async () =>
          (await client.status(BACKUP_VAULT_FEATURE)).state === 'connected',
        writerStatus: async () => recordedVaultWriterStatus(place.stateRoot),
        leave: async () => leaveVaultAccount({ stateRoot: place.stateRoot }),
      });
    return { place, vault, client, service: reopen(), reopen };
  }
  const connected = async (name: string, code: string) => {
    const one = await open(name);
    await one.service.connect(TENANT, code);
    await one.service.update(TENANT, { target: 'vault' });
    return one;
  };

  it('sends nothing until a code is entered, and says what the service answered', async () => {
    const { service } = await open('one');
    expect(await service.state(TENANT)).toMatchObject({
      account: { state: 'not_connected', pending: false },
      vaultOffered: false,
      restore: { vault: null },
    });
    await service.tick();
    expect(sent).toEqual([]);

    await expect(service.connect(TENANT, 'CODE-X')).rejects.toEqual(
      refusal('connect_code'),
    );
    down = true;
    await expect(service.connect(TENANT, 'CODE-1')).rejects.toEqual(
      refusal('service_unreachable'),
    );
    expect((await service.state(TENANT)).account).toEqual({
      state: 'not_connected',
      pending: true,
    });
    down = false;
    features = [];
    // Finished without the code; the plan has no backup yet.
    expect(await service.connect(TENANT)).toMatchObject({
      account: { state: 'not_included', pending: false },
      vaultOffered: false,
      // Restores outlive the plan.
      restore: { vault: { needsCode: true } },
    });
    features = [BACKUP_VAULT_FEATURE];
    expect(await service.connect(TENANT)).toMatchObject({
      account: { state: 'connected' },
      vaultOffered: true,
    });
    sent = [];
    expect(await service.disconnect(TENANT)).toMatchObject({
      account: { state: 'not_connected' },
      vaultOffered: false,
    });
    expect(sent).toEqual([]);
  });

  it('says when the service may still hold this computer, until another code', async () => {
    const { service, client } = await connected('one', 'CODE-1');
    const changed = vi.fn();
    const undo = onServiceAccountChange(changed);
    const { disconnect } = client;
    vi.spyOn(client, 'disconnect').mockImplementation(async () => {
      await disconnect();
      return { desktop: 'unconfirmed' };
    });
    expect((await service.disconnect(TENANT)).account).toEqual({
      state: 'not_connected',
      pending: false,
      mayBeHeld: true,
    });
    expect((await service.connect(TENANT, 'CODE-2')).account).toEqual({
      state: 'connected',
      pending: false,
    });
    expect(changed.mock.calls).toEqual([[TENANT], [TENANT]]);
    undo();
  });

  it('lets two computers join at once', async () => {
    const first = await connected('one', 'CODE-1');
    const { code } = await first.service.createCode(TENANT);
    await first.service.confirmCode(TENANT, code);
    await settled(first.service);
    const second = await connected('two', 'CODE-2');
    const third = await connected('three', 'CODE-3');

    meanwhile = () => second.service.confirmCode(TENANT, code);
    expect(await third.service.confirmCode(TENANT, code)).toMatchObject({
      code: 'kept',
    });
    expect((await second.service.state(TENANT)).code).toBe('kept');
    // Everybody is in the account, and the last to join can restore.
    const { value } = records.get('acct-a') as { value: string };
    expect(JSON.parse(value).head.devices).toHaveLength(3);
    // confirmCode starts a backup. Let it finish before requesting a restore.
    await settled(third.service);
    expect(
      (
        await third.service.prepareRestore(TENANT, {
          source: 'vault',
          originRetired: true,
        })
      ).restore.prepared,
    ).not.toBeNull();
  });

  it('gives the computer that sets the vault up second a way in', async () => {
    const first = await connected('one', 'CODE-1');
    const second = await connected('two', 'CODE-2');
    const { code } = await first.service.createCode(TENANT);
    const { code: lost } = await second.service.createCode(TENANT);
    meanwhile = () => first.service.confirmCode(TENANT, code);
    await expect(second.service.confirmCode(TENANT, lost)).rejects.toEqual(
      refusal('joined_elsewhere'),
    );
    await settled(first.service);
    expect((await second.service.state(TENANT)).code).toBe('enter');
    await expect(second.service.confirmCode(TENANT, lost)).rejects.toEqual(
      refusal('code_wrong'),
    );
    expect(await second.service.confirmCode(TENANT, code)).toMatchObject({
      code: 'kept',
    });
  });

  it('starts over with a new account after the recovery code was lost', async () => {
    const { service, place } = await connected('one', 'CODE-1');
    write(place, 'mine');
    const { code: lost } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, lost);
    expect(await settled(service)).toMatchObject({ problem: null });
    const other = await connected('two', 'CODE-2');
    await other.service.prepareRestore(TENANT, {
      source: 'vault',
      code: lost,
      originRetired: true,
    });
    await other.service.close();
    await boot(other.place, other.vault);
    other.service = other.reopen();

    process.env.SMRT_DATA_DIR = place.dataRoot;
    // Long in use: a new account takes no such high first number.
    await changeBackupSettings(place.stateRoot, ({ sequences }) => ({
      sequences: { ...sequences, vault: '5000' },
    }));
    await service.disconnect(TENANT);
    expect(await service.connect(TENANT, 'CODE-NEW')).toMatchObject({
      target: 'vault',
      code: 'create',
      last: null,
      vault: { chain: 'unfollowed', writable: true },
    });
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    expect(await settled(service)).toMatchObject({
      problem: null,
      code: 'kept',
      last: { target: 'vault' },
      vault: { chain: 'followed' },
    });

    // The other computer of the lost account comes along, data and all.
    await other.service.disconnect(TENANT);
    codes.set('CODE-NEW-2', 'acct-b');
    expect(await other.service.connect(TENANT, 'CODE-NEW-2')).toMatchObject({
      code: 'enter',
    });
    await expect(other.service.confirmCode(TENANT, lost)).rejects.toEqual(
      refusal('code_wrong'),
    );
    await other.service.confirmCode(TENANT, code);
    expect(await settled(other.service)).toMatchObject({
      code: 'kept',
      vault: { writable: false, action: 'restore-first' },
    });
    await other.service.prepareRestore(TENANT, {
      source: 'vault',
      originRetired: true,
    });
    await other.service.close();
    await boot(other.place, other.vault);
    expect(note(other.place)).toBe('mine');
  });

  it('goes on with the same account after it was disconnected', async () => {
    const { service } = await connected('one', 'CODE-1');
    const { code } = await service.createCode(TENANT);
    await service.confirmCode(TENANT, code);
    await settled(service);
    await service.disconnect(TENANT);
    await service.connect(TENANT, 'CODE-2');
    await service.run(TENANT);
    expect(await settled(service)).toMatchObject({
      code: 'kept',
      problem: null,
      vault: { writable: true },
    });
  });
});
