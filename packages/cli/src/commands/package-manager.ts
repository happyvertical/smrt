/**
 * Declarative package installation and removal (`smrt add`, `smrt remove`, ADR 0003 / #6625).
 *
 * Plan-by-default (`--plan`), digest-verified `--apply` (`--expected-plan sha256:<hex>`),
 * fail-closed assistant tool grants (`--grant <slug>`), literal-only `smrt.config.ts`
 * patching, active-import & required-by removal blockers, and stale `.smrt/manifest.json`
 * pruning without dropping user database tables.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import {
  isGeneratedRouteFile,
  validatePackageDescriptor,
} from '@happyvertical/smrt-core/consumer-plugin';
import type {
  DomainKnowledgeManifest,
  SmrtPackageDescriptor,
} from '@happyvertical/smrt-types';
import type { CLICommand } from '../cli-generator.js';
import { chooseRange } from './cookbook/apply.js';
import {
  extractTarball,
  fetchPackageTarball,
  type RegistryOptions,
  SMRT_PACKAGE_NAME,
  satisfiesRegistrySemverRange,
} from './cookbook/registry.js';
import { cliVersion } from './cookbook/shared.js';
import {
  collectManifestPermissionSlugs,
  extractExportSubpaths,
  extractManifestObjectRefs,
  loadInstalledPackageMetadata,
  locateInstalledPackageDir,
} from './doctor-packages.js';
import {
  applySmrtConfigPatch,
  findSmrtConfigFile,
  readDeclarativeSmrtConfig,
  SmrtConfigEditError,
  type SmrtConfigPatch,
} from './smrt-config-editor.js';

export class PackageCommandError extends Error {
  constructor(
    message: string,
    public readonly exitCode: 1 | 2 | 3 = 1,
  ) {
    super(message);
    this.name = 'PackageCommandError';
  }
}

export type PackagePlanStep =
  | {
      kind: 'dependency';
      action: 'add' | 'remove';
      package: string;
      version: string;
      integrity?: string;
    }
  | {
      kind: 'config';
      action: 'add' | 'remove' | 'set';
      target:
        | 'consumer.packages'
        | 'consumer.routes'
        | 'consumer.mount'
        | 'assistant.allowedTools'
        | `packages.${string}`;
      value: unknown;
    }
  | {
      kind: 'manifest';
      action: 'prune';
      removedObjects: number;
      retainedTables: string[];
    }
  | {
      kind: 'schema';
      action: 'migrate';
      tables: string[];
    }
  | {
      kind: 'permissions';
      action: 'sync';
      slugCount: number;
    }
  | {
      kind: 'page';
      action: 'mount' | 'unmount';
      id: string;
      path: string;
      permissions: string[];
      navLabel?: string;
    }
  | {
      kind: 'assistant';
      action: 'grant' | 'suggest' | 'revoke';
      tool: string;
      effect: 'read' | 'write' | 'destructive';
      granted: boolean;
      reason?: string;
    };

export interface PackagePlanBlocker {
  code:
    | 'build-scripts-approval-required'
    | 'imported-by-source'
    | 'required-by-consumed-package'
    | 'non-literal-config';
  message: string;
  details?: string[];
}

export interface PackageOperationPlan {
  schemaVersion: 1;
  command: 'add' | 'remove';
  package: string;
  version: string;
  integrity: string | null;
  preset: string | null;
  planDigest: string;
  steps: PackagePlanStep[];
  blocked: PackagePlanBlocker[];
  files: string[];
  retainedTables?: string[];
  secretValuesIncluded: false;
}

export interface PackageAddOptions {
  cwd?: string;
  preset?: string;
  grants?: readonly string[];
  expectedPlan?: string;
  install?: boolean;
  build?: boolean;
  registry?: boolean;
  registryOptions?: RegistryOptions;
  searchDirs?: readonly string[];
  includeWorkspaceFallback?: boolean;
  cliVersion?: string;
  runPackageManager?: (
    pm: string,
    args: string[],
    cwd: string,
  ) => { status: number | null; stdout: string; stderr: string };
}

export interface PackageRemoveOptions {
  cwd?: string;
  keepDependency?: boolean;
  pruneGrants?: boolean;
  expectedPlan?: string;
  install?: boolean;
  build?: boolean;
  searchDirs?: readonly string[];
  includeWorkspaceFallback?: boolean;
  runPackageManager?: (
    pm: string,
    args: string[],
    cwd: string,
  ) => { status: number | null; stdout: string; stderr: string };
}

export interface PackageApplyResult {
  plan: PackageOperationPlan;
  applied: boolean;
  configPath: string | null;
  installed: boolean;
  built: boolean;
  manifestPruned?: boolean;
}

const SCOPED_OR_PLAIN_SPEC_RE =
  /^(@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)(?:@(.+))?$/;

export function parsePackageArgument(raw: string): {
  packageName: string;
  requestedRange?: string;
} {
  const trimmed = raw.trim();
  const match = SCOPED_OR_PLAIN_SPEC_RE.exec(trimmed);
  if (!match) {
    throw new PackageCommandError(
      `Invalid package specifier "${raw}". Expected <pkg> or <pkg>@<range>.`,
      1,
    );
  }
  return {
    packageName: match[1],
    ...(match[2] ? { requestedRange: match[2] } : {}),
  };
}

function canonicalSortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalSortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort((a, b) => a.localeCompare(b))
        .map((k) => [
          k,
          canonicalSortKeys((value as Record<string, unknown>)[k]),
        ]),
    );
  }
  return value;
}

export function computePlanDigest(
  planWithoutDigest: Omit<PackageOperationPlan, 'planDigest'>,
): string {
  const canonicalJson = JSON.stringify(canonicalSortKeys(planWithoutDigest));
  const hex = createHash('sha256').update(canonicalJson).digest('hex');
  return `sha256:${hex}`;
}

function inferToolEffect(slug: string): 'read' | 'write' | 'destructive' {
  const action = slug.split('.').slice(1).join('.').toLowerCase();
  if (
    action === 'read' ||
    action === 'list' ||
    action === 'get' ||
    action === 'search' ||
    action === 'describe' ||
    action.startsWith('get') ||
    action.startsWith('list') ||
    action.startsWith('browse') ||
    action.startsWith('find')
  ) {
    return 'read';
  }
  if (
    action === 'delete' ||
    action.startsWith('delete') ||
    action.startsWith('remove') ||
    action.startsWith('destroy') ||
    action.startsWith('drop') ||
    action.startsWith('purge')
  ) {
    return 'destructive';
  }
  return 'write';
}

function extractManifestTables(
  manifest: Record<string, unknown> | null,
): string[] {
  const tables = new Set<string>();
  const objects = (manifest?.objects ?? {}) as Record<
    string,
    {
      extends?: string;
      collection?: string;
      schema?: { tableName?: string };
    }
  >;
  for (const def of Object.values(objects)) {
    if (!def || typeof def !== 'object' || def.extends === 'SmrtCollection') {
      continue;
    }
    const tableName = def.schema?.tableName ?? def.collection;
    if (typeof tableName === 'string' && tableName) tables.add(tableName);
  }
  return [...tables].sort();
}

interface ResolvedTargetMetadata {
  packageName: string;
  version: string;
  integrity: string | null;
  installedDir: string | null;
  packageJson: Record<string, unknown>;
  manifest: Record<string, unknown> | null;
  descriptor: SmrtPackageDescriptor | null;
  knowledge: DomainKnowledgeManifest | null;
}

async function resolvePackageForAdd(
  packageName: string,
  requestedRange: string | undefined,
  cwd: string,
  options: PackageAddOptions,
): Promise<ResolvedTargetMetadata> {
  const includeWorkspace = options.includeWorkspaceFallback ?? true;
  const localDir = locateInstalledPackageDir(
    packageName,
    cwd,
    options.searchDirs,
    includeWorkspace,
  );

  if (localDir) {
    const meta = loadInstalledPackageMetadata(packageName, localDir);
    const localVer =
      typeof meta.packageJson.version === 'string'
        ? meta.packageJson.version
        : '';
    const rangeIncompatible =
      Boolean(requestedRange) &&
      !requestedRange?.startsWith('workspace:') &&
      Boolean(localVer) &&
      localVer !== '0.0.0' &&
      !satisfiesRegistrySemverRange(localVer, requestedRange ?? '');

    if (!rangeIncompatible) {
      const descriptor = validateLoadedDescriptor(packageName, meta);
      return {
        packageName,
        version: String(meta.packageJson.version ?? requestedRange ?? '0.0.0'),
        integrity: null,
        installedDir: localDir,
        packageJson: meta.packageJson,
        manifest: meta.manifest,
        descriptor,
        knowledge: meta.knowledge,
      };
    }
    if (options.registry === false || !SMRT_PACKAGE_NAME.test(packageName)) {
      throw new PackageCommandError(
        `Installed ${packageName}@${localVer} does not satisfy requested range "${requestedRange}".`,
        1,
      );
    }
  }

  if (options.registry === false) {
    throw new PackageCommandError(
      `Package "${packageName}" is not installed locally and registry lookup is disabled.`,
      1,
    );
  }
  if (!SMRT_PACKAGE_NAME.test(packageName)) {
    throw new PackageCommandError(
      `Package "${packageName}" is not installed locally; install third-party packages before running "smrt add".`,
      1,
    );
  }

  const tarball = await fetchPackageTarball(packageName, {
    dir: cwd,
    ...(requestedRange && !requestedRange.startsWith('workspace:')
      ? { versionRange: requestedRange }
      : {}),
    ...options.registryOptions,
  });
  if (!tarball) {
    throw new PackageCommandError(
      requestedRange
        ? `Could not resolve a version of "${packageName}" satisfying "${requestedRange}" from the registry.`
        : `Could not resolve package "${packageName}" from the registry.`,
      1,
    );
  }

  const work = mkdtempSync(join(tmpdir(), 'smrt-add-'));
  try {
    await extractTarball(
      tarball.data,
      work,
      (entryPath) =>
        entryPath === 'package/package.json' ||
        entryPath === 'package/smrt-package.json' ||
        entryPath.endsWith('manifest.json') ||
        entryPath.endsWith('smrt-knowledge.json'),
    );
    const pkgDir = join(work, 'package');
    if (!existsSync(join(pkgDir, 'package.json'))) {
      throw new PackageCommandError(
        `Registry tarball for "${packageName}" contained no package.json.`,
        1,
      );
    }
    const meta = loadInstalledPackageMetadata(packageName, pkgDir);
    if (meta.packageJson.name !== packageName) {
      throw new PackageCommandError(
        `Registry tarball package name "${String(meta.packageJson.name)}" did not match "${packageName}".`,
        1,
      );
    }
    const descriptor = validateLoadedDescriptor(packageName, meta);
    const integrity = `sha512-${createHash('sha512').update(Buffer.from(tarball.data)).digest('base64')}`;
    return {
      packageName,
      version: String(
        tarball.version ??
          meta.packageJson.version ??
          requestedRange ??
          'latest',
      ),
      integrity,
      installedDir: null,
      packageJson: meta.packageJson,
      manifest: meta.manifest,
      descriptor,
      knowledge: meta.knowledge,
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function validateLoadedDescriptor(
  packageName: string,
  meta: ReturnType<typeof loadInstalledPackageMetadata>,
): SmrtPackageDescriptor | null {
  if (!meta.descriptorPath) return null;
  if (
    meta.rawDescriptor &&
    typeof meta.rawDescriptor === 'object' &&
    '__parseError' in meta.rawDescriptor
  ) {
    throw new PackageCommandError(
      `${packageName}/smrt-package.json is not valid JSON: ${String((meta.rawDescriptor as { __parseError: unknown }).__parseError)}`,
      1,
    );
  }
  const checked = validatePackageDescriptor(meta.rawDescriptor, {
    expectedPackageName: packageName,
    exportSubpaths: extractExportSubpaths(meta.packageJson),
    ...(meta.manifest
      ? {
          manifestObjects: extractManifestObjectRefs(
            packageName,
            meta.manifest,
          ),
        }
      : {}),
    ...(meta.knowledge?.agentSurface
      ? {
          knowledgeIntents: meta.knowledge.agentSurface.intents.map(
            (i) => i.id,
          ),
        }
      : {}),
  });
  if (!checked.ok) {
    throw new PackageCommandError(
      `Invalid smrt-package.json in ${packageName}: ${checked.errors.join('; ')}`,
      1,
    );
  }
  return checked.descriptor;
}

function readAppPackageJson(cwd: string): {
  file: string;
  json: Record<string, unknown>;
  raw: string;
} {
  const file = join(cwd, 'package.json');
  if (!existsSync(file) || !lstatSync(file).isFile()) {
    throw new PackageCommandError(`No package.json found in ${cwd}`, 1);
  }
  const raw = readFileSync(file, 'utf-8');
  try {
    return {
      file,
      json: JSON.parse(raw) as Record<string, unknown>,
      raw,
    };
  } catch {
    throw new PackageCommandError(`${file} is not valid JSON`, 1);
  }
}

function detectPackageManager(cwd: string): 'pnpm' | 'yarn' | 'npm' {
  let current = resolve(cwd);
  while (true) {
    if (existsSync(join(current, 'pnpm-lock.yaml'))) return 'pnpm';
    if (existsSync(join(current, 'yarn.lock'))) return 'yarn';
    if (existsSync(join(current, 'package-lock.json'))) return 'npm';
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return 'pnpm';
}

function defaultRunPackageManager(
  pm: string,
  args: string[],
  cwd: string,
): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(pm, args, {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

function atomicWriteFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, content, 'utf-8');
  renameSync(tmp, path);
}

interface ComputedAddWiring {
  targetSpec: string;
  presetName: string | null;
  neededDependencies: Record<string, string>;
  configPatch: SmrtConfigPatch;
  plan: PackageOperationPlan;
}

async function computeAddWiring(
  specArg: string,
  options: PackageAddOptions = {},
): Promise<ComputedAddWiring> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const { packageName, requestedRange } = parsePackageArgument(specArg);
  const { json: appPkg } = readAppPackageJson(cwd);

  const target = await resolvePackageForAdd(
    packageName,
    requestedRange,
    cwd,
    options,
  );
  const descriptor = target.descriptor;

  let presetName: string | null = null;
  if (descriptor) {
    presetName = options.preset ?? descriptor.defaultPreset;
    if (!descriptor.presets[presetName]) {
      throw new PackageCommandError(
        `Unknown preset "${presetName}" for ${packageName} (available: ${Object.keys(descriptor.presets).sort().join(', ')})`,
        1,
      );
    }
  } else if (options.preset) {
    throw new PackageCommandError(
      `${packageName} ships no smrt-package.json descriptor, so --preset "${options.preset}" cannot be selected.`,
      1,
    );
  }

  const catalogSlugs = collectManifestPermissionSlugs(
    target.manifest,
    descriptor,
  );
  const requestedGrants = [...new Set(options.grants ?? [])].sort();
  for (const grant of requestedGrants) {
    if (!catalogSlugs.has(grant)) {
      throw new PackageCommandError(
        `Cannot grant unknown tool "${grant}" for ${packageName}. Valid permission/tool slugs: ${
          catalogSlugs.size > 0
            ? [...catalogSlugs].sort().slice(0, 12).join(', ')
            : '(none)'
        }`,
        1,
      );
    }
  }

  const config = readDeclarativeSmrtConfig(cwd);
  const blocked: PackagePlanBlocker[] = [];

  // Validate dry-run config editability up front so non-literal configs fail closed during planning
  const preset =
    descriptor && presetName ? descriptor.presets[presetName] : null;
  const pagesById = new Map(
    (descriptor?.pages ?? []).map((page) => [page.id, page]),
  );
  const selectedPages = (preset?.pages ?? [])
    .map((id) => pagesById.get(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  const requiredPackages = new Set<string>([
    packageName,
    ...(descriptor?.requires?.packages ?? []),
    ...(preset?.packages ?? []),
    ...selectedPages.flatMap((p) => p.packages ?? []),
  ]);

  const requiredRoutes = new Set<string>([
    ...(preset?.routes ?? []),
    ...selectedPages.flatMap((p) => p.routes ?? []),
  ]);

  const defaultRange = chooseRange(appPkg, options.cliVersion ?? cliVersion());
  const targetSpec =
    requestedRange ??
    (defaultRange.startsWith('workspace:')
      ? defaultRange
      : target.version &&
          /^\d+\.\d+\.\d+$/.test(target.version) &&
          !defaultRange.startsWith('^') &&
          !defaultRange.startsWith('~')
        ? target.version
        : defaultRange);

  const declaredDeps = {
    ...((appPkg.optionalDependencies as Record<string, string> | undefined) ??
      {}),
    ...((appPkg.devDependencies as Record<string, string> | undefined) ?? {}),
    ...((appPkg.dependencies as Record<string, string> | undefined) ?? {}),
  };

  const neededDependencies: Record<string, string> = {};
  for (const reqPkg of [...requiredPackages].sort()) {
    if (
      !declaredDeps[reqPkg] ||
      (reqPkg === packageName &&
        requestedRange !== undefined &&
        declaredDeps[reqPkg] !== targetSpec)
    ) {
      neededDependencies[reqPkg] =
        reqPkg === packageName ? targetSpec : defaultRange;
    }
  }

  const existingConsumed = new Set(config.consumer.packages);
  const addConsumerPackages = [...requiredPackages]
    .filter((p) => !existingConsumed.has(p))
    .sort();

  const existingRoutes = new Set(config.consumer.routes);
  const addConsumerRoutes = [...requiredRoutes]
    .filter((r) => !existingRoutes.has(r))
    .sort();

  const currentMount = config.consumer.mount[packageName];
  const needsMountUpdate =
    Boolean(presetName) &&
    (!currentMount || currentMount.preset !== presetName);

  const existingGrants = new Set(config.assistant.allowedTools);
  const addAllowedTools = requestedGrants.filter((g) => !existingGrants.has(g));

  const setPackageDefaults: Record<string, Record<string, unknown>> = {};
  if (descriptor?.config?.key) {
    const mergedDefaults = {
      ...(descriptor.config.defaults ?? {}),
      ...(preset?.config ?? {}),
    };
    const existingPkgCfg = config.packages[descriptor.config.key] ?? {};
    const missingDefaults = Object.fromEntries(
      Object.entries(mergedDefaults).filter(
        ([k]) => !Object.hasOwn(existingPkgCfg, k),
      ),
    );
    if (Object.keys(missingDefaults).length > 0) {
      setPackageDefaults[descriptor.config.key] = missingDefaults;
    }
  }

  const configPatch: SmrtConfigPatch = {
    ...(addConsumerPackages.length ? { addConsumerPackages } : {}),
    ...(addConsumerRoutes.length ? { addConsumerRoutes } : {}),
    ...(needsMountUpdate && presetName
      ? { setConsumerMount: { [packageName]: { preset: presetName } } }
      : {}),
    ...(addAllowedTools.length ? { addAllowedTools } : {}),
    ...(Object.keys(setPackageDefaults).length ? { setPackageDefaults } : {}),
  };

  const hasConfigChanges = Object.keys(configPatch).length > 0;
  if (hasConfigChanges && findSmrtConfigFile(cwd)) {
    // Dry-run validate literal config editability
    applySmrtConfigPatch(cwd, configPatch, { dryRun: true });
  } else if (hasConfigChanges && !findSmrtConfigFile(cwd)) {
    // Ensure a missing config file can be created cleanly on apply
    applySmrtConfigPatch(cwd, configPatch, {
      dryRun: true,
      createIfMissing: true,
    });
  }

  const steps: PackagePlanStep[] = [];
  for (const [dep, ver] of Object.entries(neededDependencies)) {
    steps.push({
      kind: 'dependency',
      action: 'add',
      package: dep,
      version: ver,
      ...(dep === packageName && target.integrity
        ? { integrity: target.integrity }
        : {}),
    });
  }
  for (const pkg of addConsumerPackages) {
    steps.push({
      kind: 'config',
      action: 'add',
      target: 'consumer.packages',
      value: pkg,
    });
  }
  for (const route of addConsumerRoutes) {
    steps.push({
      kind: 'config',
      action: 'add',
      target: 'consumer.routes',
      value: route,
    });
  }
  if (needsMountUpdate && presetName) {
    steps.push({
      kind: 'config',
      action: 'set',
      target: 'consumer.mount',
      value: { [packageName]: { preset: presetName } },
    });
  }
  for (const tool of addAllowedTools) {
    steps.push({
      kind: 'config',
      action: 'add',
      target: 'assistant.allowedTools',
      value: tool,
    });
  }
  for (const [key, defaults] of Object.entries(setPackageDefaults)) {
    steps.push({
      kind: 'config',
      action: 'set',
      target: `packages.${key}`,
      value: defaults,
    });
  }

  // Only emit schema/permissions/page/assistant informational steps when this add still has work to apply
  const isAlreadyApplied =
    Object.keys(neededDependencies).length === 0 && !hasConfigChanges;
  if (!isAlreadyApplied) {
    const tables = extractManifestTables(target.manifest);
    if (tables.length > 0) {
      steps.push({
        kind: 'schema',
        action: 'migrate',
        tables,
      });
    }
    if (catalogSlugs.size > 0) {
      steps.push({
        kind: 'permissions',
        action: 'sync',
        slugCount: catalogSlugs.size,
      });
    }
    for (const page of [...selectedPages].sort((a, b) =>
      a.id.localeCompare(b.id),
    )) {
      steps.push({
        kind: 'page',
        action: 'mount',
        id: page.id,
        path: page.path,
        permissions: [...page.permissions],
        ...(page.nav && typeof page.nav === 'object'
          ? { navLabel: page.nav.label }
          : {}),
      });
    }
    const suggestionsByTool = new Map(
      (descriptor?.assistantTools ?? []).map((s) => [s.tool, s.reason]),
    );
    const relevantTools = new Set<string>([
      ...(preset?.assistantTools ?? []),
      ...requestedGrants,
    ]);
    for (const slug of [...relevantTools].sort()) {
      const granted =
        existingGrants.has(slug) || requestedGrants.includes(slug);
      steps.push({
        kind: 'assistant',
        action: granted ? 'grant' : 'suggest',
        tool: slug,
        effect: inferToolEffect(slug),
        granted,
        ...(suggestionsByTool.get(slug)
          ? { reason: suggestionsByTool.get(slug) }
          : {}),
      });
    }
  }

  const basePlan: Omit<PackageOperationPlan, 'planDigest'> = {
    schemaVersion: 1,
    command: 'add',
    package: packageName,
    version: target.version,
    integrity: target.integrity,
    preset: presetName,
    steps,
    blocked,
    files: [],
    secretValuesIncluded: false,
  };

  return {
    targetSpec,
    presetName,
    neededDependencies,
    configPatch,
    plan: {
      ...basePlan,
      planDigest: computePlanDigest(basePlan),
    },
  };
}

export async function planPackageAdd(
  specArg: string,
  options: PackageAddOptions = {},
): Promise<PackageOperationPlan> {
  try {
    return (await computeAddWiring(specArg, options)).plan;
  } catch (error) {
    if (error instanceof SmrtConfigEditError) {
      throw new PackageCommandError(error.message, 1);
    }
    throw error;
  }
}

export async function applyPackageAdd(
  specArg: string,
  options: PackageAddOptions = {},
): Promise<PackageApplyResult> {
  const cwd = resolve(options.cwd ?? process.cwd());
  let computed: ComputedAddWiring;
  try {
    computed = await computeAddWiring(specArg, options);
  } catch (error) {
    if (error instanceof SmrtConfigEditError) {
      throw new PackageCommandError(error.message, 1);
    }
    throw error;
  }

  const { plan, neededDependencies, configPatch } = computed;
  if (options.expectedPlan && options.expectedPlan.trim() !== plan.planDigest) {
    throw new PackageCommandError(
      `Plan digest mismatch: expected ${options.expectedPlan.trim()}, computed ${plan.planDigest}. Re-run "smrt add ${specArg}" to review the updated plan.`,
      1,
    );
  }
  if (plan.blocked.length > 0) {
    throw new PackageCommandError(
      plan.blocked.map((b) => b.message).join('\n'),
      2,
    );
  }
  if (plan.steps.length === 0) {
    return {
      plan,
      applied: false,
      configPath: findSmrtConfigFile(cwd),
      installed: false,
      built: false,
    };
  }

  // 1. Update package.json dependencies if needed
  let installed = false;
  if (Object.keys(neededDependencies).length > 0) {
    const { file: pkgFile, json: appPkg } = readAppPackageJson(cwd);
    const deps = {
      ...((appPkg.dependencies as Record<string, string> | undefined) ?? {}),
      ...neededDependencies,
    };
    appPkg.dependencies = Object.fromEntries(
      Object.entries(deps).sort(([a], [b]) => a.localeCompare(b)),
    );
    atomicWriteFile(pkgFile, `${JSON.stringify(appPkg, null, 2)}\n`);

    if (options.install !== false) {
      const pm = detectPackageManager(cwd);
      const runner = options.runPackageManager ?? defaultRunPackageManager;
      const res = runner(pm, ['install'], cwd);
      const combined = `${res.stdout}\n${res.stderr}`;
      if (
        /approve-builds|Ignored build scripts/i.test(combined) &&
        res.status !== 0
      ) {
        throw new PackageCommandError(
          `Package manager blocked on build scripts approval (${pm} approve-builds): ${combined.trim()}`,
          2,
        );
      }
      if (res.status !== 0) {
        throw new PackageCommandError(
          `${pm} install failed (exit ${res.status}): ${combined.trim()}`,
          1,
        );
      }
      installed = true;
    }
  }

  // 2. Patch smrt.config.{ts,js,json} idempotently
  let configPath = findSmrtConfigFile(cwd);
  if (Object.keys(configPatch).length > 0) {
    try {
      const editResult = applySmrtConfigPatch(cwd, configPatch, {
        createIfMissing: true,
      });
      configPath = editResult.configPath;
    } catch (error) {
      if (error instanceof SmrtConfigEditError) {
        throw new PackageCommandError(error.message, 1);
      }
      throw error;
    }
  }

  // 3. Run project build if requested and package.json defines a build script
  let built = false;
  if (options.build !== false) {
    const { json: appPkg } = readAppPackageJson(cwd);
    const scripts =
      (appPkg.scripts as Record<string, string> | undefined) ?? {};
    if (scripts.build) {
      const pm = detectPackageManager(cwd);
      const runner = options.runPackageManager ?? defaultRunPackageManager;
      const args = pm === 'npm' ? ['run', 'build'] : ['build'];
      const res = runner(pm, args, cwd);
      if (res.status !== 0) {
        throw new PackageCommandError(
          `Project build failed after adding ${plan.package}: ${(res.stderr || res.stdout).trim()}`,
          1,
        );
      }
      built = true;
    }
  }

  return {
    plan,
    applied: true,
    configPath,
    installed,
    built,
  };
}

/**
 * Scan application source files under `src/` for imports of `packageName`,
 * skipping only positively identified SMRT-generated outputs (generated route
 * files verified via `isGeneratedRouteFile`, `smrt-generated` type directories,
 * and the generated runtime config module). Handwritten `src/routes/api/**`
 * endpoints remain scanned (#6625).
 */
