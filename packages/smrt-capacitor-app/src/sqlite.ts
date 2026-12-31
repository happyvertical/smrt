import {
  type DatabaseInterface,
  markTransactionHandle,
  NestedTransactionError,
  type TransactionHandle,
  type TransactionScopeKind,
} from '@happyvertical/sql/query';
import { createSqliteExecutor, type SqliteQuery } from './sqlite-driver.js';

type WireValue = null | string | number | { blob: string };

interface ConnectionOptions {
  connectionId: string;
}

interface TransactionOptions extends ConnectionOptions {
  transactionId: string;
}

/** Capacitor plugin contract for a native SQLite connection. */
export interface SmrtSqlitePlugin {
  open(options: { profileId: string }): Promise<ConnectionOptions>;
  query(
    options: ConnectionOptions & {
      sql: string;
      params: WireValue[];
      transactionId?: string;
    },
  ): Promise<{ columns: string[]; rows: WireValue[][]; rowCount: number }>;
  begin(options: TransactionOptions): Promise<void>;
  finish(options: TransactionOptions & { commit: boolean }): Promise<void>;
  close(options: ConnectionOptions): Promise<void>;
}

export interface OpenCapacitorSqliteOptions {
  profileId: string;
  plugin?: SmrtSqlitePlugin;
}

export interface CapacitorSqliteDatabase extends DatabaseInterface {
  readonly type: 'sqlite';
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    ...params: unknown[]
  ): Promise<{ rows: T[]; rowCount: number }>;
  transaction: NonNullable<DatabaseInterface['transaction']>;
  beginTransaction: NonNullable<DatabaseInterface['beginTransaction']>;
  close: NonNullable<DatabaseInterface['close']>;
}

/** Validate the opaque name used to select one private local database. */
export function assertValidSqliteProfileId(profileId: string): string {
  if (
    typeof profileId !== 'string' ||
    !/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(profileId)
  ) {
    throw new TypeError('Invalid local SQLite profile ID.');
  }
  return profileId;
}

function nativePlugin(): SmrtSqlitePlugin | undefined {
  const cap = (
    globalThis as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { SmrtSqlite?: SmrtSqlitePlugin };
      };
    }
  ).Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins?.SmrtSqlite : undefined;
}

function wireValue(value: unknown): WireValue {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') {
    if (
      Number.isFinite(value) &&
      (!Number.isInteger(value) || Number.isSafeInteger(value))
    )
      return value;
    throw new RangeError(
      'SQLite numbers must be finite and integers must be safe.',
    );
  }
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) {
    let binary = '';
    for (let start = 0; start < value.length; start += 8192) {
      binary += String.fromCharCode(...value.subarray(start, start + 8192));
    }
    return { blob: btoa(binary) };
  }
  throw new TypeError('Unsupported SQLite parameter type.');
}

function fromWireValue(value: WireValue) {
  return typeof value === 'object' && value !== null
    ? Uint8Array.from(atob(value.blob), (character) => character.charCodeAt(0))
    : value;
}

