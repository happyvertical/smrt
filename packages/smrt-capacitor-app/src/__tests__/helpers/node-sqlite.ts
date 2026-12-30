import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SmrtSqlitePlugin } from '../../sqlite.js';

/** Same positional-wire contract as the native bridge, backed by real SQLite. */
export function nodeSqlitePlugin(root: string): SmrtSqlitePlugin {
  const handles = new Map<string, DatabaseSync>();
  function client(id: string): DatabaseSync {
    const database = handles.get(id);
    if (!database) throw new Error('Missing connection');
    return database;
  }
  return {
    async open({ profileId }) {
      const database = new DatabaseSync(join(root, `${profileId}.db`));
      database.exec('PRAGMA foreign_keys = ON');
      const connectionId = crypto.randomUUID();
      handles.set(connectionId, database);
      return { connectionId };
    },
    async query({ connectionId, sql, params }) {
      const args = params.map((value) =>
        typeof value === 'object' && value !== null
          ? Buffer.from(value.blob, 'base64')
          : value,
      );
      const bindings: typeof args = [];
      let offset = 0;
      const normalized = sql.replace(
        /'(?:''|[^'])*'|"(?:""|[^"])*"|([?$])(\d*)/gu,
        (token, marker, slot) => {
          if (!marker) return token;
          const index = slot ? Number(slot) - 1 : offset;
          offset = Math.max(offset, index + 1);
          const value = args[index];
          if (value === undefined) throw new Error('Missing SQL binding');
          bindings.push(value);
          return '?';
        },
      );
      const statement = client(connectionId).prepare(normalized);
      const columns = statement.columns().map(({ name }) => name);
      if (columns.length > 0) {
        const rows = statement.all(...bindings).map((row) =>
          columns.map((column) => {
            const value = row[column] ?? null;
            if (value instanceof Uint8Array)
              return { blob: Buffer.from(value).toString('base64') };
            return typeof value === 'bigint' ? Number(value) : value;
          }),
        );
        return { columns, rows, rowCount: rows.length };
      }
      const { changes } = statement.run(...bindings);
      return { columns, rows: [], rowCount: Number(changes) };
    },
    async begin({ connectionId }) {
      client(connectionId).exec('BEGIN IMMEDIATE');
    },
    async finish({ connectionId, commit }) {
      const database = client(connectionId);
      if (database.isTransaction) database.exec(commit ? 'COMMIT' : 'ROLLBACK');
    },
    async close({ connectionId }) {
      client(connectionId).close();
      handles.delete(connectionId);
    },
  };
}
