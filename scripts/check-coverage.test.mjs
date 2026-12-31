import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  FLOORS,
  INTERIM_FLOORS,
  buildVitestCoverageArgs,
  evaluateCoverage,
  hasExplicitCoverageExclude,
  hasExplicitCoverageInclude,
  isCoverageSource,
  parseSummaryFlag,
  readCoverageSummary,
  selectGatedPackages,
  summarizeCoveragePolicy,
} from './check-coverage.mjs';
import { policy } from './check-coverage-policy.mjs';

const CHECK_COVERAGE_SCRIPT = fileURLToPath(
  new URL('./check-coverage.mjs', import.meta.url),
);
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const READINESS_DOC_PATH = join(
  REPO_ROOT,
  'docs/content/PRODUCTION_READINESS.md',
);

const core = () => selectGatedPackages(['core']).checked[0];

test('core is gated at the ratified T1 floor with no interim floor', () => {
  assert.deepEqual(core(), { pkg: 'core', tier: 'T1', floor: 80, interim: false });
  assert.equal(FLOORS.T1, 80);
});

test('interim floors, exemptions, waivers and untiered packages are unchanged', () => {
  const { checked, skipped } = selectGatedPackages([
    'voice',
    'types',
    'smrt-svelte',
    'vitest',
    'no-such-tier',
  ]);
  assert.deepEqual(
    checked.map((c) => [c.pkg, c.floor, c.interim]),
    [['voice', INTERIM_FLOORS.voice, true]],
  );
  assert.equal(skipped.length, 4);
});

test('a merged core summary at or above the floor passes, below it fails', () => {
  assert.equal(evaluateCoverage(core(), { pct: 90.6, files: [] }).outcome, 'pass');
  assert.equal(evaluateCoverage(core(), { pct: 80, files: [] }).outcome, 'pass');
  assert.equal(evaluateCoverage(core(), { pct: 79.99, files: [] }).outcome, 'fail');
});

test('no coverage summary fails, never passes', () => {
  assert.equal(evaluateCoverage(core(), null).outcome, 'fail');
  assert.equal(evaluateCoverage(core(), { pct: null, files: [] }).outcome, 'fail');
});

test('below-floor debt is excused only when no measured source was touched', () => {
  const measured = { pct: 50, files: ['/r/packages/core/src/a.ts'] };
  assert.equal(
    evaluateCoverage(core(), measured, {
      onlyModified: true,
      files: new Set(['src/other.ts']),
    }).outcome,
    'debt',
  );
  assert.equal(
    evaluateCoverage(core(), measured, {
      onlyModified: true,
      files: new Set(['src/a.ts']),
    }).outcome,
    'fail',
  );
  assert.equal(
    evaluateCoverage(core(), measured, {
      onlyModified: false,
      files: new Set(['src/other.ts']),
    }).outcome,
    'fail',
  );
});

test('readCoverageSummary reads json-summary and treats absent/garbled as null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cov-'));
  const good = join(dir, 'ok.json');
  writeFileSync(
    good,
    JSON.stringify({ total: { lines: { pct: 91.2 } }, '/a.ts': {} }),
  );
  assert.deepEqual(readCoverageSummary(good), { pct: 91.2, files: ['/a.ts'] });
  assert.equal(readCoverageSummary(join(dir, 'missing.json')), null);
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, '{');
  assert.equal(readCoverageSummary(bad), null);
});

test('parseSummaryFlag parses pkg=path pairs and rejects malformed input', () => {
  assert.deepEqual([...parseSummaryFlag('core=a/b.json')], [['core', 'a/b.json']]);
  assert.equal(parseSummaryFlag(undefined).size, 0);
  assert.throws(() => parseSummaryFlag('core'));
  assert.throws(() => parseSummaryFlag('core='));
});

