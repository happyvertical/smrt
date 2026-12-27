import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { policy, validateCoveragePolicy } from './check-coverage-policy.mjs';
import { selectGatedPackages } from './check-coverage.mjs';

const parent = { path: 'packages/preview', status: 'enforced', tier: 'T2' };
const host = {
  path: 'packages/preview/host',
  status: 'alternate',
  private: true,
  rationale: 'Private demo host.',
  verification: 'Run the host browser suite.',
};
const pending = {
  path: 'packages/customer-service',
  name: 'customer-service',
  status: 'pending',
  tier: 'T2',
  rationale: 'Run the backend-specific tests to establish the baseline.',
  issue: 6539,
};

function inventory(entries) {
  return new Map(entries.map((entry) => [entry.path, { name: entry.name, private: entry.private ?? false }]));
}

test('the CLI validates nested hosts, package-only additions and stale policy branches', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'coverage-policy-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, 'scripts'));
  for (const script of ['check-coverage-policy.mjs', 'workspaces.mjs']) {
    copyFileSync(new URL(script, import.meta.url), join(repo, 'scripts', script));
  }
  writeFileSync(join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n  - packages/*/host\n');
  writeFileSync(join(repo, 'package.json'), '{"name":"example-workspace","private":true}');
  function addPackage(path, name, isPrivate) {
    mkdirSync(join(repo, path), { recursive: true });
    writeFileSync(join(repo, path, 'package.json'), JSON.stringify({ name, private: isPrivate }));
  }
  addPackage(parent.path, 'preview', false);
  addPackage(host.path, 'preview-host', true);
  addPackage(pending.path, pending.name, false);
  const policyFile = join(repo, 'scripts/coverage-policy.json');
  const originalPolicy = JSON.stringify([parent, host, pending]);
  writeFileSync(policyFile, originalPolicy);

  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('init', '--quiet');
  function commit(message, ...parents) {
    git('add', '.');
    const tree = git('write-tree').trim();
    return git(
      '-c', 'user.name=Coverage Test', '-c', 'user.email=coverage@example.test',
      'commit-tree', tree, ...parents, '-m', message,
    ).trim();
  }
  const base = commit('initial coverage policy');
  git('update-ref', 'HEAD', base);
  const run = (against = base) => spawnSync(
    process.execPath, ['scripts/check-coverage-policy.mjs', '--base', against],
    { cwd: repo, encoding: 'utf8' },
  );
  const initial = run();
  assert.equal(initial.status, 0, initial.stderr);
  assert.match(initial.stdout, /accounts for 3 workspaces/);

  // The base advanced on main while the PR still carries the old pending row.
  writeFileSync(policyFile, JSON.stringify([
    parent, host, { path: pending.path, status: 'enforced', tier: pending.tier },
  ]));
  const newBase = commit('activate the customer service floor', '-p', base);
  writeFileSync(policyFile, originalPolicy);
  writeFileSync(join(repo, 'readme.md'), 'An unrelated PR change.');
  const prHead = commit('update documentation', '-p', base);
  git('update-ref', 'HEAD', prHead);
  const olderBranch = run(newBase);
  assert.equal(olderBranch.status, 0, olderBranch.stderr);

  // A merge result that actually restores the pending row must still fail.
  const badMerge = commit('restore the pending floor in the merge result', '-p', newBase, '-p', prHead);
  git('update-ref', 'HEAD', badMerge);
  const merged = run(newBase);
  assert.equal(merged.status, 1, merged.stderr);
  assert.match(merged.stderr, /New pending coverage dispositions are not allowed: packages\/customer-service/);
  git('update-ref', 'HEAD', prHead);

  const nativePackage = {
    path: 'packages/new-package',
    status: 'alternate',
    private: true,
    rationale: 'Private SwiftPM library.',
    verification: 'Run XCTest and the iOS simulator fixture.',
  };
  addPackage(nativePackage.path, 'new-package', true);
  const missing = run();
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /Missing coverage disposition: packages\/new-package/);

  writeFileSync(policyFile, JSON.stringify([parent, host, pending, nativePackage]));
  const documented = run();
  assert.equal(documented.status, 0, documented.stderr);
  assert.match(documented.stdout, /accounts for 4 workspaces/);

  rmSync(join(repo, host.path), { recursive: true });
  const stale = run();
  assert.equal(stale.status, 1, stale.stderr);
  assert.match(stale.stderr, /Stale coverage disposition: packages\/preview\/host/);
});

test('policy validation rejects duplicate and invalid assignments', () => {
  const entries = [
    { ...parent, interimFloor: 70, rationale: 'Example baseline.' },
    { ...parent, tier: 'T9' },
    { ...host, verification: '' },
    { ...pending, rationale: '', issue: -1 },
    { path: 'packages/preview/../outside', status: 'enforced', tier: 'T1' },
  ];
  assert.deepEqual(validateCoveragePolicy(entries, inventory([parent, host, pending])), [
    'Interim floor for packages/preview must be positive and below its tier floor',
    'Duplicate coverage disposition: packages/preview',
    'Invalid tier for packages/preview: "T9"',
    'Alternate coverage for packages/preview/host requires verification and expected package visibility',
    'Missing coverage rationale for packages/customer-service',
    'Missing coverage activation issue for packages/customer-service',
    'Invalid coverage policy path at row 5: "packages/preview/../outside"',
  ]);
});

test('pending floor activations can graduate or be removed with the package', () => {
  const base = [parent, host, pending];
  const activated = { path: pending.path, status: 'enforced', tier: pending.tier };
  assert.deepEqual(validateCoveragePolicy([parent, host], inventory([parent, host]), base), []);
  assert.deepEqual(validateCoveragePolicy([parent, host, activated], inventory(base), base), []);
  const newPending = { ...pending, path: parent.path, name: 'preview' };
  assert.deepEqual(validateCoveragePolicy([newPending, host, activated], inventory([newPending, host, activated]), base), [
    'New pending coverage dispositions are not allowed: packages/preview',
  ]);
  const renamed = { ...pending, name: 'new-customer-service' };
  assert.deepEqual(validateCoveragePolicy([parent, host, renamed], inventory([parent, host, renamed]), base), [
    'New pending coverage dispositions are not allowed: packages/customer-service',
  ]);
  const newAlternate = { ...host, path: pending.path, private: false };
  assert.deepEqual(validateCoveragePolicy([parent, host, newAlternate], inventory(base), base), [
    'Pending coverage must graduate to an enforced floor: packages/customer-service',
  ]);
  const relocated = { ...newAlternate, path: 'packages/new-location' };
  assert.deepEqual(validateCoveragePolicy(
    [parent, host, relocated],
    inventory([parent, host, { ...relocated, name: pending.name }]),
    base,
  ), ['Pending coverage must graduate to an enforced floor: packages/new-location']);
});

test('a private alternate verification lane must be reclassified before publication', () => {
  const published = { ...host, private: false };
  assert.deepEqual(validateCoveragePolicy([host], inventory([published]), [host]), [
    'Alternate coverage package visibility changed: packages/preview/host',
  ]);
  assert.deepEqual(validateCoveragePolicy([published], inventory([published]), [host]), [
    'Publishing private alternate-lane workspace requires coverage reclassification: packages/preview/host',
  ]);
});

test('the selector enforces ratified and interim floors and skips the other workspace dispositions', () => {
  const entries = policy.map(({ path }) => path.slice('packages/'.length));
  const { checked, skipped } = selectGatedPackages(entries);
  assert.deepEqual(checked, policy.filter(({ status }) => status === 'enforced')
    .map(({ path, tier, interimFloor }) => ({
      pkg: path.slice('packages/'.length),
      tier,
      floor: interimFloor ?? { T1: 80, T2: 70, T3: 50 }[tier],
      interim: interimFloor !== undefined,
    })));
  assert.equal(skipped.length + checked.length, entries.length);
  assert.deepEqual(checked.filter(({ interim }) => interim), [
    { pkg: 'affiliates', tier: 'T3', floor: 12, interim: true },
    { pkg: 'voice', tier: 'T3', floor: 11, interim: true },
  ]);
  for (const sample of [
    'bookings (pending T2 floor activation #6539)',
    'smrt-workbench/host (alternate verification lane)',
    'smrt-playground (T4 scaffold)',
    'smrt-svelte (line coverage gate exempt)',
    'types (coverage waived)',
    'vitest (line coverage gate exempt)',
  ]) {
    assert.ok(skipped.includes(sample), `Missing selector result for ${sample}`);
  }
});
