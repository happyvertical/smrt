#!/usr/bin/env node
/**
 * Per-tier test coverage gate (Sweep S6, #1411).
 *
 * Enforces the Production Readiness Rubric's per-tier line-coverage floors on the
 * packages a PR *touches* — so it blocks regressions below the floor without
 * forcing a repo-wide uplift (that uplift is Wave 3, off each package audit's
 * dim-4 finding). The floor is a HARD floor: a touched package must measure at or
 * above its tier floor to pass, no grandfathering.
 *
 * scripts/coverage-policy.json defines the workspace dispositions. See
 * docs/content/PRODUCTION_READINESS.md §Tiers for the rubric.
 *
 * Usage:
 *   node scripts/check-coverage.mjs                 # touched packages vs BASE_REF (CI)
 *   node scripts/check-coverage.mjs --packages a,b  # explicit list (local / manual)
 *   BASE_REF=main node scripts/check-coverage.mjs   # override the diff base
 *
 * CI splits the gate in two (#5648): the non-core gate runs with `--exclude core`
 * and measures each package itself; the core gate runs with `--only core
 * --summary core=<coverage-summary.json>` and reads the report merged from the
 * three `test-core` shards instead of re-running the core suite. Floors, interim
 * floors, exemptions and the pre-existing-debt rule are the same code path for
 * both. `--list-checked` prints the gated packages (after --only/--exclude) and
 * exits, so a job can tell whether a package is subject to the floor at all.
 *
 * Measurement: per-package `vitest run --coverage` (v8) with the json-summary
 * reporter; the gate reads total line coverage from coverage/coverage-summary.json.
 *
 * All subprocess calls use execFileSync with array args (no shell) so the
 * branch-name base ref can't be interpreted as a shell command.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FLOORS, policy } from './check-coverage-policy.mjs';

export { FLOORS };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PKGS = join(ROOT, 'packages');

const dispositions = new Map(
  policy
    .filter((entry) => entry.path.startsWith('packages/'))
    .map((entry) => [entry.path.slice('packages/'.length), entry]),
);
export const INTERIM_FLOORS = Object.fromEntries(
  [...dispositions]
    .filter(([, entry]) => entry.interimFloor !== undefined)
    .map(([pkg, entry]) => [pkg, entry.interimFloor]),
);

function flagValue(name) {
  const i = process.argv.indexOf(name);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

function git(args, opts = {}) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...opts });
}

/**
 * Source files (under `src/`) changed vs the PR base, grouped by package.
 * Returns `Map<pkg, { files: Set<relPath>, onlyModified: boolean }>` where
 * relPath is package-relative (e.g. `src/svelte/Foo.svelte`) and `onlyModified`
 * is true only when EVERY touched file is an in-place modification (`M`) — not
 * an add/delete/rename/copy. Config, test files, and docs are excluded — they
 * add no testable surface, so a vitest-timeout tweak or a test-only PR isn't
 * wrongly blocked by a package's pre-existing coverage debt.
 */
function touchedSourceByPackage() {
  const baseRef = process.env.BASE_REF || 'main';
  let range;
  try {
    // Ensure the base is present (CI checkouts can be shallow), then diff.
    try {
      git(['fetch', 'origin', baseRef, '--depth=200'], { stdio: 'ignore' });
    } catch {
      // best-effort; the ref may already be local
    }
    const base = git(['merge-base', `origin/${baseRef}`, 'HEAD']).trim();
    range = `${base}...HEAD`;
  } catch {
    range = `origin/${baseRef}...HEAD`;
  }
  // `--name-status` so we can tell a pure modification (which can't change the
  // covered surface) from an add/delete/rename (which can).
  const out = git(['diff', '--name-status', range]);
  const byPkg = new Map();
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    const fields = line.split('\t');
    const status = fields[0][0]; // M | A | D | R | C
    // For rename/copy the destination is the last field; both source and dest
    // are surface changes, so consider every path on the line.
    for (const p of fields.slice(1)) {
      const m = p.match(/^packages\/([^/]+)\/(.+)$/);
      if (!m) continue;
      const [, pkg, rest] = m;
      if (!rest.startsWith('src/')) continue;
      if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(rest)) continue;
      if (/(^|\/)__tests__\//.test(rest)) continue;
      if (!byPkg.has(pkg)) {
        byPkg.set(pkg, { files: new Set(), onlyModified: true });
      }
      const entry = byPkg.get(pkg);
      entry.files.add(rest);
      if (status !== 'M') entry.onlyModified = false;
    }
  }
  return byPkg;
}

/**
 * Run vitest coverage for one package. Returns `{ pct, files }` where `pct` is
 * total line coverage % and `files` is the set of per-file keys v8 actually
 * measured (absolute paths), or null if no summary was produced.
 */
