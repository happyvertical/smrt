import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CHECK = join(ROOT, 'scripts', 'check-new-surface.mjs');
const GENERATE = join(ROOT, 'scripts', 'generate-surface-ledger.mjs');

const SCHEMA = (tables) =>
  `export const A = \`\n${tables
    .map((t) => `CREATE TABLE IF NOT EXISTS ${t} (\n  id TEXT PRIMARY KEY\n);\n`)
    .join('\n')}\`;\n// CREATE TABLE IF NOT EXISTS is idempotent; _smrt_prose is only mentioned.\n`;

/** A throwaway repository: core with two system tables and a model, one more package. */
function fixture(extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'new-surface-'));
  const put = (path, body) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  };
  put(
    'packages/core/package.json',
    JSON.stringify({
      name: '@x/core',
      exports: { '.': './dist/index.js', './browser': './dist/browser.js' },
    }),
  );
  put('packages/core/src/system/schema.ts', SCHEMA(['_smrt_ai_runs', '_smrt_ai_usage']));
  put(
    'packages/core/src/Thing.ts',
    "import { smrt } from './decorators';\n@smrt({\n  api: { include: ['list'] },\n})\nexport class Thing {}\n",
  );
  put(
    'packages/core/src/Aliased.ts',
    "import { smrt as model } from './decorators';\n\n@model()\n@other('x')\nexport default class Aliased {}\n",
  );
  put(
    'packages/core/src/Noise.ts',
    "// @smrt() class Ghost {}\n/**\n@smrt()\nclass Ghost2 {}\n*/\nconst t = `\n@smrt()\nclass Ghost3 {}\n`;\n",
  );
  put('packages/core/src/__tests__/T.ts', '@smrt()\nclass TestOnly {}\n');
  put('packages/core/src/T.test.ts', '@smrt()\nclass TestOnly2 {}\n');
  put('packages/prompts/package.json', JSON.stringify({ name: '@x/prompts', exports: { '.': './dist/index.js' } }));
  for (const [path, body] of Object.entries(extra)) {
    if (body === null) rmSync(join(root, path), { force: true });
    else put(path, body);
  }
  return root;
}

function run(script, root, args = []) {
  try {
    const stdout = execFileSync(process.execPath, [script, '--root', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, output: stdout };
  } catch (error) {
    return { code: error.status, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

const ledgerPath = (root) => join(root, 'surface-ledger.json');
const readEntries = (root) => JSON.parse(readFileSync(ledgerPath(root), 'utf8'));
const writeEntries = (root, entries) => writeFileSync(ledgerPath(root), JSON.stringify(entries, null, 2));

/** Fixture whose generated ledger is in place and passing. */
function recorded(extra) {
  const root = fixture(extra);
  assert.equal(run(GENERATE, root).code, 0);
  return root;
}

function withRoot(root, fn) {
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const FULL = {
  kind: 'system-table',
  name: '_smrt_ai_run_events',
  issue: 5005,
  nearest: ['_smrt_ai_runs'],
  reason: 'Ordered per-step events need their own rows and retention.',
  summary: 'Ordered per-step lifecycle and tool events recorded during tracked AI runs.',
};

test('inventory finds packages, exports keys, tables and decorated models only', () =>
  withRoot(recorded(), (root) => {
    const names = readEntries(root).map((e) => `${e.kind} ${e.name}`);
    assert.deepEqual(names, [
      'package @x/core',
      'package @x/prompts',
      'entry-point @x/core#.',
      'entry-point @x/core#./browser',
      'entry-point @x/prompts#.',
      'system-table _smrt_ai_runs',
      'system-table _smrt_ai_usage',
      'model @x/core:Aliased',
      'model @x/core:Thing',
    ]);
    assert.equal(run(CHECK, root).code, 0);
  }));

test('everything recorded passes', () =>
  withRoot(recorded(), (root) => assert.equal(run(CHECK, root).code, 0)));

test('a new package with no entry fails and is named', () =>
  withRoot(recorded(), (root) => {
    mkdirSync(join(root, 'packages/fresh'), { recursive: true });
    writeFileSync(join(root, 'packages/fresh/package.json'), JSON.stringify({ name: '@x/fresh' }));
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded package: @x\/fresh/);
    assert.match(r.output, /"issue"/);
    assert.match(r.output, /review --directory/);
  }));

test('a new exports key with no entry fails and is named', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/prompts/package.json'),
      JSON.stringify({ name: '@x/prompts', exports: { '.': 'a', './runs': 'b' } }),
    );
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded entry-point: @x\/prompts#\.\/runs/);
  }));

test('a new _smrt_ table with no entry fails; prose mentions do not count', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/system/schema.ts'),
      SCHEMA(['_smrt_ai_runs', '_smrt_ai_usage', '_smrt_inference_design_runs']),
    );
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded system-table: _smrt_inference_design_runs/);
    assert.doesNotMatch(r.output, /_smrt_prose/);
  }));

test('a new @smrt model with no entry fails and is named', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(join(root, 'packages/core/src/Extra.ts'), '@smrt()\nexport abstract class Extra {}\n');
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded model: @x\/core:Extra/);
  }));

function withEntry(entry, fn) {
  return withRoot(recorded(), (root) => {
    const entries = readEntries(root);
    writeEntries(root, [...entries, entry].filter(Boolean));
    return fn(root, entries);
  });
}

function withNewTable(mutate) {
  return withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/system/schema.ts'),
      SCHEMA(['_smrt_ai_runs', '_smrt_ai_usage', '_smrt_ai_run_events']),
    );
    const entries = readEntries(root);
    const entry = mutate({ ...FULL });
    writeEntries(root, [...entries, entry]);
    return run(CHECK, root);
  });
}

test('a full entry for a new item passes', () => {
  const r = withNewTable((e) => e);
  assert.equal(r.code, 0, r.output);
});

test('a non-grandfathered entry missing issue fails', () => {
  const r = withNewTable(({ issue, ...rest }) => rest);
  assert.equal(r.code, 1);
  assert.match(r.output, /_smrt_ai_run_events: "issue" must be a positive integer/);
});

test('a non-grandfathered entry with an empty reason fails', () => {
  const r = withNewTable((e) => ({ ...e, reason: '  ' }));
  assert.equal(r.code, 1);
  assert.match(r.output, /"reason" must be a non-empty string/);
});

