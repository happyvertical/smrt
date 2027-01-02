import type { DatabaseInterface } from '@happyvertical/sql';
import { isDatabaseTransactionActive } from './embedded-write-queue.js';
import { getRequestTenantContext } from './request-tenant-context.js';
import { createAsyncContext } from './utils/async-context.js';

type Answers = Map<string, Promise<unknown>>;
type Scope = {
  reads?: WeakMap<DatabaseInterface, Map<symbol, Answers>>;
};
const currentPage = createAsyncContext<Scope | undefined>();

/**
 * Give one read-only page load an isolated set of in-flight and completed
 * reads. Start this after session admission and before resolving the page.
 * Never wrap actions, endpoints, writes or workers in a page scope.
 */
export async function withPageReadScope<T>(work: () => Promise<T>): Promise<T> {
  const scope: Scope = { reads: new WeakMap() };
  try {
    return await currentPage.run(scope, work);
  } finally {
    // Detached callbacks can inherit async context long after the response.
    scope.reads = undefined;
  }
}

/** Suspend page reads when entering a fresh authorization or write boundary. */
export function withoutPageReadScope<T>(work: () => Promise<T>): Promise<T> {
  return currentPage.run(undefined, work);
}

/** @internal Avoid constructing query keys and copying rows outside a render. */
export function hasPageReadScope(): boolean {
  return currentPage.getStore()?.reads !== undefined;
}

/**
 * Declare one private read at module scope. Include every input (including
 * actor and tenant) that can change the answer in the key. Share immutable
 * facts only, never caller-visible mutable objects or a host's authorization
 * decision. Each declaration and database executor has its own namespace.
 */
export function createPageRead<T>() {
  const kind = Symbol();
  return function pageRead(
    db: DatabaseInterface,
    key: readonly (string | boolean | null)[],
    read: () => Promise<T>,
  ): Promise<T> {
    const scope = currentPage.getStore()?.reads;
    if (!scope || isDatabaseTransactionActive(db)) return read();
    // Do not let malformed runtime inputs alias a valid JSON key.
    for (const part of key) {
      if (
        part !== null &&
        typeof part !== 'string' &&
        typeof part !== 'boolean'
      )
        return read();
    }
    let executor = scope.get(db);
    if (!executor) {
      executor = new Map();
      scope.set(db, executor);
    }
    let answers = executor.get(kind);
    if (!answers) {
      answers = new Map();
      executor.set(kind, answers);
    }
    const actor = getRequestTenantContext();
    const id = JSON.stringify([
      actor?.tenantId ?? null,
      actor?.userId ?? null,
      ...key,
    ]);
    const existing = answers.get(id);
    if (existing) return existing as Promise<T>;
    const pending = read();
    answers.set(id, pending);
    pending.catch(() => answers.delete(id));
    return pending;
  };
}

const readTablePresence = createPageRead<boolean>();

/** Probe optional storage once per table, principal and executor during a read-only render. */
export function pageTableExists(
  db: DatabaseInterface,
  table: string,
): Promise<boolean> {
  return readTablePresence(db, [table], () => db.tableExists(table));
}
