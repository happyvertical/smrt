/**
 * Cache-key fragment for a `db` option (#6120).
 *
 * A live `DatabaseInterface` is keyed by object identity: serializing it is
 * wrong twice over. A connected PostgreSQL pool holds Node timers whose
 * linked-list pointers are circular, so `JSON.stringify` throws, and two
 * distinct handles could otherwise serialize to the same string and share a
 * service bound to the wrong database. Plain config objects and URL strings
 * keep their value key.
 */
const instanceIds = new WeakMap<object, number>();
let nextInstanceId = 1;

export function dbCacheKey(db: unknown): string | undefined {
  if (
    db !== null &&
    typeof db === 'object' &&
    typeof (db as { query?: unknown }).query === 'function'
  ) {
    let id = instanceIds.get(db);
    if (id === undefined) {
      id = nextInstanceId++;
      instanceIds.set(db, id);
    }
    return `instance:${id}`;
  }
  return JSON.stringify(db);
}
