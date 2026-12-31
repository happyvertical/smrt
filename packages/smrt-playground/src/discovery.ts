import { existsSync, readFileSync } from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import {
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import { pathToFileURL } from 'node:url';
import { glob } from 'tinyglobby';
import { playgroundModulesFromExports } from './runtime.js';
import type {
  DiscoveredInstalledPlayground,
  DiscoveredPlaygroundTarget,
  DiscoveredWorkspacePlayground,
  SmrtPlaygroundModule,
} from './types.js';

const require = createRequire(import.meta.url);
const TS_SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts']);

export function findWorkspaceRoot(startDir = process.cwd()): string | null {
  let current = resolve(startDir);

  while (true) {
    if (existsSync(join(current, 'pnpm-workspace.yaml'))) {
      return current;
    }

    const parent = dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function findSmrtWorkspaceRoot(startDir = process.cwd()): string | null {
  const workspaceRoot = findWorkspaceRoot(startDir);
  if (!workspaceRoot) {
    return null;
  }

  const hostPackageJsonPath = join(
    workspaceRoot,
    'packages',
    'smrt-playground',
    'host',
    'package.json',
  );

  return existsSync(hostPackageJsonPath) ? workspaceRoot : null;
}

export function detectPlaygroundMode(
  projectRoot = process.cwd(),
): 'workspace' | 'consumer' {
  return findSmrtWorkspaceRoot(projectRoot) ? 'workspace' : 'consumer';
}

interface PlaygroundPackageJson {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  exports?: Record<string, unknown>;
}

function readJson(path: string): PlaygroundPackageJson {
  return JSON.parse(readFileSync(path, 'utf-8')) as PlaygroundPackageJson;
}

function findInstalledPackageJson(packageName: string, parentURL: URL) {
  try {
    return findPackageJSON(packageName, parentURL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND') {
      return undefined;
    }
    throw error;
  }
}

function hasRuntimeTarget(target: unknown): boolean {
  if (typeof target === 'string') return target.startsWith('./');
  if (Array.isArray(target)) return target.some(hasRuntimeTarget);
  if (target === null || typeof target !== 'object') return false;
  return Object.entries(target).some(
    ([condition, value]) =>
      condition !== 'types' &&
      !condition.startsWith('types@') &&
      hasRuntimeTarget(value),
  );
}

export async function discoverWorkspacePlaygrounds(
  workspaceRoot: string,
  packagesPattern = 'packages/*/src/svelte/playground.ts',
): Promise<DiscoveredWorkspacePlayground[]> {
  const matches = await glob(packagesPattern, {
    cwd: workspaceRoot,
    expandDirectories: false,
    absolute: true,
  });

  const discovered: DiscoveredWorkspacePlayground[] = [];

  for (const sourcePath of matches.sort()) {
    const packageDir = dirname(dirname(dirname(sourcePath)));
    const packageJsonPath = join(packageDir, 'package.json');

    if (!existsSync(packageJsonPath)) {
      continue;
    }

    const packageJson = readJson(packageJsonPath);
    const runtimePath = join(packageDir, 'dist', 'playground.js');

    discovered.push({
      packageName: packageJson.name,
      packageDir,
      sourcePath,
      runtimePath: existsSync(runtimePath) ? runtimePath : null,
    });
  }

  return discovered;
}

/** Finds explicit playground exports of the consumer's installed dependencies. */
export async function discoverInstalledPlaygrounds(
  projectRoot = process.cwd(),
): Promise<DiscoveredInstalledPlayground[]> {
  const packageJsonPath = join(projectRoot, 'package.json');
  if (!existsSync(packageJsonPath)) {
    return [];
  }

  const packageJson = readJson(packageJsonPath);
  const dependencies = {
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
    ...packageJson.optionalDependencies,
    ...packageJson.peerDependencies,
  };

  const parentURL = pathToFileURL(packageJsonPath);
  const discovered: DiscoveredInstalledPlayground[] = [];

  for (const dependencyName of Object.keys(dependencies).sort()) {
    if (dependencyName === '@happyvertical/smrt-playground') {
      continue;
    }

    const dependencyPath = findInstalledPackageJson(dependencyName, parentURL);
    if (!dependencyPath) {
      continue;
    }

    // Leave condition selection to Vite or Node when the subpath is imported.
    const { exports } = readJson(dependencyPath);
    if (
      exports &&
      Object.hasOwn(exports, './playground') &&
      hasRuntimeTarget(exports['./playground'])
    ) {
      discovered.push({
        packageName: dependencyName,
        importSpecifier: `${dependencyName}/playground`,
      });
    }
  }

  return discovered;
}

export async function discoverPlaygroundTargets(
  projectRoot = process.cwd(),
  mode: 'auto' | 'workspace' | 'consumer' = 'auto',
  localPlaygroundPath = 'src/playground.ts',
): Promise<DiscoveredPlaygroundTarget[]> {
  const effectiveMode =
    mode === 'auto' ? detectPlaygroundMode(projectRoot) : mode;

  if (effectiveMode === 'workspace') {
    const workspaceRoot =
      mode === 'workspace'
        ? findWorkspaceRoot(projectRoot)
        : findSmrtWorkspaceRoot(projectRoot);
    if (!workspaceRoot) {
      return [];
    }

    const packages = await discoverWorkspacePlaygrounds(workspaceRoot);
    return packages.map((item) => ({
      packageName: item.packageName,
      source: 'workspace' as const,
      sourcePath: item.sourcePath,
      runtimePath: item.runtimePath ?? undefined,
    }));
  }

  const targets: DiscoveredPlaygroundTarget[] = [];
  const installed = await discoverInstalledPlaygrounds(projectRoot);

  for (const item of installed) {
    targets.push({
      packageName: item.packageName,
      source: 'package',
      importSpecifier: item.importSpecifier,
    });
  }

  const localPath = resolve(projectRoot, localPlaygroundPath);
  if (existsSync(localPath)) {
    targets.push({
      source: 'app',
      sourcePath: localPath,
    });
  }

  return targets;
}

/** Imports a playground module, resolving bare specifiers from a given consumer root. */
export async function importPlaygroundModule(
  input: string,
  projectRoot?: string,
): Promise<SmrtPlaygroundModule[]> {
  let imported: unknown;
  if (isAbsolute(input) || input.startsWith('.')) {
    imported = await importPathModule(resolve(input));
  } else if (projectRoot !== undefined) {
    imported = await importWithTsx(
      input,
      pathToFileURL(join(projectRoot, 'package.json')).href,
      false,
    );
  } else {
    imported = await import(input);
  }

  return playgroundModulesFromExports(
    imported as Parameters<typeof playgroundModulesFromExports>[0],
  );
}

async function importPathModule(inputPath: string): Promise<unknown> {
  const inputURL = pathToFileURL(inputPath).href;
  if (TS_SOURCE_EXTENSIONS.has(extname(inputPath))) {
    return importWithTsx(inputURL, import.meta.url);
  }
  return import(inputURL);
}

async function importWithTsx(
  input: string,
  parentURL: string,
  tsconfig?: false,
): Promise<unknown> {
  let tsxApiPath: string;
  try {
    tsxApiPath = require.resolve('tsx/esm/api');
  } catch (tsxError) {
    throw new Error(
      `Failed to load playground module from ${input}: playground discovery requires the "tsx" package.`,
      { cause: tsxError },
    );
  }

  const { tsImport } = await import(pathToFileURL(tsxApiPath).href);
  return tsImport(input, { parentURL, tsconfig });
}

export function describePlaygroundSource(
  target: DiscoveredPlaygroundTarget,
  cwd = process.cwd(),
): string {
  if (target.source === 'package') {
    return target.importSpecifier || target.packageName || 'installed package';
  }

  const path = target.sourcePath || target.runtimePath;
  return path ? relative(cwd, path) || '.' : target.source;
}
