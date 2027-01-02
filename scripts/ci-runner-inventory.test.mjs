import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument, visit } from 'yaml';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowsDir = path.join(repoRoot, '.github', 'workflows');
const workflowFiles = readdirSync(workflowsDir).filter((file) => file.match(/\.ya?ml$/));

/**
 * Every job's `runs-on` of one workflow, read from the parsed document (never
 * from lines: a job header such as `evil: # c`, a flow-style job or an odd
 * indent is not something a line reader places, and its `runs-on` would be
 * credited to the job before it). A job with no `runs-on` and no `uses` (a
 * reusable workflow call) is reported with `value: undefined`, so it cannot
 * pass unnoticed. `text` defaults to the file on disk.
 */
function runnerDeclarations(file, text = readFileSync(path.join(workflowsDir, file), 'utf8')) {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, uniqueKeys: true, merge: false });
  const problems = [...doc.errors, ...doc.warnings].map(
    (error) => `${file}: not plain YAML: ${error.message.split('\n')[0]}`,
  );
  const jobs = doc.get('jobs', true);
  const declarations = [];
  if (!isMap(jobs)) {
    return { declarations, problems: [...problems, `${file}: no jobs mapping`] };
  }
  for (const pair of jobs.items) {
    const job = String(pair.key?.value);
    const line = pair.key?.range ? lineCounter.linePos(pair.key.range[0]).line : 0;
    if (!isMap(pair.value)) {
      problems.push(`${file}:${line}:${job}: the job is not a mapping`);
      continue;
    }
    const runsOn = pair.value.items.find((item) => item.key?.value === 'runs-on');
    if (!runsOn) {
      if (!pair.value.has('uses')) {
        problems.push(`${file}:${line}:${job}: the job has no runs-on and no uses`);
      }
      continue;
    }
    const node = runsOn.value;
    const value = isScalar(node) ? String(node.value) : JSON.stringify(node?.toJSON?.() ?? null);
    declarations.push({
      file,
      job,
      line: runsOn.key?.range ? lineCounter.linePos(runsOn.key.range[0]).line : line,
      value,
    });
  }
  return { declarations, problems };
}

const DESKTOP_MATRIX_RUNS_ON = '${{ matrix.runner }}';
const DESKTOP_EXPECTED_RUNS_ON = Object.freeze({
  'native-capacity': 'ubuntu-latest',
  'verify-build': 'ubuntu-latest',
  'release-preflight': 'ubuntu-latest',
  'release-bundle': 'ubuntu-latest',
  'release-build': 'ubuntu-latest',
  release: 'ubuntu-latest',
  'release-publish': 'ubuntu-latest',
});

// Every other job must use literal Ubuntu. The matrix sources for these
// jobs are checked separately, including the reusable workflow's planner.
const MATRIX_RUNNERS = new Set([
  'desktop-consumer-build.yml:build',
  'desktop-consumer-build.yml:sign',
  'desktop-consumer-build.yml:repack-windows',
]);

/** Job ids and runs-on of desktop-release.yml against the expected table. */
function desktopJobViolations(text) {
  const violations = [];
  const { doc, problems } = parseDesktopWorkflow(text);
  violations.push(...problems);
  const jobs = doc.toJS({ maxAliasCount: -1 })?.jobs;
  if (jobs === null || typeof jobs !== 'object' || Array.isArray(jobs)) {
    return [...violations, 'desktop-release.yml has no jobs mapping'];
  }
  const expected = Object.keys(DESKTOP_EXPECTED_RUNS_ON);
  for (const id of Object.keys(jobs)) {
    if (!expected.includes(id)) violations.push(`desktop-release.yml: unexpected job ${id}`);
  }
  for (const id of expected) {
    if (!(id in jobs)) {
      violations.push(`desktop-release.yml: job ${id} is missing`);
    } else if (jobs[id]?.['runs-on'] !== DESKTOP_EXPECTED_RUNS_ON[id]) {
      violations.push(
        `desktop-release.yml: job ${id} runs-on is ${JSON.stringify(jobs[id]?.['runs-on'])}, expected ${DESKTOP_EXPECTED_RUNS_ON[id]}`,
      );
    }
  }
  return violations;
}

function jobBlock(lines, job) {
  const start = lines.findIndex((line) => line.match(new RegExp(`^  ${job}:\\s*$`)));
  assert.notEqual(start, -1, `${job} must declare a job block`);

  const end = lines.findIndex(
    (line, index) => index > start && /^  [A-Za-z][\w-]*:\s*$/.test(line),
  );
  return lines.slice(start, end === -1 ? lines.length : end);
}