export function findAppImportsOfPackage(
  projectRoot: string,
  packageName: string,
): string[] {
  const srcRoot = join(projectRoot, 'src');
  if (!existsSync(srcRoot)) return [];

  const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const importRe = new RegExp(
    `(?:from\\s+|import\\s*\\(\\s*|import\\s+)['"]${escaped}(?:['"/])`,
  );

  const matches: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const rel = relative(projectRoot, full).split('\\').join('/');
      if (entry.isDirectory()) {
        if (
          rel.includes('smrt-generated') ||
          entry.name === 'node_modules' ||
          entry.name.startsWith('.')
        ) {
          continue;
        }
        walk(full);
        continue;
      }
      if (!/\.(?:[cm]?[jt]sx?|svelte)$/.test(entry.name)) continue;
      if (isGeneratedRouteFile(full)) continue;
      try {
        const text = readFileSync(full, 'utf-8');
        if (
          rel === 'src/lib/server/smrt.ts' &&
          text.includes('Auto-generated SMRT object registration')
        ) {
          continue;
        }
        if (importRe.test(text)) {
          matches.push(rel);
        }
      } catch {
        // ignore unreadable file
      }
    }
  };
  walk(srcRoot);
  return matches.sort();
}

/** Prune a removed package's objects, dependencies, recipes, and retirements from `.smrt/manifest.json` (and `.smrt/register.js` if empty). */
export function prunePackageFromProjectManifest(
  projectRoot: string,
  packageName: string,
): { pruned: boolean; removedObjects: number } {
  const manifestPath = join(projectRoot, '.smrt', 'manifest.json');
  if (!existsSync(manifestPath)) return { pruned: false, removedObjects: 0 };

  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as Record<
      string,
      unknown
    >;
  } catch {
    return { pruned: false, removedObjects: 0 };
  }

  let changed = false;
  let removedObjects = 0;

  if (manifest.objects && typeof manifest.objects === 'object') {
    const nextObjects: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(
      manifest.objects as Record<string, Record<string, unknown>>,
    )) {
      const owner =
        typeof val?.providerPackageName === 'string' && val.providerPackageName
          ? val.providerPackageName
          : typeof val?.packageName === 'string'
            ? val.packageName
            : key.startsWith(`${packageName}:`)
              ? packageName
              : '';
      if (owner === packageName) {
        removedObjects += 1;
        changed = true;
      } else {
        nextObjects[key] = val;
      }
    }
    manifest.objects = nextObjects;
  }

  if (Array.isArray(manifest.smrtDependencies)) {
    const filtered = (manifest.smrtDependencies as unknown[]).filter(
      (dep) => dep !== packageName,
    );
    if (filtered.length !== manifest.smrtDependencies.length) {
      changed = true;
      if (filtered.length > 0) manifest.smrtDependencies = filtered;
      else delete manifest.smrtDependencies;
    }
  }

  if (Array.isArray(manifest.retiredTables)) {
    const filtered = (
      manifest.retiredTables as Array<{ packageName?: string }>
    ).filter((entry) => entry?.packageName !== packageName);
    if (filtered.length !== manifest.retiredTables.length) {
      changed = true;
      if (filtered.length > 0) manifest.retiredTables = filtered;
      else delete manifest.retiredTables;
    }
  }

  if (changed) {
    atomicWriteFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }

  // If no external objects remain in `.smrt/manifest.json`, remove stale `.smrt/register.js`
  const registerPath = join(projectRoot, '.smrt', 'register.js');
  if (existsSync(registerPath)) {
    const localPkg =
      typeof manifest.packageName === 'string' ? manifest.packageName : '';
    const remainingExternal = Object.values(
      (manifest.objects ?? {}) as Record<string, { packageName?: string }>,
    ).some((def) => def?.packageName && def.packageName !== localPkg);
    if (!remainingExternal) {
      rmSync(registerPath, { force: true });
      changed = true;
    }
  }

  return { pruned: changed, removedObjects };
}