test('nearest naming an unknown item fails', () => {
  const r = withNewTable((e) => ({ ...e, nearest: ['_smrt_nope'] }));
  assert.equal(r.code, 1);
  assert.match(r.output, /"_smrt_nope", which is not in the ledger/);
});

test('empty nearest without noneBecause fails; with it passes', () => {
  const bad = withNewTable((e) => ({ ...e, nearest: [] }));
  assert.equal(bad.code, 1);
  assert.match(bad.output, /noneBecause/);
  const ok = withNewTable((e) => ({ ...e, nearest: [], noneBecause: 'No event store exists.' }));
  assert.equal(ok.code, 0, ok.output);
});

test('missing nearest fails', () => {
  const r = withNewTable(({ nearest, ...rest }) => rest);
  assert.equal(r.code, 1);
  assert.match(r.output, /"nearest" is required/);
});

test('a grandfathered entry needs no other fields', () =>
  withRoot(recorded(), (root) => {
    assert.ok(readEntries(root).every((e) => Object.keys(e).sort().join() === 'grandfathered,kind,name'));
    assert.equal(run(CHECK, root).code, 0);
  }));

test('an entry for a removed item is stale and fails', () =>
  withRoot(recorded(), (root) => {
    rmSync(join(root, 'packages/prompts'), { recursive: true });
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /stale ledger entry: package @x\/prompts/);
  }));

test('malformed JSON fails', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(ledgerPath(root), '{ nope');
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /not valid JSON/);
  }));

test('an unknown kind fails', () =>
  withEntry({ kind: 'widget', name: 'x', grandfathered: true }, (root) => {
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unknown kind "widget"/);
  }));

test('a duplicate kind+name fails', () =>
  withEntry({ kind: 'package', name: '@x/core', grandfathered: true }, (root) => {
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /duplicate ledger entry for package @x\/core/);
  }));

test('a missing ledger fails', () =>
  withRoot(fixture(), (root) => {
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /does not exist/);
  }));

test('the generator is idempotent and keeps full entries', () =>
  withRoot(fixture(), (root) => {
    assert.equal(run(GENERATE, root).code, 0);
    writeFileSync(
      join(root, 'packages/core/src/system/schema.ts'),
      SCHEMA(['_smrt_ai_runs', '_smrt_ai_usage', '_smrt_ai_run_events']),
    );
    // The new table is reported, not added.
    writeEntries(root, [...readEntries(root), FULL]);
    assert.equal(run(GENERATE, root).code, 0);
    const first = readFileSync(ledgerPath(root), 'utf8');
    assert.equal(run(GENERATE, root).code, 0);
    assert.equal(readFileSync(ledgerPath(root), 'utf8'), first);
    assert.deepEqual(readEntries(root).find((e) => e.name === FULL.name), FULL);
    assert.equal(run(CHECK, root).code, 0);
  }));

test('with a ledger, the generator never adds: it fails and the check still fails', () =>
  withRoot(recorded(), (root) => {
    mkdirSync(join(root, 'packages/fresh'), { recursive: true });
    writeFileSync(join(root, 'packages/fresh/package.json'), JSON.stringify({ name: '@x/fresh' }));
    const before = readFileSync(ledgerPath(root), 'utf8');
    const g = run(GENERATE, root);
    assert.equal(g.code, 1);
    assert.match(g.output, /"name": "@x\/fresh"/);
    assert.match(g.output, /"reason"/);
    assert.equal(readFileSync(ledgerPath(root), 'utf8'), before);
    assert.ok(!readEntries(root).some((e) => e.name === '@x/fresh'));
    const c = run(CHECK, root);
    assert.equal(c.code, 1);
    assert.match(c.output, /unrecorded package: @x\/fresh/);
  }));

test('bootstrap with no ledger writes grandfathered entries', () =>
  withRoot(fixture(), (root) => {
    assert.equal(run(GENERATE, root).code, 0);
    assert.ok(readEntries(root).length > 0);
    assert.ok(readEntries(root).every((e) => e.grandfathered === true));
  }));

test('the generator prunes a stale entry and exits 0', () =>
  withRoot(recorded(), (root) => {
    rmSync(join(root, 'packages/prompts'), { recursive: true });
    assert.equal(run(CHECK, root).code, 1);
    assert.equal(run(GENERATE, root).code, 0);
    assert.ok(!readEntries(root).some((e) => e.name.startsWith('@x/prompts')));
    assert.equal(run(CHECK, root).code, 0);
  }));

test('a hand-added grandfathered entry beyond the frozen count fails', () =>
  withRoot(recorded(), (root) => {
    const n = readEntries(root).length;
    assert.equal(run(CHECK, root, ['--frozen-count', String(n)]).code, 0);
    mkdirSync(join(root, 'packages/fresh'), { recursive: true });
    writeFileSync(join(root, 'packages/fresh/package.json'), JSON.stringify({ name: '@x/fresh' }));
    writeEntries(root, [
      ...readEntries(root),
      { kind: 'package', name: '@x/fresh', grandfathered: true },
    ]);
    const r = run(CHECK, root, ['--frozen-count', String(n)]);
    assert.equal(r.code, 1);
    assert.match(r.output, /frozen/);
  }));

test('a one-line CREATE TABLE on the template opening line is inventoried', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/system/schema.ts'),
      "export const CREATE_NEW_TABLE = `CREATE TABLE IF NOT EXISTS _smrt_new (id TEXT PRIMARY KEY);`;\n" +
        SCHEMA(['_smrt_ai_runs', '_smrt_ai_usage']),
    );
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded system-table: _smrt_new\b/);
  }));

test('a CREATE TABLE mention inside a comment is not a table', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/system/schema.ts'),
      "// CREATE TABLE _smrt_x (old design)\n/* CREATE TABLE IF NOT EXISTS _smrt_y (id) */\n" +
        SCHEMA(['_smrt_ai_runs', '_smrt_ai_usage']).replace('`;', '-- CREATE TABLE _smrt_z (id)\n`;'),
    );
    assert.equal(run(CHECK, root).code, 0);
  }));

