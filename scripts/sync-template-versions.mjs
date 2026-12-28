#!/usr/bin/env node
/**
 * Sync starter-template pins to the current SMRT release and the workspace
 * catalog's @happyvertical/sql range.
 *
 * The starter templates under `packages/<pkg>/template/` ship as static files
 * inside their published package, so a downstream project scaffolded from them
 * consumes `@happyvertical/smrt-*` as real npmjs dependencies. Those pins
 * therefore cannot use `workspace:*` (pnpm only rewrites the publishing
 * package's own manifest, not nested files shipped via `files`), and they must
 * NOT be chased independently by Renovate — that produces self-referential,
 * perpetually-stale PRs (#1698/#1699/#1700). Instead the release pipeline runs
 * this script so the templates always reference the version being published.
 *
 * Renovate is configured to skip these files (see renovate.json).
 *
 * Usage:
 *   node scripts/sync-template-versions.mjs [version]   # write pins (^version)
 *   node scripts/sync-template-versions.mjs --check      # exit 1 if out of sync
 *
 * When no version is given it falls back to packages/core/package.json (the
 * monorepo's version source of truth — all @happyvertical/smrt-* packages are
 * version-locked together via changesets).
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');
const packagesDir = join(repoRoot, 'packages');

const SMRT_DEP_RE = /^@happyvertical\/(?:smrt-[a-z0-9-]+|smrter)$/;
const SQL_DEP = '@happyvertical/sql';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const versionArg = args.find((a) => !a.startsWith('--'));

/** Resolve the release version: explicit arg, else packages/core/package.json. */
function resolveVersion() {
  if (versionArg) return versionArg.replace(/^[\^v]+/, '');
  const corePkg = JSON.parse(
    readFileSync(join(packagesDir, 'core', 'package.json'), 'utf8'),
  );
  return corePkg.version;
}

const version = resolveVersion();
const targetRange = `^${version}`;

if (!/^\d+\.\d+\.\d+/.test(version)) {
  console.error(`[sync-template-versions] Invalid version: "${version}"`);
  process.exit(1);
}

const workspace = parse(readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8'));
const sqlRange = workspace?.catalog?.[SQL_DEP];
if (typeof sqlRange !== 'string' || !sqlRange.trim()) {
  console.error(`[sync-template-versions] Missing ${SQL_DEP} range in the workspace catalog.`);
  process.exit(1);
}

function dependencyRange(name) {
  if (SMRT_DEP_RE.test(name)) return targetRange;
  if (name === SQL_DEP) return sqlRange;
}

/** Find every `packages/<pkg>/template/` scaffold directory. */
function findTemplateDirs() {
  const dirs = [];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const templateDir = join(packagesDir, entry.name, 'template');
    try {
      readFileSync(join(templateDir, 'package.json'));
      dirs.push({ pkg: entry.name, templateDir });
    } catch {
      // No template/package.json — skip.
    }
  }
  return dirs;
}

const drift = [];

/** Rewrite managed pins inside a template's package.json. */
function syncTemplatePackageJson(file, dependencyMap = false) {
  const raw = readFileSync(file, 'utf8');
  const pkg = JSON.parse(raw);
  let changed = false;
  for (const field of dependencyMap ? [''] : ['dependencies', 'devDependencies', 'peerDependencies']) {
    const deps = dependencyMap ? pkg : pkg[field];
    if (!deps) continue;
    for (const name of Object.keys(deps)) {
      const range = dependencyRange(name);
      if (range && deps[name] !== range) {
        drift.push(`${file}: ${name} ${deps[name]} -> ${range}`);
        deps[name] = range;
        changed = true;
      }
    }
  }
  if (changed && !checkOnly) {
    writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  }
  return changed;
}

/**
 * Rewrite the quoted values of managed dependencies in template.config.js
 * without running the module or altering its formatting.
 */
function syncTemplateConfigJs(file) {
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return false;
  }
  const re =
    /((['"])(@happyvertical\/(?:smrt-[a-z0-9-]+|smrter|sql))\2\s*:\s*)(['"])([^'"]*)\4/g;
  let changed = false;
  const next = raw.replace(re, (match, keyPart, _keyQuote, name, quote, current) => {
    if (name !== SQL_DEP && !/^\^?\d/.test(current)) return match;
    const range = dependencyRange(name);
    if (current === range) return match;
    drift.push(`${file}: ${name} ${current} -> ${range}`);
    changed = true;
    return `${keyPart}${quote}${range}${quote}`;
  });
  if (changed && !checkOnly) {
    writeFileSync(file, next);
  }
  return changed;
}

const templates = findTemplateDirs();
let anyChanged = false;
for (const { pkg, templateDir } of templates) {
  if (syncTemplatePackageJson(join(templateDir, 'package.json'))) {
    anyChanged = true;
  }
  const optional = join(packagesDir, pkg, 'mcp-apps-template', 'package.dependencies.json');
  if (existsSync(optional) && syncTemplatePackageJson(optional, true)) anyChanged = true;
  // template.config.js lives next to the template/ directory.
  if (syncTemplateConfigJs(join(packagesDir, pkg, 'template.config.js'))) {
    anyChanged = true;
  }
}

const target = `SMRT ${targetRange} and ${SQL_DEP} ${sqlRange}`;
if (checkOnly) {
  if (anyChanged) {
    console.error(
      `[sync-template-versions] Template pins are out of sync with ${target}:`,
    );
    for (const line of drift) console.error(`  ${line}`);
    console.error('Run: node scripts/sync-template-versions.mjs');
    process.exit(1);
  }
  console.log(
    `[sync-template-versions] Template pins are in sync with ${target}.`,
  );
  process.exit(0);
}

if (anyChanged) {
  console.log(`[sync-template-versions] Synced template pins to ${target}:`);
  for (const line of drift) console.log(`  ${line}`);
} else {
  console.log(
    `[sync-template-versions] Template pins already at ${target}; nothing to do.`,
  );
}
