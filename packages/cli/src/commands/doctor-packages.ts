/**
 * `smrt doctor --packages` package mount, manifest, and dependency drift checks (ADR 0003 / #6625).
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  satisfiesCoreSemverRange,
  validatePackageDescriptor,
} from '@happyvertical/smrt-core/consumer-plugin';
import type {
  DomainKnowledgeManifest,
  SmrtPackageDescriptor,
} from '@happyvertical/smrt-types';
import {
  findSmrtWorkspace,
  manifestPathForPackageDir,
} from './cookbook/recipe-index.js';
import { readDeclarativeSmrtConfig } from './smrt-config-editor.js';

export type DoctorPackageSeverity = 'error' | 'warning' | 'info';

export type DoctorPackageCode =
  | 'package-not-installed'
  | 'manifest-stale-package'
  | 'mount-unknown-page'
  | 'page-missing-route'
  | 'grant-unknown-tool'
  | 'descriptor-invalid'
  | 'descriptor-core-range'
  | 'lockstep-version-drift'
  | 'package-not-consumed'
  | 'tools-not-granted';

export interface DoctorPackageFinding {
  code: DoctorPackageCode;
  severity: DoctorPackageSeverity;
  package?: string;
  message: string;
  fix?: string;
}

export interface DoctorPackagesReport {
  ok: boolean;
  findings: DoctorPackageFinding[];
  summary: {
    errors: number;
    warnings: number;
    info: number;
  };
}

/** Infrastructure/tooling SMRT packages that are not domain model providers for `consumer.packages`. */
export const INFRASTRUCTURE_SMRT_PACKAGES = new Set([
  '@happyvertical/smrt-android',
  '@happyvertical/smrt-android-host',
  '@happyvertical/smrt-app-mcp',
  '@happyvertical/smrt-app-runtime',
  '@happyvertical/smrt-app-shell',
  '@happyvertical/smrt-bundle-gate',
  '@happyvertical/smrt-capacitor-session',
  '@happyvertical/smrt-cli',
  '@happyvertical/smrt-config',
  '@happyvertical/smrt-core',
  '@happyvertical/smrt-desktop',
  '@happyvertical/smrt-dev-mcp',
  '@happyvertical/smrt-harness',
  '@happyvertical/smrt-ios',
  '@happyvertical/smrt-mobile',
  '@happyvertical/smrt-mobile-contract',
  '@happyvertical/smrt-planner',
  '@happyvertical/smrt-playground',
  '@happyvertical/smrt-scanner',
  '@happyvertical/smrt-svelte',
  '@happyvertical/smrt-template-site-static-json',
  '@happyvertical/smrt-template-sveltekit',
  '@happyvertical/smrt-types',
  '@happyvertical/smrt-ui',
  '@happyvertical/smrt-vault-relay',
  '@happyvertical/smrt-vitest',
  '@happyvertical/smrt-web',
  '@happyvertical/smrt-workbench',
]);

export interface ResolvedInstalledPackage {
  name: string;
  dir: string;
  packageJson: Record<string, unknown>;
  manifestPath: string | null;
  manifest: Record<string, unknown> | null;
  descriptorPath: string | null;
  rawDescriptor: unknown;
  knowledge: DomainKnowledgeManifest | null;
}