test('replay of the design-runs addition (#4954) fails', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/system/schema.ts'),
      SCHEMA(['_smrt_ai_runs', '_smrt_ai_usage', '_smrt_inference_design_runs']),
    );
    mkdirSync(join(root, 'packages/design-runs'), { recursive: true });
    writeFileSync(
      join(root, 'packages/design-runs/package.json'),
      JSON.stringify({ name: '@x/design-runs', exports: { '.': './dist/index.js' } }),
    );
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded system-table: _smrt_inference_design_runs/);
    assert.match(r.output, /unrecorded package: @x\/design-runs/);
  }));

test('a namespace-qualified @ns.smrt model is inventoried and named', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/Extra.ts'),
      "import * as core from '@x/core';\n@core.smrt({ api: {} })\nexport class Extra {}\n",
    );
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded model: @x\/core:Extra/);
  }));

test('a table name on the next line is still inventoried', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/system/schema.ts'),
      'export const A = `\nCREATE TABLE IF NOT EXISTS\n  _smrt_new (\n id TEXT\n);\n`;\n',
    );
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded system-table: _smrt_new/);
  }));

test('lower-case, quoted and schema-qualified table names are inventoried', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/system/schema.ts'),
      'export const A = `\ncreate  table if not exists "_smrt_quoted" (id TEXT);\nCREATE TABLE public._smrt_qualified (id TEXT);\nCREATE TABLE [_smrt_bracket] (id TEXT);\n`;\n',
    );
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    for (const n of ['_smrt_quoted', '_smrt_qualified', '_smrt_bracket'])
      assert.match(r.output, new RegExp(`unrecorded system-table: ${n}`));
  }));

test('spaced decorator and stacked aliased import forms are inventoried', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/Spaced.ts'),
      "import {\n  type Foo,\n  smrt as m,\n} from '@x/core';\n@ m ()\nexport class Spaced {}\n",
    );
    const r = run(CHECK, root);
    assert.match(r.output, /unrecorded model: @x\/core:Spaced/);
  }));

const SMRT_NS = "import * as smrt from '@x/core';\n@smrt.smrt()\nexport class Extra {}\n";

test('a namespace named smrt: recorded model passes', () =>
  withRoot(recorded({ 'packages/core/src/Extra.ts': SMRT_NS }), (root) => {
    assert.ok(readEntries(root).some((e) => e.name === '@x/core:Extra'));
    assert.equal(run(CHECK, root).code, 0);
  }));

test('a namespace named smrt: unrecorded model is named', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(join(root, 'packages/core/src/Extra.ts'), SMRT_NS);
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded model: @x\/core:Extra/);
  }));

test('property-access decorators that are not model decorators are ignored', () =>
  withRoot(recorded(), (root) => {
    writeFileSync(
      join(root, 'packages/core/src/Other.ts'),
      "import * as smrt from '@x/core';\nimport * as core from '@x/core';\nclass Other {\n  @smrt.field()\n  a = 1;\n  @core.other()\n  b = 2;\n}\n@core.other()\nexport class Plain {}\n",
    );
    assert.equal(run(CHECK, root).code, 0);
  }));

test('system tables declared outside core are checked alongside the core schema', () =>
  withRoot(recorded(), (root) => {
    const dir = join(root, 'packages/prompts/src');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'local-system-schema.ts'), SCHEMA(['_smrt_prompt_profile', '_smrt_prompt_assets']));
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /unrecorded system-table: _smrt_prompt_profile/);
    assert.match(r.output, /unrecorded system-table: _smrt_prompt_assets/);
    assert.doesNotMatch(r.output, /_smrt_prose/);
  }));

const VALID_NEW_PACKAGE = {
  kind: 'package',
  name: '@x/fresh',
  issue: 6622,
  nearest: ['@x/core'],
  reason:
    'Isolated distribution boundary for optional native runtime dependency.',
  summary: 'Optional native runtime adapter shared across consuming apps.',
  graduation: {
    frameworkReason: 'All callers need the same native adapter contract independent of product UI.',
    tier: 'T3',
    owners: ['@alice', '@bob'],
    consumers: ['@acme/app-one', '@acme/app-two'],
  },
};

function withNewPackage(mutate, { coveragePolicy = null } = {}) {
  return withRoot(recorded(), (root) => {
    mkdirSync(join(root, 'packages/fresh'), { recursive: true });
    writeFileSync(
      join(root, 'packages/fresh/package.json'),
      JSON.stringify({ name: '@x/fresh', exports: { '.': './dist/index.js' } }),
    );
    if (coveragePolicy !== null) {
      mkdirSync(join(root, 'scripts'), { recursive: true });
      writeFileSync(
        join(root, 'scripts/coverage-policy.json'),
        JSON.stringify(coveragePolicy, null, 2),
      );
    }
    const entry = mutate(structuredClone(VALID_NEW_PACKAGE));
    const entryPoint = {
      kind: 'entry-point',
      name: '@x/fresh#.',
      issue: 6622,
      nearest: ['@x/core#.'],
      reason: 'Primary root entry point for @x/fresh.',
      summary: 'Primary root entry point for @x/fresh.',
    };
    writeEntries(root, [...readEntries(root), entry, entryPoint]);
    return run(CHECK, root);
  });
}

test('grandfathered kind: "package" entries continue passing without graduation metadata', () =>
  withRoot(recorded(), (root) => {
    const pkgEntries = readEntries(root).filter((e) => e.kind === 'package');
    assert.ok(pkgEntries.length > 0);
    assert.ok(
      pkgEntries.every(
        (e) =>
          e.grandfathered === true &&
          e.graduation === undefined &&
          e.summary === undefined,
      ),
    );
    assert.equal(run(CHECK, root).code, 0);
  }));

test('new non-grandfathered package with 2+ qualifying consumers, valid tier, 2+ owners, and summary passes', () => {
  const r = withNewPackage((e) => e, {
    coveragePolicy: [{ path: 'packages/fresh', tier: 'T3', status: 'enforced' }],
  });
  assert.equal(r.code, 0, r.output);
});

test('new non-grandfathered package accepts summary on graduation.summary', () => {
  const r = withNewPackage(
    ({ summary, ...rest }) => ({
      ...rest,
      graduation: { ...rest.graduation, tier: 'T2', summary },
    }),
    {
      coveragePolicy: [
        { path: 'packages/fresh', tier: 'T2', status: 'enforced' },
      ],
    },
  );
  assert.equal(r.code, 0, r.output);
});