interface ComputedRemoveWiring {
  configPatch: SmrtConfigPatch;
  removeFromPackageJson: boolean;
  needsManifestPrune: boolean;
  plan: PackageOperationPlan;
}

function computeRemoveWiring(
  rawPkg: string,
  options: PackageRemoveOptions = {},
): ComputedRemoveWiring {
  const cwd = resolve(options.cwd ?? process.cwd());
  const { packageName } = parsePackageArgument(rawPkg);
  const { json: appPkg } = readAppPackageJson(cwd);
  const config = readDeclarativeSmrtConfig(cwd);
  const includeWorkspace = options.includeWorkspaceFallback ?? true;

  const dir = locateInstalledPackageDir(
    packageName,
    cwd,
    options.searchDirs,
    includeWorkspace,
  );
  const meta = dir ? loadInstalledPackageMetadata(packageName, dir) : null;
  let descriptor: SmrtPackageDescriptor | null = null;
  if (
    meta?.descriptorPath &&
    meta.rawDescriptor &&
    typeof meta.rawDescriptor === 'object' &&
    !('__parseError' in meta.rawDescriptor)
  ) {
    const checked = validatePackageDescriptor(meta.rawDescriptor);
    if (checked.ok) descriptor = checked.descriptor;
  }

  const blocked: PackagePlanBlocker[] = [];

  // Blocker 1: App source files importing `<pkg>` (unless `--keep-dependency`)
  if (!options.keepDependency) {
    const importingFiles = findAppImportsOfPackage(cwd, packageName);
    if (importingFiles.length > 0) {
      blocked.push({
        code: 'imported-by-source',
        message: `Cannot remove "${packageName}" while application source files import it: ${importingFiles.join(', ')}. Remove the imports or pass --keep-dependency.`,
        details: importingFiles,
      });
    }
  }

  // Blocker 2: Another package in `consumer.packages` `requires` this package
  const requiredBy: string[] = [];
  for (const otherPkg of config.consumer.packages) {
    if (otherPkg === packageName) continue;
    const otherDir = locateInstalledPackageDir(
      otherPkg,
      cwd,
      options.searchDirs,
      includeWorkspace,
    );
    if (!otherDir) continue;
    const otherMeta = loadInstalledPackageMetadata(otherPkg, otherDir);
    if (!otherMeta.descriptorPath) continue;
    const checked = validatePackageDescriptor(otherMeta.rawDescriptor);
    if (!checked.ok) continue;
    const activePresetName =
      config.consumer.mount[otherPkg]?.preset ??
      checked.descriptor.defaultPreset;
    const activePreset = checked.descriptor.presets[activePresetName];
    const deps = new Set([
      ...(checked.descriptor.requires?.packages ?? []),
      ...(activePreset?.packages ?? []),
    ]);
    if (deps.has(packageName)) {
      requiredBy.push(otherPkg);
    }
  }
  if (requiredBy.length > 0) {
    blocked.push({
      code: 'required-by-consumed-package',
      message: `Cannot remove "${packageName}" because it is required by consumed package(s): ${requiredBy.sort().join(', ')}`,
      details: requiredBy.sort(),
    });
  }

  // Determine owned routes, mounts, tools, and stale manifest objects
  const ownedSlugs = collectManifestPermissionSlugs(
    meta?.manifest ?? null,
    descriptor,
  );
  // Also inspect `.smrt/manifest.json` in case package was already uninstalled from node_modules
  const projectManifestPath = join(cwd, '.smrt', 'manifest.json');
  let staleObjectCount = 0;
  const manifestTables = new Set<string>(
    extractManifestTables(meta?.manifest ?? null),
  );
  if (existsSync(projectManifestPath)) {
    try {
      const pm = JSON.parse(readFileSync(projectManifestPath, 'utf-8')) as {
        objects?: Record<
          string,
          {
            packageName?: string;
            providerPackageName?: string;
            collection?: string;
            className?: string;
            extends?: string;
            schema?: { tableName?: string };
            methods?: Record<string, { isPublic?: boolean }>;
          }
        >;
        smrtDependencies?: string[];
      };
      const ownedObjects: Record<string, unknown> = {};
      for (const [k, def] of Object.entries(pm.objects ?? {})) {
        const owner =
          def?.providerPackageName ||
          def?.packageName ||
          (k.startsWith(`${packageName}:`) ? packageName : '');
        if (owner === packageName) {
          staleObjectCount += 1;
          ownedObjects[k] = def;
          const tbl = def?.schema?.tableName ?? def?.collection;
          if (tbl && def?.extends !== 'SmrtCollection') manifestTables.add(tbl);
        }
      }
      for (const s of collectManifestPermissionSlugs({
        objects: ownedObjects,
      })) {
        ownedSlugs.add(s);
      }
      if (pm.smrtDependencies?.includes(packageName)) {
        staleObjectCount = Math.max(staleObjectCount, 1);
      }
    } catch {
      // ignore
    }
  }

  const removeConsumerPackages = config.consumer.packages.includes(packageName)
    ? [packageName]
    : [];
  const removeConsumerRoutes = config.consumer.routes.filter((r) =>
    r.startsWith(`${packageName}:`),
  );
  const removeConsumerMount = Object.hasOwn(config.consumer.mount, packageName)
    ? [packageName]
    : [];
  const removeAllowedTools = config.assistant.allowedTools.filter((slug) =>
    ownedSlugs.has(slug),
  );

  const configPatch: SmrtConfigPatch = {
    ...(removeConsumerPackages.length ? { removeConsumerPackages } : {}),
    ...(removeConsumerRoutes.length ? { removeConsumerRoutes } : {}),
    ...(removeConsumerMount.length ? { removeConsumerMount } : {}),
    ...(removeAllowedTools.length ? { removeAllowedTools } : {}),
  };

  if (Object.keys(configPatch).length > 0 && findSmrtConfigFile(cwd)) {
    applySmrtConfigPatch(cwd, configPatch, { dryRun: true });
  }

  const depSections = [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
  ] as const;
  const declaredVersion = depSections
    .map(
      (s) => (appPkg[s] as Record<string, string> | undefined)?.[packageName],
    )
    .find((v): v is string => typeof v === 'string');

  const removeFromPackageJson =
    !options.keepDependency && declaredVersion !== undefined;
  const needsManifestPrune = staleObjectCount > 0;
  const retainedTables = [...manifestTables].sort();

  const steps: PackagePlanStep[] = [];
  if (removeConsumerMount.length > 0) {
    steps.push({
      kind: 'config',
      action: 'remove',
      target: 'consumer.mount',
      value: packageName,
    });
  }
  for (const route of removeConsumerRoutes) {
    steps.push({
      kind: 'config',
      action: 'remove',
      target: 'consumer.routes',
      value: route,
    });
  }
  for (const tool of removeAllowedTools) {
    steps.push({
      kind: 'config',
      action: 'revoke',
      target: 'assistant.allowedTools',
      value: tool,
    } as unknown as PackagePlanStep);
  }
  if (removeConsumerPackages.length > 0) {
    steps.push({
      kind: 'config',
      action: 'remove',
      target: 'consumer.packages',
      value: packageName,
    });
  }
  if (needsManifestPrune) {
    steps.push({
      kind: 'manifest',
      action: 'prune',
      removedObjects: staleObjectCount,
      retainedTables,
    });
  }
  if (removeFromPackageJson && declaredVersion) {
    steps.push({
      kind: 'dependency',
      action: 'remove',
      package: packageName,
      version: declaredVersion,
    });
  }

  // Normalize assistant tool revocation steps strictly into `PackagePlanStep`
  const normalizedSteps: PackagePlanStep[] = steps.map((step) =>
    (step as { action: string }).action === 'revoke'
      ? {
          kind: 'assistant',
          action: 'revoke',
          tool: String((step as { value: unknown }).value),
          effect: inferToolEffect(String((step as { value: unknown }).value)),
          granted: false,
        }
      : step,
  );

  const version = String(
    meta?.packageJson.version ?? declaredVersion ?? '0.0.0',
  );
  const presetName =
    config.consumer.mount[packageName]?.preset ??
    descriptor?.defaultPreset ??
    null;

  const basePlan: Omit<PackageOperationPlan, 'planDigest'> = {
    schemaVersion: 1,
    command: 'remove',
    package: packageName,
    version,
    integrity: null,
    preset: presetName,
    steps: normalizedSteps,
    blocked,
    files: [],
    ...(retainedTables.length > 0 ? { retainedTables } : {}),
    secretValuesIncluded: false,
  };

  return {
    configPatch,
    removeFromPackageJson,
    needsManifestPrune,
    plan: {
      ...basePlan,
      planDigest: computePlanDigest(basePlan),
    },
  };
}

