/**
 * Manifest Discovery System
 *
 * Automatically discovers and loads SMRT object manifests from:
 * - Project root (static-manifest.js, manifest.json)
 * - Installed packages in node_modules
 */

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createLogger } from '@happyvertical/logger';
import { loadConfig } from '@happyvertical/smrt-config';
import type { SmartObjectDefinition } from '@happyvertical/smrt-core';
import {
  groupPackageSpecs,
  isRefusedTestArtifact,
  noteAlternativeManifests,
  ObjectRegistry,
  PROJECT_MANIFEST_PATHS,
  packageEntryManifestPath,
  readBuildSchemaFile,
  registerBuildSchema,
} from '@happyvertical/smrt-core';
import { glob } from 'tinyglobby';
import { resolveManifestEntryPackageName } from './manifest-identity.js';

const logger = createLogger({ level: 'info' });

export interface DiscoveredManifest {
  path: string;
  source: 'project' | 'package';
  packageName?: string;
  packageVersion?: string;
  objectCount: number;
  objectNames?: string[];
  /**
   * SMRT packages the manifest declares as consumed dependencies.
   *
   * A pure-consumer project has no objects of its own; this is what tells
   * schema commands that its manifest is a real build output rather than an
   * empty placeholder (issue #2925).
   */
  smrtDependencies?: string[];
}

/**
 * Loosely-typed view of a manifest file as loaded from disk. The file is
 * untrusted JSON (or a re-exported module), so `objects` and other members are
 * narrowed/cast by callers. The index signature keeps arbitrary fields readable
 * without falling back to `any`.
 */
export interface LoadedManifestFile {
  objects?: Record<string, unknown>;
  packageName?: string;
  version?: string;
  smrtDependencies?: unknown;
  [key: string]: unknown;
}

/**
 * Tracks all versions found for each @happyvertical/smrt-* package.
 * Used to detect version conflicts that could cause runtime issues.
 */
const smrtPackageVersions = new Map<string, Set<string>>();

/**
 * Error thrown when multiple versions of SMRT packages are detected
 */
export class SmrtVersionConflictError extends Error {
  constructor(conflicts: Map<string, Set<string>>) {
    const lines = [
      '',
      '❌ SMRT Version Conflict Detected',
      '',
      'Multiple versions of SMRT packages found in your project:',
      '',
    ];

    for (const [pkg, versions] of conflicts) {
      lines.push(`  ${pkg}: ${[...versions].join(', ')}`);
    }

    lines.push(
      '',
      'All SMRT packages must use the same version to ensure consistent behavior.',
      '',
      '🔧 To fix this:',
      '',
      '  1. Run: pnpm why <package-name>',
      '     to find which dependencies are pulling in different versions',
      '',
      '  2. Update your dependencies to use consistent versions:',
      '     pnpm update @happyvertical/smrt-core@latest',
      '',
      '  3. If transitive deps are the issue, add overrides to package.json:',
      '     {',
      '       "pnpm": {',
      '         "overrides": {',
      '           "@happyvertical/smrt-*": "^0.19.34"',
      '         }',
      '       }',
      '     }',
      '',
      '  4. Clean stale packages:',
      '     pnpm store prune && rm -rf node_modules && pnpm install',
      '',
    );

    super(lines.join('\n'));
    this.name = 'SmrtVersionConflictError';
  }
}

/**
 * Discover manifest files in the project and installed packages
 */
export async function discoverManifests(
  projectRoot: string = process.cwd(),
): Promise<DiscoveredManifest[]> {
  const discovered: DiscoveredManifest[] = [];

  // 1. Check project root for manifests
  const projectManifests = await findProjectManifests(projectRoot);
  discovered.push(...projectManifests);

  // 2. Check node_modules for package manifests
  const packageManifests = await findPackageManifests(
    projectRoot,
    await readSelectedEntries(projectRoot),
  );
  discovered.push(...packageManifests);

  return discovered;
}