test('new non-grandfathered package without graduation fails with actionable docs pointer', () => {
  const r = withNewPackage(({ graduation, ...rest }) => rest);
  assert.equal(r.code, 1);
  assert.match(
    r.output,
    /package @x\/fresh: "graduation" metadata object is required/,
  );
  assert.match(r.output, /docs\/content\/standards\.md/);
});

test('new non-grandfathered package with invalid tier fails', () => {
  for (const badTier of ['T4', 'untiered', 'scaffold', 'exempt', '', undefined]) {
    const r = withNewPackage((e) => ({
      ...e,
      graduation: { ...e.graduation, tier: badTier },
    }));
    assert.equal(r.code, 1, `expected failure for tier=${String(badTier)}`);
    assert.match(
      r.output,
      /"graduation\.tier" must be one of "T1", "T2", "T3"/,
    );
    assert.match(r.output, /docs\/content\/standards\.md/);
  }
});

test('new non-grandfathered package fails when graduation.tier disagrees with scripts/coverage-policy.json', async () => {
  const { validatePackageGraduation } = await import('./surface-ledger-lib.mjs');

  // 1. status: "exempt" rejected
  const exemptRoster = new Map([
    [
      '@x/fresh',
      {
        issue: null,
        path: 'packages/fresh',
        slug: 'fresh',
        status: 'exempt',
        tier: 'T2',
      },
    ],
  ]);
  const exemptProblems = validatePackageGraduation(
    {
      ...VALID_NEW_PACKAGE,
      graduation: { ...VALID_NEW_PACKAGE.graduation, tier: 'T2' },
    },
    { coverageRoster: exemptRoster },
  );
  assert.ok(exemptProblems.some((p) => p.includes('status "exempt"')));

  // 2. status: "scaffold" / tier: "T4" rejected
  const scaffoldRoster = new Map([
    [
      '@x/fresh',
      {
        issue: null,
        path: 'packages/fresh',
        slug: 'fresh',
        status: 'scaffold',
        tier: 'T4',
      },
    ],
  ]);
  const scaffoldProblems = validatePackageGraduation(
    {
      ...VALID_NEW_PACKAGE,
      graduation: { ...VALID_NEW_PACKAGE.graduation, tier: 'T3' },
    },
    { coverageRoster: scaffoldRoster },
  );
  assert.ok(scaffoldProblems.some((p) => p.includes('scaffold/T4')));

  // 3. lower tier (T3 vs declared T2) rejected
  const lowerTierRoster = new Map([
    [
      '@x/fresh',
      {
        issue: null,
        path: 'packages/fresh',
        slug: 'fresh',
        status: 'enforced',
        tier: 'T3',
      },
    ],
  ]);
  const mismatchProblems = validatePackageGraduation(
    {
      ...VALID_NEW_PACKAGE,
      graduation: { ...VALID_NEW_PACKAGE.graduation, tier: 'T2' },
    },
    { coverageRoster: lowerTierRoster },
  );
  assert.ok(
    mismatchProblems.some((p) =>
      p.includes('classifies "packages/fresh" as tier "T3"'),
    ),
  );

  // 4. status: "pending" rejected without matching pendingCoverageIssue, accepted when matching
  const pendingRoster = new Map([
    [
      '@x/fresh',
      {
        issue: 6539,
        path: 'packages/fresh',
        slug: 'fresh',
        status: 'pending',
        tier: 'T3',
      },
    ],
  ]);
  const pendingWithoutIssue = validatePackageGraduation(VALID_NEW_PACKAGE, {
    coverageRoster: pendingRoster,
  });
  assert.ok(
    pendingWithoutIssue.some((p) => p.includes('pendingCoverageIssue')),
  );
  const pendingWithMatchingIssue = validatePackageGraduation(
    {
      ...VALID_NEW_PACKAGE,
      graduation: {
        ...VALID_NEW_PACKAGE.graduation,
        pendingCoverageIssue: 6539,
      },
    },
    { coverageRoster: pendingRoster },
  );
  assert.deepEqual(pendingWithMatchingIssue, []);

  // 5. WAIVED and ALTERNATE require coverageWaiver and matching status
  const waivedRoster = new Map([
    [
      '@x/fresh',
      {
        issue: null,
        path: 'packages/fresh',
        slug: 'fresh',
        status: 'waived',
        tier: 'T1',
      },
    ],
  ]);
  const missingWaiverNote = validatePackageGraduation(
    {
      ...VALID_NEW_PACKAGE,
      graduation: { ...VALID_NEW_PACKAGE.graduation, tier: 'WAIVED' },
    },
    { coverageRoster: waivedRoster },
  );
  assert.ok(
    missingWaiverNote.some((p) =>
      p.includes(
        'requires a non-empty single-line "graduation.coverageWaiver"',
      ),
    ),
  );
  const validWaived = validatePackageGraduation(
    {
      ...VALID_NEW_PACKAGE,
      graduation: {
        ...VALID_NEW_PACKAGE.graduation,
        tier: 'WAIVED',
        coverageWaiver:
          'Shared TypeScript type declarations only; zero JS runtime.',
      },
    },
    { coverageRoster: waivedRoster },
  );
  assert.deepEqual(validWaived, []);

  const alternateRoster = new Map([
    [
      '@x/fresh',
      {
        issue: null,
        path: 'packages/fresh',
        slug: 'fresh',
        status: 'alternate',
        tier: null,
      },
    ],
  ]);
  const validAlternate = validatePackageGraduation(
    {
      ...VALID_NEW_PACKAGE,
      graduation: {
        ...VALID_NEW_PACKAGE.graduation,
        tier: 'ALTERNATE',
        coverageWaiver:
          'Native Swift/Kotlin package verified via platform test toolchain.',
      },
    },
    { coverageRoster: alternateRoster },
  );
  assert.deepEqual(validAlternate, []);

  const mismatchedAlternate = validatePackageGraduation(
    {
      ...VALID_NEW_PACKAGE,
      graduation: {
        ...VALID_NEW_PACKAGE.graduation,
        tier: 'ALTERNATE',
        coverageWaiver: 'Claimed alternate on an enforced JS package.',
      },
    },
    { coverageRoster: lowerTierRoster },
  );
  assert.ok(
    mismatchedAlternate.some((p) => p.includes('expected status "alternate"')),
  );

  // 6. End-to-end CLI check fails when scripts/coverage-policy.json omits the new package
  const missingFromPolicyCli = withNewPackage((e) => e, {
    coveragePolicy: [{ path: 'packages/core', tier: 'T1', status: 'enforced' }],
  });
  assert.equal(missingFromPolicyCli.code, 1);
  assert.match(
    missingFromPolicyCli.output,
    /missing from scripts\/coverage-policy\.json/,
  );
});

