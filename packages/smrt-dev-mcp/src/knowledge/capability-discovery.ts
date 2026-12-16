import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { normalizeIntentQuery, scoreIntentTerms } from './intent-discovery.js';
import {
  loadSdkCatalog,
  type SdkCapability,
  type SdkCatalog,
  type SdkCatalogInput,
} from './sdk-catalog.js';

export interface CapabilityMatch {
  capability: SdkCapability;
  catalogVersion: string;
  docsUrl: string;
  local: {
    status:
      | 'missing'
      | 'export-missing'
      | 'version-unverified'
      | 'binding-available';
    version?: string;
  };
  exposure: 'unknown' | 'denied' | 'exposed';
}

export interface CapabilityDiscoveryResult {
  catalogStatus: SdkCatalogInput['status'];
  diagnostic?: string;
  release?: SdkCatalog['release'];
  digest?: string;
  coverage?: SdkCatalog['coverage'];
  matches: CapabilityMatch[];
  verifiedAbsences: SdkCatalog['verifiedAbsences'];
}

export interface CapabilityDiscoveryOptions {
  rootDir: string;
  query: string;
  /** Enumerate capabilities if the query is empty. */
  browse?: boolean;
  /** Trusted in-process override for an offline catalog. */
  catalogPath?: string;
  /** Supply only from a host that already authenticated the current principal. */
  host?: {
    principal: string;
    canUseBinding(input: {
      principal: string;
      capability: SdkCapability;
      localVersion: string;
    }): boolean | Promise<boolean>;
  };
}

interface PackageManifest {
  name?: string;
  version?: string;
  main?: string;
  exports?: unknown;
}

function loadLocalPackage(
  root: string,
  name: string,
): { manifest: PackageManifest; dir: string } | undefined {
  let scope = resolve(root);
  for (;;) {
    const dir = join(scope, 'node_modules', name);
    // A nearer but unreadable package shadows any ancestor package.
    if (existsSync(dir)) {
      try {
        const manifest: PackageManifest = JSON.parse(
          readFileSync(join(dir, 'package.json'), 'utf8'),
        );
        if (manifest.name === name) return { manifest, dir };
      } catch {
        return undefined;
      }
      return undefined;
    }
    const parent = dirname(scope);
    if (parent === scope) return undefined;
    scope = parent;
  }
}

function importTarget(value: unknown): string | null | undefined {
  if (value === null || typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const target = importTarget(item);
      if (target) return target;
    }
    return undefined;
  }
  if (value && typeof value === 'object') {
    for (const [condition, candidate] of Object.entries(value)) {
      if (
        ['node', 'node-addons', 'import', 'default', 'module-sync'].includes(
          condition,
        )
      ) {
        const target = importTarget(candidate);
        if (target !== undefined) return target;
      }
    }
  }
  return undefined;
}

