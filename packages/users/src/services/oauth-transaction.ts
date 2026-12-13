import { setTimeout } from 'node:timers/promises';
import {
  isEmbeddedDatabase,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';

/**
 * Share the embedded model write queue so a transaction and a concurrent
 * strict insert acquire the queue and the connection in the same order.
 * Retry only rolled-back contention failures.
 */
export async function withOAuthTransaction<T>(
  db: DatabaseInterface,
  action: (tx: DatabaseInterface) => Promise<T>,
): Promise<T> {
  if (!db.transaction)
    throw new Error('OAuth persistence requires transaction support.');
  const embedded = isEmbeddedDatabase(db);
  for (let attempt = 0; ; attempt++) {
    try {
      return await (embedded
        ? withEmbeddedWriteTransaction(db, true, action)
        : db.transaction(action));
    } catch (error) {
      let current: unknown = error;
      let retryable = false;
      let invalidated = false;
      for (
        let depth = 0;
        depth < 4 && current && typeof current === 'object';
        depth++
      ) {
        const failure = current as {
          code?: unknown;
          cause?: unknown;
          connectionInvalidated?: boolean;
        };
        if (
          ['SQLITE_BUSY', 'SQLITE_BUSY_SNAPSHOT', '40001', '40P01'].includes(
            String(failure.code),
          )
        )
          retryable = true;
        invalidated ||= failure.connectionInvalidated === true;
        current = failure.cause;
      }
      if (attempt >= 6 || !retryable || invalidated) throw error;
      await setTimeout(5 * 2 ** attempt);
    }
  }
}