test('new non-grandfathered package with fewer than 2 distinct owners fails', () => {
  for (const badOwners of [
    [],
    ['@alice'],
    ['@alice', ' @alice '],
    ['@alice', ''],
  ]) {
    const r = withNewPackage((e) => ({
      ...e,
      graduation: { ...e.graduation, owners: badOwners },
    }));
    assert.equal(
      r.code,
      1,
      `expected failure for owners=${JSON.stringify(badOwners)}`,
    );
    assert.match(
      r.output,
      /"graduation\.owners" must contain at least 2 distinct/,
    );
  }
});

test('new non-grandfathered package with fewer than 2 qualifying consumers (including bundle-gate/planner) fails', () => {
  const nonQualifyingSets = [
    [],
    ['@acme/app-one'],
    ['@acme/app-one', ' @acme/app-one '],
    ['bundle-gate', 'planner'],
    [
      '@acme/app-one',
      'bundle-gate',
      '@happyvertical/smrt-bundle-gate',
      'planner',
      '@happyvertical/smrt-planner',
    ],
  ];
  for (const consumers of nonQualifyingSets) {
    const r = withNewPackage((e) => ({
      ...e,
      graduation: { ...e.graduation, consumers },
    }));
    assert.equal(
      r.code,
      1,
      `expected failure for consumers=${JSON.stringify(consumers)}`,
    );
    assert.match(
      r.output,
      /"graduation\.consumers" must name at least 2 distinct qualifying independent consumers/,
    );
  }
});

test('new non-grandfathered package with missing, blank, or multi-line summary fails', () => {
  const missing = withNewPackage(({ summary, ...rest }) => rest);
  assert.equal(missing.code, 1);
  assert.match(missing.output, /missing one-line "summary"/);

  const blank = withNewPackage((e) => ({ ...e, summary: '   ' }));
  assert.equal(blank.code, 1);
  assert.match(blank.output, /"summary" must be a non-empty single-line string/);

  const multiline = withNewPackage((e) => ({
    ...e,
    summary: 'Line one\nLine two',
  }));
  assert.equal(multiline.code, 1);
  assert.match(
    multiline.output,
    /"summary" must be a non-empty single-line string/,
  );
});

test('new non-grandfathered package with consumerExemption and valid tier, owners, and summary passes', () => {
  const withoutConsumers = withNewPackage((e) => {
    const { consumers, ...gradRest } = e.graduation;
    return {
      ...e,
      graduation: {
        ...gradRest,
        tier: 'T1',
        consumerExemption:
          'Approved L4 framework kernel boundary isolating build-time OXC compiler runtime.',
      },
    };
  });
  assert.equal(withoutConsumers.code, 0, withoutConsumers.output);

  const singleVendorAdapter = withNewPackage((e) => ({
    ...e,
    graduation: {
      ...e.graduation,
      tier: 'T2',
      consumers: ['@acme/mobile-shell'],
      consumerExemption:
        'Approved single-vendor platform adapter isolating a native peer dependency.',
    },
  }));
  assert.equal(singleVendorAdapter.code, 0, singleVendorAdapter.output);

  const emptyExemption = withNewPackage((e) => ({
    ...e,
    graduation: {
      ...e.graduation,
      consumers: ['@acme/mobile-shell'],
      consumerExemption: '   ',
    },
  }));
  assert.equal(emptyExemption.code, 1);
  assert.match(
    emptyExemption.output,
    /"graduation\.consumerExemption" must be a non-empty string/,
  );
});

test('system-table discovery finds _smrt_app_model_changes, _smrt_cookbook_host*, and package-exported table constants (including aliased imports) across packages', () =>
  withRoot(
    fixture({
      'packages/core/src/system/app-model-changes.ts':
        "export const APP_MODEL_CHANGES_TABLE = '_smrt_app_model_changes';\nexport const SQL = `CREATE TABLE IF NOT EXISTS ${APP_MODEL_CHANGES_TABLE} (application TEXT NOT NULL)`;\n",
      'packages/core/src/system/compatibility.ts':
        "export async function rebuild(db) {\n  await db.query('CREATE TABLE _smrt_ai_runs_new (id TEXT PRIMARY KEY)');\n  await db.query('ALTER TABLE _smrt_ai_runs_new RENAME TO _smrt_ai_runs');\n}\n",
      'packages/template-sveltekit/package.json': JSON.stringify({
        name: '@x/template-sveltekit',
        exports: { '.': './dist/index.js' },
      }),
      'packages/template-sveltekit/host/state.ts':
        "const TABLE = '_smrt_cookbook_host';\nconst AUDIT = '_smrt_cookbook_host_audit';\nexport async function init(db) {\n  await db.query(`CREATE TABLE IF NOT EXISTS ${TABLE} (tenant_id TEXT NOT NULL)`);\n  await db.query(`CREATE TABLE IF NOT EXISTS ${AUDIT} (id INTEGER PRIMARY KEY)`);\n}\n",
      'packages/template-sveltekit/host/onboarding.ts':
        "const TABLE = '_smrt_cookbook_onboarding';\nexport async function init(db) {\n  await db.query(`CREATE TABLE IF NOT EXISTS ${TABLE} (tenant_id TEXT NOT NULL)`);\n}\n",
      'packages/app-runtime/package.json': JSON.stringify({
        name: '@x/app-runtime',
        exports: { '.': './dist/index.js' },
      }),
      'packages/app-runtime/src/custody.ts':
        "export const BOOTSTRAP_TABLE = '_smrt_local_owner_bootstrap';\nexport const ALIASED_EXPORT = '_smrt_local_mcp_tokens';\n",
      'packages/app-runtime/src/index.ts':
        "import { BOOTSTRAP_TABLE, ALIASED_EXPORT as TOKENS_DDL_TABLE } from './custody.js';\nexport const DDL = `CREATE TABLE IF NOT EXISTS ${BOOTSTRAP_TABLE} (slot INTEGER PRIMARY KEY)`;\nexport const TOKENS_DDL = `CREATE TABLE IF NOT EXISTS ${TOKENS_DDL_TABLE} (token TEXT PRIMARY KEY)`;\n",
    }),
    (root) => {
      assert.equal(run(GENERATE, root).code, 0);
      const discoveredTables = readEntries(root)
        .filter((e) => e.kind === 'system-table')
        .map((e) => e.name);
      assert.deepEqual(discoveredTables, [
        '_smrt_ai_runs',
        '_smrt_ai_usage',
        '_smrt_app_model_changes',
        '_smrt_cookbook_host',
        '_smrt_cookbook_host_audit',
        '_smrt_cookbook_onboarding',
        '_smrt_local_mcp_tokens',
        '_smrt_local_owner_bootstrap',
      ]);
      assert.equal(run(CHECK, root).code, 0);
    },
  ));