/** Locate an installed package directory from `projectRoot` (`node_modules` upward, extra `searchDirs`, or SMRT workspace). */
export function locateInstalledPackageDir(
  packageName: string,
  projectRoot: string,
  extraSearchDirs: readonly string[] = [],
  includeWorkspaceFallback = true,
): string | null {
  const parts = packageName.split('/');
  let current = resolve(projectRoot);
  while (true) {
    const candidate = join(current, 'node_modules', ...parts);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  for (const dir of extraSearchDirs) {
    const direct = join(resolve(dir), ...parts);
    if (existsSync(join(direct, 'package.json'))) return direct;
    // Also check flat package dirs (`<searchDir>/<slug>/package.json`)
    if (existsSync(resolve(dir))) {
      for (const entry of readdirSync(resolve(dir), { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const pkgFile = join(resolve(dir), entry.name, 'package.json');
        if (!existsSync(pkgFile)) continue;
        try {
          const parsed = JSON.parse(readFileSync(pkgFile, 'utf-8')) as {
            name?: string;
          };
          if (parsed.name === packageName)
            return join(resolve(dir), entry.name);
        } catch {
          // ignore unreadable sibling
        }
      }
    }
  }

  if (includeWorkspaceFallback) {
    const workspace = findSmrtWorkspace(projectRoot);
    if (workspace) {
      const packagesDir = join(workspace, 'packages');
      if (existsSync(packagesDir)) {
        for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const pkgFile = join(packagesDir, entry.name, 'package.json');
          if (!existsSync(pkgFile)) continue;
          try {
            const parsed = JSON.parse(readFileSync(pkgFile, 'utf-8')) as {
              name?: string;
            };
            if (parsed.name === packageName) {
              return join(packagesDir, entry.name);
            }
          } catch {
            // ignore
          }
        }
      }
    }
  }

  return null;
}

export function loadInstalledPackageMetadata(
  packageName: string,
  dir: string,
): ResolvedInstalledPackage {
  const packageJson = JSON.parse(
    readFileSync(join(dir, 'package.json'), 'utf-8'),
  ) as Record<string, unknown>;
  const manifestPath = manifestPathForPackageDir(dir);
  let manifest: Record<string, unknown> | null = null;
  if (manifestPath) {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as Record<
        string,
        unknown
      >;
    } catch {
      manifest = null;
    }
  }
  const descriptorCandidate = join(dir, 'smrt-package.json');
  const descriptorPath = existsSync(descriptorCandidate)
    ? descriptorCandidate
    : null;
  let rawDescriptor: unknown;
  if (descriptorPath) {
    try {
      rawDescriptor = JSON.parse(readFileSync(descriptorPath, 'utf-8'));
    } catch (error) {
      rawDescriptor = {
        __parseError: error instanceof Error ? error.message : String(error),
      };
    }
  }
  let knowledge: DomainKnowledgeManifest | null = null;
  for (const rel of ['dist/smrt-knowledge.json', '.smrt/smrt-knowledge.json']) {
    const kp = join(dir, rel);
    if (!existsSync(kp)) continue;
    try {
      knowledge = JSON.parse(
        readFileSync(kp, 'utf-8'),
      ) as DomainKnowledgeManifest;
      break;
    } catch {
      // ignore
    }
  }
  return {
    name: packageName,
    dir,
    packageJson,
    manifestPath,
    manifest,
    descriptorPath,
    rawDescriptor,
    knowledge,
  };
}

/** Collect all valid permission/tool slugs exposed by a manifest and optional descriptor. */
export function collectManifestPermissionSlugs(
  manifest: Record<string, unknown> | null,
  descriptor?: SmrtPackageDescriptor | null,
): Set<string> {
  const slugs = new Set<string>();
  const objects = (manifest?.objects ?? {}) as Record<
    string,
    {
      collection?: string;
      className?: string;
      extends?: string;
      methods?: Record<string, { isPublic?: boolean }>;
    }
  >;
  for (const [key, def] of Object.entries(objects)) {
    if (!def || typeof def !== 'object') continue;
    if (def.extends === 'SmrtCollection') continue;
    const rawCollection =
      def.collection ||
      `${(def.className || key.split(':').pop() || key).toLowerCase()}s`;
    const collection = rawCollection.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!collection) continue;
    for (const verb of ['read', 'create', 'update', 'delete']) {
      slugs.add(`${collection}.${verb}`);
    }
    for (const [methodName, methodDef] of Object.entries(def.methods ?? {})) {
      if (methodDef?.isPublic !== false) {
        slugs.add(`${collection}.${methodName}`);
      }
    }
  }
  for (const perm of descriptor?.permissions ?? []) {
    slugs.add(perm.slug);
  }
  for (const suggestion of descriptor?.assistantTools ?? []) {
    slugs.add(suggestion.tool);
  }
  return slugs;
}

export function extractExportSubpaths(
  packageJson: Record<string, unknown>,
): string[] {
  const exp = packageJson.exports;
  if (typeof exp === 'string') return ['.'];
  if (exp && typeof exp === 'object' && !Array.isArray(exp)) {
    const keys = Object.keys(exp);
    return keys.some((k) => k.startsWith('.')) ? keys : ['.'];
  }
  return ['.'];
}

export function extractManifestObjectRefs(
  packageName: string,
  manifest: Record<string, unknown> | null,
): Set<string> {
  const refs = new Set<string>();
  const objects = (manifest?.objects ?? {}) as Record<
    string,
    { qualifiedName?: string; className?: string }
  >;
  for (const [key, def] of Object.entries(objects)) {
    refs.add(key);
    if (def?.qualifiedName) refs.add(def.qualifiedName);
    const simple =
      def?.className ?? (key.includes(':') ? key.split(':')[1] : key);
    if (simple) refs.add(`${packageName}:${simple}`);
  }
  return refs;
}

