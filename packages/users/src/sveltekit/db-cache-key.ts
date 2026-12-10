/**
 * Cache-key fragment for a `db` option (#6120).
 *
 * A live `DatabaseInterface` is keyed by object identity: serializing it is
 * wrong twice over. A connected PostgreSQL pool holds Node timers whose
 * linked-list pointers are circular, so `JSON.stringify` throws, and two
 * distinct handles could otherwise serialize to the same string and share a
 * service bound to the wrong database. Plain config objects and URL strings
 * keep their value key. The caches hold their services strongly, so callers
 * pass a long-lived handle, not a per-request wrapper.
 */
import { isDatabaseInterface } from '@happyvertical/smrt-core';

const instanceIds = new WeakMap<object, number>();
let nextInstanceId = 1;

export function dbCacheKey(db: unknown): string | undefined {
  if (isDatabaseInterface(db)) {
    let id = instanceIds.get(db);
    if (id === undefined) {
      id = nextInstanceId++;
      instanceIds.set(db, id);
    }
    return `instance:${id}`;
  }
  return JSON.stringify(db);
}