/**
 * Packages the app consumes only in part (`consumer.packages` naming
 * `@scope/pkg/entry`), by package name. Their whole manifest is never loaded,
 * so schema commands create only the entry's tables.
 */
async function readSelectedEntries(
  projectRoot: string,
): Promise<Map<string, string[]>> {
  const config = await loadConfig({ cache: false, searchFrom: projectRoot });
  const declared = config.consumer?.packages ?? [];
  return new Map(
    [...groupPackageSpecs(declared)].filter(([, entries]) => entries.length),
  );
}

/**
 * Read a manifest's declared SMRT dependencies, tolerating the untrusted
 * shape of a file loaded from disk.
 */
function readSmrtDependencies(
  manifest: LoadedManifestFile,
): string[] | undefined {
  if (!Array.isArray(manifest.smrtDependencies)) {
    return undefined;
  }

  const dependencies = manifest.smrtDependencies.filter(
    (dependency): dependency is string => typeof dependency === 'string',
  );
  return dependencies.length > 0 ? dependencies : undefined;
}

/**
 * Find manifests in project root
 */
async function findProjectManifests(
  projectRoot: string,
): Promise<DiscoveredManifest[]> {
  const discovered: DiscoveredManifest[] = [];
  const candidates = [
    // The build's project manifest locations, in the order startup reads them.
    ...PROJECT_MANIFEST_PATHS,
    'dist/static-manifest.js',
    'static-manifest.js',
    'manifest.json',
    'src/manifest/static-manifest.js',
  ];

  for (const candidate of candidates) {
    const manifestPath = resolve(projectRoot, candidate);
    try {
      const manifest = await loadManifestFile(manifestPath);
      // A test run's manifest describes inline test fixtures; it is never
      // the project's build output (#2760).
      if (manifest?.objects && !isRefusedTestArtifact(manifest, manifestPath)) {
        const objectNames = Object.keys(manifest.objects);
        discovered.push({
          path: manifestPath,
          source: 'project',
          packageName: manifest.packageName,
          packageVersion: manifest.version,
          objectCount: objectNames.length,
          objectNames,
          smrtDependencies: readSmrtDependencies(manifest),
        });
        break; // Use first found manifest
      }
    } catch {
      // File doesn't exist or can't be loaded, continue
    }
  }

  return discovered;
}

/**
 * Find manifests in installed packages
 *
 * Note: pnpm creates multiple copies of packages with different dependency hashes
 * (e.g., @happyvertical/smrt-profiles@0.19.34_...hash1..., ...hash2..., etc.)
 * We deduplicate by package name to avoid loading the same manifest hundreds of times,
 * which would cause memory exhaustion. See issue #771.
 */
