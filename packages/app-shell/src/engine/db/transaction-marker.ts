// The SDK's transaction marker on the shell's own transaction-bound wrappers
// (#5291). `@happyvertical/sql` marks every transaction handle it creates with
// `TRANSACTION_SCOPE`, and core refuses to build an `_events` stream from a
// handle that carries it. A Proxy the shell builds over an unmarked root (to
// route its statements into a transaction) would hide that, so these traps
// report the marker as an own, enumerable property whenever `kind()` names
// one: a spread or `Object.assign` copy then carries a plain marker too. The
// root itself is never marked.
import {
  TRANSACTION_SCOPE,
  type TransactionScopeKind,
} from '@happyvertical/sql/query';

/**
 * Marker support for a Proxy whose target has no own marker. `traps` holds the
 * `has`, `ownKeys` and `getOwnPropertyDescriptor` traps; the Proxy's own `get`
 * trap calls `read(prop)` first and returns its `value` when it answers.
 * `kind` is read on every access, so the answer can follow the caller's async
 * context. The marker is reported as configurable (the target has no such
 * property, so a non-configurable report would break the Proxy invariants)
 * and non-writable.
 */
export function transactionMarker<T extends object>(
  kind: () => TransactionScopeKind | undefined,
): {
  traps: Required<
    Pick<ProxyHandler<T>, 'has' | 'ownKeys' | 'getOwnPropertyDescriptor'>
  >;
  read(prop: string | symbol): { value: unknown } | undefined;
} {
  return {
    read(prop) {
      if (prop !== TRANSACTION_SCOPE) return undefined;
      return { value: kind() };
    },
    traps: {
      has(target, prop) {
        if (prop === TRANSACTION_SCOPE && kind() !== undefined) return true;
        return Reflect.has(target, prop);
      },
      ownKeys(target) {
        const keys = Reflect.ownKeys(target);
        if (kind() !== undefined && !keys.includes(TRANSACTION_SCOPE))
          keys.push(TRANSACTION_SCOPE);
        return keys;
      },
      getOwnPropertyDescriptor(target, prop) {
        if (prop === TRANSACTION_SCOPE) {
          const value = kind();
          if (value !== undefined)
            return {
              value,
              enumerable: true,
              writable: false,
              configurable: true,
            };
        }
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
    },
  };
}