function resolveLocalExport(
  manifest: PackageManifest,
  subpath: string,
): string | undefined {
  const exports = manifest.exports;
  if (exports === undefined)
    return subpath === '.'
      ? typeof manifest.main === 'string'
        ? manifest.main
        : 'index.js'
      : undefined;
  if (exports && typeof exports === 'object' && !Array.isArray(exports)) {
    const exportsMap = exports as Record<string, unknown>;
    const keys = Object.keys(exportsMap);
    if (keys.some((key) => key.startsWith('.'))) {
      if (Object.hasOwn(exportsMap, subpath))
        return importTarget(exportsMap[subpath]) ?? undefined;
      const matching = keys
        .filter((key) => {
          const [prefix, suffix] = key.split('*');
          return (
            suffix !== undefined &&
            subpath.startsWith(prefix) &&
            subpath.endsWith(suffix) &&
            subpath.length >= prefix.length + suffix.length
          );
        })
        .sort(
          (a, b) => b.indexOf('*') - a.indexOf('*') || b.length - a.length,
        )[0];
      if (!matching) return undefined;
      const [prefix, suffix] = matching.split('*');
      const replacement = subpath.slice(
        prefix.length,
        subpath.length - suffix.length,
      );
      return importTarget(exportsMap[matching])?.replaceAll('*', replacement);
    }
  }
  return subpath === '.' ? (importTarget(exports) ?? undefined) : undefined;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function resolveLocalBinding(
  rootDir: string,
  binding: SdkCapability['binding'],
  catalogVersion: string,
): CapabilityMatch['local'] {
  const pkg = loadLocalPackage(rootDir, binding.packageName);
  if (!pkg) return { status: 'missing' };
  const version =
    typeof pkg.manifest.version === 'string' ? pkg.manifest.version : undefined;
  const subpath = `.${binding.importPath.slice(binding.packageName.length)}`;
  const target = resolveLocalExport(pkg.manifest, subpath);
  if (target && (!pkg.manifest.exports || target.startsWith('./'))) {
    const file = resolve(pkg.dir, target);
    const segments = relative(pkg.dir, file).split(/[\\/]/);
    if (
      segments.every(
        (segment) => segment && segment !== '..' && segment !== 'node_modules',
      ) &&
      isFile(file)
    ) {
      return {
        status:
          version === catalogVersion
            ? 'binding-available'
            : 'version-unverified',
        version,
      };
    }
  }
  return { status: 'export-missing', version };
}

async function checkExposure(
  host: CapabilityDiscoveryOptions['host'],
  capability: SdkCapability,
  local: CapabilityMatch['local'],
): Promise<CapabilityMatch['exposure']> {
  if (
    !host?.principal ||
    local.status !== 'binding-available' ||
    !local.version
  )
    return 'unknown';
  try {
    const exposed = await host.canUseBinding({
      principal: host.principal,
      capability,
      localVersion: local.version,
    });
    return exposed === true
      ? 'exposed'
      : exposed === false
        ? 'denied'
        : 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function resolveCapabilityDiscovery(
  options: CapabilityDiscoveryOptions,
): Promise<CapabilityDiscoveryResult> {
  const input = loadSdkCatalog(options.catalogPath);
  if (input.status !== 'available') {
    return {
      catalogStatus: input.status,
      diagnostic: input.diagnostic,
      matches: [],
      verifiedAbsences: [],
    };
  }
  const { catalog } = input;
  const packages = new Map(catalog.packages.map((pkg) => [pkg.name, pkg]));
  const normalized = normalizeIntentQuery(options.query);
  const verifiedAbsences = catalog.verifiedAbsences.filter(
    (absence) =>
      normalized.includes(normalizeIntentQuery(absence.packageName)) &&
      absence.aliases.some(
        (alias) => normalizeIntentQuery(alias) === normalized,
      ),
  );
  const absentPackages = new Set(
    verifiedAbsences.map(({ packageName }) => packageName),
  );
  const ranked = catalog.capabilities
    .filter(({ binding }) => !absentPackages.has(binding.packageName))
    .map((capability) => ({
      capability,
      score: scoreIntentTerms(
        options.query,
        [
          capability.title,
          ...capability.aliases,
          capability.binding.importPath,
          capability.binding.symbol,
        ],
        'phrase-or-keyword',
      ),
    }))
    .filter(
      ({ score }) => score > 0 || (options.browse && !options.query.trim()),
    )
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.capability.id.localeCompare(b.capability.id, 'en'),
    );
  const matches = await Promise.all(
    ranked.map(async ({ capability }) => {
      const pkg = packages.get(capability.binding.packageName);
      // Catalog validation checks that every binding has an inventory entry.
      if (!pkg) throw new Error('Validated SDK binding has no inventory entry');
      const local = resolveLocalBinding(
        options.rootDir,
        capability.binding,
        pkg.version,
      );
      return {
        capability,
        catalogVersion: pkg.version,
        docsUrl: pkg.docsUrl,
        local,
        exposure: await checkExposure(options.host, capability, local),
      };
    }),
  );
  return {
    catalogStatus: 'available',
    release: catalog.release,
    digest: catalog.digest,
    coverage: catalog.coverage,
    matches,
    verifiedAbsences,
    ...(catalog.coverage.inventory === 'partial' ||
    catalog.coverage.intents === 'partial'
      ? {
          diagnostic:
            'The SDK catalog has partial coverage. Unmatched capabilities remain unknown.',
        }
      : {}),
  };
}

export function formatCapabilityBinding(
  binding: SdkCapability['binding'],
): string {
  if (binding.memberAccess === 'awaited-factory-result') {
    return `(await ${binding.symbol}(...)).${binding.member}(...)`;
  }
  if (binding.memberAccess === 'class-instance') {
    return `${binding.symbol} instance method ${binding.member}(...)`;
  }
  return binding.symbol;
}

export function renderCapabilityDiscovery(
  discovery: CapabilityDiscoveryResult,
): string {
  const lines = ['## SDK release capability evidence', ''];
  if (discovery.release) {
    lines.push(
      `SDK release ${discovery.release.version} (${discovery.release.revision}, ${discovery.digest}).`,
    );
  }
  if (discovery.diagnostic) lines.push(discovery.diagnostic);
  for (const match of discovery.matches) {
    const { capability, local } = match;
    lines.push(
      `- ${capability.title}: \`${formatCapabilityBinding(capability.binding)}\` from \`${capability.binding.importPath}\` (catalog package version ${match.catalogVersion}). Local: ${local.status}${local.version ? ` (${local.version})` : ''}. Current principal exposure: ${match.exposure}. [Example](${capability.example.url})`,
    );
  }
  for (const absence of discovery.verifiedAbsences) {
    lines.push(
      `- Verified absence in ${absence.packageName}: ${absence.reason}`,
    );
  }
  if (!discovery.matches.length && !discovery.verifiedAbsences.length) {
    lines.push(
      'No catalog match for this query. Capability availability is unknown.',
    );
  }
  return lines.join('\n');
}
