import { createHash } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';

type Executor = Pick<DatabaseInterface, 'query'>;

/** One native table whose changes can invalidate a durable OAuth authority. */
export interface PostgresOAuthAuthorityEpochSource {
  kind: string;
  tableName: string;
  /** Defaults to the epoch store schema. */
  schemaName?: string;
  /** The stable entity ID or the parent ID on a dependent row. */
  keyColumn: string;
  /** Only changes to these columns or to the key invalidate an existing epoch. */
  watchedColumns: readonly string[];
  /** Each kind has exactly one entity source and may have dependent sources. */
  mode?: 'entity' | 'dependent';
}

export interface PostgresOAuthAuthorityEpochMigrationOptions {
  /** Existing schema for the epoch store. Defaults to public. */
  schemaName?: string;
  sources: readonly PostgresOAuthAuthorityEpochSource[];
}

/** An exact server-resolved row in the authority binding. */
export interface PostgresOAuthAuthorityDimension {
  kind: string;
  id: string;
}

const TABLE_NAME = 'smrt_oauth_authority_epochs';
const SEQUENCE_NAME = 'smrt_oauth_authority_epoch_sequence';
const KIND_PATTERN = /^[a-z][a-z0-9_-]{0,62}$/u;

function identifier(value: string): string {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/u.test(value)
  )
    throw new Error('Invalid PostgreSQL OAuth authority identifier.');
  return `"${value}"`;
}

function schemaIdentifier(schemaName = 'public'): string {
  return identifier(schemaName);
}

function epochTable(schema: string): string {
  return `${schema}."${TABLE_NAME}"`;
}

function validKind(kind: unknown): kind is string {
  return typeof kind === 'string' && KIND_PATTERN.test(kind);
}

function validDimension(dimension: PostgresOAuthAuthorityDimension): boolean {
  return (
    validKind(dimension?.kind) &&
    typeof dimension?.id === 'string' &&
    dimension.id.length > 0 &&
    !dimension.id.includes('\0')
  );
}

function compileSources(
  sources: readonly PostgresOAuthAuthorityEpochSource[],
  schema: string,
) {
  const entities = new Set<string>();
  const bindings = new Set<string>();
  if (sources.length === 0)
    throw new Error(
      'At least one PostgreSQL OAuth authority source is required.',
    );

  const compiled = sources.map((source) => {
    const mode = source.mode ?? 'entity';
    if (!validKind(source.kind) || (mode !== 'entity' && mode !== 'dependent'))
      throw new Error('Invalid PostgreSQL OAuth authority source.');
    if (mode === 'entity') {
      if (entities.has(source.kind))
        throw new Error(
          `OAuth authority ${source.kind} has multiple entity sources.`,
        );
      entities.add(source.kind);
    }
    const sourceSchema =
      source.schemaName === undefined
        ? schema
        : schemaIdentifier(source.schemaName);
    const table = `${sourceSchema}.${identifier(source.tableName)}`;
    const key = identifier(source.keyColumn);
    const watched = [...new Set(source.watchedColumns.map(identifier))].filter(
      (column) => column !== key,
    );
    if (
      table === epochTable(schema) ||
      table === `${schema}."${SEQUENCE_NAME}"`
    )
      throw new Error(
        'The OAuth authority store cannot be an authority source.',
      );
    const binding = JSON.stringify([table, key, source.kind]);
    if (bindings.has(binding))
      throw new Error('Duplicate OAuth authority source.');
    bindings.add(binding);
    const suffix = createHash('sha256')
      .update(binding)
      .digest('hex')
      .slice(0, 24);
    const trigger = identifier(`smrt_oauth_epoch_${suffix}`);
    return { kind: source.kind, mode, table, key, watched, trigger };
  });

  for (const { kind } of compiled) {
    if (!entities.has(kind))
      throw new Error(`OAuth authority ${kind} has no entity source.`);
  }
  return compiled;
}

/**
 * Build one explicit, first-install migration. Execute every statement in the
 * same READ COMMITTED transaction as a schema owner that can see all source rows.
 * The source tables must already exist and use unique, non-null entity IDs.
 */
