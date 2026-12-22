import { readPostgresTokens } from '../../migrations/postgres-create-index.js';
import { quoteIdentifier, quoteStringLiteral } from '../sql-identifiers.js';
import type { IndexDefinition } from '../types.js';

/** Identifies version-gated, transaction-only framework index DDL to the planner. */
export const NULL_EQUAL_INDEX_MARKER = '-- smrt:null-equal-conflict-index';

/** A newly created table and its framework indexes must stay in the regular phase. */
export const NEW_TABLE_NULL_EQUAL_PREFIX =
  'DO /* smrt:new-table-null-equal-indexes */ ';

function indexColumns(index: IndexDefinition): string {
  if (
    !index.nullsNotDistinct ||
    !index.unique ||
    index.jsonPath ||
    !index.columns.length
  ) {
    throw new Error(
      `Invalid NULL-equal conflict index ${index.name}: requires a unique column index.`,
    );
  }
  return `(${index.columns.map(quoteIdentifier).join(', ')})`;
}

export function renderNullEqualConflictIndex(
  tableName: string,
  index: IndexDefinition,
): string {
  const create = `CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdentifier(index.name)} ON ${quoteIdentifier(tableName)} ${indexColumns(index)}`;
  const predicate = index.where?.trim().replace(/^WHERE\s+/i, '');
  const where = predicate ? ` WHERE ${predicate}` : '';
  // Dynamic SQL ensures PostgreSQL <15 never parses the unsupported clause.
  const body = `BEGIN\n  IF current_setting('server_version_num')::integer >= 150000 THEN\n    EXECUTE ${quoteStringLiteral(`${create} NULLS NOT DISTINCT${where}`)};\n  ELSE\n    EXECUTE ${quoteStringLiteral(`${create}${where}`)};\n  END IF;\nEND;`;
  return `${NULL_EQUAL_INDEX_MARKER}\n${renderBlock(body)}`;
}

function renderBlock(body: string, prefix = 'DO '): string {
  let suffix = 0;
  let delimiter = '$smrt_null_equal$';
  while (body.includes(delimiter)) delimiter = `$smrt_null_equal_${++suffix}$`;
  return `${prefix}${delimiter}\n${body}\n${delimiter};`;
}

/** An escape string preserves SQL bytes regardless of standard_conforming_strings. */
function literal(value: string): string {
  return `E${quoteStringLiteral(value.replaceAll('\\', '\\\\'))}`;
}

/**
 * Bundle an authoritative new table and its identity indexes in a single
 * statement. Neither creation can adopt an existing object, even if the
 * catalog changed after the schema diff. The same qualified table name is
 * used throughout, including when a temporary or earlier session lookup
 * would shadow an unqualified reference.
 */
export function renderNewTableWithNullEqualIndexes(
  tableName: string,
  createTable: string,
  indexes: IndexDefinition[],
): string | null {
  const prefix = `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(tableName)}`;
  if (!createTable.startsWith(`${prefix} (`)) return null;
  const tokens = readPostgresTokens(createTable);
  if (
    !Array.isArray(tokens) ||
    tokens
      .slice(0, -1)
      .some((token) => token.kind === 'punct' && token.value === ';')
  )
    return null;
  const createIndexes = (clause: string) =>
    indexes
      .map((index) => {
        const start = literal(
          `CREATE UNIQUE INDEX ${quoteIdentifier(index.name)} ON `,
        );
        const end = literal(` ${indexColumns(index)}${clause}`);
        return `    EXECUTE ${start} || target_table || ${end};`;
      })
      .join('\n');
  const body = `DECLARE
  target_table CONSTANT text := pg_catalog.format('%I.%I', pg_catalog.current_schema(), ${literal(tableName)});
BEGIN
  IF pg_catalog.current_setting('standard_conforming_strings') <> 'on' THEN
    RAISE EXCEPTION 'New-table NULL-equal indexes require standard_conforming_strings';
  END IF;
  EXECUTE E'CREATE TABLE ' || target_table || ${literal(createTable.slice(prefix.length))};
  IF pg_catalog.current_setting('server_version_num')::integer >= 150000 THEN
${createIndexes(' NULLS NOT DISTINCT')}
  ELSE
${createIndexes('')}
  END IF;
END;`;
  return renderBlock(body, NEW_TABLE_NULL_EQUAL_PREFIX);
}