export function planPackageRemove(
  rawPkg: string,
  options: PackageRemoveOptions = {},
): PackageOperationPlan {
  try {
    return computeRemoveWiring(rawPkg, options).plan;
  } catch (error) {
    if (error instanceof SmrtConfigEditError) {
      throw new PackageCommandError(error.message, 1);
    }
    throw error;
  }
}

export function applyPackageRemove(
  rawPkg: string,
  options: PackageRemoveOptions = {},
): PackageApplyResult {
  const cwd = resolve(options.cwd ?? process.cwd());
  let computed: ComputedRemoveWiring;
  try {
    computed = computeRemoveWiring(rawPkg, options);
  } catch (error) {
    if (error instanceof SmrtConfigEditError) {
      throw new PackageCommandError(error.message, 1);
    }
    throw error;
  }

  const { plan, configPatch, removeFromPackageJson, needsManifestPrune } =
    computed;
  if (options.expectedPlan && options.expectedPlan.trim() !== plan.planDigest) {
    throw new PackageCommandError(
      `Plan digest mismatch: expected ${options.expectedPlan.trim()}, computed ${plan.planDigest}. Re-run "smrt remove ${rawPkg}" to review the updated plan.`,
      1,
    );
  }
  if (plan.blocked.length > 0) {
    throw new PackageCommandError(
      plan.blocked.map((b) => b.message).join('\n'),
      2,
    );
  }
  if (plan.steps.length === 0) {
    return {
      plan,
      applied: false,
      configPath: findSmrtConfigFile(cwd),
      installed: false,
      built: false,
      manifestPruned: false,
    };
  }

  // 1. Remove declarative wiring from smrt.config
  let configPath = findSmrtConfigFile(cwd);
  if (Object.keys(configPatch).length > 0 && configPath) {
    const res = applySmrtConfigPatch(cwd, configPatch);
    configPath = res.configPath;
  }

  // 2. Prune stale entries from `.smrt/manifest.json` (and `.smrt/register.js`)
  let manifestPruned = false;
  if (needsManifestPrune) {
    manifestPruned = prunePackageFromProjectManifest(cwd, plan.package).pruned;
  }

  // 3. Remove dependency from `package.json` unless `--keep-dependency`
  let installed = false;
  if (removeFromPackageJson) {
    const { file: pkgFile, json: appPkg } = readAppPackageJson(cwd);
    for (const section of [
      'dependencies',
      'devDependencies',
      'optionalDependencies',
    ] as const) {
      const map = appPkg[section] as Record<string, string> | undefined;
      if (map && Object.hasOwn(map, plan.package)) {
        delete map[plan.package];
      }
    }
    atomicWriteFile(pkgFile, `${JSON.stringify(appPkg, null, 2)}\n`);
    if (options.install !== false) {
      const pm = detectPackageManager(cwd);
      const runner = options.runPackageManager ?? defaultRunPackageManager;
      const res = runner(pm, ['install'], cwd);
      if (res.status !== 0) {
        throw new PackageCommandError(
          `${pm} install failed after removing ${plan.package}: ${(res.stderr || res.stdout).trim()}`,
          1,
        );
      }
      installed = true;
    }
  }

  // 4. Optional rebuild
  let built = false;
  if (options.build !== false) {
    const { json: appPkg } = readAppPackageJson(cwd);
    const scripts =
      (appPkg.scripts as Record<string, string> | undefined) ?? {};
    if (scripts.build) {
      const pm = detectPackageManager(cwd);
      const runner = options.runPackageManager ?? defaultRunPackageManager;
      const args = pm === 'npm' ? ['run', 'build'] : ['build'];
      const res = runner(pm, args, cwd);
      if (res.status !== 0) {
        throw new PackageCommandError(
          `Project build failed after removing ${plan.package}: ${(res.stderr || res.stdout).trim()}`,
          1,
        );
      }
      built = true;
    }
  }

  return {
    plan,
    applied: true,
    configPath,
    installed,
    built,
    manifestPruned,
  };
}