function measureCoverage(pkg) {
  const cwd = join(PKGS, pkg);
  // The turbo `test` task dependsOn `generate:test` because some packages
  // (core) need a generated test manifest in src/ before vitest runs. This
  // gate calls vitest directly, bypassing turbo, so it must honor the same
  // dependency — otherwise a turbo build cache hit leaves the gitignored
  // src/manifest/test-manifest-stub.ts unrestored and dozens of
  // schema-dependent tests fail with "ON CONFLICT does not match any UNIQUE
  // constraint", which the gate would misread as "no coverage produced".
  try {
    execFileSync('pnpm', ['run', '--if-present', 'generate:test'], {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, NODE_ENV: 'test' },
    });
  } catch {
    // Non-fatal: the vitest run below surfaces any real breakage.
  }
  try {
    execFileSync(
      'pnpm',
      [
        'exec',
        'vitest',
        'run',
        '--coverage',
        '--coverage.reporter=json-summary',
        '--coverage.reporter=text',
      ],
      { cwd, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'test' } },
    );
  } catch {
    // Non-zero exit (failing/zero tests). Fall through to read any summary; if
    // none exists the package is treated as uncovered (gate fails).
  }
  return readCoverageSummary(join(cwd, 'coverage', 'coverage-summary.json'));
}

/**
 * Read a vitest `json-summary` report. Returns `{ pct, files }` (total line
 * coverage % and the per-file keys v8 measured), or null when the file is
 * missing or unreadable — an absent report is "no coverage produced" and fails
 * the gate; it is never read as passing.
 */
export function readCoverageSummary(summaryPath) {
  if (!existsSync(summaryPath)) return null;
  try {
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
    const pct = summary.total?.lines?.pct ?? null;
    const files = Object.keys(summary).filter((k) => k !== 'total');
    return { pct, files };
  } catch {
    return null;
  }
}

/**
 * Materialize only the build outputs needed by the packages whose coverage is
 * being measured. CI used to run a full monorepo build before this script,
 * which made a one-package coverage check restore every package's outputs.
 */
function buildCoverageClosures(packages) {
  const filters = packages.map(({ pkg }) => {
    const manifest = JSON.parse(
      readFileSync(join(PKGS, pkg, 'package.json'), 'utf8'),
    );
    return `--filter=${manifest.name}...`;
  });

  if (filters.length === 0) return;

  console.log(
    `\n── building ${filters.length} coverage package dependency closure(s) ──`,
  );
  execFileSync(
    'pnpm',
    ['exec', 'turbo', 'run', 'build', '--concurrency=2', ...filters],
    {
      cwd: ROOT,
      stdio: 'inherit',
      env: process.env,
    },
  );
}

/**
 * Did the PR touch any source file v8 actually measured in this package?
 *
 * A touched file that doesn't appear in the coverage report (a `.svelte` file
 * in a package without component tests, or any source not imported by a test)
 * cannot have moved the measured number — so a below-floor result for such a PR
 * is pre-existing debt, not this PR's regression, and must not block. This is
 * the surgical version of the smrt-svelte gate exemption: it keeps `.svelte`
 * that IS measured (e.g. `content`'s component-tested files) under the gate.
 */
export function touchesMeasuredSource(touchedRel, coverageFiles) {
  const norm = (p) => p.replace(/\\/g, '/');
  const measured = coverageFiles.map(norm);
  for (const rel of touchedRel) {
    const r = norm(rel);
    if (measured.some((f) => f === r || f.endsWith(`/${r}`))) return true;
  }
  return false;
}

/**
 * Split touched packages into the ones the gate checks and the ones it skips
 * under its recorded disposition, attaching each checked package's effective floor.
 * Pure: shared by the CI gates and the unit tests.
 */
export function selectGatedPackages(touched) {
  const checked = [];
  const skipped = [];
  for (const pkg of [...touched].sort()) {
    const { status, tier, interimFloor: interim, issue } = dispositions.get(pkg) ?? {};
    if (status !== 'enforced') {
      const reason = {
        waived: 'coverage waived',
        exempt: 'line coverage gate exempt',
        alternate: 'alternate verification lane',
        scaffold: 'T4 scaffold',
        pending: `pending ${tier} floor activation #${issue}`,
      }[status] ?? 'untiered — no ratified floor';
      skipped.push(`${pkg} (${reason})`);
      continue;
    }
    checked.push({
      pkg,
      tier,
      floor: interim ?? FLOORS[tier],
      interim: interim !== undefined,
    });
  }
  return { checked, skipped };
}

/**
 * Decide one package's result from its measured coverage. `cov` is
 * `{ pct, files }` or null (nothing measured). `touchedEntry` is the diff entry
 * (`{ files, onlyModified }`) or undefined in explicit `--packages` mode.
 * Returns `{ outcome: 'pass' | 'debt' | 'fail', line }`; only 'fail' blocks.
 * The below-floor shortfall is pre-existing debt (report, don't block) only when
 * the PR cannot have changed this package's covered surface: every touched file
 * is an in-place modification (no add/delete/rename) AND none of them are files
 * v8 actually measured. That covers a `.svelte`-only refactor in a package
 * without component tests. A new/removed file, or a modified file that IS
 * measured, still blocks; explicit `--packages` mode has no diff, so it always
 * enforces.
 */