/** Open a profile in the native shell. Call close() before reopening it. */
export async function openCapacitorSqlite(
  options: OpenCapacitorSqliteOptions,
): Promise<CapacitorSqliteDatabase> {
  const profileId = assertValidSqliteProfileId(options.profileId);
  const availablePlugin = options.plugin ?? nativePlugin();
  if (!availablePlugin) throw new Error('Native SQLite is unavailable.');
  const plugin: SmrtSqlitePlugin = availablePlugin;
  const connection = await plugin.open({ profileId });
  const url = `capacitor-sqlite:${profileId}`;
  let rootTail = Promise.resolve();
  let state: 'open' | 'closing' | 'failed' = 'open';
  let nextTransactionId = 0;
  let closeResult: Promise<void> | undefined;
  let nativeClose: Promise<void> | undefined;

  function assertOpen() {
    if (state !== 'open') throw new Error('Local SQLite connection is closed.');
  }

  function assertUsable() {
    if (state === 'failed')
      throw new Error('Local SQLite connection is closed.');
  }

  function closeNative() {
    nativeClose ??= plugin.close(connection);
    return nativeClose;
  }

  function reserve() {
    const ready = rootTail;
    let release!: () => void;
    rootTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { ready, release };
  }

  async function run<T>(operation: () => Promise<T>): Promise<T> {
    assertOpen();
    const slot = reserve();
    await slot.ready;
    try {
      assertUsable();
      return await operation();
    } finally {
      slot.release();
    }
  }

  async function statement<T extends Record<string, unknown>>(
    sql: string,
    args: unknown[],
    transactionId?: string,
  ): Promise<{ rows: T[]; rowCount: number }> {
    const params = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
    const result = await plugin.query({
      ...connection,
      sql,
      params: params.map(wireValue),
      ...(transactionId ? { transactionId } : {}),
    });
    const rows = result.rows.map(
      (row) =>
        Object.fromEntries(
          result.columns.map((column, index) => [
            column,
            fromWireValue(row[index]),
          ]),
        ) as T,
    );
    return { rows, rowCount: result.rowCount };
  }

  async function abandon(
    error: unknown,
    initiatingFailure?: { error: unknown },
  ): Promise<never> {
    state = 'failed';
    const cause = initiatingFailure ? initiatingFailure.error : error;
    try {
      await closeNative();
    } catch (closeError) {
      throw new AggregateError(
        initiatingFailure ? [cause, error, closeError] : [error, closeError],
        'Local SQLite connection could not be recovered.',
        { cause },
      );
    }
    throw cause;
  }

  async function begin(kind: TransactionScopeKind) {
    assertOpen();
    const slot = reserve();
    await slot.ready;
    const transactionId = String(++nextTransactionId);
    const scope = { ...connection, transactionId };
    try {
      assertUsable();
      try {
        await plugin.begin(scope);
      } catch (error) {
        return await abandon(error);
      }
    } catch (error) {
      slot.release();
      throw error;
    }

    let active = true;
    let tail = Promise.resolve();
    let failure: { error: unknown } | undefined;
    const query: SqliteQuery = async (sql, ...args) => {
      if (!active) throw new Error('Local SQLite transaction is closed.');
      const result = tail.then(async () => {
        if (failure) throw failure.error;
        return statement(sql, args, transactionId);
      });
      tail = result.then(
        () => undefined,
        (error: unknown) => {
          failure ??= { error };
        },
      );
      return result;
    };
    const db: DatabaseInterface = createSqliteExecutor(
      url,
      query,
      (operation) => operation(db),
    );
    async function refuseNestedTransaction(): Promise<never> {
      if (!active) throw new Error('Local SQLite transaction is closed.');
      throw new NestedTransactionError(
        'Nested transactions are unavailable on the Capacitor SQLite adapter.',
      );
    }
    const tx = markTransactionHandle(
      {
        ...db,
        type: 'sqlite',
        transaction: refuseNestedTransaction,
        beginTransaction: refuseNestedTransaction,
      },
      kind,
    );
    return {
      tx,
      isActive: () => active,
      async finish(commit: boolean, initiatingFailure?: { error: unknown }) {
        if (!active) throw new Error('Local SQLite transaction is closed.');
        active = false;
        try {
          await tail;
          try {
            await plugin.finish({ ...scope, commit: commit && !failure });
          } catch (error) {
            // SQLite can roll back automatically (for example on SQLITE_FULL).
            // Close the uncertain connection and preserve the initiating error.
            await abandon(
              error,
              initiatingFailure ?? (commit ? failure : undefined),
            );
          }
          if (commit && failure) throw failure.error;
        } finally {
          slot.release();
        }
      },
    };
  }

  const transaction: CapacitorSqliteDatabase['transaction'] = async (
    callback,
  ) => {
    const scope = await begin('callback');
    let result: Awaited<ReturnType<typeof callback>>;
    try {
      result = await callback(scope.tx);
    } catch (error) {
      await scope.finish(false, { error });
      throw error;
    }
    await scope.finish(true);
    return result;
  };

  const query: CapacitorSqliteDatabase['query'] = (sql, ...args) =>
    run(() => statement(sql, args));

  return {
    ...createSqliteExecutor(url, query, transaction),
    type: 'sqlite',
    query,
    transaction,
    async beginTransaction(): Promise<TransactionHandle> {
      const scope = await begin('manual');
      return Object.assign(scope.tx, {
        isActive: scope.isActive,
        commit: () => scope.finish(true),
        rollback: () => scope.finish(false),
      });
    },
    close() {
      if (closeResult) return closeResult;
      if (state === 'open') state = 'closing';
      closeResult = rootTail.then(closeNative);
      return closeResult;
    },
  };
}
