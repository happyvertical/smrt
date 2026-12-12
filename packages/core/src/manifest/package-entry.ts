/**
 * Package manifest entries: a `consumer.packages` item may name a subset of a
 * package, `@scope/name/entry`, published as the export
 * `./entry/manifest.json`. Only that manifest is then consumed and migrated.
 */
import { existsSync } from 'node:fs';
import { manifestExportTargets } from './package-manifest-exports.js';

export interface PackageSpec {
  packageName: string;
  /** Undefined means the whole package. */
  entry?: string;
}

export function parsePackageSpec(spec: string): PackageSpec {
  const parts = spec.split('/');
  const size = spec.startsWith('@') ? 2 : 1;
  if (
    parts.length < size ||
    parts[0] === '@' ||
    parts.some(
      (part) => !part || part === '.' || part === '..' || /[\s\\]/.test(part),
    )
  )
    throw new TypeError('Invalid package manifest specifier.');
  const entry = parts.slice(size).join('/');
  return {
    packageName: parts.slice(0, size).join('/'),
    ...(entry ? { entry } : {}),
  };
}

/**
 * The listed specs by package. A package listed whole wins over its entries,
 * and is represented by an empty entry list.
 */
export function groupPackageSpecs(
  specs: readonly string[],
): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  const whole = new Set<string>();
  for (const spec of specs) {
    const { packageName, entry } = parsePackageSpec(spec);
    const entries = groups.get(packageName) ?? [];
    if (!entry) whole.add(packageName);
    else if (!entries.includes(entry)) entries.push(entry);
    groups.set(packageName, entries);
  }
  for (const packageName of whole) groups.set(packageName, []);
  return groups;
}

/** The entry's published JSON manifest, or undefined when it has none. */
export function packageEntryManifestPath(
  packageDir: string,
  packageJson: { exports?: unknown } | null | undefined,
  entry: string,
): string | undefined {
  return manifestExportTargets(
    packageDir,
    packageJson,
    `./${entry}/manifest.json`,
  ).find((file) => file.endsWith('.json') && existsSync(file));
}

/** A selected entry is a JSON manifest owned by the named package. */
export function isPackageEntryManifest(
  manifest: unknown,
  packageName: string,
): boolean {
  if (!manifest || typeof manifest !== 'object') return false;
  const entry = manifest as { packageName?: unknown; objects?: unknown };
  return (
    entry.packageName === packageName &&
    !!entry.objects &&
    typeof entry.objects === 'object' &&
    !Array.isArray(entry.objects)
  );
}