test('non-grandfathered non-package entries require a non-empty single-line summary', () => {
  const missing = withNewTable(({ summary, ...rest }) => rest);
  assert.equal(missing.code, 1);
  assert.match(missing.output, /_smrt_ai_run_events: missing one-line "summary"/);

  const blank = withNewTable((e) => ({ ...e, summary: '   ' }));
  assert.equal(blank.code, 1);
  assert.match(blank.output, /"summary" must be a non-empty single-line string/);

  const multiline = withNewTable((e) => ({ ...e, summary: 'Line 1\nLine 2' }));
  assert.equal(multiline.code, 1);
  assert.match(multiline.output, /"summary" must be a non-empty single-line string/);
});

test('grandfathered entries reject blank or multi-line summary values', () =>
  withRoot(recorded(), (root) => {
    const entries = readEntries(root);
    entries[0] = { ...entries[0], summary: 'Bad\nsummary' };
    writeEntries(root, entries);
    const r = run(CHECK, root);
    assert.equal(r.code, 1);
    assert.match(r.output, /"summary" must be a non-empty single-line string/);
  }));

test('repository surface-ledger.json carries a non-empty single-line summary on every entry', () => {
  const entries = readEntries(ROOT);
  assert.ok(entries.length > 1000);
  const lacking = entries.filter((e) => {
    const s = e.summary ?? e.graduation?.summary;
    return typeof s !== 'string' || s.trim() === '' || /[\r\n]/.test(s);
  });
  assert.deepEqual(
    lacking.map((e) => `${e.kind} ${e.name}`),
    [],
  );
});

test('package admission needs a distinct framework rationale even with a consumer exemption', () => {
  for (const frameworkReason of [undefined, ' ', 5, 'one\ntwo', '<fill in>', VALID_NEW_PACKAGE.reason]) {
    const result = withNewPackage((entry) => {
      entry.graduation.frameworkReason = frameworkReason;
      entry.graduation.consumers = [];
      entry.graduation.consumerExemption = 'Approved single-vendor platform adapter.';
      return entry;
    });
    assert.equal(result.code, 1);
    assert.match(result.output, /graduation.frameworkReason/);
  }
});

test('ADR 0007 rejects product and builder coupling, domain-aware shells and live cookbook starters', () =>
  withRoot(recorded({
    'packages/core/package.json': JSON.stringify({ name: '@happyvertical/smrt-core' }),
    'packages/inventory/package.json': JSON.stringify({ name: '@happyvertical/smrt-inventory' }),
    'packages/smrt-desktop/package.json': JSON.stringify({ name: '@happyvertical/smrt-desktop' }),
    'packages/smrt-web/package.json': JSON.stringify({ name: '@happyvertical/smrt-web' }),
    'packages/template-example/package.json': JSON.stringify({ name: '@happyvertical/smrt-template-example' }),
    'packages/core/src/vendor.ts': "export { foo } from '@happyvertical/ergot-sdk/client';",
    'packages/cli/src/editor.ts': "import '../../core/src/app-models.ts';",
    'packages/core/src/loader.mjs': "import('@happyvertical/smrt-app-shell/engine');",
    'packages/smrt-desktop/src/stock.ts': "import { stock } from '../../inventory/src/index.js';",
    'packages/smrt-web/src/Page.svelte': "<script>import '@happyvertical/smrt-sales';</script>",
    'packages/template-example/template/src/app.ts': "require('virtual:smrt-cookbook-app');",
    'packages/template-example/host/server.ts': "readFile('smrt.cookbook.json'); readFile('./smrt.cookbook.json');",
    'packages/template-example/template/package.json': JSON.stringify({
      dependencies: { adapter: 'npm:@happyvertical/tricia-sdk@1' },
      optionalDependencies: { '@ergot/client': '1' },
      peerDependencies: { '@happyvertical/smrt-cookbook': '1' },
    }),
  }), (root) => {
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    for (const name of [
      '@happyvertical/ergot-sdk/client', '@happyvertical/smrt-app-shell/engine',
      '@happyvertical/smrt-inventory', '@happyvertical/smrt-sales', '@happyvertical/smrt-core/app-models',
      'virtual:smrt-cookbook-app', 'smrt.cookbook.json', './smrt.cookbook.json',
      '@happyvertical/tricia-sdk', '@ergot/client', '@happyvertical/smrt-cookbook',
    ]) {
      assert.ok(result.output.includes('→ ' + name), result.output);
    }
  }));

test('ADR 0007 forbids adding back the retired App Shell package', () =>
  withRoot(recorded({
    'packages/app-shell/package.json': JSON.stringify({ name: '@happyvertical/smrt-app-shell' }),
  }), (root) => {
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    assert.match(result.output, /app-shell\/package\.json → @happyvertical\/smrt-app-shell/);
  }));

test('ADR 0007 rejects republishing Core runtime Cookbook tools or the editor', () =>
  withRoot(recorded({
    'packages/core/package.json': JSON.stringify({
      name: '@happyvertical/smrt-core',
      exports: {
        './app-models': './dist/app-models.js',
        './cookbook/tools': './dist/tools.js',
        './cookbook/engine': './dist/engine.js',
      },
    }),
  }), (root) => {
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    assert.match(result.output, /core\/package\.json → @happyvertical\/smrt-core\/app-models/);
    assert.match(result.output, /core\/package\.json → @happyvertical\/smrt-core\/cookbook\/tools/);
    assert.doesNotMatch(result.output, /→ @happyvertical\/smrt-core\/cookbook\/engine/);
  }));

