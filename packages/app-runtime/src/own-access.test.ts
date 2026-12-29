import { randomBytes } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureLocalMcpTokenTable } from './local-mcp-tokens.js';
import { keepOwnAccess, leaveOutIssuedAccess } from './own-access.js';

const T0 = '2026-01-01T00:00:00.000Z';
const FAR = '2126-01-01T00:00:00.000Z';
let base: string;
let live: string;
let candidate: string;
let seed: string;

const file = (root: string) => join(root, 'application.sqlite');
const open = <T>(root: string, run: (db: DatabaseSync) => T): T => {
  const db = new DatabaseSync(file(root), {
    enableForeignKeyConstraints: false,
  });
  try {
    return run(db);
  } finally {
    db.close();
  }
};

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'own-access-'));
  live = join(base, 'live');
  candidate = join(base, 'candidate');
  seed = `${randomBytes(32).toString('base64url')}\n`;
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const adapter = (db: DatabaseSync) =>
  ({
    query: async (sql: string) => ({ rows: db.prepare(sql).all() }),
  }) as unknown as DatabaseInterface;

/** A data root with one person, and the tables of a current release. */
async function dataRoot(root: string, owner = 'owner', key = seed) {
  mkdirSync(join(root, 'secrets'), { recursive: true, mode: 0o700 });
  writeFileSync(join(root, 'secrets', 'application.secret'), key, {
    mode: 0o600,
  });
  const db = new DatabaseSync(file(root));
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, status TEXT NOT NULL, principal_kind TEXT);
    CREATE TABLE memberships (id TEXT, user_id TEXT, tenant_id TEXT, role_id TEXT, status TEXT);
    CREATE TABLE tenants (id TEXT PRIMARY KEY, slug TEXT, status TEXT, parent_tenant_id TEXT);
    CREATE TABLE permissions (id TEXT, slug TEXT);
    CREATE TABLE role_permissions (role_id TEXT, permission_id TEXT);
    CREATE TABLE membership_overrides (membership_id TEXT, permission_id TEXT, effect TEXT);
    CREATE TABLE tenant_permission_overrides (tenant_id TEXT, permission_id TEXT, effect TEXT);
    CREATE TABLE groups (id TEXT, tenant_id TEXT);
    CREATE TABLE group_members (group_id TEXT, user_id TEXT);
    CREATE TABLE group_roles (group_id TEXT, role_id TEXT);
    CREATE TABLE _smrt_local_owner_bootstrap (
      slot INTEGER PRIMARY KEY, token_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
      consumed_at TEXT, created_at TEXT NOT NULL
    );
    INSERT INTO tenants VALUES ('tenant', 'default', 'active', NULL);
    INSERT INTO permissions VALUES ('owns', 'installation.owner'), ('reads', 'notes.read');
    INSERT INTO role_permissions VALUES
      ('owner-role', 'owns'), ('owner-role', 'reads'), ('member-role', 'reads');
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users (id),
      tenant_id TEXT REFERENCES tenants (id),
      status TEXT NOT NULL,
      device_enrollment_binding TEXT,
      parent_session_id TEXT REFERENCES sessions (id)
    );
    CREATE TABLE note (value TEXT);
    INSERT INTO note VALUES ('${root === live ? 'live' : 'restored'}');
  `);
  db.prepare("INSERT INTO users VALUES (?, 'active', NULL)").run(owner);
  db.prepare(
    "INSERT INTO memberships VALUES ('m', ?, 'tenant', 'owner-role', 'active')",
  ).run(owner);
  await ensureLocalMcpTokenTable(adapter(db));
  db.close();
}

const token = (
  root: string,
  id: string,
  set: {
    hash?: string;
    revoked?: boolean;
    expires?: string;
    holder?: string;
    user?: string;
  } = {},
) =>
  open(root, (db) =>
    db
      .prepare(
        `INSERT INTO _smrt_local_mcp_tokens
          (id, token_hash, user_id, tenant_id, scopes, created_at, expires_at, revoked_at, holder, sliding)
         VALUES (?, ?, ?, 'tenant', '["a.b"]', ?, ?, ?, ?, 1)`,
      )
      .run(
        id,
        set.hash ?? `hash-${id}`,
        set.user ?? 'owner',
        T0,
        set.expires ?? FAR,
        set.revoked ? T0 : null,
        set.holder ?? null,
      ),
  );

const session = (root: string, id: string, status = 'active', user = 'owner') =>
  open(root, (db) =>
    db
      .prepare('INSERT INTO sessions (id, user_id, status) VALUES (?, ?, ?)')
      .run(id, user, status),
  );

const tokens = (root: string) =>
  open(root, (db) =>
    db
      .prepare(
        'SELECT id, token_hash, expires_at, revoked_at FROM _smrt_local_mcp_tokens ORDER BY id',
      )
      .all()
      .map((row) => ({ ...row })),
  );
const sessions = (root: string) =>
  open(root, (db) =>
    db
      .prepare('SELECT id, status FROM sessions ORDER BY id')
      .all()
      .map(({ id, status }) => [id, status]),
  );
const note = (root: string) =>
  open(root, (db) => db.prepare('SELECT value FROM note').get()?.value);

const phone = (id: string, userId: string | null) => ({
  id,
  pairedBy: userId && { userId, tenantId: 'tenant' },
});
const devices = (root: string) => join(root, 'lan', 'lan-devices.json');
const phones = (root: string, list: ReturnType<typeof phone>[]) => {
  mkdirSync(join(root, 'lan'), { recursive: true, mode: 0o700 });
  writeFileSync(devices(root), JSON.stringify({ v: 1, devices: list }));
};
const paired = (root: string): string[] =>
  existsSync(devices(root))
    ? JSON.parse(readFileSync(devices(root), 'utf8')).devices.map(
        ({ id }: { id: string }) => id,
      )
    : [];

describe('keepOwnAccess', () => {
  it('replaces the snapshot’s tokens and sessions by this computer’s, whatever they are now', async () => {
    await dataRoot(live);
    await dataRoot(candidate);
    for (const id of ['kept', 'revoked', 'backup-only', 'expired']) {
      token(candidate, id);
      session(candidate, id);
    }
    // The same slot, issued again since the backup: only the new bearer works.
    token(candidate, 'rotated', { hash: 'old', holder: 'laptop' });
    token(live, 'kept');
    token(live, 'revoked', { revoked: true });
    token(live, 'expired', { expires: T0 });
    token(live, 'rotated', { hash: 'new', holder: 'laptop' });
    token(live, 'later');
    session(live, 'kept');
    session(live, 'revoked', 'revoked');
    session(live, 'later');
    const before = tokens(live);
    const bytes = readFileSync(file(live));

    // Repeated by a start that was cut off.
    for (let start = 0; start < 2; start += 1) {
      await keepOwnAccess(candidate, live);
      expect(tokens(candidate)).toEqual(before);
      expect(sessions(candidate)).toEqual([
        ['kept', 'active'],
        ['later', 'active'],
        ['revoked', 'revoked'],
      ]);
      expect(note(candidate)).toBe('restored');
    }
    expect(readFileSync(file(live))).toEqual(bytes);
    expect(before.map(({ id }) => id)).toEqual([
      'expired',
      'kept',
      'later',
      'revoked',
      'rotated',
    ]);
  });

  it('keeps nothing of a backup from another installation', async () => {
    await dataRoot(live, 'owner-here');
    await dataRoot(
      candidate,
      'owner-there',
      `${randomBytes(32).toString('base64url')}\n`,
    );
    token(candidate, 'there', { user: 'owner-there' });
    session(candidate, 'there', 'active', 'owner-there');
    token(live, 'here', { user: 'owner-here' });
    session(live, 'here', 'active', 'owner-here');
    await keepOwnAccess(candidate, live);
    expect(tokens(candidate)).toEqual([]);
    expect(sessions(candidate)).toEqual([]);
  });

  it('keeps no row for a tenant the backup does not know', async () => {
    await dataRoot(live);
    await dataRoot(candidate);
    token(live, 'here');
    session(live, 'here');
    open(live, (db) => db.exec("UPDATE sessions SET tenant_id = 'tenant'"));
    open(candidate, (db) => db.exec('DELETE FROM tenants'));
    await keepOwnAccess(candidate, live);
    expect(tokens(candidate)).toEqual([]);
    expect(sessions(candidate)).toEqual([]);
  });

  it('keeps no row this computer refuses because the account is not active', async () => {
    for (const [change, left] of [
      ["UPDATE users SET status = 'suspended'", []],
      ["UPDATE memberships SET status = 'suspended'", [['here', 'active']]],
    ] as const) {
      for (const root of [live, candidate]) {
        rmSync(root, { recursive: true, force: true });
        await dataRoot(root);
        token(root, 'here');
        session(root, 'here');
      }
      open(live, (db) => db.exec(change));
      await keepOwnAccess(candidate, live);
      expect(tokens(candidate)).toEqual([]);
      expect(sessions(candidate)).toEqual(left);
    }
  });

  const DENY = "INSERT INTO membership_overrides VALUES ('m', 'owns', 'deny')";
  const DEMOTE = "UPDATE memberships SET role_id = 'member-role'";
  const TENANT_DENY =
    "INSERT INTO tenant_permission_overrides VALUES ('tenant', 'owns', 'deny')";
  const GRANT =
    "INSERT INTO membership_overrides VALUES ('m', 'owns', 'grant')";
  const GROUP = `INSERT INTO groups VALUES ('g', 'tenant');
    INSERT INTO group_members VALUES ('g', 'owner');
    INSERT INTO group_roles VALUES ('g', 'owner-role')`;
  it.each([
    ['another role', DEMOTE, false],
    ['the permission denied', DENY, false],
    ['the permission denied to the tenant', TENANT_DENY, false],
    ['no role', 'UPDATE memberships SET role_id = NULL', false],
    [
      'a suspended membership',
      "UPDATE memberships SET status = 'suspended'",
      false,
    ],
    ['a suspended tenant', "UPDATE tenants SET status = 'suspended'", false],
    ['a tenant above it', "UPDATE tenants SET parent_tenant_id = 'up'", false],
    ['a grant and a denial', `${DEMOTE}; ${GRANT}; ${DENY}`, false],
    ['a grant of their own', `${DEMOTE}; ${GRANT}`, true],
    ['a grant over the tenant’s denial', `${TENANT_DENY}; ${GRANT}`, true],
    ['the permission through a group', `${DEMOTE}; ${GROUP}`, true],
    [
      'a group of another tenant',
      `${DEMOTE}; ${GROUP}; UPDATE groups SET tenant_id = 'other'`,
      false,
    ],
    ['no permission of that name', 'DELETE FROM permissions', false],
  ])('keeps keys and phones only of a person who owns the installation here now: %s', async (_name, change, owns) => {
    await dataRoot(live);
    await dataRoot(candidate);
    token(live, 'here');
    session(live, 'here');
    phones(live, [phone('mine', 'owner'), phone('nobody’s', null)]);
    phones(candidate, [phone('snapshot', 'owner')]);
    open(live, (db) => db.exec(change));
    await keepOwnAccess(candidate, live);
    expect(tokens(candidate).map(({ id }) => id)).toEqual(owns ? ['here'] : []);
    expect(paired(candidate)).toEqual(owns ? ['mine'] : []);
    // A session acts with the person's own role, whatever that is.
    expect(sessions(candidate)).toEqual([['here', 'active']]);
  });

  it('keeps no phone of another installation, or of data it cannot read', async () => {
    await dataRoot(live);
    phones(live, [phone('mine', 'owner')]);
    await dataRoot(
      candidate,
      'owner',
      `${randomBytes(32).toString('base64url')}\n`,
    );
    await keepOwnAccess(candidate, live);
    expect(paired(candidate)).toEqual([]);
    rmSync(candidate, { recursive: true, force: true });
    await dataRoot(candidate);
    writeFileSync(file(live), 'not a database');
    await keepOwnAccess(candidate, live);
    expect(paired(candidate)).toEqual([]);
  });

  it('ends the recovery link the snapshot holds, and leaves the setup of an unclaimed app', async () => {
    await dataRoot(live);
    for (const [consumed, left] of [
      [`'${T0}'`, ''],
      ['NULL', 'link'],
    ]) {
      rmSync(candidate, { recursive: true, force: true });
      await dataRoot(candidate);
      open(candidate, (db) =>
        db.exec(
          `INSERT INTO _smrt_local_owner_bootstrap VALUES (1, 'link', '${FAR}', ${consumed}, '${T0}')`,
        ),
      );
      await keepOwnAccess(candidate, live);
      expect(
        open(candidate, (db) =>
          db
            .prepare(
              'SELECT token_hash, consumed_at FROM _smrt_local_owner_bootstrap',
            )
            .get(),
        ),
      ).toEqual({
        token_hash: left,
        consumed_at: consumed === 'NULL' ? null : T0,
      });
    }
  });

  it('keeps no session that says more than an older backup can hold', async () => {
    await dataRoot(live);
    await dataRoot(candidate);
    session(live, 'plain');
    session(live, 'device');
    open(live, (db) =>
      db.exec(
        "UPDATE sessions SET device_enrollment_binding = '{}' WHERE id = 'device'",
      ),
    );
    open(candidate, (db) =>
      db.exec('ALTER TABLE sessions DROP COLUMN device_enrollment_binding'),
    );
    await keepOwnAccess(candidate, live);
    expect(sessions(candidate)).toEqual([['plain', 'active']]);
  });

  it('keeps nothing of another installation, though the ids of the people are the same', async () => {
    await dataRoot(live);
    await dataRoot(
      candidate,
      'owner',
      `${randomBytes(32).toString('base64url')}\n`,
    );
    token(live, 'here');
    session(live, 'here');
    await keepOwnAccess(candidate, live);
    expect(tokens(candidate)).toEqual([]);
    expect(sessions(candidate)).toEqual([]);
  });

  it.each([
    ['no data', () => undefined],
    ['no database', () => mkdirSync(live)],
    [
      'an unreadable database',
      () => {
        mkdirSync(live);
        writeFileSync(file(live), 'not a database');
      },
    ],
  ])('lets nothing in when this computer has %s', async (_name, arrange) => {
    await dataRoot(candidate);
    token(candidate, 'there');
    session(candidate, 'there');
    arrange();
    await keepOwnAccess(candidate, live);
    expect(tokens(candidate)).toEqual([]);
    expect(sessions(candidate)).toEqual([]);
  });

  it('fits a backup from before the token table, or from before its later columns', async () => {
    await dataRoot(live);
    token(live, 'mine', { holder: 'laptop' });
    for (const older of [
      'DROP TABLE _smrt_local_mcp_tokens',
      `DROP TABLE _smrt_local_mcp_tokens;
       CREATE TABLE _smrt_local_mcp_tokens (
         id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE,
         user_id TEXT NOT NULL, tenant_id TEXT NOT NULL, scopes TEXT NOT NULL,
         label TEXT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
         revoked_at TEXT NULL);
       INSERT INTO _smrt_local_mcp_tokens VALUES
         ('old', 'old', 'owner', 'tenant', '[]', NULL, '${T0}', '${FAR}', NULL)`,
    ]) {
      rmSync(candidate, { recursive: true, force: true });
      await dataRoot(candidate);
      open(candidate, (db) => db.exec(older));
      await keepOwnAccess(candidate, live);
      expect(tokens(candidate)).toEqual(tokens(live));
    }
    // Neither side needs it: the app makes it at the next start.
    rmSync(candidate, { recursive: true, force: true });
    await dataRoot(candidate);
    open(candidate, (db) => db.exec('DROP TABLE _smrt_local_mcp_tokens'));
    open(live, (db) => db.exec('DROP TABLE _smrt_local_mcp_tokens'));
    await keepOwnAccess(candidate, live);
    expect(note(candidate)).toBe('restored');
  });

  it('drops rows that do not fit the backup’s table instead of failing the restore', async () => {
    await dataRoot(live);
    await dataRoot(candidate);
    session(live, 'here');
    token(live, 'here');
    open(candidate, (db) =>
      db.exec(`DROP TABLE sessions;
        CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT, status TEXT, needed TEXT NOT NULL);
        INSERT INTO sessions VALUES ('there', 'owner', 'active', 'x')`),
    );
    await keepOwnAccess(candidate, live);
    expect(sessions(candidate)).toEqual([]);
    expect(tokens(candidate)).toHaveLength(1);
  });

  it('sees a revocation that is still in the write-ahead log of an app that crashed', async () => {
    const running = join(base, 'running');
    await dataRoot(running);
    token(running, 'lost');
    session(running, 'lost');
    await dataRoot(candidate);
    token(candidate, 'lost');
    session(candidate, 'lost');
    const db = new DatabaseSync(file(running));
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
      UPDATE _smrt_local_mcp_tokens SET revoked_at = '${T0}';
      UPDATE sessions SET status = 'revoked'`);
    // What a killed process leaves: no checkpoint, no shared-memory file.
    mkdirSync(join(live, 'secrets'), { recursive: true });
    for (const name of ['application.sqlite', 'application.sqlite-wal'])
      copyFileSync(join(running, name), join(live, name));
    writeFileSync(join(live, 'secrets', 'application.secret'), seed, {
      mode: 0o600,
    });
    db.close();
    await keepOwnAccess(candidate, live);
    expect(tokens(candidate)).toMatchObject([{ id: 'lost', revoked_at: T0 }]);
    expect(sessions(candidate)).toEqual([['lost', 'revoked']]);
  });

  it('rejects when the candidate cannot be changed, and changes nothing here', async () => {
    await dataRoot(live);
    token(live, 'here');
    mkdirSync(candidate);
    writeFileSync(file(candidate), 'not a database');
    await expect(keepOwnAccess(candidate, live)).rejects.toThrow();
    expect(tokens(live)).toHaveLength(1);
    rmSync(file(candidate));
    await keepOwnAccess(candidate, live);
    expect(existsSync(file(candidate))).toBe(false);
  });
});

describe('leaveOutIssuedAccess', () => {
  it('empties both tables of a copy, and leaves no session id in its bytes', async () => {
    await dataRoot(candidate);
    const id = `session-${randomBytes(16).toString('hex')}`;
    token(candidate, 'here');
    session(candidate, id);
    const link = `link-${randomBytes(16).toString('hex')}`;
    open(candidate, (db) =>
      db.exec(
        `INSERT INTO _smrt_local_owner_bootstrap VALUES (1, '${link}', '${FAR}', '${T0}', '${T0}')`,
      ),
    );
    expect(readFileSync(file(candidate)).includes(id)).toBe(true);
    expect(readFileSync(file(candidate)).includes(link)).toBe(true);
    await leaveOutIssuedAccess(file(candidate));
    expect(tokens(candidate)).toEqual([]);
    expect(sessions(candidate)).toEqual([]);
    expect(note(candidate)).toBe('restored');
    expect(readFileSync(file(candidate)).includes(id)).toBe(false);
    expect(readFileSync(file(candidate)).includes(link)).toBe(false);
  });
});
