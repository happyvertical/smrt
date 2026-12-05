/**
 * Transaction-context guards for `_events` streams (#5291).
 *
 * A stream outlives the call that builds it, so it must never be built inside
 * a transaction. Core sees a transaction handle by its SDK marker
 * (`isTransactionHandle`), but not a transaction that lives in another
 * package's async context: a wrapper that routes a root's reads into an open
 * transaction of its own (app-shell's tenant-bound handle, the worker broker)
 * would be captured by the stream's build-time context. Such a package
 * registers a guard that names the transaction while one is open, and both
 * stream entry points refuse while any guard does.
 *
 * The registry is realm-wide: a list on `globalThis` under a global symbol,
 * so a guard registered through one copy of core (a dependency's) refuses
 * calls made through another (the app's, or a Vite SSR instance). A worker
 * thread has its own `globalThis` and its own registry.
 */

/**
 * Returns a reason while the current async context is inside a transaction
 * this guard owns, and `undefined` otherwise (any other value, an empty
 * string included, refuses). Called synchronously on every
 * stream build and start; it must be cheap and must not read the database.
 */
export type ChangeStreamContextGuard = () => string | undefined;

const GUARDS_KEY = Symbol.for(
  '@happyvertical/smrt-core:changeStreamContextGuards',
);

interface GuardEntry {
  readonly guard: ChangeStreamContextGuard;
}

type GuardHolder = { [GUARDS_KEY]?: unknown };

function guardList(): GuardEntry[] {
  const holder = globalThis as GuardHolder;
  const existing = holder[GUARDS_KEY];
  if (Array.isArray(existing)) return existing as GuardEntry[];
  const list: GuardEntry[] = [];
  Object.defineProperty(globalThis, GUARDS_KEY, {
    value: list,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return list;
}

/**
 * Register a guard for the whole process (realm). Returns a function that
 * removes this registration only; calling it again does nothing.
 */
export function registerChangeStreamContextGuard(
  guard: ChangeStreamContextGuard,
): () => void {
  if (typeof guard !== 'function') {
    throw new TypeError('registerChangeStreamContextGuard() needs a function');
  }
  const entry: GuardEntry = Object.freeze({ guard });
  guardList().push(entry);
  return () => {
    const list = guardList();
    const index = list.indexOf(entry);
    if (index !== -1) list.splice(index, 1);
  };
}

/**
 * The first reason a registered guard gives for the current async context,
 * or `undefined`. A guard that throws refuses (fails closed).
 */
export function changeStreamContextRefusal(): string | undefined {
  for (const { guard } of [...guardList()]) {
    let reason: unknown;
    try {
      reason = guard();
    } catch (error) {
      return `a change-stream context guard failed (${
        error instanceof Error ? error.message : String(error)
      })`;
    }
    if (reason === undefined) continue;
    return typeof reason === 'string' && reason !== ''
      ? reason
      : 'a change-stream context guard names an open transaction';
  }
  return undefined;
}