export function buildPostgresOAuthAuthorityEpochMigration({
  schemaName,
  sources,
}: PostgresOAuthAuthorityEpochMigrationOptions): {
  sql: string;
  statements: string[];
} {
  const schema = schemaIdentifier(schemaName);
  const table = epochTable(schema);
  const sequence = `${schema}."${SEQUENCE_NAME}"`;
  const compiled = compileSources(sources, schema);
  const sourceTables = [
    ...new Set(compiled.map((source) => source.table)),
  ].sort();
  const truncateGuard = `${schema}."smrt_oauth_authority_reject_truncate"`;
  const statements = [
    `LOCK TABLE ${sourceTables.join(', ')} IN SHARE ROW EXCLUSIVE MODE`,
    `DO $epoch$
    BEGIN
      IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'OAuth authority epochs require a READ COMMITTED migration';
      END IF;
      IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_class AS source
        WHERE source.oid IN (${sourceTables.map((name) => `'${name}'::pg_catalog.regclass`).join(', ')})
          AND (source.relkind <> 'r' OR EXISTS (
            SELECT 1 FROM pg_catalog.pg_inherits AS inheritance
            WHERE source.oid IN (inheritance.inhparent, inheritance.inhrelid)
          ))
      ) THEN
        RAISE EXCEPTION 'OAuth authority sources must be ordinary non-inherited tables';
      END IF;
    END;
    $epoch$`,
    `CREATE SEQUENCE ${sequence} AS bigint NO CYCLE`,
    `CREATE TABLE ${table} (
      kind text COLLATE "C" NOT NULL,
      id text COLLATE "C" NOT NULL CHECK (id <> ''),
      is_present boolean NOT NULL,
      incarnation uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
      epoch bigint NOT NULL DEFAULT pg_catalog.nextval('${sequence}'::pg_catalog.regclass),
      PRIMARY KEY (kind, id)
    )`,
    `ALTER SEQUENCE ${sequence} OWNED BY ${table}.epoch`,
    `CREATE FUNCTION ${truncateGuard}() RETURNS trigger
      LANGUAGE plpgsql SET search_path = pg_catalog AS $epoch$
      BEGIN
        RAISE EXCEPTION 'OAuth authority sources must be removed with DELETE';
      END;
      $epoch$`,
    `REVOKE ALL ON FUNCTION ${truncateGuard}() FROM PUBLIC`,
  ];

  for (const source of compiled) {
    const { kind, table: sourceTable, key, watched, trigger, mode } = source;
    const functionName = `${schema}.${trigger}`;
    const unchanged = [
      'old_id COLLATE "C" IS NOT DISTINCT FROM new_id COLLATE "C"',
      ...watched.map(
        (column) =>
          `to_jsonb(OLD.${column}) IS NOT DISTINCT FROM to_jsonb(NEW.${column})`,
      ),
    ].join('\n          AND ');
    // A dependent cannot manufacture an entity or resurrect its tombstone.
    const write =
      mode === 'entity'
        ? `INSERT INTO ${table} (kind, id, is_present)
        SELECT '${kind}', affected.id, affected.is_present
        FROM (VALUES (old_id, false), (new_id, true)) AS affected(id, is_present)
        WHERE affected.id IS NOT NULL
          AND (affected.is_present OR affected.id COLLATE "C" IS DISTINCT FROM new_id COLLATE "C")
        ORDER BY affected.id COLLATE "C"
        ON CONFLICT (kind, id) DO UPDATE
          SET epoch = DEFAULT, is_present = EXCLUDED.is_present;`
        : `UPDATE ${table} SET epoch = DEFAULT
        WHERE kind = '${kind}' AND id IN (old_id, new_id) AND is_present;`;

    // Validate even when the table has no rows and the PL/pgSQL trigger has yet to run.
    statements.push(
      `SELECT ${[key, ...watched].join(', ')} FROM ${sourceTable} LIMIT 0`,
      `CREATE FUNCTION ${functionName}() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $epoch$
        DECLARE
          old_id text;
          new_id text;
        BEGIN
          IF TG_OP <> 'INSERT' THEN
            old_id := OLD.${key}::text;
          END IF;
          IF TG_OP <> 'DELETE' THEN
            new_id := NEW.${key}::text;
            ${
              mode === 'entity'
                ? `IF new_id IS NULL THEN
              RAISE EXCEPTION 'OAuth authority entity IDs must be non-null';
            END IF;`
                : ''
            }
          END IF;
          IF TG_OP = 'UPDATE' THEN
            IF ${unchanged} THEN
              RETURN NULL;
            END IF;
          END IF;
          ${write}
          RETURN NULL;
        END;
        $epoch$`,
      `REVOKE ALL ON FUNCTION ${functionName}() FROM PUBLIC`,
      `CREATE TRIGGER ${trigger} AFTER INSERT OR UPDATE OR DELETE ON ${sourceTable}
        FOR EACH ROW EXECUTE FUNCTION ${functionName}()`,
      `ALTER TABLE ${sourceTable} ENABLE ALWAYS TRIGGER ${trigger}`,
    );

    if (mode === 'entity') {
      statements.push(`DO $epoch$
        DECLARE
          previous_row_security text := pg_catalog.current_setting('row_security');
        BEGIN
          PERFORM pg_catalog.set_config('row_security', 'off', true);
          INSERT INTO ${table} (kind, id, is_present)
            SELECT '${kind}', ${key}::text, true FROM ${sourceTable};
          PERFORM pg_catalog.set_config('row_security', previous_row_security, true);
        END;
        $epoch$`);
    }
  }

  for (const sourceTable of sourceTables) {
    statements.push(
      `CREATE TRIGGER smrt_oauth_authority_reject_truncate
        BEFORE TRUNCATE ON ${sourceTable}
        FOR EACH STATEMENT EXECUTE FUNCTION ${truncateGuard}()`,
      `ALTER TABLE ${sourceTable} ENABLE ALWAYS TRIGGER smrt_oauth_authority_reject_truncate`,
    );
  }

  return { sql: `${statements.join(';\n')};\n`, statements };
}