export function evaluateCoverage({ pkg, tier, floor, interim }, cov, touchedEntry) {
  const floorLabel = interim
    ? `interim floor ${floor}% — tier floor ${FLOORS[tier]}%, uplift tracked separately`
    : `floor ${floor}%`;
  if (cov === null || cov === undefined || cov.pct === null) {
    return {
      outcome: 'fail',
      pct: 'no coverage summary',
      line: `✗ ${pkg} (${tier}): no coverage produced (${floorLabel})`,
    };
  }
  const { pct, files } = cov;
  if (pct >= floor) {
    return {
      outcome: 'pass',
      pct,
      line: `✓ ${pkg} (${tier}): ${pct.toFixed(2)}% (${floorLabel})`,
    };
  }
  if (
    touchedEntry?.onlyModified &&
    !touchesMeasuredSource(touchedEntry.files, files)
  ) {
    return {
      outcome: 'debt',
      pct,
      line:
        `• ${pkg} (${tier}): ${pct.toFixed(2)}% < floor ${floor}% — PR only ` +
        'modifies source v8 does not measure here; pre-existing debt, not blocked',
    };
  }
  return {
    outcome: 'fail',
    pct,
    line: `✗ ${pkg} (${tier}): ${pct.toFixed(2)}% (${floorLabel})`,
  };
}

function csvFlag(name) {
  const v = flagValue(name);
  return v
    ? v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : null;
}

/** `--summary core=path[,other=path]` → Map<pkg, absolute-or-relative path>. */
export function parseSummaryFlag(value) {
  const map = new Map();
  for (const part of (value ?? '').split(',').filter(Boolean)) {
    const eq = part.indexOf('=');
    if (eq <= 0 || eq === part.length - 1) {
      throw new Error(`--summary expects pkg=path, got "${part}"`);
    }
    map.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  return map;
}

function main() {
  const explicit = flagValue('--packages');
  const only = csvFlag('--only');
  const exclude = new Set(csvFlag('--exclude') ?? []);
  const summaries = parseSummaryFlag(flagValue('--summary'));
  const listChecked = process.argv.includes('--list-checked');
  // In CI we have the git diff, so we know WHICH files were touched — that lets
  // us tell a pre-existing shortfall apart from one this PR could have caused.
  // Explicit `--packages` mode has no diff, so it always enforces the floor.
  const touchedMap = explicit ? null : touchedSourceByPackage();
  const touched = (
    explicit
      ? explicit
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [...touchedMap.keys()]
  ).filter((pkg) => (!only || only.includes(pkg)) && !exclude.has(pkg));

  const existing = touched.filter((pkg) => existsSync(join(PKGS, pkg))); // deleted dir
  const { checked, skipped } = selectGatedPackages(existing);

  if (listChecked) {
    console.log(checked.map(({ pkg }) => pkg).join(','));
    return;
  }

  if (touched.length === 0) {
    console.log('✓ coverage-gate: no packages touched — nothing to check.');
    return;
  }
  for (const line of skipped) console.log(`• skipped: ${line}`);
  if (checked.length === 0) {
    console.log('✓ coverage-gate: no tiered packages to check.');
    return;
  }

  // Packages with a precomputed summary (core's merged shard report, #5648)
  // are not re-measured, so they need no dependency-closure build either.
  buildCoverageClosures(checked.filter(({ pkg }) => !summaries.has(pkg)));

  const failures = [];
  const results = [];
  for (const entry of checked) {
    const { pkg, tier, floor, interim } = entry;
    const floorLabel = interim
      ? `interim floor ${floor}% — tier floor ${FLOORS[tier]}%, uplift tracked separately`
      : `floor ${floor}%`;
    console.log(`\n── measuring coverage: ${pkg} (${tier}, ${floorLabel}) ──`);
    const cov = summaries.has(pkg)
      ? readCoverageSummary(summaries.get(pkg))
      : measureCoverage(pkg);
    const verdict = evaluateCoverage(entry, cov, touchedMap?.get(pkg));
    results.push(verdict.line);
    if (verdict.outcome === 'fail') {
      failures.push({ pkg, tier, floor, pct: verdict.pct });
    }
  }

  console.log('\n=== Per-tier coverage gate ===');
  for (const r of results) console.log(`  ${r}`);

  if (failures.length > 0) {
    console.error(
      `\n✗ coverage-gate: ${failures.length} package(s) below tier floor.\n` +
        'A PR that touches a package must bring it to >= its tier floor\n' +
        '(T1 80% / T2 70% / T3 50%). Add tests to the touched package(s).\n' +
        'See docs/content/PRODUCTION_READINESS.md §Tiers.',
    );
    process.exit(1);
  }
  console.log(
    `\n✓ coverage-gate: ${checked.length} package(s) at or above tier floor.`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
