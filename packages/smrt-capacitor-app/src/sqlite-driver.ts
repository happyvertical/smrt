import {
  buildWhere,
  type DatabaseInterface,
  type QueryResult,
  type WhereClause,
} from '@happyvertical/sql/query';

export type SqliteQuery = DatabaseInterface['query'];

type Row = Record<string, unknown>;

function identifier(name: string): string {
  if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z_0-9]*$/u.test(name)) {
    throw new TypeError('Expected a plain SQLite identifier.');
  }
  // SQLite may treat unknown double-quoted identifiers as string literals.
  return `[${name}]`;
}

function condition(where: WhereClause, startIndex = 1, required = true) {
  const result = buildWhere(where, startIndex, 'sqlite', {
    quoteIdentifiers: true,
  });
  if (required && !result.sql) {
    throw new TypeError('This SQLite operation requires a WHERE condition.');
  }
  return result;
}

function record(data: Row) {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [
        key,
        value !== null &&
        typeof value === 'object' &&
        !(value instanceof Uint8Array) &&
        !(value instanceof Date)
          ? JSON.stringify(value)
          : value,
      ]),
  );
}

function insertStatement(table: string, columns: string[], count: number) {
  const group = `(${columns.map(() => '?').join(', ')})`;
  return `INSERT INTO ${identifier(table)} (${columns
    .map(identifier)
    .join(', ')}) VALUES ${Array<string>(count).fill(group).join(', ')}`;
}

export function createSqliteExecutor(
  url: string,
  query: SqliteQuery,
  atomic: NonNullable<DatabaseInterface['transaction']>,
): DatabaseInterface {
  const change = async (
    operation: string,
    sql: string,
    values: unknown[],
  ): Promise<QueryResult> => ({
    operation,
    affected: (await query(sql, values)).rowCount,
  });

  const insert: DatabaseInterface['insert'] = async (table, input) => {
    const records = (Array.isArray(input) ? input : [input]).map(record);
    if (records.length === 0) return { operation: 'insert', affected: 0 };
    const columns = Object.keys(records[0]);
    if (
      records.some(
        (item) =>
          Object.keys(item).length !== columns.length ||
          columns.some((column) => !Object.hasOwn(item, column)),
      )
    ) {
      throw new TypeError('Bulk SQLite inserts require identical columns.');
    }
    if (columns.length === 0) {
      if (records.length > 1) {
        throw new TypeError('Bulk SQLite inserts require named columns.');
      }
      return change(
        'insert',
        `INSERT INTO ${identifier(table)} DEFAULT VALUES`,
        [],
      );
    }
    return change(
      'insert',
      insertStatement(table, columns, records.length),
      records.flatMap((item) => columns.map((column) => item[column])),
    );
  };

  const get: DatabaseInterface['get'] = async (table, where) => {
    const { sql, values } = condition(where);
    const { rows } = await query(
      `SELECT * FROM ${identifier(table)} ${sql} LIMIT 1`,
      values,
    );
    return rows[0] ?? null;
  };

  const list: DatabaseInterface['list'] = async (table, where) => {
    const { sql, values } = condition(where, 1, false);
    return (await query(`SELECT * FROM ${identifier(table)} ${sql}`, values))
      .rows;
  };

  const many: DatabaseInterface['many'] = async (strings, ...values) =>
    (await query(strings.join('?'), values)).rows;
  const single: DatabaseInterface['single'] = async (strings, ...values) =>
    (await many(strings, ...values))[0] ?? null;
  const pluck: DatabaseInterface['pluck'] = async (strings, ...values) => {
    const row = await single(strings, ...values);
    return row ? Object.values(row)[0] : null;
  };
  const execute: DatabaseInterface['execute'] = async (strings, ...values) => {
    await query(strings.join('?'), values);
  };

  return {
    url,
    client: undefined,
    requiresSchemaCheck: true,
    query,
    insert,
    get,
    list,
    many,
    single,
    pluck,
    execute,
    oo: many,
    oO: single,
    ox: pluck,
    xx: execute,
    table: (table) => ({
      get: (where) => get(table, where),
      list: (where) => list(table, where),
      insert: (data) => insert(table, data),
    }),
    async tableExists(table) {
      const { rows } = await query(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        table,
      );
      return rows.length > 0;
    },
    async update(table, where, data) {
      const valuesByColumn = record(data);
      const columns = Object.keys(valuesByColumn);
      const { sql, values } = condition(where, columns.length + 1);
      if (columns.length === 0) return { operation: 'update', affected: 0 };
      const updates = columns.map((column) => `${identifier(column)} = ?`);
      return change(
        'update',
        `UPDATE ${identifier(table)} SET ${updates.join(', ')} ${sql}`,
        [...Object.values(valuesByColumn), ...values],
      );
    },
    async delete(table, where) {
      const { sql, values } = condition(where);
      return change(
        'delete',
        `DELETE FROM ${identifier(table)} ${sql}`,
        values,
      );
    },
    async count(table, where = {}) {
      const { sql, values } = condition(where, 1, false);
      const { rows } = await query(
        `SELECT COUNT(*) AS count FROM ${identifier(table)} ${sql}`,
        values,
      );
      return rows[0].count;
    },
    async upsert(table, conflictColumns, data, options) {
      const valuesByColumn = record(data);
      const columns = Object.keys(valuesByColumn);
      if (
        conflictColumns.length === 0 ||
        conflictColumns.some((column) => !Object.hasOwn(valuesByColumn, column))
      ) {
        throw new TypeError(
          'SQLite upsert requires values for its conflict columns.',
        );
      }
      const conflict = conflictColumns.map(identifier).join(', ');
      if (
        !options?.nullsDistinct &&
        conflictColumns.some((column) => valuesByColumn[column] === null)
      ) {
        const where = Object.fromEntries(
          conflictColumns.map((column) => [column, valuesByColumn[column]]),
        );
        return atomic(async (tx) => {
          const updated = await tx.update(table, where, data);
          const result = updated.affected
            ? updated
            : await tx.insert(table, data);
          return { operation: 'upsert', affected: result.affected };
        });
      }
      const updates = columns.map((column) => {
        const name = identifier(column);
        return `${name} = excluded.${name}`;
      });
      const sql = `${insertStatement(table, columns, 1)} ON CONFLICT (${conflict}) DO UPDATE SET ${updates.join(', ')}`;
      return change('upsert', sql, Object.values(valuesByColumn));
    },
    getOrInsert(table, where, data) {
      return atomic(async (tx) => {
        const found = await tx.get(table, where);
        if (found) return found;
        await tx.insert(table, data);
        const inserted = await tx.get(table, where);
        if (!inserted)
          throw new Error('Could not retrieve inserted SQLite row.');
        return inserted;
      });
    },
  };
}
