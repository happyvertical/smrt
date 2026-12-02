import { createLogger } from '@happyvertical/logger';
import {
  bumpChangeFeed,
  isEmbeddedDatabase,
  isPostgresDatabase,
  usesPostgresDialect,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { DEFAULT_ROLES } from '../types/index.js';

const logger = createLogger({ level: 'info' });

/**
 * Every table in the smrt packages with a column that stores a `roles.id`
 * (each is a `@foreignKey('Role')`; a repository-wide search for foreign keys
 * to `Role`, `role_id` columns and `roleId` fields finds no others).
 * `uniqueWith` is the column that, together with `role_id`, must stay unique
 * when a legacy role is merged into the fixed-id role.
 */
const ROLE_REFERENCES = [
  { table: 'memberships', column: 'role_id', uniqueWith: null },
  { table: 'group_roles', column: 'role_id', uniqueWith: 'group_id' },
  { table: 'role_permissions', column: 'role_id', uniqueWith: 'permission_id' },
] as const;

/** What one migration run changed; every field is zero when nothing was legacy. */
export interface MigrateLegacySystemRoleIdsResult {
  /** Legacy roles whose id was rewritten to the fixed id. */
  rewritten: number;
  /** Legacy roles merged into a role that already held the fixed id. */
  merged: number;
  /** Reference rows now pointing at the fixed role, by table. */
  references: Record<(typeof ROLE_REFERENCES)[number]['table'], number>;
  /** Duplicate group-role or grant rows dropped while merging. */
  duplicatesRemoved: number;
}

export type LegacySystemRoleMigrationErrorCode =
  | 'ambiguous_legacy_role'
  | 'fixed_id_occupied'
  | 'unsupported_shape';

/** Raised before any row changes when the stored roles are not understood. */
export class LegacySystemRoleMigrationError extends Error {
  constructor(
    readonly code: LegacySystemRoleMigrationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LegacySystemRoleMigrationError';
  }
}

type Row = Record<string, unknown>;
type Dialect = 'postgres' | 'other';

const truthy = (value: unknown): boolean =>
  value === true ||
  value === 1 ||
  value === 1n ||
  value === '1' ||
  value === 't' ||
  value === 'true';

const sameId = (left: unknown, right: string): boolean =>
  typeof left === 'string' && left.toLowerCase() === right.toLowerCase();

const quote = (name: string): string => `"${name}"`;

/** SQLite and DuckDB: `pragma_table_info` errors on a missing table in DuckDB. */
async function otherColumns(tx: DatabaseInterface, table: string) {
  const exists = await tx.query(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    table,
  );
  return exists.rows.length === 0
    ? { rows: [] as Row[] }
    : await tx.query(`SELECT name, type FROM pragma_table_info('${table}')`);
}

async function columnTypes(
  tx: DatabaseInterface,
  dialect: Dialect,
  table: string,
): Promise<Map<string, string>> {
  const result =
    dialect === 'postgres'
      ? await tx.query(
          'SELECT column_name AS name, data_type AS type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? ORDER BY ordinal_position',
          table,
        )
      : await otherColumns(tx, table);
  return new Map(
    result.rows.map((row: Row): [string, string] => [
      String(row.name),
      String(row.type).toLowerCase(),
    ]),
  );
}

function refuse(
  code: LegacySystemRoleMigrationErrorCode,
  detail: string,
  slug?: string,
): never {
  throw new LegacySystemRoleMigrationError(
    code,
    code === 'fixed_id_occupied'
      ? // Keeps the message `seedSystemRoles()` has always used for this case.
        `System role identity collision for '${slug}': ${detail} ` +
          'Legacy system role migration refused; no rows were changed.'
      : `Legacy system role migration refused; no rows were changed: ${detail}`,
  );
}

interface Plan {
  slug: string;
  fixedId: string;
  legacyId: string;
  fixedExists: boolean;
}

/**
 * Run the migration on a handle that is already inside a write transaction.
 * Used by `seedSystemRoles()`, which holds the transaction and, on PostgreSQL,
 * the seeding advisory lock. A database with no legacy roles costs one read.
 */
export async function migrateLegacySystemRoleIdsInTransaction(
  tx: DatabaseInterface,
  dialect: Dialect,
): Promise<MigrateLegacySystemRoleIdsResult> {
  const result: MigrateLegacySystemRoleIdsResult = {
    rewritten: 0,
    merged: 0,
    references: { memberships: 0, group_roles: 0, role_permissions: 0 },
    duplicatesRemoved: 0,
  };
  const slugs: string[] = DEFAULT_ROLES.map(({ slug }) => slug);
  const ids: string[] = DEFAULT_ROLES.map(({ id }) => id);
  const found = await tx.query(
    `SELECT CAST(id AS VARCHAR) AS id, slug, tenant_id, is_system FROM roles
     WHERE (tenant_id IS NULL AND slug IN (${slugs.map(() => '?').join(', ')}))
        OR id IN (${ids.map(() => '?').join(', ')})`,
    ...slugs,
    ...ids,
  );
  const rows = found.rows as Row[];

  // Decide everything before writing anything.
  const plans: Plan[] = [];
  let occupiedBy: string | null = null;
  for (const def of DEFAULT_ROLES) {
    const legacy = rows.filter(
      (row) =>
        row.tenant_id == null &&
        row.slug === def.slug &&
        !sameId(row.id, def.id),
    );
    const occupant = rows.find((row) => sameId(row.id, def.id));
    const occupantInvalid =
      occupant &&
      (occupant.tenant_id != null ||
        occupant.slug !== def.slug ||
        !truthy(occupant.is_system));
    // Every reserved id counts, even for a slug with no legacy role: the seed
    // that follows refuses it, and a caller that catches that refusal inside
    // its own transaction must not also commit a partial migration.
    if (occupantInvalid) occupiedBy ??= def.slug;
    if (legacy.length === 0) continue;
    if (legacy.length > 1) {
      refuse(
        'ambiguous_legacy_role',
        `${legacy.length} global roles share the system slug '${def.slug}'.`,
      );
    }
    plans.push({
      slug: def.slug,
      fixedId: def.id,
      legacyId: String(legacy[0].id),
      fixedExists: Boolean(occupant),
    });
  }
  if (plans.length === 0) return result;
  if (occupiedBy) {
    refuse(
      'fixed_id_occupied',
      'the reserved id belongs to a role that is not the global system role.',
      occupiedBy,
    );
  }

  const roleColumns = await columnTypes(tx, dialect, 'roles');
  for (const needed of ['id', 'slug', 'tenant_id', 'is_system', 'created_at']) {
    if (!roleColumns.has(needed)) {
      refuse('unsupported_shape', `roles has no '${needed}' column.`);
    }
  }
  const present: Array<(typeof ROLE_REFERENCES)[number]> = [];
  for (const reference of ROLE_REFERENCES) {
    const columns = await columnTypes(tx, dialect, reference.table);
    if (columns.size === 0) continue;
    for (const needed of [
      reference.column,
      'id',
      'created_at',
      ...(reference.uniqueWith ? [reference.uniqueWith] : []),
    ]) {
      if (!columns.has(needed)) {
        refuse(
          'unsupported_shape',
          `${reference.table} has no '${needed}' column.`,
        );
      }
    }
    present.push(reference);
  }
  const known = new Set<string>(
    ROLE_REFERENCES.map(({ table, column }) => `${table}.${column}`),
  );
  const stray = new Set<string>();
  const columnScan = async () => {
    const found = await tx.query(
      `SELECT c.table_name AS tbl, c.column_name AS col FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.column_name = 'role_id' AND t.table_type = 'BASE TABLE'${dialect === 'postgres' ? ' AND c.table_schema = current_schema()' : ''}`,
    );
    return found.rows as Row[];
  };
  let scanned: Row[];
  if (dialect === 'postgres') {
    scanned = await columnScan();
    const foreign = await tx.query(
      `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
       FROM pg_constraint c
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
       WHERE c.contype = 'f' AND c.confrelid = 'roles'::regclass`,
    );
    scanned.push(
      ...(foreign.rows as Row[]).map((row) => ({
        tbl: String(row.tbl).replace(/^public\./u, ''),
        col: row.col,
      })),
    );
  } else {
    try {
      scanned = await columnScan(); // DuckDB
    } catch {
      // SQLite has no information_schema; a failed statement leaves the
      // transaction usable there.
      const found = await tx.query(
        `SELECT m.name AS tbl, p.name AS col FROM sqlite_master m, pragma_table_info(m.name) p
         WHERE m.type = 'table' AND p.name = 'role_id'`,
      );
      scanned = found.rows as Row[];
    }
  }
  for (const row of scanned) {
    const key = `${String(row.tbl)}.${String(row.col)}`;
    if (!known.has(key)) stray.add(key);
  }
  if (stray.size > 0) {
    refuse(
      'unsupported_shape',
      `${[...stray].sort().join(', ')} may store a role id this migration does not rewrite; repoint it yourself, or add it to ROLE_REFERENCES, then rerun.`,
    );
  }

  const uuidIds = roleColumns.get('id') === 'uuid';
  const idParam = uuidIds && dialect === 'postgres' ? 'CAST(? AS uuid)' : '?';
  const trueLiteral = dialect === 'postgres' ? 'TRUE' : '1';
  const touched = new Set<string>(['roles']);

  for (const plan of plans) {
    if (dialect === 'postgres') {
      await tx.query(
        'SELECT id FROM roles WHERE id = ? FOR UPDATE',
        plan.legacyId,
      );
    }
    if (!plan.fixedExists) {
      // The natural key (tenant, slug, context) is unique on PostgreSQL even
      // for a null tenant, so move the legacy slug aside before the copy.
      await tx.query(
        'UPDATE roles SET slug = ? WHERE id = ?',
        `${plan.slug}~legacy~${plan.legacyId}`,
        plan.legacyId,
      );
      const columns = [...roleColumns.keys()];
      // Placeholders bind in select-list order, whatever the column order.
      const params: string[] = [];
      const select = columns.map((column) => {
        if (column === 'id') {
          params.push(plan.fixedId);
          return idParam;
        }
        if (column === 'slug') {
          params.push(plan.slug);
          return 'CAST(? AS TEXT)';
        }
        return column === 'is_system' ? trueLiteral : quote(column);
      });
      await tx.query(
        `INSERT INTO roles (${columns.map(quote).join(', ')})
         SELECT ${select.join(', ')} FROM roles WHERE id = ?`,
        ...params,
        plan.legacyId,
      );
      result.rewritten += 1;
    } else {
      result.merged += 1;
    }

    for (const reference of present) {
      const { table, column, uniqueWith } = reference;
      if (uniqueWith && plan.fixedExists) {
        const ranked = `SELECT id FROM (
             SELECT id, ROW_NUMBER() OVER (
               PARTITION BY ${uniqueWith}
               ORDER BY CASE WHEN ${column} = ? THEN 0 ELSE 1 END, created_at ASC NULLS LAST, id ASC
             ) AS duplicate_rank
             FROM ${table} WHERE ${column} IN (?, ?)
           ) AS ranked WHERE duplicate_rank > 1`;
        const params = [plan.fixedId, plan.fixedId, plan.legacyId];
        const removed = await tx.query(
          `SELECT COUNT(*) AS count FROM (${ranked}) AS duplicates`,
          ...params,
        );
        const duplicates = Number(removed.rows[0].count);
        if (duplicates > 0) {
          await tx.query(
            `DELETE FROM ${table} WHERE id IN (${ranked})`,
            ...params,
          );
          result.duplicatesRemoved += duplicates;
          touched.add(table);
        }
      }
      const moving = await tx.query(
        `SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = ?`,
        plan.legacyId,
      );
      const count = Number(moving.rows[0].count);
      if (count > 0) {
        await tx.query(
          `UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`,
          plan.fixedId,
          plan.legacyId,
        );
        result.references[table] += count;
        touched.add(table);
      }
    }
    await tx.query('DELETE FROM roles WHERE id = ?', plan.legacyId);
  }

  for (const table of touched) {
    await bumpChangeFeed(tx, { table, operation: 'update' });
  }
  logger.info(
    `Migrated legacy system role ids: ${result.rewritten} rewritten, ` +
      `${result.merged} merged into existing; moved ` +
      `${result.references.memberships} memberships, ` +
      `${result.references.group_roles} group roles, ` +
      `${result.references.role_permissions} grants; ` +
      `${result.duplicatesRemoved} duplicates removed.`,
  );
  return result;
}

/**
 * Rewrite system roles created before smrt-users 0.62 (random ids) to the
 * fixed ids in `DEFAULT_ROLES`, moving every reference in one transaction.
 *
 * `RoleCollection.seedSystemRoles()` already runs this first, so an upgrading
 * application needs no manual step; call it directly to migrate ahead of time
 * (for example from a deploy hook). It touches only global roles whose slug is
 * a system slug and whose id differs from the fixed id, never tenant roles.
 * Idempotent, and a no-op on a fresh or already migrated database. Refuses,
 * changing nothing, when two legacy roles share a slug, when the fixed id is
 * held by some other role, when a table or column it must rewrite is missing,
 * or when any other table has a `role_id` column (or, on PostgreSQL, a
 * foreign key to `roles`).
 */
export async function migrateLegacySystemRoleIds(
  db: DatabaseInterface,
): Promise<MigrateLegacySystemRoleIdsResult> {
  const dialect: Dialect = usesPostgresDialect(db) ? 'postgres' : 'other';
  const postgres = isPostgresDatabase(db);
  return withEmbeddedWriteTransaction(
    db,
    isEmbeddedDatabase(db),
    async (tx) => {
      // Same advisory lock as `seedSystemRoles()`.
      if (postgres) await tx.query('SELECT pg_advisory_xact_lock(3329, 1)');
      return migrateLegacySystemRoleIdsInTransaction(tx, dialect);
    },
    true,
  );
}