test('CLI --check-tiers verifies live workspace coverage dispositions and fails closed on missing workspace', () => {
  const counts = summarizeCoveragePolicy(policy);
  const okRun = spawnSync(
    process.execPath,
    [CHECK_COVERAGE_SCRIPT, '--check-tiers'],
    { encoding: 'utf8' },
  );
  assert.equal(okRun.status, 0, okRun.stderr);
  assert.match(
    okRun.stdout,
    new RegExp(
      `all ${counts.total} workspace dispositions verified ` +
        `\\(enforced: ${counts.enforced} \\[${counts.interimFloors} interim\\], ` +
        `pending: ${counts.pending}, alternate: ${counts.alternate}, ` +
        `scaffold: ${counts.scaffold}, exempt: ${counts.exempt}, waived: ${counts.waived}\\)`,
    ),
  );

  const mockRoot = mkdtempSync(join(tmpdir(), 'smrt-check-tiers-'));
  try {
    writeFileSync(
      join(mockRoot, 'pnpm-workspace.yaml'),
      'packages:\n  - packages/*\n',
    );
    writeFileSync(
      join(mockRoot, 'package.json'),
      '{"name":"mock-root","private":true}',
    );
    mkdirSync(join(mockRoot, 'packages/unclassified-pkg'), { recursive: true });
    writeFileSync(
      join(mockRoot, 'packages/unclassified-pkg/package.json'),
      '{"name":"@happyvertical/smrt-unclassified-pkg"}',
    );
    const failRun = spawnSync(
      process.execPath,
      [CHECK_COVERAGE_SCRIPT, '--check-tiers', '--root', mockRoot],
      { encoding: 'utf8' },
    );
    assert.equal(failRun.status, 1);
    assert.match(
      failRun.stderr,
      /Missing coverage disposition: packages\/unclassified-pkg/,
    );
  } finally {
    rmSync(mockRoot, { recursive: true, force: true });
  }
});

test('PRODUCTION_READINESS.md workspace coverage disposition counts match coverage-policy.json', () => {
  const doc = readFileSync(READINESS_DOC_PATH, 'utf8');
  const counts = summarizeCoveragePolicy(policy);

  const totalMatch = doc.match(
    /inventory covers \*\*(\d+)\*\* workspace members/,
  );
  assert.ok(
    totalMatch,
    'Expected "**<total>** workspace members" in PRODUCTION_READINESS.md',
  );
  assert.equal(Number(totalMatch[1]), counts.total);

  const expectedBullets = [
    ['Enforced', counts.enforced],
    ['Pending', counts.pending],
    ['Alternate', counts.alternate],
    ['Scaffold', counts.scaffold],
    ['Exempt', counts.exempt],
    ['Waived', counts.waived],
  ];
  for (const [label, expectedCount] of expectedBullets) {
    const match = doc.match(new RegExp(`^- \\*\\*${label} \\((\\d+)\\):\\*\\*`, 'm'));
    assert.ok(
      match,
      `Missing "- **${label} (<count>):**" line in PRODUCTION_READINESS.md`,
    );
    assert.equal(
      Number(match[1]),
      expectedCount,
      `PRODUCTION_READINESS.md ${label} count (${match[1]}) != coverage-policy.json (${expectedCount})`,
    );
  }
});

