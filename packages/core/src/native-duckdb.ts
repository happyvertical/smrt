/**
 * Positive identification of the NATIVE DuckDB adapter (#3737).
 *
 * The JSON adapter wraps the same `DuckDBConnection` class and the same SQL
 * dialect, but persists a table to `<table>.json` only from its own
 * insert/update/upsert/delete, so a raw write there is lost on the next
 * process. A handle that names its engine (`engine: 'json'` or `'duckdb'`,
 * set by both adapters on roots and transaction handles) is taken at its
 * word. A handle that hides `engine` is native only by `alterTable`, which
 * the native adapter has and the JSON adapter does not: `getTableSchema` no
 * longer separates them, since the JSON adapter has it too as of
 * @happyvertical/sql 0.123 (#5960). A wrapper that forwards or hides the
 * adapter's members cannot make a JSON handle read as native.
 * A transaction handle may expose no marker but the root's `client`, so it
 * is recognized through its client once the root was noted.
 *
 * Roots are noted wherever core sees one before binding to a transaction:
 * `SmrtClass.initialize()`, `withDatabase()` (the handle being swapped out)
 * and `withEmbeddedWriteTransaction()`. A transaction handle whose root core
 * never saw stays unidentified, and its writers keep the adapter `upsert`
 * path; it is never treated as native by guesswork.
 */

const nativeClients = new WeakSet<object>();
const jsonClients = new WeakSet<object>();

interface AdapterHandle {
  engine?: unknown;
  client?: unknown;
  inferSchemaFromJSON?: unknown;
  getTableLoadErrors?: unknown;
  alterTable?: unknown;
}

function duckDbClientOf(db: unknown): object | undefined {
  const client = (db as AdapterHandle | null | undefined)?.client;
  if (client === null || typeof client !== 'object') return undefined;
  const name = (
    client as { constructor?: { name?: string } }
  ).constructor?.name?.toLowerCase();
  return name?.includes('duckdb') ? client : undefined;
}

/** The native adapter's `alterTable` helper object, absent on JSON. */
function hasAlterTable(db: unknown): boolean {
  const alter = (db as AdapterHandle | null | undefined)?.alterTable;
  return alter !== null && typeof alter === 'object';
}

/** Whether `db` carries a capability only the JSON adapter has. */
export function isJsonAdapterHandle(db: unknown): boolean {
  const handle = db as AdapterHandle | null | undefined;
  const client = duckDbClientOf(db);
  const isJson =
    handle?.engine === 'json' ||
    typeof handle?.inferSchemaFromJSON === 'function' ||
    typeof handle?.getTableLoadErrors === 'function';
  if (isJson && client) jsonClients.add(client);
  return isJson || (client !== undefined && jsonClients.has(client));
}

/**
 * Remember `db`'s client when `db` is positively a native DuckDB root: a
 * DuckDB client, no JSON-only capability, and `engine: 'duckdb'`, the native
 * `alterTable` capability or an explicit `duckdb` engine hint. A `json` hint
 * or another named engine never registers.
 */
export function noteNativeDuckDbHandle(db: unknown, engineHint?: string): void {
  if (engineHint === 'json' || isJsonAdapterHandle(db)) return;
  // A handle that names another engine is never noted as native DuckDB.
  const engine = (db as AdapterHandle | null | undefined)?.engine;
  if (typeof engine === 'string' && engine !== 'duckdb') return;
  const client = duckDbClientOf(db);
  if (!client) return;
  if (engine === 'duckdb' || engineHint === 'duckdb' || hasAlterTable(db)) {
    nativeClients.add(client);
  }
}

/** Whether `db` (a root or any of its transaction handles) is native DuckDB. */
export function isKnownNativeDuckDbHandle(
  db: unknown,
  engineHint?: string,
): boolean {
  if (engineHint === 'json' || isJsonAdapterHandle(db)) return false;
  noteNativeDuckDbHandle(db, engineHint);
  const client = duckDbClientOf(db);
  return client !== undefined && nativeClients.has(client);
}
