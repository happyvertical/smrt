import type { DatabaseInterface } from '@happyvertical/sql';

function clientOf(db: DatabaseInterface): object | undefined {
  const client = (db as { client?: unknown }).client;
  return client && typeof client === 'object' ? client : undefined;
}

function resolveWritableMethodDescriptor(
  handle: object,
  prop: 'transaction' | 'beginTransaction',
  observedFn: Function,
): boolean {
  let cursor: object | null = handle;
  while (cursor !== null) {
    const desc = Object.getOwnPropertyDescriptor(cursor, prop);
    if (desc) {
      // If `handle` is a Proxy whose `get` trap synthesizes a wrapper function
      // without a matching `getOwnPropertyDescriptor`/`set` trap (e.g.
      // `app-shell` `scopeDatabase`), `desc.value` comes from the underlying
      // target and will not match `observedFn`. Assigning `handle[prop] = ...`
      // would mutate the raw target behind the Proxy and recurse infinitely.
      return Boolean(desc.writable && desc.value === observedFn);
    }
    cursor = Object.getPrototypeOf(cursor);
  }
  return false;
}

/**
 * What the code that opens a database declares about its handle. A record is
 * keyed by the handle and by its driver client: a transaction handle is a new
 * object over the same client, so it stays declared; a second handle opened on
 * the same file or URL has its own client and is not. Adapters whose
 * transactions run on another client are covered by wrapping the declared
 * handle's `transaction` and `beginTransaction`.
 */
export class HandleRegistry<TRecord extends object> {
  private readonly handles = new WeakMap<object, TRecord>();
  private readonly clients = new WeakMap<object, TRecord>();
  private readonly wrappedHandles = new WeakSet<object>();
  private readonly wrappedFunctions = new WeakSet<Function>();
  private readonly isLive: (record: TRecord) => boolean;

  /** A record `isLive` refuses is treated as absent. */
  constructor(isLive: (record: TRecord) => boolean = () => true) {
    this.isLive = isLive;
  }

  /** Whether this very handle (not only its client) was marked. */
  hasHandle(db: DatabaseInterface): boolean {
    return this.handles.has(db);
  }

  /** Mark `db`, its client and every transaction handle it hands out. */
  mark(db: DatabaseInterface, record: TRecord): void {
    this.handles.set(db, record);
    const client = clientOf(db);
    if (client) this.clients.set(client, record);
    this.wrapTransactionMethods(db);
  }

  /** The live record covering `db` (the handle itself or its client), if any. */
  get(db: DatabaseInterface): TRecord | undefined {
    if (!db || typeof db !== 'object') return undefined;
    const live = (record: TRecord | undefined) =>
      record && this.isLive(record) ? record : undefined;
    const direct = live(this.handles.get(db));
    if (direct) return direct;
    const client = clientOf(db);
    return client ? live(this.clients.get(client)) : undefined;
  }

  private inherit(child: DatabaseInterface, record: TRecord): void {
    if (child && typeof child === 'object') this.mark(child, record);
  }

  private wrapTransactionMethods(handle: DatabaseInterface): void {
    if (this.wrappedHandles.has(handle)) {
      return;
    }
    this.wrappedHandles.add(handle);

    const txFn = handle.transaction;
    if (
      typeof txFn === 'function' &&
      !this.wrappedFunctions.has(txFn) &&
      resolveWritableMethodDescriptor(handle, 'transaction', txFn)
    ) {
      const originalTransaction = txFn.bind(handle) as <T>(
        callback: (tx: DatabaseInterface) => Promise<T>,
        ...rest: unknown[]
      ) => Promise<T>;
      const wrapped: NonNullable<DatabaseInterface['transaction']> = (<T>(
        callback: (tx: DatabaseInterface) => Promise<T>,
        ...rest: unknown[]
      ): Promise<T> => {
        const active = this.get(handle);
        return originalTransaction(
          async (tx: DatabaseInterface) => {
            if (active && tx !== handle) {
              this.inherit(tx, active);
            }
            return callback(tx);
          },
          ...rest,
        );
      }) as NonNullable<DatabaseInterface['transaction']>;
      this.wrappedFunctions.add(wrapped);
      try {
        handle.transaction = wrapped;
      } catch {
        // Frozen or non-extensible handles keep driver-client fallback.
      }
    }

    const beginFn = handle.beginTransaction;
    if (
      typeof beginFn === 'function' &&
      !this.wrappedFunctions.has(beginFn) &&
      resolveWritableMethodDescriptor(handle, 'beginTransaction', beginFn)
    ) {
      const originalBegin = beginFn.bind(handle) as NonNullable<
        DatabaseInterface['beginTransaction']
      >;
      const wrappedBegin: NonNullable<DatabaseInterface['beginTransaction']> =
        (async (
          ...args: Parameters<
            NonNullable<DatabaseInterface['beginTransaction']>
          >
        ) => {
          const tx = await originalBegin(...args);
          const active = this.get(handle);
          if (active && tx !== handle) {
            this.inherit(tx, active);
          }
          return tx;
        }) as NonNullable<DatabaseInterface['beginTransaction']>;
      this.wrappedFunctions.add(wrappedBegin);
      try {
        handle.beginTransaction = wrappedBegin;
      } catch {
        // Frozen or non-extensible handles keep driver-client fallback.
      }
    }
  }
}
