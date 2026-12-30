/**
 * Tables whose change feed entries need a visibility check their owning
 * package contributes (`@smrt({ changeFeedCheck })`, #6675).
 *
 * The check registers when the package's models load. A process can know a
 * table without them: from a manifest-only registration, or from the
 * activation graph of an app whose models load lazily. Until the named check
 * is registered, `change-feed-authz.ts` withholds the table's entries.
 *
 * A leaf, held on `globalThis`, for the reasons `change-feed-sensitivity.ts`
 * gives. Requirements are only ever added.
 */

/** The checks the ancestors of the models stored in these tables name. */
type InheritedChecksResolver = (
  tables: ReadonlySet<string>,
) => Iterable<readonly [table: string, name: string]>;

declare global {
  // eslint-disable-next-line no-var
  var __smrtChangeFeedRequiredChecks: Map<string, Set<string>> | undefined;
  // eslint-disable-next-line no-var
  var __smrtChangeFeedInheritedChecks: InheritedChecksResolver | undefined;
}

/** Withhold entries of `table` until the check called `name` is registered. */
export function requireChangeFeedVisibilityCheck(
  table: string,
  name: string,
): void {
  if (!table || !name) return;
  globalThis.__smrtChangeFeedRequiredChecks ??= new Map();
  const required = globalThis.__smrtChangeFeedRequiredChecks;
  const names = required.get(table) ?? new Set();
  names.add(name);
  required.set(table, names);
}

/**
 * Installed by the registry: a subclass with a table of its own needs the check
 * its parent names, and either of the two can be registered first, so this is
 * asked when entries are served.
 */
export function setInheritedChangeFeedCheckResolver(
  resolver: InheritedChecksResolver,
): void {
  globalThis.__smrtChangeFeedInheritedChecks = resolver;
}

/** Whether any table needs a check. */
export function hasRequiredChangeFeedVisibilityChecks(): boolean {
  return (globalThis.__smrtChangeFeedRequiredChecks?.size ?? 0) > 0;
}

/** Those of `tables` that need a check `registered` does not have, with it. */
export function tablesMissingRequiredChecks(
  tables: ReadonlySet<string>,
  registered: (name: string) => boolean,
): Map<string, string> {
  const missing = new Map<string, string>();
  if (!hasRequiredChangeFeedVisibilityChecks()) return missing;
  for (const table of tables) {
    for (const name of globalThis.__smrtChangeFeedRequiredChecks?.get(table) ??
      [])
      if (!registered(name)) missing.set(table, name);
  }
  for (const [table, name] of globalThis.__smrtChangeFeedInheritedChecks?.(
    tables,
  ) ?? [])
    if (!registered(name)) missing.set(table, name);
  return missing;
}