/**
 * Violations of the runner rules over every workflow. `overrides` supplies
 * replacement text for the negative tests.
 */
function inventoryViolations(overrides = {}) {
  const results = workflowFiles.map((file) => runnerDeclarations(file, overrides[file]));
  const declarations = results.flatMap((result) => result.declarations);
  const violations = results.flatMap((result) => result.problems);
  for (const { file, job, line, value } of declarations) {
    const expected = MATRIX_RUNNERS.has(`${file}:${job}`) ? DESKTOP_MATRIX_RUNS_ON : 'ubuntu-latest';
    if (value !== expected) violations.push(`${file}:${line}:${job}: expected ${expected}, got ${value}`);
  }
  violations.push(...desktopJobViolations(overrides['desktop-release.yml'] ?? desktopWorkflow()));
  return { violations, declarations };
}

test('workflow runner inventory permits only Ubuntu or a checked desktop matrix', () => {
  const { violations, declarations } = inventoryViolations();
  assert.ok(declarations.length > 0, 'workflow inventory must find runner declarations');
  assert.deepEqual(violations, []);
});

const DESKTOP_MATRIX_JOBS = Object.freeze({
  // Keys allowed in each matrix entry. Runners are fixed at job level.
  'verify-build': ['label', 'binary'],
  'release-build': ['target', 'bundles', 'artifact_path'],
  release: ['target', 'installer_dir'],
});

/**
 * The workflow as the `yaml` package reads it. Anchors, aliases, merge keys
 * and tags are reported (GitHub Actions accepts all four, and each can put a
 * runner label somewhere this test does not look), as is anything that is not
 * one YAML document.
 */
function parseDesktopWorkflow(text) {
  const problems = [];
  const doc = parseDocument(text, { uniqueKeys: true, merge: false });
  for (const error of [...doc.errors, ...doc.warnings]) {
    problems.push(`desktop-release.yml is not plain YAML: ${error.message.split('\n')[0]}`);
  }
  visit(doc, {
    Node(_key, node) {
      if (isAlias(node)) problems.push('desktop-release.yml uses a YAML alias');
      else if (node.anchor) problems.push('desktop-release.yml uses a YAML anchor');
      if (node.tag) problems.push(`desktop-release.yml uses a YAML tag (${node.tag})`);
    },
    Pair(_key, pair) {
      if (pair.key?.value === '<<') problems.push('desktop-release.yml uses a YAML merge key');
    },
  });
  return { doc, problems };
}

/**
 * Every matrix entry of one desktop-release.yml job. The matrix must be
 * exactly `include:` (no axis, no `exclude`) of block-style mappings that have
 * only the expected keys, and each value must be a plain scalar. Anything
 * else is reported as a problem rather than guessed at.
 */
function desktopMatrixRunners(text, job) {
  const { doc, problems } = parseDesktopWorkflow(text);
  const entries = [];
  const allowed = DESKTOP_MATRIX_JOBS[job];
  const matrix = doc.getIn(['jobs', job, 'strategy', 'matrix'], true);
  if (!isMap(matrix) || matrix.flow) {
    return { entries, problems: [...problems, `${job}: the matrix must be a block mapping`] };
  }
  const strategy = doc.getIn(['jobs', job, 'strategy']);
  if (Object.keys(strategy.toJSON()).sort().join() !== 'fail-fast,matrix') {
    problems.push(`${job}: strategy may only have fail-fast and matrix`);
  }
  if (matrix.items.map((pair) => pair.key?.value).join() !== 'include') {
    problems.push(`${job}: the matrix must be exactly an include list (no axis, exclude or other key)`);
  }
  const include = matrix.get('include', true);
  if (!isSeq(include) || include.flow) {
    return { entries, problems: [...problems, `${job}: include must be a block list`] };
  }
  for (const item of include.items) {
    if (!isMap(item) || item.flow) {
      problems.push(`${job}: a matrix entry is not a block mapping`);
      continue;
    }
    const entry = {};
    for (const pair of item.items) {
      const key = pair.key?.value;
      if (typeof key !== 'string' || !allowed.includes(key)) {
        problems.push(`${job}: a matrix entry has the unexpected key ${String(key)}`);
        continue;
      }
      if (!isScalar(pair.value) || pair.value.type !== 'PLAIN') {
        problems.push(`${job}: ${key} of a matrix entry is not a plain scalar`);
        continue;
      }
      entry[key] = String(pair.value.value);
    }
    entries.push(entry);
  }
  if (entries.length === 0) problems.push(`${job}: the matrix has no entries`);
  return { entries, problems };
}