test('ADR 0007 allows platform primitives, design tools, domain collaboration, tests and documentation', () =>
  withRoot(recorded({
    'packages/smrt-desktop/package.json': JSON.stringify({ name: '@happyvertical/smrt-desktop' }),
    'packages/template-example/package.json': JSON.stringify({ name: '@happyvertical/smrt-template-example' }),
    'packages/smrt-desktop/src/bridge.ts': "import '@happyvertical/smrt-core'; // '@happyvertical/smrt-sales'",
    'packages/cli/src/plan.ts': "import '@happyvertical/smrt-core/cookbook';",
    'packages/commerce/src/positions.ts': "import '@happyvertical/smrt-inventory';",
    'packages/core/src/load.test.ts': "import '@happyvertical/ergot-sdk';",
    'packages/template-example/template/src/start.ts': "/* 'smrt.cookbook.json' */ import '@happyvertical/smrt-svelte';",
  }), (root) => {
    const result = run(CHECK, root);
    assert.equal(result.code, 0, result.output);
  }));

test('ADR 0007 legacy counts cannot cover extra references, other files or other subpaths and must shrink', () => {
  const path = 'packages/core/src/legacy.ts';
  const legacy = "import '@happyvertical/smrt-app-shell/engine';";
  withRoot(recorded({
    [path]: legacy,
    'scripts/framework-boundaries.json': JSON.stringify({
      'core/src/legacy.ts → @happyvertical/smrt-app-shell/engine': 1,
    }),
  }), (root) => {
    assert.equal(run(CHECK, root).code, 0);
    writeFileSync(join(root, path), legacy.repeat(2));
    assert.match(run(CHECK, root).output, /2 references, allowed 1/);
    writeFileSync(join(root, path), legacy.replace('engine', 'embed'));
    writeFileSync(join(root, 'packages/core/src/new.ts'), legacy);
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    assert.match(result.output, /new.ts → .*app-shell\/engine/);
    assert.match(result.output, /legacy.ts → .*app-shell\/embed/);
    assert.match(result.output, /dropped to 0/);
  });
});

test('ADR 0007 rejects publication of the former editor and growth of the frozen list', () =>
  withRoot(recorded({
    'packages/core/package.json': JSON.stringify({ name: '@happyvertical/smrt-app-models' }),
    'scripts/framework-boundaries.json': JSON.stringify({ 'other.ts → @ergot/sdk': 1000 }),
  }), (root) => {
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    assert.match(result.output, /core\/package.json → @happyvertical\/smrt-app-models/);
    assert.match(result.output, /frozen ADR 0007 exception count/);
  }));

test('the six peer targets can share primitives but cannot import domain policy', () => {
  const targets = ['web', 'android', 'ios', 'windows', 'macos', 'linux'];
  const files = {};
  for (const target of targets) {
    const dir = 'packages/smrt-' + target;
    files[dir + '/package.json'] = JSON.stringify({ name: '@happyvertical/smrt-' + target });
    files[dir + '/src/main.ts'] = "import '@happyvertical/smrt-core';";
  }
  withRoot(recorded(files), (root) => {
    const clean = run(CHECK, root);
    assert.equal(clean.code, 0, clean.output);
    for (const target of targets) {
      writeFileSync(join(root, 'packages/smrt-' + target, 'src/main.ts'), "import '@happyvertical/smrt-inventory';");
    }
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    for (const target of targets) {
      assert.ok(result.output.includes('smrt-' + target + '/src/main.ts → @happyvertical/smrt-inventory'), result.output);
    }
  });
});

test('the platform gate rejects parallel hosts, retired packages and new dependencies on them', () =>
  withRoot(recorded({
    'packages/alternate/package.json': JSON.stringify({ name: '@happyvertical/smrt-mobile-host' }),
    'packages/old/package.json': JSON.stringify({ name: '@happyvertical/smrt-android-host' }),
    'packages/other/package.json': JSON.stringify({ name: '@happyvertical/smrt-tauri-wrapper' }),
    'packages/smrt-ios/package.json': JSON.stringify({ name: '@happyvertical/smrt-ios' }),
    'packages/smrt-ios/host/package.json': JSON.stringify({ name: '@happyvertical/smrt-ios-host' }),
    'packages/smrt-ios/src/camera.ts': "import '@capacitor/camera';",
    'packages/smrt-android/src/home.ts': "import '@happyvertical/smrt-capacitor-app/local';",
    'packages/prompts/src/wrapper.ts': "import '@happyvertical/smrt-desktop/bundler';",
  }), (root) => {
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    for (const item of ['platform:smrt-mobile-host', 'platform:smrt-android-host',
      'platform:smrt-tauri-wrapper', 'platform:smrt-ios-host', '@capacitor/camera',
      '@happyvertical/smrt-capacitor-app/local', '@happyvertical/smrt-desktop/bundler']) {
      assert.ok(result.output.includes('→ ' + item), result.output);
    }
  }));

test('retired Capacitor packages cannot return under new directories or dependency aliases', () =>
  withRoot(recorded({
    'packages/bundled/package.json': JSON.stringify({ name: '@happyvertical/smrt-capacitor-app' }),
    'packages/hosted/package.json': JSON.stringify({ name: '@happyvertical/smrt-capacitor-session' }),
    'packages/consumer/package.json': JSON.stringify({
      name: '@happyvertical/smrt-consumer',
      dependencies: { shell: 'npm:@happyvertical/smrt-capacitor-app@1' },
      optionalDependencies: { session: 'workspace:@happyvertical/smrt-capacitor-session@*' },
    }),
  }), (root) => {
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    for (const name of ['smrt-capacitor-app', 'smrt-capacitor-session']) {
      assert.ok(result.output.includes('→ platform:' + name), result.output);
      assert.ok(result.output.includes('consumer/package.json → @happyvertical/' + name), result.output);
    }
  }));