/**
 * Compose the opaque version of every required dimension in one query. Call in
 * a caller-owned transaction. Resolve the exact native IDs on the server, then
 * recheck the binding and current authority while the epoch rows are locked.
 * A missing or withdrawn dimension denies. Locks last only for this executor's
 * transaction.
 */
export async function readPostgresOAuthAuthorityVersion(
  tx: Executor,
  {
    schemaName,
    dimensions,
  }: {
    schemaName?: string;
    dimensions: readonly PostgresOAuthAuthorityDimension[];
  },
): Promise<string | null> {
  const table = epochTable(schemaIdentifier(schemaName));
  if (
    !dimensions.length ||
    dimensions.some((dimension) => !validDimension(dimension))
  )
    return null;

  const requested = dimensions.map(({ kind, id }) => ({ kind, id }));
  if (
    new Set(requested.map(({ kind, id }) => JSON.stringify([kind, id])))
      .size !== requested.length
  )
    return null;

  const { rows } = await tx.query(
    `SELECT authority.kind, authority.id, authority.incarnation::text, authority.epoch::text
      FROM ${table} AS authority
      JOIN pg_catalog.jsonb_to_recordset(?::jsonb) AS requested(kind text, id text)
        USING (kind, id)
      WHERE authority.is_present
      ORDER BY authority.kind, authority.id
      FOR SHARE OF authority`,
    JSON.stringify(requested),
  );

  if (rows.length !== requested.length) return null;
  const epochs = rows.map(({ kind, id, incarnation, epoch }) => [
    kind,
    id,
    incarnation,
    epoch,
  ]);
  return createHash('sha256').update(JSON.stringify(epochs)).digest('hex');
}

/** Bump an existing entity in the caller transaction for explicit security recovery. */
export async function bumpPostgresOAuthAuthorityEpoch(
  tx: Executor,
  {
    schemaName,
    dimension,
  }: {
    schemaName?: string;
    dimension: PostgresOAuthAuthorityDimension;
  },
): Promise<boolean> {
  const table = epochTable(schemaIdentifier(schemaName));
  if (!validDimension(dimension)) return false;
  const { rows } = await tx.query(
    `UPDATE ${table} SET epoch = DEFAULT
      WHERE kind = ? AND id = ? AND is_present
      RETURNING epoch::text`,
    dimension.kind,
    dimension.id,
  );
  return rows.length === 1;
}