test('buildVitestCoverageArgs supplies shipped-source coverage.include while preserving custom coverage.exclude', () => {
  assert.equal(
    hasExplicitCoverageInclude(
      "export default defineConfig({ test: { include: ['src/**/*.test.ts'] } });",
    ),
    false,
  );
  assert.equal(
    hasExplicitCoverageInclude(
      "export default defineConfig({ test: { coverage: { provider: 'v8', exclude: ['**/*.test.ts'] } } });",
    ),
    false,
  );
  assert.equal(
    hasExplicitCoverageInclude(
      "export default defineConfig({ test: { coverage: { provider: 'v8', include: ['src/**/*.ts'] } } });",
    ),
    true,
  );

  // Real package check: `packages/images` defines package-specific `coverage.exclude`
  // (`src/routes/**`, `src/lib/server/**`) without `coverage.include`.
  const imagesDir = join(REPO_ROOT, 'packages/images');
  const imagesConfig = readFileSync(join(imagesDir, 'vitest.config.ts'), 'utf8');
  assert.equal(hasExplicitCoverageInclude(imagesConfig), false);
  assert.equal(hasExplicitCoverageExclude(imagesConfig), true);
  const imagesArgs = buildVitestCoverageArgs(imagesDir);
  assert.ok(imagesArgs.includes('--coverage.include=src/**/*.{ts,tsx,js,mjs}'));
  assert.ok(
    !imagesArgs.some((arg) => arg.startsWith('--coverage.exclude=')),
    'packages/images custom coverage.exclude must not be clobbered by CLI --coverage.exclude flags',
  );

  const tempDir = mkdtempSync(join(tmpdir(), 'smrt-cov-args-'));
  try {
    writeFileSync(
      join(tempDir, 'vitest.config.ts'),
      "export default { test: { include: ['src/**/*.test.ts'] } };\n",
    );
    const defaultArgs = buildVitestCoverageArgs(tempDir);
    assert.ok(
      defaultArgs.includes('--coverage.include=src/**/*.{ts,tsx,js,mjs}'),
    );
    assert.ok(
      defaultArgs.includes(
        '--coverage.exclude=**/*.{test,spec}.{ts,tsx,js,mjs}',
      ),
    );

    writeFileSync(
      join(tempDir, 'vitest.config.ts'),
      "export default { test: { coverage: { exclude: ['src/routes/**', 'src/lib/server/**'] } } };\n",
    );
    const customExcludeArgs = buildVitestCoverageArgs(tempDir);
    assert.ok(
      customExcludeArgs.includes('--coverage.include=src/**/*.{ts,tsx,js,mjs}'),
    );
    assert.ok(
      !customExcludeArgs.some((arg) => arg.startsWith('--coverage.exclude=')),
    );

    writeFileSync(
      join(tempDir, 'vitest.config.ts'),
      "export default { test: { coverage: { include: ['src/custom/**/*.ts'] } } };\n",
    );
    const customIncludeArgs = buildVitestCoverageArgs(tempDir);
    assert.ok(
      !customIncludeArgs.some((arg) => arg.startsWith('--coverage.include=')),
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('CLI --list-checked runs without pnpm on PATH (bare runner Node in coverage-gate-core)', () => {
  const binDir = mkdtempSync(join(tmpdir(), 'smrt-no-pnpm-bin-'));
  try {
    const gitPath = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    symlinkSync(gitPath, join(binDir, 'git'));
    symlinkSync(process.execPath, join(binDir, 'node'));

    const run = spawnSync(
      process.execPath,
      [
        CHECK_COVERAGE_SCRIPT,
        '--only',
        'core',
        '--packages',
        'core,cli',
        '--list-checked',
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, PATH: binDir },
      },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), 'core');

    const headSha = execFileSync(gitPath, ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const diffRun = spawnSync(
      process.execPath,
      [CHECK_COVERAGE_SCRIPT, '--only', 'core', '--list-checked'],
      {
        encoding: 'utf8',
        env: { ...process.env, PATH: binDir, BASE_REF: headSha },
      },
    );
    assert.equal(diffRun.status, 0, diffRun.stderr);
    assert.equal(diffRun.stdout.trim(), '');
  } finally {
    rmSync(binDir, { recursive: true, force: true });
  }
});

test('coverage selection includes shipped Node tools and excludes tests and docs', () => {
  for (const file of ['bin/smrt-android.mjs', 'lib/computer/proxy.mjs', 'src/media.ts']) {
    assert.equal(isCoverageSource(file), true, file);
  }
  for (const file of ['bin/README.md', 'lib/a.test.mjs', 'lib/__tests__/x.js', 'test/tool.test.mjs', 'src/a.spec.ts']) {
    assert.equal(isCoverageSource(file), false, file);
  }
});