test('shell presets cannot become competing hosts, while offline helpers stay independent', () =>
  withRoot(recorded({
    'packages/offline/package.json': JSON.stringify({ name: '@happyvertical/smrt-offline-outbox' }),
  }), (root) => {
    const clean = run(CHECK, root);
    assert.equal(clean.code, 0, clean.output);
    const names = ['hosted-shell', 'offline-capable-host', 'standalone-sub-shell', 'paired-subshell', 'local-and-cloud-shell'];
    for (const name of names) {
      const dir = join(root, 'packages', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@happyvertical/smrt-' + name }));
    }
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    for (const name of names) assert.ok(result.output.includes('→ platform:smrt-' + name), result.output);
  }));

test('only matching platform peers can consume shared mobile and desktop implementation', () => {
  const files = {};
  for (const [library, peers] of [
    ['mobile', ['android', 'ios']],
    ['desktop', ['windows', 'macos', 'linux']],
  ]) {
    const name = '@happyvertical/smrt-' + library;
    files['packages/smrt-' + library + '/package.json'] = JSON.stringify({ name });
    files['packages/smrt-' + library + '/src/index.ts'] = "import '" + name + "/client';";
    for (const peer of peers) {
      files['packages/smrt-' + peer + '/package.json'] = JSON.stringify({
        name: '@happyvertical/smrt-' + peer, dependencies: { [name]: 'workspace:*' },
      });
      files['packages/smrt-' + peer + '/src/index.ts'] = "import '" + name + "/client';";
    }
  }
  withRoot(recorded(files), (root) => {
    const clean = run(CHECK, root);
    assert.equal(clean.code, 0, clean.output);
    const violations = {
      'smrt-android': '@happyvertical/smrt-desktop',
      'smrt-linux': '@happyvertical/smrt-mobile/client',
      'smrt-desktop': '@happyvertical/smrt-mobile',
      'smrt-mobile': '@capacitor/camera',
      'smrt-web': '@happyvertical/smrt-mobile',
      'app-shell': '@happyvertical/smrt-desktop',
    };
    for (const [owner, dependency] of Object.entries(violations)) {
      const file = join(root, 'packages', owner, 'src/index.ts');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "import '" + dependency + "';");
    }
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    for (const [owner, dependency] of Object.entries(violations)) {
      assert.ok(result.output.includes(owner + '/src/index.ts → ' + dependency), result.output);
    }
  });
});

test('platform ownership and relative imports use manifest names, including nested packages', () => {
  withRoot(recorded({
    'packages/windows/package.json': JSON.stringify({
      name: '@happyvertical/smrt-windows',
      dependencies: { '@happyvertical/smrt-desktop': 'workspace:*' },
    }),
    'packages/windows/src/package.json': JSON.stringify({ type: 'module' }),
    'packages/windows/src/main.ts': "import '@happyvertical/smrt-desktop/client';",
    'packages/windows/widget/package.json': JSON.stringify({ name: '@smrt-app/widget' }),
    'packages/journals/package.json': JSON.stringify({ name: '@happyvertical/smrt-ledgers' }),
    'packages/journals/src/package.json': JSON.stringify({ type: 'module' }),
    'packages/journals/src/index.ts': 'export const journal = {};',
    'packages/ui/bridge/package.json': JSON.stringify({ name: '@happyvertical/smrt-web' }),
    'packages/ui/bridge/src/links.ts': "import '../../../journals/src/index.ts';",
    'packages/windows/widget/main.ts': "import '@happyvertical/smrt-ledgers';",
  }), (root) => {
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    assert.doesNotMatch(result.output, /smrt-desktop/);
    assert.match(result.output, /ui\/bridge\/src\/links.ts → @happyvertical\/smrt-ledgers\/index/);
    assert.match(result.output, /windows\/widget\/main.ts → @happyvertical\/smrt-ledgers/);
  });
});

test('package aliases are checked against their npm or workspace target', () => {
  withRoot(recorded({
    'packages/desktop-implementation/package.json': JSON.stringify({ name: '@happyvertical/smrt-desktop' }),
    'packages/windows/package.json': JSON.stringify({
      name: '@happyvertical/smrt-windows',
      dependencies: { impl: 'workspace:@happyvertical/smrt-desktop@*' },
    }),
    'packages/web/package.json': JSON.stringify({
      name: '@happyvertical/smrt-web',
      dependencies: { impl: 'workspace:@happyvertical/smrt-desktop@*' },
      optionalDependencies: { localImpl: 'workspace:../desktop-implementation' },
      devDependencies: {
        journal: 'npm:@happyvertical/smrt-ledgers@^1.0.0',
        unpinnedJournal: 'npm:@happyvertical/smrt-ledgers',
      },
    }),
    'packages/web/host/package.json': JSON.stringify({
      name: '@smrt-app/private-workspace',
      peerDependencies: { impl: 'workspace:../../desktop-implementation/' },
    }),
    'packages/web/src/main.ts': "import 'impl';",
  }), (root) => {
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    assert.doesNotMatch(result.output, /windows\/package.json/);
    assert.match(result.output, /web\/package.json → @happyvertical\/smrt-desktop \(2 references/);
    assert.match(result.output, /web\/package.json → @happyvertical\/smrt-ledgers \(2 references/);
    assert.match(result.output, /web\/host\/package.json → @happyvertical\/smrt-desktop/);
  });
});

test('ordinary Vite use passes but explicit cookbook opt-in is counted', () => {
  const template = 'packages/starter/template/vite.config.ts';
  const shell = 'packages/web/vite.config.ts';
  const viteImport = "import { smrt as smrtVite } from '@happyvertical/smrt-core/vite';\n";
  withRoot(recorded({
    'packages/starter/package.json': JSON.stringify({ name: '@happyvertical/smrt-template-example' }),
    'packages/starter/template/package.json': JSON.stringify({ name: '@smrt-app/starter' }),
    'packages/web/package.json': JSON.stringify({ name: '@happyvertical/smrt-web' }),
    [template]: viteImport + `smrtVite({ expose: [], cookbookExposure: false });
      // smrtVite({ cookbookExposure: true });
      const help = 'smrtVite({ cookbookExposure: true });';`,
    [shell]: viteImport + 'smrtVite();',
  }), (root) => {
    const clean = run(CHECK, root);
    assert.equal(clean.code, 0, clean.output);
    writeFileSync(join(root, template), viteImport + `smrtVite({ /* legacy */ 'cookbookExposure': true as const });`);
    writeFileSync(join(root, shell), viteImport + 'smrtVite({ cookbookExposure: true });');
    const result = run(CHECK, root);
    assert.equal(result.code, 1);
    assert.match(result.output, /starter\/template\/vite.config.ts → cookbookExposure:true/);
    assert.match(result.output, /web\/vite.config.ts → cookbookExposure:true/);
  });
});