export function formatPackagePlan(plan: PackageOperationPlan): string {
  const lines: string[] = [];
  const presetSuffix = plan.preset
    ? `, preset ${plan.preset}`
    : ' (wiring-only)';
  lines.push(
    `Plan ${plan.planDigest} — ${plan.command} ${plan.package}@${plan.version}${presetSuffix}`,
  );
  lines.push('');

  for (const blocker of plan.blocked) {
    lines.push(`blocked       ! [${blocker.code}] ${blocker.message}`);
  }

  if (plan.steps.length === 0 && plan.blocked.length === 0) {
    lines.push('Nothing to do — project already matches the requested state.');
    return lines.join('\n');
  }

  for (const step of plan.steps) {
    const sign =
      step.action === 'remove' || step.action === 'revoke' ? '-' : '+';
    switch (step.kind) {
      case 'dependency':
        lines.push(
          `dependency    ${sign} ${step.package}@${step.version}${step.integrity ? ` (integrity ${step.integrity.slice(0, 24)}…)` : ''}`,
        );
        break;
      case 'config':
        lines.push(
          `config        ${sign} ${step.target}  ${typeof step.value === 'string' ? step.value : JSON.stringify(step.value)}`,
        );
        break;
      case 'manifest':
        lines.push(
          `manifest      - prune ${step.removedObjects} object(s) from .smrt/manifest.json`,
        );
        break;
      case 'schema':
        lines.push(
          `schema        smrt app migrate: ${step.tables.length} table(s) declared (${step.tables.slice(0, 4).join(', ')}${step.tables.length > 4 ? ', …' : ''})`,
        );
        break;
      case 'permissions':
        lines.push(
          `permissions   smrt app permissions sync: ${step.slugCount} slug(s)`,
        );
        break;
      case 'page':
        lines.push(
          `page          ${sign} ${step.id}  ${step.path}  requires ${step.permissions.join(', ') || '(authenticated)'}${step.navLabel ? `  nav "${step.navLabel}"` : ''}`,
        );
        break;
      case 'assistant':
        lines.push(
          `assistant     ${step.granted ? '+' : '-'} ${step.tool}  ${step.effect}  ${step.action === 'revoke' ? 'revoked' : step.granted ? 'granted' : `not granted (--grant ${step.tool})`}`,
        );
        break;
    }
  }

  if (plan.retainedTables?.length) {
    lines.push(
      `retained      database tables preserved (${plan.retainedTables.length}): ${plan.retainedTables.slice(0, 5).join(', ')}${plan.retainedTables.length > 5 ? ', …' : ''}`,
    );
  }
  lines.push(
    `files         ${plan.files.length ? plan.files.join(', ') : 'none'}`,
  );
  if (plan.blocked.length === 0 && plan.steps.length > 0) {
    lines.push('');
    lines.push(
      `Apply: smrt ${plan.command} ${plan.package} --apply --expected-plan ${plan.planDigest}`,
    );
  }
  return lines.join('\n');
}

