/**
 * Who may use the app is decided by one computer, not by its data. A snapshot
 * holds the phones, the app tokens and the sign-in sessions of the moment, and
 * maybe the computer, it was made on. None of them is installed: a restore
 * keeps what this computer has now, so what was revoked here stays revoked.
 */

import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { DatabaseInterface } from '@happyvertical/sql';
import { inspectDataRootInstallation } from './installation-custody.js';
import { DATABASE_FILE_NAME } from './local-custody.js';
import {
  ensureLocalMcpTokenTable,
  LOCAL_MCP_TOKEN_TABLE,
} from './local-mcp-tokens.js';
import { keepOwnPhoneAccess } from './phone-access-state.js';

/** The smrt-users table whose row id is the bearer of a signed-in browser. */
const SESSION_TABLE = 'sessions';
const TABLES = [LOCAL_MCP_TOKEN_TABLE, SESSION_TABLE] as const;

type Row = Record<string, SQLInputValue>;
type OwnRows = Partial<Record<(typeof TABLES)[number], Row[]>>;

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

const hasTable = (db: DatabaseSync, name: string) =>
  db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name) !== undefined;

/**
 * What this computer refuses now although the row itself is in order: the
 * account is not active, or a token's membership is not. The snapshot may say
 * otherwise. Ending a membership ends its sessions, so those have no such row.
 */
const HOLDER_ACTIVE = {
  [SESSION_TABLE]: "user_id IN (SELECT id FROM users WHERE status = 'active')",
  [LOCAL_MCP_TOKEN_TABLE]: `EXISTS (
     SELECT 1 FROM users u JOIN memberships m ON m.user_id = u.id
     WHERE u.id = ${LOCAL_MCP_TOKEN_TABLE}.user_id AND u.status = 'active'
       AND m.tenant_id = ${LOCAL_MCP_TOKEN_TABLE}.tenant_id
       AND m.status = 'active')`,
};

/**
 * This computer's tokens and sessions. Read-only, with its write-ahead log. A
 * database that cannot be read counts as empty: access is lost, not let in.
 */
function ownRows(liveRoot: string): OwnRows {
  const file = join(liveRoot, DATABASE_FILE_NAME);
  let db: DatabaseSync | undefined;
  try {
    if (!lstatSync(file).isFile()) return {};
    db = new DatabaseSync(file, { readOnly: true });
    const rows: OwnRows = {};
    for (const table of TABLES) {
      if (hasTable(db, table))
        rows[table] = db
          .prepare(`SELECT * FROM ${table} WHERE ${HOLDER_ACTIVE[table]}`)
          .all() as Row[];
    }
    return rows;
  } catch {
    return {};
  } finally {
    db?.close();
  }
}

function sameInstallation(candidateRoot: string, liveRoot: string): boolean {
  const installationOf = (root: string) =>
    inspectDataRootInstallation(join(root, 'secrets')).installationId;
  try {
    const own = installationOf(liveRoot);
    return own !== null && own === installationOf(candidateRoot);
  } catch {
    return false;
  }
}

/**
 * Put `rows` in the emptied `table`; none of them if they do not fit it. A row
 * that says something an older table has no column for is left out: it could be
 * what restricts the row.
 */
function insertOwn(db: DatabaseSync, table: string, rows: Row[]): void {
  const known = new Set(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map(({ name }) => String(name)),
  );
  db.exec('SAVEPOINT own_rows');
  try {
    for (const row of rows) {
      const columns = Object.keys(row).filter((name) => row[name] !== null);
      if (!columns.every((name) => known.has(name))) continue;
      db.prepare(
        `INSERT INTO ${table} (${columns.map(quoted).join(', ')})
         VALUES (${columns.map(() => '?').join(', ')})`,
      ).run(...columns.map((name) => row[name] as SQLInputValue));
    }
  } catch {
    db.exec('ROLLBACK TO own_rows');
  }
  db.exec('RELEASE own_rows');
}

/** Replace the tokens and sessions of a stopped copy by `own`, all or nothing. */
async function replaceIssuedAccess(file: string, own: OwnRows): Promise<void> {
  // Rows elsewhere may name a session that goes; the app reads them the same.
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  try {
    // A session id is a credential: its bytes do not stay in a free page.
    db.exec('PRAGMA secure_delete = ON');
    const knows = (table: string, id: SQLInputValue | undefined) =>
      hasTable(db, table) &&
      db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id ?? null) !==
        undefined;
    const kept = (table: (typeof TABLES)[number]) =>
      (own[table] ?? []).filter(
        ({ user_id, tenant_id }) =>
          knows('users', user_id) &&
          (tenant_id == null || knows('tenants', tenant_id)),
      );
    // A backup may be older than the table, or than some of its columns.
    if (kept(LOCAL_MCP_TOKEN_TABLE).length > 0)
      await ensureLocalMcpTokenTable({
        query: async (sql: string) => ({ rows: db.prepare(sql).all() }),
      } as unknown as DatabaseInterface);
    db.exec('BEGIN IMMEDIATE');
    for (const table of TABLES) {
      if (!hasTable(db, table)) continue;
      db.exec(`DELETE FROM ${table}`);
      insertOwn(db, table, kept(table));
    }
    db.exec('COMMIT');
  } finally {
    // Closing without a commit rolls back.
    db.close();
  }
}

/**
 * Give a restore candidate the phones, app tokens and sessions of the live
 * data root it is about to replace, and none of the snapshot's; phone access
 * is off. Call it on every candidate made from a snapshot, right before
 * {@link swapDataRoot}, while nothing else can change the live root: what was
 * revoked, rotated or signed out at any time before the restore stays so. The
 * live root is only read, and a rejection means the candidate must not be
 * installed. Safe to repeat.
 *
 * Tokens and sessions are kept for the same installation only: in the data of
 * another one the same id need not be the same person. A row of a person or a
 * tenant the snapshot does not know is dropped. What a kept row may do is
 * decided by the roles in the restored data.
 */
export async function keepOwnAccess(
  candidateRoot: string,
  liveRoot: string,
): Promise<void> {
  keepOwnPhoneAccess(candidateRoot, liveRoot);
  const file = join(candidateRoot, DATABASE_FILE_NAME);
  if (!lstatSync(file, { throwIfNoEntry: false })) return;
  const same = sameInstallation(candidateRoot, liveRoot);
  await replaceIssuedAccess(file, same ? ownRows(liveRoot) : {});
}

/**
 * Remove the app tokens and sessions from a stopped copy of the application
 * database that goes into a backup. Never call it on a live database.
 */
export function leaveOutIssuedAccess(databaseCopy: string): Promise<void> {
  return replaceIssuedAccess(databaseCopy, {});
}