/** Violations of the runner rules for the three desktop-release matrix jobs. */
function desktopRunnerViolations(text) {
  const violations = [];
  for (const job of Object.keys(DESKTOP_MATRIX_JOBS)) {
    const result = desktopMatrixRunners(text, job);
    violations.push(...result.problems);
  }
  return violations;
}

const desktopWorkflow = () =>
  readFileSync(path.join(workflowsDir, 'desktop-release.yml'), 'utf8');

test('desktop launch keeps Linux smoke tests and the Windows ARM64 Linux cross-build', () => {
  const workflow = readWorkflow('desktop-launch');
  const { bundle, launch, 'installer-windows-arm64': installer } = workflow.jobs;
  assert.equal(bundle['runs-on'], 'ubuntu-latest');
  assert.equal(installer['runs-on'], 'ubuntu-latest');
  assert.ok(bundle.strategy.matrix.include.some(({ target }) => target === 'aarch64-pc-windows-gnullvm'));
  assert.deepEqual(launch.strategy.matrix.include, ['cookbook', 'generic'].map((app) => ({
    app,
    label: 'linux',
    target: 'x86_64-unknown-linux-gnu',
    binary: 'smrt-desktop-wrapper',
  })));
  assert.equal(launch['runs-on'], 'ubuntu-latest');
  assert.equal(launch.if, '${{ !cancelled() }}');
});