interface PackageCliOptions {
  plan?: boolean;
  apply?: boolean;
  'expected-plan'?: string;
  preset?: string;
  grant?: string[] | string;
  'keep-dependency'?: boolean;
  'prune-grants'?: boolean;
  'no-install'?: boolean;
  'no-build'?: boolean;
  'no-registry'?: boolean;
  check?: boolean;
  json?: boolean;
}

function asStringArray(value: string[] | string | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

export const packageManagerCommands: Record<string, CLICommand> = {
  add: {
    name: 'add',
    description:
      'Declaratively plan or apply adding a SMRT package to smrt.config.ts and package.json (ADR 0003)',
    args: ['package'],
    options: {
      plan: {
        type: 'boolean',
        description:
          'Compute and display the deterministic plan without writing (default)',
        default: false,
      },
      apply: {
        type: 'boolean',
        description:
          'Execute the plan (install dependency and update smrt.config.ts)',
        default: false,
      },
      'expected-plan': {
        type: 'string',
        description:
          'Require exact plan digest match before applying (sha256:<hex>)',
      },
      preset: {
        type: 'string',
        description:
          'Select a named preset from the package smrt-package.json descriptor',
      },
      grant: {
        type: 'string',
        description:
          'Explicitly grant an assistant tool slug in assistant.allowedTools (repeatable)',
        multiple: true,
      },
      'no-install': {
        type: 'boolean',
        description: 'Update package.json without running the package manager',
        default: false,
      },
      'no-build': {
        type: 'boolean',
        description: 'Skip running the project build after updating config',
        default: false,
      },
      'no-registry': {
        type: 'boolean',
        description:
          'Do not fetch uninstalled package descriptors from the npm registry',
        default: false,
      },
      check: {
        type: 'boolean',
        description:
          'Exit with code 3 in plan mode when pending changes remain',
        default: false,
      },
      json: {
        type: 'boolean',
        description: 'Print machine-readable JSON',
        default: false,
      },
    },
    handler: async (args: string[], rawOptions: Record<string, unknown>) => {
      const options = rawOptions as PackageCliOptions;
      const spec = args[0];
      if (!spec) {
        console.error(
          'Usage: smrt add <pkg>[@<range>] [--preset <name>] [--grant <tool>] [--plan | --apply [--expected-plan sha256:<hex>]] [--json]',
        );
        process.exitCode = 1;
        return;
      }
      try {
        const addOpts: PackageAddOptions = {
          preset: options.preset,
          grants: asStringArray(options.grant),
          expectedPlan: options['expected-plan'],
          install: !options['no-install'],
          build: !options['no-build'],
          registry: !options['no-registry'],
        };
        if (options.apply) {
          const result = await applyPackageAdd(spec, addOpts);
          if (options.json) {
            console.log(
              JSON.stringify(
                {
                  ...result.plan,
                  applied: result.applied,
                  installed: result.installed,
                  built: result.built,
                },
                null,
                2,
              ),
            );
          } else if (!result.applied) {
            console.log(
              `${result.plan.package} is already configured — nothing to apply.`,
            );
          } else {
            console.log(
              `Applied ${result.plan.package} (${result.plan.planDigest})`,
            );
          }
          return;
        }

        const plan = await planPackageAdd(spec, addOpts);
        if (options.json) {
          console.log(JSON.stringify(plan, null, 2));
        } else {
          console.log(formatPackagePlan(plan));
        }
        if (plan.blocked.length > 0) {
          process.exitCode = 2;
        } else if (options.check && plan.steps.length > 0) {
          process.exitCode = 3;
        }
      } catch (error) {
        if (error instanceof PackageCommandError) {
          if (options.json) {
            console.log(
              JSON.stringify(
                {
                  ok: false,
                  exitCode: error.exitCode,
                  error: error.message,
                },
                null,
                2,
              ),
            );
          } else {
            console.error(error.message);
          }
          process.exitCode = error.exitCode;
          return;
        }
        throw error;
      }
    },
  },

  remove: {
    name: 'remove',
    description:
      'Declaratively plan or apply removing a SMRT package from smrt.config.ts, .smrt/manifest.json, and package.json (ADR 0003)',
    args: ['package'],
    options: {
      plan: {
        type: 'boolean',
        description:
          'Compute and display the removal plan without writing (default)',
        default: false,
      },
      apply: {
        type: 'boolean',
        description:
          'Execute the removal plan (never drops database tables or rows)',
        default: false,
      },
      'expected-plan': {
        type: 'string',
        description:
          'Require exact plan digest match before applying (sha256:<hex>)',
      },
      'keep-dependency': {
        type: 'boolean',
        description:
          'Remove declarative wiring while keeping the npm dependency in package.json',
        default: false,
      },
      'prune-grants': {
        type: 'boolean',
        description:
          'Acknowledge pruning role grants when supported by runtime sync',
        default: false,
      },
      'no-install': {
        type: 'boolean',
        description: 'Update package.json without running the package manager',
        default: false,
      },
      'no-build': {
        type: 'boolean',
        description:
          'Skip running the project build after pruning config and manifest',
        default: false,
      },
      check: {
        type: 'boolean',
        description:
          'Exit with code 3 in plan mode when pending removal steps remain',
        default: false,
      },
      json: {
        type: 'boolean',
        description: 'Print machine-readable JSON',
        default: false,
      },
    },
    handler: async (args: string[], rawOptions: Record<string, unknown>) => {
      const options = rawOptions as PackageCliOptions;
      const spec = args[0];
      if (!spec) {
        console.error(
          'Usage: smrt remove <pkg> [--keep-dependency] [--plan | --apply [--expected-plan sha256:<hex>]] [--json]',
        );
        process.exitCode = 1;
        return;
      }
      try {
        const rmOpts: PackageRemoveOptions = {
          keepDependency: options['keep-dependency'],
          pruneGrants: options['prune-grants'],
          expectedPlan: options['expected-plan'],
          install: !options['no-install'],
          build: !options['no-build'],
        };
        if (options.apply) {
          const result = applyPackageRemove(spec, rmOpts);
          if (options.json) {
            console.log(
              JSON.stringify(
                {
                  ...result.plan,
                  applied: result.applied,
                  manifestPruned: result.manifestPruned,
                  installed: result.installed,
                  built: result.built,
                },
                null,
                2,
              ),
            );
          } else if (!result.applied) {
            console.log(
              `${result.plan.package} is not configured — nothing to remove.`,
            );
          } else {
            console.log(
              `Removed ${result.plan.package} (${result.plan.planDigest})`,
            );
          }
          return;
        }

        const plan = planPackageRemove(spec, rmOpts);
        if (options.json) {
          console.log(JSON.stringify(plan, null, 2));
        } else {
          console.log(formatPackagePlan(plan));
        }
        if (plan.blocked.length > 0) {
          process.exitCode = 2;
        } else if (options.check && plan.steps.length > 0) {
          process.exitCode = 3;
        }
      } catch (error) {
        if (error instanceof PackageCommandError) {
          if (options.json) {
            console.log(
              JSON.stringify(
                {
                  ok: false,
                  exitCode: error.exitCode,
                  error: error.message,
                },
                null,
                2,
              ),
            );
          } else {
            console.error(error.message);
          }
          process.exitCode = error.exitCode;
          return;
        }
        throw error;
      }
    },
  },
};
