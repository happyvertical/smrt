import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const suite = parse(read('.github/workflows/test-suite.yml'));
const jobs = Object.values(suite.jobs);
const commands = jobs.flatMap((job) =>
  (job.steps ?? []).map((step) => step.run ?? ''),
);

/** Suites a job runs under another script name. */
const INDIRECT = {
  // The M5 gate's browser part runs the template's Playwright config.
  '@happyvertical/smrt-template-sveltekit':
    'pnpm --filter @happyvertical/smrt-template-sveltekit test:m5:part browser',
};

/** Suites deliberately not run in CI: package name -> reason. */
const EXCEPTIONS = {};

const runs = (name) =>
  commands.some(
    (command) =>
      command.trim() === `pnpm --filter ${name} test:e2e` ||
      command.trim() === INDIRECT[name],
  );

const packages = readdirSync(new URL('packages/', root))
  .map((directory) => `packages/${directory}/package.json`)
  .filter((path) => existsSync(new URL(path, root)))
  .map((path) => JSON.parse(read(path)))
  .filter((manifest) => manifest.scripts?.['test:e2e']);

test('every package browser suite runs in CI or states why not', () => {
  assert.ok(packages.length > 0);
  const missing = packages
    .map((manifest) => manifest.name)
    .filter((name) => !runs(name) && !EXCEPTIONS[name]);
  assert.deepEqual(
    missing,
    [],
    'add a test-suite.yml step for each, or a reasoned exception here',
  );
});

test('browser suite exceptions are reasoned and still needed', () => {
  const names = new Set(packages.map((manifest) => manifest.name));
  for (const [name, reason] of Object.entries(EXCEPTIONS)) {
    assert.ok(names.has(name), `${name} has no test:e2e; remove its exception`);
    assert.ok(!runs(name), `${name} now runs; remove its exception`);
    assert.ok(reason.length > 20, `${name} needs a reason`);
  }
});

test('suites outside test:e2e keep their steps', () => {
  for (const command of [
    'pnpm --filter @happyvertical/smrt-assets test:e2e:localization',
    'pnpm --filter @happyvertical/smrt-mcp-openai test:files:e2e',
  ]) {
    assert.ok(commands.includes(command), command);
  }
});

test('the Workbench browser job verifies the distributed host', () => {
  const job = suite.jobs['workbench-browser'];
  const runs = job.steps.map((step) => step.run?.trim());
  for (const command of [
    'pnpm --filter @happyvertical/smrt-workbench test:consumer',
    'pnpm --filter @happyvertical/smrt-workbench verify:pack',
    'pnpm --filter @happyvertical/smrt-workbench test:kit-host',
    'pnpm --dir packages/smrt-workbench/host test:e2e',
  ]) {
    assert.ok(runs.includes(command), command);
  }
  assert.equal(job['continue-on-error'], undefined);
  assert.ok(job.steps.every((step) => !step['continue-on-error']));
});

test('the package browser job blocks a merge', () => {
  const job = suite.jobs['package-browser'];
  assert.ok(job);
  assert.equal(job['continue-on-error'], undefined);
  assert.ok(job.steps.every((step) => !step['continue-on-error']));
  assert.match(job.if, /needs\.affected-scope\.outputs\.browser == 'true'/);
  assert.match(job.if, /inputs\.mode == 'full'/);
  // Required CI needs the reusable suite, so a failure here fails it.
  const caller = parse(read('.github/workflows/on-pull-request.yml')).jobs;
  assert.equal(caller.test.uses, './.github/workflows/test-suite.yml');
  assert.ok(caller['required-ci'].needs.includes('test'));
});