async function findPackageManifests(
  projectRoot: string,
  selected: Map<string, string[]>,
): Promise<DiscoveredManifest[]> {
  const discovered: DiscoveredManifest[] = [];
  const entryFailures: string[] = [];
  const loadedSelections = new Set<string>();
  const nodeModulesPath = resolve(projectRoot, 'node_modules');

  // Track packages we've already processed to avoid duplicates from pnpm's
  // content-addressable storage (same package version with different dependency hashes).
  // We use name@version as the key because:
  // - Same version with different hashes = identical manifest (safe to dedupe)
  // - Different versions = potentially different manifest (must not dedupe)
  const seenPackages = new Set<string>();

  // Clear version tracking for this discovery run
  smrtPackageVersions.clear();

  try {
    // Find all package.json files that might contain SMRT packages
    // followSymbolicLinks: true is needed so pnpm link: / workspace overrides
    // (which create symlinks in node_modules) are discovered.
    const packageJsonFiles = await glob('**/package.json', {
      cwd: nodeModulesPath,
      expandDirectories: false,
      ignore: ['**/node_modules/**'],
      absolute: true,
      followSymbolicLinks: true,
    });

    for (const pkgPath of packageJsonFiles) {
      try {
        const pkgContent = await readFile(pkgPath, 'utf-8');
        const pkg = JSON.parse(pkgContent);

        // Track all versions of @happyvertical/smrt-* and @happyvertical/smrter packages for conflict detection
        if (
          pkg.name?.startsWith('@happyvertical/smrt-') ||
          pkg.name === '@happyvertical/smrter'
        ) {
          if (!smrtPackageVersions.has(pkg.name)) {
            smrtPackageVersions.set(pkg.name, new Set());
          }
          smrtPackageVersions.get(pkg.name)?.add(pkg.version);
        }

        // Skip if we've already processed this package name@version
        const packageKey = `${pkg.name}@${pkg.version}`;
        if (seenPackages.has(packageKey)) {
          continue;
        }

        const entries = selected.get(pkg.name);
        if (entries) {
          // Only the selected entries, or a failure: never the whole package.
          const packageDir = dirname(resolve(pkgPath));
          // Ignore a second install of the same name; the app's own wins.
          if (packageDir !== resolve(nodeModulesPath, pkg.name)) continue;
          seenPackages.add(packageKey);
          for (const entry of entries) {
            const manifestPath = packageEntryManifestPath(
              packageDir,
              pkg,
              entry,
            );
            const manifest = manifestPath
              ? await loadManifestFile(manifestPath)
              : undefined;
            if (!manifestPath || !manifest?.objects) continue;
            loadedSelections.add(`${pkg.name}/${entry}`);
            const objectNames = Object.keys(manifest.objects);
            discovered.push({
              path: manifestPath,
              source: 'package',
              packageName: pkg.name,
              packageVersion: pkg.version,
              objectCount: objectNames.length,
              objectNames,
            });
          }
          continue;
        }

        // Check if package has @happyvertical/smrt in dependencies
        const deps = {
          ...pkg.dependencies,
          ...pkg.devDependencies,
          ...pkg.peerDependencies,
        };
        const hasSmrt = Object.keys(deps).some(
          (dep) => dep.includes('@happyvertical/smrt') || dep.includes('smrt'),
        );

        if (hasSmrt) {
          // Look for manifest files in this package
          const packageDir = dirname(resolve(pkgPath));
          const manifestCandidates = [
            join(packageDir, 'dist/manifest.json'),
            join(packageDir, 'dist/static-manifest.js'),
            join(packageDir, 'static-manifest.js'),
            join(packageDir, 'manifest.json'),
          ];

          for (const manifestPath of manifestCandidates) {
            try {
              const manifest = await loadManifestFile(manifestPath);
              if (
                manifest?.objects &&
                !isRefusedTestArtifact(manifest, manifestPath)
              ) {
                const objectNames = Object.keys(manifest.objects);
                // Mark this package as seen AFTER we successfully load a manifest
                seenPackages.add(packageKey);
                discovered.push({
                  path: manifestPath,
                  source: 'package',
                  packageName: pkg.name,
                  packageVersion: pkg.version,
                  objectCount: objectNames.length,
                  objectNames,
                });
                break; // Use first found manifest for this package
              }
            } catch {
              // Manifest doesn't exist, continue
            }
          }
        }
      } catch {
        // Failed to read/parse package.json, continue
      }
    }
  } catch {
    // node_modules doesn't exist or can't be read
  }

  for (const [name, entries] of selected) {
    for (const entry of entries) {
      if (!loadedSelections.has(`${name}/${entry}`))
        entryFailures.push(`${name}/${entry}`);
    }
  }
  if (entryFailures.length > 0) {
    throw new Error(
      `No manifest for ${entryFailures.join(', ')} listed in consumer.packages. ` +
        'Install and build the package, which must export "./<entry>/manifest.json".',
    );
  }

  return discovered;
}

/**
 * Check for SMRT package version conflicts and throw if any found.
 * This ensures all @happyvertical/smrt-* packages use the same version.
 */
