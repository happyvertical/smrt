import type { SmrtWebCapability } from './capability.js';

// These labels appear in diagnostics. Hosts must declare them statically,
// independently of request parameters, account identities and record IDs.
const staticName = /^[A-Za-z_][A-Za-z0-9_]*(?:[.:-][A-Za-z0-9_]+)*$/;

export function validateViewLinks(
  name: string,
  sources: readonly string[],
): void {
  if (!Array.isArray(sources) || sources.length === 0 || sources.length > 32) {
    throw new Error('Expected 1 to 32 view dependencies');
  }
  for (const label of [name, ...sources]) {
    if (
      typeof label !== 'string' ||
      label.length > 128 ||
      !staticName.test(label)
    ) {
      throw new Error('Invalid static view or dependency name');
    }
  }
}

export function createViewDependencies() {
  const names = new Set<string>();
  const bySource = new Map<string, Set<string>>();

  return {
    register(name: string, sources: readonly string[]): void {
      validateViewLinks(name, sources);
      if (names.has(name)) throw new Error('Duplicate view name');
      names.add(name);
      for (const source of sources) {
        let views = bySource.get(source);
        if (!views) {
          views = new Set();
          bySource.set(source, views);
        }
        views.add(name);
      }
    },

    affected(sources?: readonly string[]): ReadonlySet<string> {
      if (!sources?.length) return new Set(names);
      const matches = new Set<string>();
      for (const source of sources) {
        const views = bySource.get(source);
        // An unknown write may mean the host missed a dependency edge.
        if (!views) return new Set(names);
        for (const name of views) matches.add(name);
      }
      return matches;
    },

    clear(): void {
      names.clear();
      bySource.clear();
    },
  };
}

export function viewInvalidation<T extends object>(
  onWrite: () => void,
): SmrtWebCapability<T> {
  return {
    name: 'view-invalidation',
    onSettled(_envelope, outcome) {
      if (outcome.ok) onWrite();
    },
  };
}
