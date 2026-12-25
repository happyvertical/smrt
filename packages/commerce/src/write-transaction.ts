import {
  isEmbeddedDatabase,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';

/**
 * Open a transaction that writes. On an embedded database it joins the write
 * queue first, as every model save does. A bare `db.transaction()` takes them in
 * the other order, and two writers on one SQLite file then wait on each other
 * until a timeout (#6497).
 */
export function writeTransaction<T>(
  db: DatabaseInterface,
  operation: (tx: DatabaseInterface) => Promise<T>,
): Promise<T> {
  return withEmbeddedWriteTransaction(db, isEmbeddedDatabase(db), operation);
}
