/**
 * `smrt doctor --db`: roles that lack a catalogued `<collection>.read`.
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

export interface ReadPermissionOutcome {
  /** `null` when the database has no smrt-users role tables, or on failure. */
  roles: RoleMissingReads[] | null;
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
    return { roles: await findRolesMissingReads(db), error: null };
  } catch (error) {
    return {
      roles: null,
      error: redactDatabaseUrlsInText(
        error instanceof Error ? error.message : String(error),
      ),
    };
  } finally {
    await closeDatabaseConnection(owned);
  }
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
