#!/usr/bin/env node
/**
 * Monorepo standards check — runs the package-shape invariants documented in
 * docs/content/standards.md and fails CI on any violation.
 *
 * Currently checks:
 *   - exports map condition order: `types` always before `import`
 *   - package.json shape: type=module, author=HappyVertical, repository.directory present
 *   - `files` allowlist: must include "AGENTS.md" and "CLAUDE.md" shim
 *   - vitest.config.ts presence + smrtVitestPlugin usage
 *   - no `--passWithNoTests` in test scripts (allowlist for templates)
 *   - PostgreSQL integration-test files register a `test:postgres` script
 *   - `typecheck` script presence (allowlist for plain-JS templates)
 *
 * Exit code: 0 if all packages pass, 1 if any violation. Prints a report
 * grouped by package.
 *
 * Run: `node scripts/check-standards.mjs` or `pnpm check:standards`.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { discoverWorkspaces } from './workspaces.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const PKGS = join(ROOT, 'packages');
const CHANGESET_CONFIG = JSON.parse(
  readFileSync(join(ROOT, '.changeset', 'config.json'), 'utf8'),
);
const FIXED_RELEASE_GROUPS = Array.isArray(CHANGESET_CONFIG.fixed)
  ? CHANGESET_CONFIG.fixed
  : [];

// Non-TypeScript packages (Kotlin Multiplatform/Gradle — ADR 0001, see
// docs/content/standards.md §1 "Non-TypeScript packages"). Exempt from every
// TS-shape check: vitest config, typecheck script, dist in files. Phase 6
// adds smrt-ios here. smrt-capacitor-session is a native Capacitor Android
// plugin with no TypeScript source (#5077). smrt-android-host is a Kotlin app
// plus the plain ESM tool that packages it (#6450).
const NON_TYPESCRIPT_PACKAGES = new Set([
  'smrt-mobile',
  'smrt-android',
  'smrt-android-host',
  'smrt-ios',
  'smrt-ios-cloud-session',
  'smrt-capacitor-session',
]);

// Exemption tables — packages that have a documented reason to skip a check.
// Keep narrow; expand only when adding the comment to docs/content/standards.md
// describing the exemption.
const EXEMPTIONS = {
  // No vitest.config.ts required:
  //   - vitest provides the plugin to others, builds with tsc
  //   - templates ship a scaffold; their test surface is the scaffolded
  //     output, not in-repo tests (e2e via Playwright tracked separately)
  noVitestConfig: new Set([
    'vitest',
    'template-sveltekit',
    'template-site-static-json',
  ]),
  // Templates and stub packages may legitimately ship without tests.
  passWithNoTestsAllowed: new Set([
    'template-sveltekit',
    'template-site-static-json',
  ]),
  // Packages whose vitest config exists but has not yet migrated from raw
  // setupFiles to smrtVitestPlugin(). Tracked under issue 1195 (CC-4
  // remainder); migration requires careful test verification because
  // both packages have substantive existing test suites.
  //   - planner declares no @smrt() classes; its tests consume the built
  //     workspace packages (and the catalog generated from their manifests)
  //     exactly as a published consumer does, so the plugin's source aliasing
  //     would test something other than what ships.
  noSmrtVitestPlugin: new Set(['core', 'cli', 'smrt-playground', 'planner']),
  // Build outputs other than dist that a package publishes at a fixed path,
  // so its `files` entry exists only after `pnpm build`:
  //   - planner's prerendered static app is `app/` because released smrt CLIs
  //     (`smrt kitchen`) resolve `<package>/app/index.html` from whichever
  //     planner version they fetch; moving it would break them.
  //   - app-shell is an adapter-node application: its SvelteKit server bundle is
  //     `build/`, which `pnpm start` runs (the desktop shell's sidecar, #4663).
  buildOutputsInFiles: new Map([
    ['planner', new Set(['app'])],
    ['app-shell', new Set(['build'])],
  ]),
  // Templates ship plain JS scaffolding helpers (`./index.js`) rather than
  // typed module APIs, so the conditional `{ types, import }` shape does not
  // apply to their root export.
  bareStringExportsAllowed: new Set([
    'template-sveltekit',
    'template-site-static-json',
  ]),
  // Packages whose `files` allowlist legitimately omits the bare "dist"
  // entry:
  //   - products ships triple-consumption dist subpaths (dist/lib, dist/app,
  //     dist/federation) so a bare "dist" would over-publish.
  //   - templates ship a `template/` directory of scaffolding files instead
  //     of compiled output.
  noDistInFiles: new Set([
    'products',
    'template-sveltekit',
    'template-site-static-json',
  ]),
  // Packages that legitimately ship without a `typecheck` script. Templates
  // are plain-JS scaffolding wrappers (`./index.js`) with no buildable
  // TypeScript source at the package root; their typecheck obligation lives in
  // the scaffolded `template/package.json` (which ships the svelte-kit sync +
  // tsc + svelte-check form per docs/content/standards.md §10).
  noTypecheckScript: new Set([
    'template-sveltekit',
    'template-site-static-json',
  ]),
};

const REPO_URL = 'https://github.com/happyvertical/smrt.git';

function listPackages() {
  return readdirSync(PKGS, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

function readPkg(name) {
  const path = join(PKGS, name, 'package.json');
  if (!existsSync(path)) return null;
  return { path, json: JSON.parse(readFileSync(path, 'utf8')) };
}

function readPkgByPackageName(packageName) {
  for (const directoryName of listPackages()) {
    const pkg = readPkg(directoryName);
    if (pkg?.json.name === packageName) {
      return pkg;
    }
  }

  return null;
}

// Recursively walk an exports map looking for any entry that has both `types`
// and `import` conditions where `types` is not the first key.
function findExportsOrderViolations(obj, path = '') {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return [];
  const issues = [];
  if ('import' in obj && 'types' in obj) {
    const keys = Object.keys(obj);
    if (keys.indexOf('import') < keys.indexOf('types')) {
      issues.push(path || '.');
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      issues.push(...findExportsOrderViolations(v, path ? `${path}.${k}` : k));
    }
  }
  return issues;
}

// Bare-string export targets are forbidden by docs/content/standards.md §2.
// Every entry must be a conditional object so consumers get a `types`
// resolution path. Exemptions:
//   - JSON-target exports (data, not modules — TS does not resolve types)
//   - Glob patterns ending in `/*` (raw file scaffolding, not modules — used
//     by templates and asset directories where the target paths are static
//     files copied into consumer projects)
function findBareStringExportViolations(exports) {
  if (typeof exports !== 'object' || exports === null) return [];
  const issues = [];
  for (const [path, target] of Object.entries(exports)) {
    if (typeof target !== 'string') continue;
    if (target.endsWith('.json')) continue;
    if (path.endsWith('/*') || target.endsWith('/*')) continue;
    issues.push(path);
  }
  return issues;
}

function checkPackage(name) {
  const violations = [];
  const pkg = readPkg(name);
  if (!pkg) return violations;
  const { json } = pkg;

  // 1. exports condition order
  if (json.exports) {
    const bad = findExportsOrderViolations(json.exports);
    for (const path of bad) {
      violations.push(
        `exports map "${path}" lists \`import\` before \`types\` — flip so \`types\` comes first`,
      );
    }
  }

  // 1b. bare-string export targets
  if (json.exports && !EXEMPTIONS.bareStringExportsAllowed.has(name)) {
    const bare = findBareStringExportViolations(json.exports);
    for (const path of bare) {
      violations.push(
        `exports map "${path}" uses a bare-string target — replace with a conditional { types, import } object`,
      );
    }
  }

  const hasManifestExport =
    json.exports &&
    typeof json.exports === 'object' &&
    (json.exports['./manifest'] !== undefined ||
      json.exports['./manifest.json'] !== undefined);
  const hasKnowledgeExport =
    json.exports &&
    typeof json.exports === 'object' &&
    json.exports['./smrt-knowledge.json'] !== undefined;
  if (hasManifestExport && json.private !== true && !hasKnowledgeExport) {
    violations.push(
      'exports map declares "./manifest" or "./manifest.json" without "./smrt-knowledge.json" — add `"./smrt-knowledge.json": "./dist/smrt-knowledge.json"`',
    );
  }
  if (hasKnowledgeExport) {
    if (json.exports['./smrt-knowledge.json'] !== './dist/smrt-knowledge.json') {
      violations.push(
        'exports map "./smrt-knowledge.json" must target "./dist/smrt-knowledge.json"',
      );
    }
  }

  // 2. type=module
  if (json.type !== 'module') {
    violations.push('package.json must set "type": "module"');
  }

  // 2b. Publishable SMRT packages move as one coordinated release train.
  if (
    json.private !== true &&
    typeof json.name === 'string' &&
    (json.name.startsWith('@happyvertical/smrt-') ||
      json.name === '@happyvertical/smrter')
  ) {
    const fixedGroup = FIXED_RELEASE_GROUPS.find((group) =>
      group.includes(json.name),
    );
    if (!fixedGroup) {
      violations.push(
        'publishable SMRT package is missing from .changeset/config.json fixed release group',
      );
    } else {
      const referencePackageName = fixedGroup[0];
      const referenceVersion =
        readPkgByPackageName(referencePackageName)?.json.version;
      if (!referenceVersion) {
        violations.push(
          `fixed release group reference package ${JSON.stringify(referencePackageName)} could not be resolved`,
        );
      } else if (json.version !== referenceVersion) {
        violations.push(
          `version ${JSON.stringify(json.version)} must match fixed release group version ${JSON.stringify(referenceVersion)}`,
        );
      }
    }
  }

  // 3. author=HappyVertical
  if (json.author !== 'HappyVertical') {
    violations.push(
      `author must be "HappyVertical" (got ${JSON.stringify(json.author)})`,
    );
  }

  // 4. repository field shape — type, url, directory all required
  const expectedDir = `packages/${name}`;
  const repo = json.repository;
  if (
    !repo ||
    typeof repo !== 'object' ||
    repo.type !== 'git' ||
    typeof repo.url !== 'string' ||
    repo.url !== REPO_URL ||
    repo.directory !== expectedDir
  ) {
    violations.push(
      `repository must be { type: "git", url: "${REPO_URL}", directory: "${expectedDir}" }`,
    );
  }

  // 5. files allowlist must be an array, must include "dist", "AGENTS.md",
  //    and the "CLAUDE.md" compatibility shim. See EXEMPTIONS.noDistInFiles
  //    for documented bare-"dist" exceptions.
  if (json.files !== undefined) {
    if (!Array.isArray(json.files)) {
      violations.push('files must be an array');
    } else {
      if (
        !json.files.includes('dist') &&
        !EXEMPTIONS.noDistInFiles.has(name) &&
        !NON_TYPESCRIPT_PACKAGES.has(name)
      ) {
        violations.push('files allowlist missing "dist"');
      }
      if (!json.files.includes('CLAUDE.md')) {
        violations.push('files allowlist missing "CLAUDE.md"');
      }
      if (!json.files.includes('AGENTS.md')) {
        violations.push('files allowlist missing "AGENTS.md"');
      }
      if (
        hasKnowledgeExport &&
        !json.files.includes('dist') &&
        !json.files.includes('dist/smrt-knowledge.json')
      ) {
        violations.push(
          'files allowlist must publish dist/smrt-knowledge.json when exported',
        );
      }
      for (const entry of json.files) {
        if (entry === 'dist' || entry.startsWith('dist/') || entry.includes('*')) {
          continue;
        }
        if (EXEMPTIONS.buildOutputsInFiles.get(name)?.has(entry)) {
          continue;
        }
        if (!existsSync(join(PKGS, name, entry))) {
          violations.push(`files allowlist entry "${entry}" does not exist`);
        }
      }
    }
  } else {
    violations.push(
      'files allowlist is missing — add ["dist", "AGENTS.md", "CLAUDE.md"]',
    );
  }

  const agentsPath = join(PKGS, name, 'AGENTS.md');
  if (!existsSync(agentsPath)) {
    violations.push('missing AGENTS.md');
  }

  const claudePath = join(PKGS, name, 'CLAUDE.md');
  if (!existsSync(claudePath)) {
    violations.push('missing CLAUDE.md shim');
  } else {
    const claude = readFileSync(claudePath, 'utf8').trim();
    if (claude !== '@AGENTS.md') {
      violations.push('CLAUDE.md must contain only "@AGENTS.md"');
    }
  }

  // 6. vitest.config.ts presence + smrtVitestPlugin usage
  if (!EXEMPTIONS.noVitestConfig.has(name) && !NON_TYPESCRIPT_PACKAGES.has(name)) {
    const vitestConfig = join(PKGS, name, 'vitest.config.ts');
    if (!existsSync(vitestConfig)) {
      violations.push('missing vitest.config.ts');
    } else if (!EXEMPTIONS.noSmrtVitestPlugin.has(name)) {
      const content = readFileSync(vitestConfig, 'utf8');
      if (!content.includes('smrtVitestPlugin')) {
        violations.push('vitest.config.ts must use smrtVitestPlugin()');
      }
    }
  }

  // 7. no --passWithNoTests in any test script (test, test:watch, test:sqlite,
  //    test:postgres, test:json, test:e2e, test:integration, etc.). Adapter-
  //    specific scripts must enforce the same rule as the default test script.
  //    Exception: scripts that select a specific Vitest project via --project
  //    are allowed --passWithNoTests because the targeted project may have
  //    legitimately zero tests in some CI envs (e.g. postgres adapter without
  //    a postgres container).
  if (!EXEMPTIONS.passWithNoTestsAllowed.has(name) && json.scripts) {
    for (const [key, script] of Object.entries(json.scripts)) {
      if (key !== 'test' && !key.startsWith('test:')) continue;
      if (typeof script !== 'string') continue;
      if (!script.includes('--passWithNoTests')) continue;
      if (script.includes('--project')) continue;
      violations.push(
        `scripts.${key} uses --passWithNoTests — write at least one real test`,
      );
    }
  }

  // 8. typecheck script presence. Every package must ship a `typecheck`
  //    script so `turbo typecheck` is a meaningful, repo-wide gate. See
  //    EXEMPTIONS.noTypecheckScript for documented carve-outs (templates);
  //    non-TypeScript packages typecheck via the Kotlin compiler instead.
  if (!EXEMPTIONS.noTypecheckScript.has(name) && !NON_TYPESCRIPT_PACKAGES.has(name)) {
    if (!json.scripts || typeof json.scripts.typecheck !== 'string') {
      violations.push(
        'scripts.typecheck is missing — add "tsc --noEmit -p tsconfig.typecheck.json" ' +
          '(packages with a ./svelte export must also run svelte-check)',
      );
    }
  }

  // 9. No per-package lint/format scripts (Sweep S2, #1374). Lint and format
  //    are root-level Biome tasks (`pnpm lint`, `biome ci`, `pnpm
  //    format-check`) that already gate every package on PRs. Per-package
  //    `lint`/`format` scripts are anti-standard — they drift from the single
  //    Biome config and create inconsistent local behavior. See
  //    docs/content/standards.md §7.
  if (json.scripts) {
    for (const key of ['lint', 'lint:fix', 'format', 'format-check']) {
      if (typeof json.scripts[key] === 'string') {
        violations.push(
          `scripts.${key} is forbidden — lint/format are root-level Biome ` +
            'tasks only (pnpm lint / biome ci / pnpm format-check). ' +
            'Remove the per-package script.',
        );
      }
    }
  }

  return violations;
}

const POSTGRES_SCAN_EXCLUSIONS = new Set([
  'node_modules', 'dist', 'build', '.svelte-kit', '.git', '.turbo',
]);

function* postgresSuiteFiles(directory, workspacePaths) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    // A concurrent build may remove a subdirectory after its parent was read.
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return;
    throw error;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isFile() && /[-.]postgres\.test\.ts$/.test(entry.name)) {
      yield path;
    }
    // A nested workspace checks its own files, independently of its parent.
    if (
      entry.isDirectory() &&
      !POSTGRES_SCAN_EXCLUSIONS.has(entry.name) &&
      !workspacePaths.has(path)
    ) {
      yield* postgresSuiteFiles(path, workspacePaths);
    }
  }
}

async function findUnregisteredPostgresSuites() {
  const workspaces = await discoverWorkspaces(ROOT);
  const workspacePaths = new Set(workspaces.map(({ path }) => path));
  const missing = new Map();
  for (const { path } of workspaces) {
    const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
    const script = manifest.scripts?.['test:postgres'];
    if (typeof script === 'string' && script.trim()) continue;
    const files = Array.from(postgresSuiteFiles(path, workspacePaths), (file) =>
      relative(path, file),
    );
    if (files.length > 0) missing.set(path, files);
  }
  return missing;
}

const packages = listPackages();
const report = new Map();
for (const name of packages) {
  const v = checkPackage(name);
  if (v.length === 0) continue;
  report.set(`packages/${name}`, v);
}

for (const [owner, files] of await findUnregisteredPostgresSuites()) {
  const directory = relative(ROOT, owner);
  const violations = report.get(directory) ?? [];
  violations.push(
    `scripts.test:postgres must be set to register: ${files.sort().join(', ')}`,
  );
  report.set(directory, violations);
}

if (report.size === 0) {
  console.log(
    `✓ standards-check: ${packages.length} packages, 0 violations`,
  );
  process.exit(0);
}

const totalViolations = [...report.values()].reduce(
  (total, violations) => total + violations.length,
  0,
);
console.error(
  `✗ standards-check: ${totalViolations} violation(s) across ${report.size} package(s)\n`,
);
for (const [directory, violations] of report) {
  console.error(`  ${directory}/`);
  for (const v of violations) {
    console.error(`    - ${v}`);
  }
  console.error();
}
console.error(
  'See docs/content/standards.md for the full standard. To exempt a check,\n' +
    'add the package to the EXEMPTIONS table in scripts/check-standards.mjs\n' +
    'and document the exemption in AGENTS.md.',
);
process.exit(1);
