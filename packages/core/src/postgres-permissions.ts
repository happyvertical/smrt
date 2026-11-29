import type { DatabaseInterface } from '@happyvertical/sql';

/** PostgreSQL ACLs only; this is not application authorization or RLS. */
export interface PostgresPermissionContract {
  schema: string;
  /** Defaults affect every future object created by migrationOwner in schema. */
  schemaExclusive: true;
  migrationOwner: string;
  runtimeRole: string;
  managedTables: string[];
  /** Existing operator-owned tables retained outside the runtime data surface. */
  retainedTables?: string[];
  /** Exact zero-argument trigger functions bound only to managed tables. */
  managedTriggerFunctions?: string[];
  monitor?: { role: string; tables: Record<string, string[]> };
}

export interface PostgresPermissionDiagnostic {
  code: string;
  severity: 'missing' | 'excessive' | 'unsupported';
  role?: string;
  resource: string;
  message: string;
}

export interface PostgresPermissionPlan {
  contract: PostgresPermissionContract;
  diagnostics: PostgresPermissionDiagnostic[];
  statements: string[];
  canApply: boolean;
  fingerprint: string;
  limitations: string[];
}

type NormalizedPostgresPermissionContract = PostgresPermissionContract & {
  managedTriggerFunctions: string[];
  retainedTables: string[];
};

type Executor = Pick<DatabaseInterface, 'query'>;

function object(
  value: unknown,
  keys: string[],
  label: string,
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key))
      throw new Error(`Unknown ${label} property: ${key}.`);
  }
  return value as Record<string, unknown>;
}
function name(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.includes('\0') ||
    Buffer.byteLength(value) > 63
  ) {
    throw new Error(
      `${label} must be a nonempty PostgreSQL identifier (at most 63 bytes).`,
    );
  }
  return value;
}

/**
 * Whether a `pg_roles` row (or its `rolsuper`/`rolbypassrls` columns) can
 * bypass row-level security: SUPERUSER or BYPASSRLS. The guest caller gate
 * (#5196) uses this to refuse a connection role that ignores policies.
 */
export function isRlsBypassingRole(row: {
  rolsuper?: unknown;
  rolbypassrls?: unknown;
}): boolean {
  return Boolean(row.rolsuper) || Boolean(row.rolbypassrls);
}

/** Validate configuration before opening a connection; unknown options fail closed. */
export function validatePostgresPermissionContract(
  value: unknown,
): NormalizedPostgresPermissionContract {
  const input = object(
    value,
    [
      'schema',
      'schemaExclusive',
      'migrationOwner',
      'runtimeRole',
      'managedTables',
      'retainedTables',
      'managedTriggerFunctions',
      'monitor',
    ],
    'postgresPermissions',
  );
  if (input.schemaExclusive !== true)
    throw new Error(
      'postgresPermissions.schemaExclusive must explicitly be true.',
    );
  const schema = name(input.schema, 'schema');
  if (schema === 'information_schema' || schema.startsWith('pg_'))
    throw new Error('A dedicated application schema is required.');
  const migrationOwner = name(input.migrationOwner, 'migrationOwner');
  const runtimeRole = name(input.runtimeRole, 'runtimeRole');
  if (!Array.isArray(input.managedTables))
    throw new Error('managedTables must be an array.');
  const managedTables = [
    ...new Set(
      input.managedTables.map((table) => name(table, 'managedTables entry')),
    ),
  ].sort();
  if (
    input.retainedTables !== undefined &&
    !Array.isArray(input.retainedTables)
  )
    throw new Error('retainedTables must be an array.');
  const retainedTables = [
    ...new Set(
      (input.retainedTables ?? []).map((table) =>
        name(table, 'retainedTables entry'),
      ),
    ),
  ].sort();
  const overlap = retainedTables.find((table) => managedTables.includes(table));
  if (overlap)
    throw new Error(`Table ${overlap} cannot be both managed and retained.`);
  if (
    input.managedTriggerFunctions !== undefined &&
    !Array.isArray(input.managedTriggerFunctions)
  )
    throw new Error('managedTriggerFunctions must be an array.');
  const managedTriggerFunctions = [
    ...new Set(
      (input.managedTriggerFunctions ?? []).map((routine) =>
        name(routine, 'managedTriggerFunctions entry'),
      ),
    ),
  ].sort();
  let monitor: PostgresPermissionContract['monitor'];
  if (input.monitor !== undefined) {
    const entry = object(input.monitor, ['role', 'tables'], 'monitor');
    const role = name(entry.role, 'monitor.role');
    if (
      !entry.tables ||
      typeof entry.tables !== 'object' ||
      Array.isArray(entry.tables)
    )
      throw new Error('monitor.tables must map tables to column arrays.');
    const tables: Record<string, string[]> = Object.create(null);
    for (const [table, columns] of Object.entries(entry.tables).sort(
      ([a], [b]) => a.localeCompare(b),
    )) {
      name(table, 'monitor table');
      if (!Array.isArray(columns) || !columns.length)
        throw new Error(
          `monitor table ${table} requires a nonempty column array.`,
        );
      tables[table] = [
        ...new Set(columns.map((column) => name(column, 'monitor column'))),
      ].sort();
    }
    monitor = { role, tables };
  }
  const roles = [
    migrationOwner,
    runtimeRole,
    ...(monitor ? [monitor.role] : []),
  ];
  if (
    new Set(roles).size !== roles.length ||
    roles.some(
      (role) => role.toUpperCase() === 'PUBLIC' || role.startsWith('pg_'),
    )
  )
    throw new Error(
      'Migration, runtime and monitor roles must be distinct non-system roles.',
    );
  return {
    schema,
    schemaExclusive: true,
    migrationOwner,
    runtimeRole,
    managedTables,
    retainedTables,
    managedTriggerFunctions,
    ...(monitor ? { monitor } : {}),
  };
}

/** Read-only catalog inspection. No application records or credentials are read. */
export async function planPostgresPermissions(
  db: Executor,
  contract: PostgresPermissionContract,
): Promise<PostgresPermissionPlan> {
  const { planPostgresPermissions: run } = await import(
    './postgres-permissions-impl.js'
  );
  return run(db, contract);
}

/** Apply the reviewed contract atomically, rejecting stale catalog snapshots. */
export async function applyPostgresPermissions(
  db: DatabaseInterface,
  contract: PostgresPermissionContract,
  options: { expectedFingerprint: string },
): Promise<PostgresPermissionPlan> {
  const { applyPostgresPermissions: run } = await import(
    './postgres-permissions-impl.js'
  );
  return run(db, contract, options);
}
