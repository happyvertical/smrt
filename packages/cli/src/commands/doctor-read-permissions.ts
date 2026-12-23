/**
 * `smrt doctor --db`: roles that lack a catalogued `<collection>.read`, and
 * grants and denials on a permission name that no route checks any more.
 *
 * Generated reads require that slug, so a role seeded before a collection was
 * catalogued cannot list or get it. A built-in system role is expected to hold
 * every one; a custom role is the operator's choice and is only listed.
 * Diagnostic only: it writes nothing, and it sees the slugs already synced to
 * the `permissions` table, not the ones a newer catalog would add.
 */

import type { DatabaseInterface } from '@happyvertical/sql';
import {
  closeDatabaseConnection,
  redactDatabaseUrlsInText,
} from './db-command-utils.js';

const BUILT_IN_ROLES = new Set(['owner', 'admin', 'member', 'viewer']);
const TABLES = ['permissions', 'roles', 'role_permissions'];

/** One role that lacks at least one catalogued read. */
export interface RoleMissingReads {
  role: string;
  /** A global system role the default role seeding maintains. */
  builtIn: boolean;
  missing: string[];
}

/** A grant or denial on an earlier spelling, not repeated on the current one. */
export interface RenamedPermission {
  /** `role dispatcher`, `tenant <id>` or `membership <id>`. */
  holder: string;
  effect: string;
  held: string;
  needed: string;
}

export interface ReadPermissionOutcome {
  /** `null` when the database has no smrt-users role tables, or on failure. */
  roles: RoleMissingReads[] | null;
  renamed: RenamedPermission[];
  error: string | null;
}

/** The roles of `db` that lack a catalogued `.read`, or `null` without roles. */
export async function findRolesMissingReads(
  db: DatabaseInterface,
): Promise<RoleMissingReads[] | null> {
  for (const table of TABLES) {
    if (db.tableExists && !(await db.tableExists(table))) return null;
  }
  const { rows } = await db.query(
    `SELECT r.id AS role_id, r.slug AS role_slug, r.tenant_id AS tenant_id,
            r.is_system AS is_system, p.slug AS permission_slug
       FROM roles r
       CROSS JOIN permissions p
      WHERE p.slug LIKE '%.read'
        AND NOT EXISTS (
          SELECT 1 FROM role_permissions rp
           WHERE rp.role_id = r.id AND rp.permission_id = p.id
        )
      ORDER BY r.slug, r.id, p.slug`,
  );
  const byRole = new Map<string, RoleMissingReads>();
  for (const row of rows as Array<Record<string, unknown>>) {
    const id = String(row.role_id);
    const slug = String(row.role_slug);
    const entry = byRole.get(id) ?? {
      role: slug,
      builtIn:
        BUILT_IN_ROLES.has(slug) &&
        (row.tenant_id === null || row.tenant_id === undefined) &&
        Boolean(row.is_system),
      missing: [],
    };
    entry.missing.push(String(row.permission_slug));
    byRole.set(id, entry);
  }
  return [...byRole.values()];
}

const PERMISSION_LINKS = [
  { table: 'role_permissions', key: 'role_id', kind: 'role' },
  { table: 'tenant_permission_overrides', key: 'tenant_id', kind: 'tenant' },
  { table: 'membership_overrides', key: 'membership_id', kind: 'membership' },
] as const;

/**
 * Grants and denials on `work_orders.*`, which earlier builds could catalogue,
 * where the routes check `workorders.*`. Only a pair present in `permissions`
 * is listed.
 */
export async function findRenamedPermissions(
  db: DatabaseInterface,
): Promise<RenamedPermission[]> {
  const found: RenamedPermission[] = [];
  for (const { table, key, kind } of PERMISSION_LINKS) {
    if (db.tableExists && !(await db.tableExists(table))) continue;
    const role = kind === 'role';
    const { rows } = await db.query(
      `SELECT DISTINCT ${role ? 'r.slug' : `l.${key}`} AS holder,
              ${role ? "'grant'" : 'l.effect'} AS effect,
              old.slug AS held, cur.slug AS needed
         FROM ${table} l
         ${role ? 'JOIN roles r ON r.id = l.role_id' : ''}
         JOIN permissions old ON old.id = l.permission_id
         JOIN permissions cur
           ON cur.slug = REPLACE(old.slug, '_', '') AND cur.slug <> old.slug
        WHERE NOT EXISTS (
                SELECT 1 FROM ${table} have
                 WHERE have.${key} = l.${key} AND have.permission_id = cur.id
              )
              ${role ? '' : "AND l.effect <> 'inherit'"}
        ORDER BY 1, 3`,
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      found.push({
        holder: `${kind} ${String(row.holder)}`,
        effect: String(row.effect),
        held: String(row.held),
        needed: String(row.needed),
      });
    }
  }
  return found;
}

/** Run the check on the configured database. Never throws. */
export async function runReadPermissionCheck(
  options: { db?: DatabaseInterface } = {},
): Promise<ReadPermissionOutcome> {
  let owned: DatabaseInterface | undefined;
  try {
    let db = options.db;
    if (!db) {
      const { getPackageConfig } = await import('@happyvertical/smrt-config');
      const { DEFAULT_CLI_CONFIG } = await import('../config.js');
      const { database } = getPackageConfig('cli', DEFAULT_CLI_CONFIG);
      if (!database?.url || database.url === ':memory:') {
        throw new Error(
          'No persistent database is configured. Set `database.url` in smrt.config.ts (or DATABASE_URL).',
        );
      }
      const { getDatabase } = await import('@happyvertical/sql');
      owned = await getDatabase({
        type: database.type || 'sqlite',
        url: database.url,
      });
      db = owned;
    }
    const roles = await findRolesMissingReads(db);
    return {
      roles,
      renamed: roles ? await findRenamedPermissions(db) : [],
      error: null,
    };
  } catch (error) {
    return {
      roles: null,
      renamed: [],
      error: redactDatabaseUrlsInText(
        error instanceof Error ? error.message : String(error),
      ),
    };
  } finally {
    await closeDatabaseConnection(owned);
  }
}

/** The lines `smrt doctor --db` prints for permissions on an earlier spelling. */
export function formatRenamedPermissions(
  renamed: RenamedPermission[],
): string[] {
  return renamed.map(({ holder, effect, held, needed }) =>
    effect === 'deny'
      ? `   ⚠️  ${holder} denies ${held}, which no route checks: deny ${needed} too, or it no longer applies`
      : `   ⚠️  ${holder} is granted ${held}, which no route checks: grant ${needed} if it is still wanted`,
  );
}

/** The lines `smrt doctor --db` prints for the check. */
export function formatReadPermissionCheck(roles: RoleMissingReads[]): string[] {
  if (roles.length === 0) {
    return ['   Every role holds every catalogued <collection>.read.'];
  }
  const shown = (missing: string[]) =>
    missing.length > 5
      ? `${missing.slice(0, 5).join(', ')} and ${missing.length - 5} more`
      : missing.join(', ');
  return [
    ...roles.map(
      ({ role, builtIn, missing }) =>
        `   ${builtIn ? '⚠️ ' : 'ℹ️ '} ${role}${builtIn ? '' : ' (custom)'} lacks ${shown(missing)}`,
    ),
    ...(roles.some((role) => role.builtIn)
      ? [
          '   Generated reads require these. RolePermissionCollection',
          '   .seedDefaultRoleReadPermissions() grants them to the built-in roles.',
        ]
      : []),
    ...(roles.some((role) => !role.builtIn)
      ? ['   Custom roles are yours to grant: add the reads they need.']
      : []),
  ];
}