test('manual native validation fails on Ubuntu independently of Linux checks', () => {
  for (const [workflowName, job] of Object.entries({
    'app-runtime-windows': 'custody',
    'desktop-launch': 'launch-windows-arm64',
    'desktop-release': 'release-preflight',
    mobile: 'xcode-ios',
  })) {
    const { jobs } = readWorkflow(workflowName);
    const gate = jobs['native-capacity'];
    assert.equal(gate['runs-on'], 'ubuntu-latest', workflowName);
    assert.equal(gate.if, "github.event_name == 'workflow_dispatch'", workflowName);
    assert.equal(gate.environment, undefined, workflowName);
    assert.equal(gate['continue-on-error'], undefined, workflowName);
    assert.equal(gate.steps.length, 1, workflowName);
    assert.doesNotMatch(gate.steps[0].run, /\$\{\{/);
    const { status, stdout } = spawnSync('bash', ['-e', '-c', gate.steps[0].run], { encoding: 'utf8' });
    assert.equal(status, 1, workflowName);
    assert.match(stdout, /::error::Nomad native runner capacity unavailable/);
    assert.equal(gate.steps[0]['continue-on-error'], undefined, workflowName);
    assert.ok([jobs[job].needs].flat().includes('native-capacity'), workflowName);
    assert.doesNotMatch(jobs[job].if ?? '', /always\(|failure\(/);
  }
  assert.equal(readWorkflow('mobile').jobs['gradle-android-app'].needs, undefined);
  assert.equal(readWorkflow('desktop-release').jobs['verify-build'].needs, undefined);
});

test('the full SMRT release requires native capacity before protected preflight', () => {
  const text = desktopWorkflow();
  assert.deepEqual(desktopRunnerViolations(text), []);
  const { jobs } = readWorkflow('desktop-release');
  const targets = [
    'aarch64-apple-darwin', 'x86_64-apple-darwin',
    'x86_64-pc-windows-gnu', 'x86_64-unknown-linux-gnu',
  ];
  for (const id of ['release-bundle', 'release-build', 'release']) {
    const matrix = jobs[id].strategy.matrix;
    assert.deepEqual(matrix.target ?? matrix.include.map(({ target }) => target), targets, id);
    assert.ok([jobs[id].needs].flat().includes('release-preflight'), id);
    assert.equal(jobs[id].if, undefined, id);
  }
  assert.equal(jobs['release-publish'].needs, 'release');
  assert.equal(jobs['release-publish'].if, undefined);
});

test('desktop-release refuses unsafe runner matrix YAML and selector changes', () => {
  const text = desktopWorkflow();
  const native = '- target: aarch64-apple-darwin\n            bundles: app';
  const mutations = [
    [native, native.replace('bundles: app', 'bundles: "app"')],
    [native, native.replace('bundles: app', 'bundles: !!str app')],
    [native, native.replace('bundles: app', 'bundles: &kind app')],
    [native, native.replace('bundles: app', 'bundles: [app]')],
    [native, native.replace('bundles: app', 'bundles: |\n              app')],
    [native, native.replace('bundles:', 'runner: macos-15\n            bundles:')],
    [native, native.replace('bundles:', 'runner: ${{ vars.DESKTOP_MACOS_SIGNING_RUNNER }}\n            bundles:')],
    ['        include:', '        runner: [macos-15]\n        include:'],
    ['        include:', '        exclude: []\n        include:'],
  ];
  for (const [from, to] of mutations) {
    assert.ok(text.includes(from), from);
    assert.ok(desktopRunnerViolations(text.replace(from, to)).length > 0, to);
  }
});

test('the desktop loader diagnostic runs only after a Windows updater unit-test failure', () => {
  const { doc } = parseDesktopWorkflow(desktopWorkflow());
  const { steps } = doc.toJS().jobs['verify-build'];
  const testIndex = steps.findIndex((step) => step.id === 'updater-unit-tests');
  assert.ok(testIndex >= 0);
  const unitTests = steps[testIndex];
  assert.equal(unitTests.if, "runner.os != 'macOS'");
  assert.equal(unitTests.run, 'cargo test --locked --lib');
  assert.equal(unitTests['continue-on-error'], undefined);

  const summary = steps[testIndex - 1];
  assert.equal(summary.if, "runner.os == 'Windows'");
  assert.equal(summary.shell, 'pwsh');
  assert.match(summary.run, /\$env:GITHUB_STEP_SUMMARY/);
  assert.doesNotMatch(summary.run, /dumpbin|DLL|dependents/);
  const diagnostic = steps[testIndex + 1];
  assert.doesNotMatch(diagnostic.run, /GITHUB_STEP_SUMMARY/);
  assert.equal(diagnostic.if, "failure() && runner.os == 'Windows' && steps.updater-unit-tests.conclusion == 'failure'");
  assert.equal(diagnostic.shell, 'pwsh');
  assert.equal(diagnostic['working-directory'], unitTests['working-directory']);
});

test('desktop verification runs only Linux while keeping the Windows comparison steps', () => {
  const verify = readWorkflow('desktop-release').jobs['verify-build'];
  assert.deepEqual(verify.strategy.matrix.include, [
    { label: 'linux-x64', binary: 'smrt-desktop-wrapper' },
  ]);
  assert.equal(verify['continue-on-error'], undefined);
  const build = verify.steps.find(({ name }) => name === 'Build the wrapper without a product (unsigned)');
  const upload = verify.steps.find(({ name }) => name === 'Upload the unsigned wrapper binary (verification only)');
  assert.equal(build.if, "matrix.label != 'windows-x64-server-2022'");
  assert.equal(upload.if, "github.event_name != 'pull_request' && matrix.label != 'windows-x64-server-2022'");
});

test('a job header a line reader cannot place cannot hide a runs-on', () => {
  const text = desktopWorkflow();
  const BEFORE = '  release-publish:\n';
  assert.equal(text.split(BEFORE).length, 2);
  const withJob = (job) => text.replace(BEFORE, `${job}\n${BEFORE}`);
  const generic = (mutated) =>
    inventoryViolations({ 'desktop-release.yml': mutated }).violations;
  const evilJobs = [
    // a trailing comment after the header: the old reader skipped the header
    // and credited the runs-on below to the job before it
    '  evil: # c\n    runs-on: ${{ matrix.runner }}\n    strategy:\n      matrix:\n        runner: [self-hosted]\n    steps:\n      - run: echo hi\n',
    '  evil: # c\n    runs-on: windows-latest\n    steps:\n      - run: echo hi\n',
    '  evil: # c\n    runs-on: [self-hosted]\n    steps:\n      - run: echo hi\n',
    '  "evil":\n    runs-on: self-hosted\n    steps:\n      - run: echo hi\n',
    '  evil :\n    runs-on: self-hosted\n    steps:\n      - run: echo hi\n',
    '  evil: {runs-on: self-hosted, steps: [{run: echo hi}]}\n',
    '  evil:\n    name: x\n    runs-on:\n      group: mine\n    steps:\n      - run: echo hi\n',
  ];
  for (const job of evilJobs) {
    const mutated = withJob(job);
    const declared = runnerDeclarations('desktop-release.yml', mutated).declarations;
    assert.ok(
      declared.some((d) => d.job === 'evil'),
      `the job is read as a job of its own: ${job}`,
    );
    assert.ok(
      generic(mutated).some((v) => /:evil: (native job runner rule failed|expected ubuntu-latest)/.test(v)),
      `the generic inventory refuses it: ${job}`,
    );
    assert.ok(
      desktopJobViolations(mutated).some((v) => /unexpected job evil/.test(v)),
      `the desktop-release job list refuses it: ${job}`,
    );
  }
  // a job the document has but the expected table does not, or lacks
  assert.ok(desktopJobViolations(text.replace('  release-publish:\n', '  release-publish-2:\n')).some((v) => /job release-publish is missing/.test(v)));
  // an expected job with another runs-on, written in any spelling
  const bundle = /(  release-bundle:\n(?:.*\n)*?    runs-on: )ubuntu-latest/;
  assert.ok(bundle.test(text), 'the release-bundle runs-on anchor');
  for (const runsOn of ['[self-hosted]', 'self-hosted', 'macos-latest', '${{ matrix.runner }}', '{group: mine}']) {
    const mutated = text.replace(bundle, `$1${runsOn}`);
    assert.ok(
      desktopJobViolations(mutated).some((v) => /job release-bundle runs-on/.test(v)),
      runsOn,
    );
    assert.ok(generic(mutated).some((v) => /release-bundle/.test(v)), runsOn);
  }
  // an extra job on a hosted runner is still not one of the six jobs
  assert.ok(
    generic(withJob('  evil: # c\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n')).some((v) =>
      /unexpected job evil/.test(v),
    ),
  );
  // a job with neither runs-on nor uses is reported, not skipped
  assert.ok(
    generic(withJob('  evil:\n    steps:\n      - run: echo hi\n')).some((v) =>
      /evil: the job has no runs-on and no uses/.test(v),
    ),
  );
  // a file that does not parse is reported, not skipped
  assert.ok(generic(`${text}\n---\nother: 1\n`).some((v) => /not plain YAML/.test(v)));
});

test('each test matrix runs every shard at once (#5045)', () => {
  const { declarations } = runnerDeclarations('test-suite.yml');

  for (const job of [
    'affected-core-tests',
    'affected-package-tests',
    'test-core',
    'test-packages',
  ]) {
    assert.ok(
      declarations.some(({ job: currentJob }) => currentJob === job),
      `${job} must declare a runner`,
    );
    const workflow = readFileSync(path.join(workflowsDir, 'test-suite.yml'), 'utf8').split('\n');
    const jobLines = jobBlock(workflow, job);
    // A matrix with more shards than `max-parallel` leaves one waiting for a
    // slot: #4990 added a fourth shard under a cap of three.
    const shards = jobLines
      .map((line) => /^ {8}shard: \[(.+)\]$/.exec(line)?.[1])
      .find(Boolean)
      ?.split(',').length;
    assert.ok(shards > 0, `${job} must declare its shards inline`);
    assert.ok(
      jobLines.includes(`      max-parallel: ${shards}`),
      `${job} must run all ${shards} shards at once`,
    );
  }
});

test('core shards build the exported screen and reference-label fixture providers', () => {
  const workflow = readFileSync(path.join(workflowsDir, 'test-suite.yml'), 'utf8').split('\n');
  for (const job of ['affected-core-tests', 'test-core']) {
    const lines = jobBlock(workflow, job).join('\n');
    const build = lines.slice(lines.indexOf('- name: Build core'), lines.indexOf('- name: Restore core'));
    for (const pkg of ['smrt-core', 'smrt-web', 'smrt-products']) {
      assert.ok(build.includes(`--filter='@happyvertical/${pkg}...'`), `${job} must build ${pkg} and its dependencies`);
    }
  }
});

test('matrix checks reject missing jobs and use the final job boundary', () => {
  const missingJob = ['jobs:', '  another-matrix:', '      max-parallel: 3'];
  assert.throws(() => jobBlock(missingJob, 'test-core'), /test-core must declare a job block/);

  const finalJob = [
    'jobs:',
    '  another-matrix:',
    '      max-parallel: 3',
    '  test-core:',
    '      max-parallel: 2',
  ];
  assert.deepEqual(jobBlock(finalJob, 'test-core'), ['  test-core:', '      max-parallel: 2']);
  assert.throws(
    () => assert.ok(jobBlock(finalJob, 'test-core').includes('      max-parallel: 3'), 'test-core must use all hosted shards'),
    /test-core must use all hosted shards/,
  );
});

test('Windows custody installs every package scheduled by its build and manifest tasks', () => {
  const workflow = parseDocument(readFileSync(path.join(workflowsDir, 'app-runtime-windows.yml'), 'utf8')).toJS();
  const steps = workflow.jobs.custody.steps;
  const install = steps.find(({ name }) => name === 'Install dependencies').run;
  const filters = [...install.matchAll(/--filter(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/g)]
    .flatMap((match) => ['--filter', match[1] ?? match[2] ?? match[3]]);
  assert.ok(filters.length > 0, 'the custody install must select a package closure');
  const options = { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 };
  const installed = new Set(JSON.parse(execFileSync('pnpm', ['ls', '--depth', '-1', '--json', ...filters], options)).map(({ name }) => name));
  const builds = steps.filter(({ run }) => run?.startsWith('pnpm turbo run '));
  assert.equal(builds.length, 3, 'check the closure build, core test-manifest generation and the build for the restore tests');
  for (const { name, run } of builds) {
    const args = run.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g).slice(2)
      .map((arg) => arg.replace(/['"]/g, ''));
    const plan = JSON.parse(execFileSync(path.join(repoRoot, 'node_modules/.bin/turbo'), [...args, '--dry=json'], options));
    assert.ok(plan.tasks.length > 0, `${name} must schedule tasks`);
    for (const task of plan.tasks) {
      assert.ok(installed.has(task.package), `${name}: ${task.taskId} has no installed dependency closure`);
    }
  }
});

function readWorkflow(name) {
  return parseDocument(readFileSync(path.join(workflowsDir, `${name}.yml`), 'utf8')).toJS();
}

function assertConsumerRunnerPlan(workflow) {
  assert.equal(workflow.jobs.build['runs-on'], DESKTOP_MATRIX_RUNS_ON);
  assert.equal(workflow.jobs.sign['runs-on'], DESKTOP_MATRIX_RUNS_ON);
  assert.equal(workflow.jobs['repack-windows']['runs-on'], DESKTOP_MATRIX_RUNS_ON);
  for (const id of ['sign-windows-binaries', 'sign-windows', 'repack-windows']) {
    const job = workflow.jobs[id];
    assert.equal(job.if, "inputs.release && needs.plan.outputs.windows == 'true'", id);
    assert.ok(job.needs.includes('plan'), id);
    if (id !== 'repack-windows') assert.equal(job['runs-on'], 'ubuntu-latest', id);
  }
  const armSmoke = workflow.jobs['smoke-windows-arm'];
  assert.equal(armSmoke['runs-on'], 'ubuntu-latest');
  assert.equal(armSmoke.if, "${{ !cancelled() && needs.plan.outputs.windows_arm64_smoke == 'true' }}");
  assert.ok(armSmoke.needs.includes('plan'));
  // Test only: it checks out nothing and runs no compiler or package manager.
  assert.ok(!/actions\/checkout|\b(cargo|rustup|tauri build|pnpm|npm)\b/.test(JSON.stringify(armSmoke)));
  const plan = workflow.jobs.plan;
  for (const [job, output] of Object.entries({
    build: 'matrix',
    sign: 'sign_matrix',
    'sign-windows-binaries': 'windows_matrix',
    'repack-windows': 'windows_matrix',
    'sign-windows': 'windows_matrix',
  })) {
    assert.equal(workflow.jobs[job].strategy.matrix, `\${{ fromJSON(needs.plan.outputs.${output}) }}`, job);
    assert.equal(plan.outputs[output], `\${{ steps.plan.outputs.${output} }}`, output);
  }
  for (const output of ['windows', 'windows_arm64_smoke']) {
    assert.equal(plan.outputs[output], `\${{ steps.plan.outputs.${output} }}`, output);
  }
  const planner = plan.steps.find((step) => step.id === 'plan')?.run;
  assert.equal(typeof planner, 'string');
  assert.doesNotMatch(planner, /self-hosted|DESKTOP_MACOS_SIGNING_RUNNER|\bvars\./i);
  const runnerExpressions = [...planner.matchAll(/\brunner:\s*([^,}\n]+)/g)].map((match) => match[1].trim());
  assert.deepEqual(runnerExpressions, ['"ubuntu-latest"', '"ubuntu-24.04-arm"', 'table[target].runner']);
}

test('the reusable consumer build has exactly its jobs, runner rules and named secret steps', () => {
  const text = readFileSync(path.join(workflowsDir, 'desktop-consumer-build.yml'), 'utf8');
  const doc = parseDocument(text, { uniqueKeys: true, merge: false });
  assert.deepEqual([...doc.errors, ...doc.warnings], []);
  const workflow = doc.toJS({ maxAliasCount: -1 });
  assert.deepEqual(Object.keys(workflow.jobs), [
    'plan',
    'tools',
    'release-preflight',
    'build',
    'smoke-windows-arm',
    'sign',
    'sign-windows-binaries',
    'repack-windows',
    'sign-windows',
    'publish',
  ]);
  for (const id of ['plan', 'tools', 'release-preflight', 'publish']) {
    assert.equal(workflow.jobs[id]['runs-on'], 'ubuntu-latest', id);
  }
  assertConsumerRunnerPlan(workflow);
  // workflow_call only, declared secrets are optional and valueless.
  assert.deepEqual(Object.keys(workflow.on), ['workflow_call']);
  for (const [name, secret] of Object.entries(workflow.on.workflow_call.secrets)) {
    assert.deepEqual(secret, { required: false }, name);
  }
  // Secrets reach exactly the preflight presence step and the three named
  // signing steps; build (which runs the caller's code), plan, tools and
  // publish never see any.
  const withSecrets = Object.entries(workflow.jobs).flatMap(([id, job]) =>
    (job.steps ?? []).filter((step) => /\$\{\{\s*secrets\./.test(JSON.stringify(step))).map((step) => `${id}:${step.name}`),
  );
  assert.deepEqual(withSecrets, [
    'release-preflight:Check secrets and product inputs',
    'release-preflight:Check the Windows signing secrets',
    'sign:Import the signing certificate (macOS)',
    'sign:Sign and notarize (macOS)',
    'sign:Sign the updater payload',
    'sign-windows-binaries:Log in to Azure (OIDC)',
    'sign-windows-binaries:Sign the relayed binaries',
    'sign-windows:Log in to Azure (OIDC)',
    'sign-windows:Sign the installer',
    'sign-windows:Sign the updater payload',
  ]);
  for (const id of ['plan', 'tools', 'build', 'smoke-windows-arm', 'repack-windows']) assert.equal(workflow.jobs[id].environment, undefined, id);
  const selected = '${{ needs.plan.outputs.release_environment }}';
  assert.equal(workflow.jobs.plan.outputs.release_environment, '${{ steps.plan.outputs.release_environment }}');
  for (const id of ['release-preflight', 'sign', 'sign-windows-binaries', 'sign-windows', 'publish']) {
    assert.ok(workflow.jobs[id].needs.includes('plan'), id);
    assert.equal(workflow.jobs[id].environment, selected, id);
  }
  const guard = workflow.jobs['release-preflight'].steps.find((step) => step.name === 'Verify the environment is protected');
  assert.equal(guard.env.RELEASE_ENVIRONMENT, selected);
  // Nothing refers to a path of this repository.
  const code = text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
  assert.ok(!code.includes('packages/smrt-desktop'));
  assert.ok(!code.includes('.github/actions/'));
  // Inputs reach the shell only through env, never inline in a run script.
  for (const job of Object.values(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      if (typeof step.run === 'string') {
        assert.ok(!/\$\{\{\s*inputs\./.test(step.run), `inline input in ${step.name}`);
        assert.ok(!/\$\{\{\s*matrix\./.test(step.run), `inline matrix in ${step.name}`);
      }
    }
  }
});

test('the consumer runner policy refuses arbitrary matrix expressions and unknown runners', () => {
  const text = readFileSync(path.join(workflowsDir, 'desktop-consumer-build.yml'), 'utf8');
  const mutations = [
    ['runner: "ubuntu-24.04-arm"', 'runner: "macos-15"'],
    ['runner: "ubuntu-latest"', 'runner: "windows-latest"'],
    ['runner: "ubuntu-latest"', 'runner: process.env.TARGETS'],
    ['runner: table[target].runner', 'runner: process.env.TARGETS'],
    ['matrix: ${{ fromJSON(needs.plan.outputs.windows_matrix) }}', 'matrix: ${{ fromJSON(inputs.targets) }}'],
    ['windows_matrix: ${{ steps.plan.outputs.windows_matrix }}', 'windows_matrix: ${{ steps.other.outputs.matrix }}'],
    ['    runs-on: ${{ matrix.runner }}', '    runs-on: ${{ inputs.targets }}'],
    ["if: inputs.release && needs.plan.outputs.windows == 'true'", "if: inputs.release && needs.plan.outputs.windows != 'true'"],
    ["needs.plan.outputs.windows_arm64_smoke == 'true'", "needs.plan.outputs.windows_arm64_smoke != 'true'"],
  ];
  for (const [from, to] of mutations) {
    assert.ok(text.includes(from), from);
    const mutated = text.replace(from, to);
    assert.throws(() => assertConsumerRunnerPlan(parseDocument(mutated).toJS()), undefined, to);
  }
});

function runConsumerPlan(targets, release = false) {
  const workflow = readWorkflow('desktop-consumer-build');
  const { run } = workflow.jobs.plan.steps.find((step) => step.id === 'plan');
  const directory = mkdtempSync(path.join(tmpdir(), 'smrt-consumer-plan-'));
  const output = path.join(directory, 'output');
  try {
    const result = spawnSync('bash', ['-e', '-c', run], {
      encoding: 'utf8',
      env: {
        ...process.env,
        APP_DIR: '.',
        BRIDGE_PATH: 'dist/bridge.mjs',
        DESKTOP_VERSION: '',
        TARGETS: targets ?? workflow.on.workflow_call.inputs.targets.default,
        RELEASE: String(release),
        USE_MANUAL_RELEASE_ENVIRONMENT: 'false',
        GITHUB_OUTPUT: output,
      },
    });
    assert.ifError(result.error);
    const outputs = existsSync(output)
      ? Object.fromEntries(readFileSync(output, 'utf8').trimEnd().split('\n').map((line) => line.split(/=(.*)/s).slice(0, 2)))
      : {};
    return { status: result.status, stderr: result.stderr, outputs };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('consumer planner rejects every requested native target before emitting any outputs', () => {
  for (const release of [false, true]) {
    for (const target of ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-gnu', 'aarch64-pc-windows-gnullvm']) {
      for (const targets of [target, `x86_64-unknown-linux-gnu,${target}`]) {
        const { status, stderr, outputs } = runConsumerPlan(targets, release);
        assert.equal(status, 1, targets);
        assert.match(stderr, /Nomad.*runner.*unavailable/i, targets);
        assert.ok(stderr.includes(target), stderr);
        assert.deepEqual(outputs, {}, targets);
      }
    }
  }
});

test('consumer planner emits both Linux arches for explicit build and release requests', () => {
  const targets = 'x86_64-unknown-linux-gnu,aarch64-unknown-linux-gnu';
  const linux = [
    { target: 'x86_64-unknown-linux-gnu', runner: 'ubuntu-latest' },
    { target: 'aarch64-unknown-linux-gnu', runner: 'ubuntu-24.04-arm' },
  ];
  for (const release of [false, true]) {
    const { status, stderr, outputs } = runConsumerPlan(targets, release);
    assert.equal(status, 0, stderr);
    assert.equal(outputs.targets, targets);
    assert.deepEqual(JSON.parse(outputs.matrix).include, linux.map((leg) => ({ ...leg, smoke: true })));
    assert.deepEqual(JSON.parse(outputs.sign_matrix).include, release ? linux.map((leg) => ({ ...leg, installer_dir: 'deb' })) : []);
    assert.deepEqual(JSON.parse(outputs.windows_matrix).include, []);
    assert.equal(outputs.windows, 'false');
    assert.equal(outputs.windows_arm64_smoke, 'false');
  }
});


test('consumer planner fails closed on the default targets and rejects invalid input', () => {
  const defaults = runConsumerPlan();
  assert.equal(defaults.status, 1);
  assert.match(defaults.stderr, /Nomad.*runner.*unavailable/i);
  assert.deepEqual(defaults.outputs, {});
  for (const targets of ['', 'x86_64-unknown-linux-gnu,', 'x86_64-unknown-linux-gnu,x86_64-unknown-linux-gnu', 'toString', 'linux']) {
    const { status, stderr, outputs } = runConsumerPlan(targets);
    assert.equal(status, 1, targets);
    assert.match(stderr, /targets must be|unsupported target/);
    assert.deepEqual(outputs, {}, targets);
  }
});