export function runDoctorPackagesCheck(
  projectRoot: string,
  options: {
    searchDirs?: readonly string[];
    includeWorkspaceFallback?: boolean;
  } = {},
): DoctorPackagesReport {
  const cwd = resolve(projectRoot);
  const findings: DoctorPackageFinding[] = [];
  const includeWorkspace = options.includeWorkspaceFallback ?? false;

  const pkgFile = join(cwd, 'package.json');
  const appPkg = existsSync(pkgFile)
    ? (JSON.parse(readFileSync(pkgFile, 'utf-8')) as {
        name?: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      })
    : {};
  const allDeps = {
    ...(appPkg.devDependencies ?? {}),
    ...(appPkg.dependencies ?? {}),
  };

  // Check lockstep `@happyvertical/smrt-*` version ranges in package.json
  const smrtVersions = new Map<string, string[]>();
  for (const [dep, spec] of Object.entries(allDeps)) {
    if (
      (!dep.startsWith('@happyvertical/smrt-') &&
        dep !== '@happyvertical/smrter') ||
      typeof spec !== 'string' ||
      /^(?:workspace:|file:|link:|npm:|git\+)/.test(spec)
    ) {
      continue;
    }
    const group = smrtVersions.get(spec) ?? [];
    group.push(dep);
    smrtVersions.set(spec, group);
  }
  if (smrtVersions.size > 1) {
    const summary = [...smrtVersions.entries()]
      .map(([ver, names]) => `${ver} (${names.join(', ')})`)
      .join('; ');
    findings.push({
      code: 'lockstep-version-drift',
      severity: 'warning',
      message: `@happyvertical/smrt-* packages release in lockstep, but package.json mixes ranges: ${summary}`,
      fix: 'Pin all @happyvertical/smrt-* dependencies to the same version range.',
    });
  }

  const config = readDeclarativeSmrtConfig(cwd);
  const consumedSet = new Set(
    config.consumer.packages.map((spec) =>
      spec.startsWith('@')
        ? spec.split('/').slice(0, 2).join('/')
        : (spec.split('/')[0] ?? spec),
    ),
  );
  const configuredRoutes = new Set(config.consumer.routes);
  const grantedTools = new Set(config.assistant.allowedTools);

  const coreDir = locateInstalledPackageDir(
    '@happyvertical/smrt-core',
    cwd,
    options.searchDirs,
    true,
  );
  const coreVersion = coreDir
    ? String(
        (
          JSON.parse(readFileSync(join(coreDir, 'package.json'), 'utf-8')) as {
            version?: string;
          }
        ).version ?? '',
      )
    : '';

  const resolvedPackages = new Map<string, ResolvedInstalledPackage>();
  const validDescriptors = new Map<string, SmrtPackageDescriptor>();
  const allCatalogSlugs = new Set<string>();
  const allowedManifestProviders = new Set<string>(consumedSet);

  // Include local `.smrt/manifest.json` local objects in valid tool slugs
  const projectManifestPath = join(cwd, '.smrt', 'manifest.json');
  let projectManifest: Record<string, unknown> | null = null;
  if (existsSync(projectManifestPath)) {
    try {
      projectManifest = JSON.parse(
        readFileSync(projectManifestPath, 'utf-8'),
      ) as Record<string, unknown>;
      // Collect local project model permissions
      const localPkgName =
        (typeof projectManifest.packageName === 'string' &&
          projectManifest.packageName) ||
        appPkg.name;
      const localOnlyObjects: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(
        (projectManifest.objects ?? {}) as Record<
          string,
          Record<string, unknown>
        >,
      )) {
        if (!v?.packageName || v.packageName === localPkgName) {
          localOnlyObjects[k] = v;
        }
      }
      for (const slug of collectManifestPermissionSlugs({
        objects: localOnlyObjects,
      })) {
        allCatalogSlugs.add(slug);
      }
    } catch {
      projectManifest = null;
    }
  }

  // 1. Validate every package in `consumer.packages`
  for (const pkgName of consumedSet) {
    const dir = locateInstalledPackageDir(
      pkgName,
      cwd,
      options.searchDirs,
      includeWorkspace,
    );
    if (!dir) {
      findings.push({
        code: 'package-not-installed',
        severity: 'error',
        package: pkgName,
        message: `${pkgName} is listed in consumer.packages but is not installed`,
        fix: `Run "smrt add ${pkgName} --apply" or install the dependency.`,
      });
      continue;
    }
    const meta = loadInstalledPackageMetadata(pkgName, dir);
    resolvedPackages.set(pkgName, meta);

    // Transitive smrtDependencies of consumed packages are legitimate in `.smrt/manifest.json`
    const smrtDeps = Array.isArray(meta.manifest?.smrtDependencies)
      ? (meta.manifest.smrtDependencies as unknown[]).filter(
          (d): d is string => typeof d === 'string',
        )
      : [];
    for (const dep of smrtDeps) allowedManifestProviders.add(dep);

    let descriptor: SmrtPackageDescriptor | null = null;
    if (meta.descriptorPath) {
      if (
        meta.rawDescriptor &&
        typeof meta.rawDescriptor === 'object' &&
        '__parseError' in meta.rawDescriptor
      ) {
        findings.push({
          code: 'descriptor-invalid',
          severity: 'error',
          package: pkgName,
          message: `${pkgName}/smrt-package.json is not valid JSON: ${String((meta.rawDescriptor as { __parseError: unknown }).__parseError)}`,
        });
      } else {
        const checked = validatePackageDescriptor(meta.rawDescriptor, {
          expectedPackageName: pkgName,
          exportSubpaths: extractExportSubpaths(meta.packageJson),
          ...(meta.manifest
            ? {
                manifestObjects: extractManifestObjectRefs(
                  pkgName,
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
          findings.push({
            code: 'descriptor-invalid',
            severity: 'error',
            package: pkgName,
            message: `${pkgName}/smrt-package.json is invalid: ${checked.errors.join('; ')}`,
          });
        } else {
          descriptor = checked.descriptor;
          validDescriptors.set(pkgName, descriptor);
          if (
            descriptor.requires?.smrt &&
            coreVersion &&
            !satisfiesCoreSemverRange(coreVersion, descriptor.requires.smrt)
          ) {
            findings.push({
              code: 'descriptor-core-range',
              severity: 'warning',
              package: pkgName,
              message: `${pkgName} requires @happyvertical/smrt-core "${descriptor.requires.smrt}", but installed core is ${coreVersion}`,
            });
          }
        }
      }
    }

    for (const slug of collectManifestPermissionSlugs(
      meta.manifest,
      descriptor,
    )) {
      allCatalogSlugs.add(slug);
    }
  }

  // 2. Check `.smrt/manifest.json` for stale external packages
  if (projectManifest) {
    const localPkgName =
      (typeof projectManifest.packageName === 'string' &&
        projectManifest.packageName) ||
      appPkg.name;
    const stalePackages = new Set<string>();
    const objects = (projectManifest.objects ?? {}) as Record<
      string,
      { packageName?: unknown; providerPackageName?: unknown }
    >;
    for (const def of Object.values(objects)) {
      const owner =
        typeof def?.providerPackageName === 'string' && def.providerPackageName
          ? def.providerPackageName
          : typeof def?.packageName === 'string'
            ? def.packageName
            : '';
      if (
        owner &&
        owner !== localPkgName &&
        owner !== '@happyvertical/smrt-core' &&
        !allowedManifestProviders.has(owner)
      ) {
        stalePackages.add(owner);
      }
    }
    for (const stale of [...stalePackages].sort()) {
      findings.push({
        code: 'manifest-stale-package',
        severity: 'error',
        package: stale,
        message: `.smrt/manifest.json still contains objects from ${stale}, which is not in consumer.packages`,
        fix: `Run "smrt remove ${stale} --apply" or rebuild the project to prune stale manifest entries.`,
      });
    }
  }

  // 3. Check `consumer.mount` against installed descriptors and `consumer.routes`
  for (const [pkgName, mountConfig] of Object.entries(config.consumer.mount)) {
    if (!consumedSet.has(pkgName)) {
      findings.push({
        code: 'mount-unknown-page',
        severity: 'error',
        package: pkgName,
        message: `consumer.mount configures "${pkgName}", which is absent from consumer.packages`,
        fix: `Add "${pkgName}" to consumer.packages or run "smrt remove ${pkgName} --apply".`,
      });
      continue;
    }
    const descriptor = validDescriptors.get(pkgName);
    if (!descriptor) {
      if (
        resolvedPackages.has(pkgName) &&
        !resolvedPackages.get(pkgName)?.descriptorPath
      ) {
        findings.push({
          code: 'mount-unknown-page',
          severity: 'error',
          package: pkgName,
          message: `consumer.mount configures "${pkgName}", but that package ships no smrt-package.json descriptor`,
        });
      }
      continue;
    }

    const presetName = mountConfig.preset ?? descriptor.defaultPreset;
    const preset = descriptor.presets[presetName];
    if (!preset) {
      findings.push({
        code: 'mount-unknown-page',
        severity: 'error',
        package: pkgName,
        message: `consumer.mount["${pkgName}"] selects unknown preset "${presetName}" (available: ${Object.keys(descriptor.presets).join(', ')})`,
      });
      continue;
    }

    const pagesById = new Map(
      (descriptor.pages ?? []).map((page) => [page.id, page]),
    );
    for (const overridePageId of [
      ...Object.keys(mountConfig.paths ?? {}),
      ...(mountConfig.exclude ?? []),
    ]) {
      if (!pagesById.has(overridePageId)) {
        findings.push({
          code: 'mount-unknown-page',
          severity: 'error',
          package: pkgName,
          message: `consumer.mount["${pkgName}"] references unknown page "${overridePageId}"`,
        });
      }
    }

    const excluded = new Set(mountConfig.exclude ?? []);
    const activePages = preset.pages
      .filter((id) => !excluded.has(id))
      .map((id) => pagesById.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    const requiredRoutes = new Set<string>(preset.routes ?? []);
    for (const page of activePages) {
      for (const routeObj of page.routes ?? []) requiredRoutes.add(routeObj);
    }
    for (const routeObj of [...requiredRoutes].sort()) {
      if (!configuredRoutes.has(routeObj)) {
        findings.push({
          code: 'page-missing-route',
          severity: 'error',
          package: pkgName,
          message: `Mounted pages of ${pkgName} (preset "${presetName}") require REST route "${routeObj}" in consumer.routes`,
          fix: `Add "${routeObj}" to consumer.routes in smrt.config.ts.`,
        });
      }
    }

    const ungranted = (preset.assistantTools ?? []).filter(
      (slug) => !grantedTools.has(slug),
    );
    if (ungranted.length > 0) {
      findings.push({
        code: 'tools-not-granted',
        severity: 'info',
        package: pkgName,
        message: `Preset "${presetName}" of ${pkgName} suggests assistant tool(s) not currently granted: ${ungranted.join(', ')}`,
        fix: ungranted.map((t) => `--grant ${t}`).join(' '),
      });
    }
  }

  // 4. Check `assistant.allowedTools` against the resolved permission catalog
  if (grantedTools.size > 0 && (resolvedPackages.size > 0 || projectManifest)) {
    for (const slug of [...grantedTools].sort()) {
      if (!allCatalogSlugs.has(slug)) {
        findings.push({
          code: 'grant-unknown-tool',
          severity: 'error',
          message: `assistant.allowedTools grants "${slug}", which is not declared by any consumed package or local model`,
          fix: `Remove "${slug}" from assistant.allowedTools in smrt.config.ts.`,
        });
      }
    }
  }

  // 5. Check direct `package.json` dependencies for unconsumed SMRT model/descriptor packages
  for (const depName of Object.keys(appPkg.dependencies ?? {}).sort()) {
    if (consumedSet.has(depName) || INFRASTRUCTURE_SMRT_PACKAGES.has(depName)) {
      continue;
    }
    const dir = locateInstalledPackageDir(
      depName,
      cwd,
      options.searchDirs,
      includeWorkspace,
    );
    if (!dir) continue;
    const hasDescriptor = existsSync(join(dir, 'smrt-package.json'));
    const manifestFile = manifestPathForPackageDir(dir);
    let hasSmrtObjects = false;
    if (manifestFile && depName.startsWith('@happyvertical/smrt-')) {
      try {
        const m = JSON.parse(readFileSync(manifestFile, 'utf-8')) as {
          objects?: Record<string, unknown>;
        };
        hasSmrtObjects = Object.keys(m.objects ?? {}).length > 0;
      } catch {
        hasSmrtObjects = false;
      }
    }
    if (hasDescriptor || hasSmrtObjects) {
      findings.push({
        code: 'package-not-consumed',
        severity: 'info',
        package: depName,
        message: `${depName} is in package.json dependencies and ships SMRT models/pages, but is not in consumer.packages`,
        fix: `Run "smrt add ${depName}" to inspect its declarative wiring plan.`,
      });
    }
  }

  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const info = findings.filter((f) => f.severity === 'info').length;

  return {
    ok: errors === 0,
    findings,
    summary: { errors, warnings, info },
  };
}

export function formatDoctorPackagesReport(
  report: DoctorPackagesReport,
): string[] {
  const lines: string[] = [];
  if (report.findings.length === 0) {
    lines.push(
      '   ✅ Package mounts, consumer config, and manifest are in sync',
    );
    return lines;
  }
  for (const finding of report.findings) {
    const icon =
      finding.severity === 'error'
        ? '❌'
        : finding.severity === 'warning'
          ? '⚠️ '
          : 'ℹ️ ';
    lines.push(`   ${icon} [${finding.code}] ${finding.message}`);
    if (finding.fix) {
      lines.push(`      Fix: ${finding.fix}`);
    }
  }
  return lines;
}