function checkSmrtVersionConflicts(): void {
  const conflicts = new Map<string, Set<string>>();

  for (const [pkg, versions] of smrtPackageVersions) {
    if (versions.size > 1) {
      conflicts.set(pkg, versions);
    }
  }

  if (conflicts.size > 0) {
    throw new SmrtVersionConflictError(conflicts);
  }
}

/**
 * Load a manifest file (handles both .js and .json)
 */
export async function loadManifestFile(
  manifestPath: string,
): Promise<LoadedManifestFile> {
  if (manifestPath.endsWith('.js')) {
    // Dynamic import for .js files
    const manifestUrl = pathToFileURL(manifestPath).href;
    const module = await import(manifestUrl);
    return module.default || module;
  } else if (manifestPath.endsWith('.json')) {
    // Read and parse JSON files
    const content = await readFile(manifestPath, 'utf-8');
    return JSON.parse(content);
  }
  throw new Error(`Unsupported manifest file type: ${manifestPath}`);
}

/**
 * Load and register objects from a manifest into the ObjectRegistry.
 *
 * This enables db:migrate (and other CLI commands) to discover schema
 * definitions from package manifests — including locally-linked packages.
 */
export async function loadManifest(manifestPath: string): Promise<void> {
  const manifest = await loadManifestFile(manifestPath);

  if (!manifest?.objects) {
    return;
  }

  // Register each object from the manifest so ObjectRegistry knows their
  // fields, table names, and inheritance for schema generation.
  for (const [name, objectDef] of Object.entries(manifest.objects)) {
    // Manifest entries are loaded from JSON as `unknown`; at this boundary they
    // are the runtime SmartObjectDefinition shape the registry expects.
    const definition = objectDef as SmartObjectDefinition;
    const packageName = resolveManifestEntryPackageName(
      name,
      definition,
      manifest.packageName,
    );
    ObjectRegistry.registerFromManifest(name, definition, packageName);
  }

  // Tables a package declares retired travel in its manifest (#5005),
  // checked on load. The app's merged manifest carries each consumed
  // package's own entries; one of a package it no longer depends on is left
  // out (stale). Without smrtDependencies an entry labelled with another
  // package is refused. A carried entry never replaces a package's own list.
  if (manifest.retiredTables !== undefined)
    ObjectRegistry.registerManifestRetiredTables(
      {
        packageName: manifest.packageName,
        retiredTables: manifest.retiredTables,
      },
      {
        source: manifestPath,
        ...(Array.isArray(manifest.smrtDependencies)
          ? { consumed: manifest.smrtDependencies as string[] }
          : {}),
      },
    );
}

/**
 * Auto-discover and load all manifests in the project.
 *
 * @throws {SmrtVersionConflictError} If multiple versions of SMRT packages are detected
 */
export async function autoDiscoverAndLoad(
  projectRoot: string = process.cwd(),
): Promise<{
  discovered: DiscoveredManifest[];
  totalObjects: number;
}> {
  const manifests = await discoverManifests(projectRoot);

  // Check for version conflicts BEFORE loading manifests
  // This fails fast with a helpful error message
  checkSmrtVersionConflicts();

  let totalObjects = 0;

  // Load each discovered manifest
  for (const manifest of manifests) {
    try {
      await loadManifest(manifest.path);
      totalObjects += manifest.objectCount;
    } catch (error) {
      logger.warn(`Failed to load manifest ${manifest.path}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  // The project manifest is the app's build: migrate records, and startup
  // checks, the schema it describes (#4929, #4928). A legacy `.js` project
  // manifest or none at all leaves no build registered.
  const project = manifests.find((manifest) => manifest.source === 'project');
  const projectBuild = project ? readBuildSchemaFile(project.path) : undefined;
  registerBuildSchema(
    projectBuild
      ? noteAlternativeManifests(projectBuild, projectRoot)
      : undefined,
  );

  return {
    discovered: manifests,
    totalObjects,
  };
}
