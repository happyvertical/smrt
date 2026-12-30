import {
  type AsyncContext,
  createAsyncContext,
} from '@happyvertical/smrt-core';

// Share the store across duplicate evaluations of the package (#2077).
export function sharedAsyncContext<T>(key: string): AsyncContext<T> {
  const root = globalThis as typeof globalThis &
    Record<symbol, AsyncContext<T> | undefined>;
  const symbol = Symbol.for(key);
  root[symbol] ??= createAsyncContext<T>();
  return root[symbol];
}
