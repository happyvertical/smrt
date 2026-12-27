import { execFileSync } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import policy from './coverage-policy.json' with { type: 'json' };
import { discoverWorkspaces } from './workspaces.mjs';

const policyPath = 'scripts/coverage-policy.json';
export const FLOORS = { T1: 80, T2: 70, T3: 50 };
export { policy };

const fields = {
  enforced: ['tier', 'interimFloor', 'rationale'],
  pending: ['tier', 'rationale', 'issue', 'name'],
  exempt: ['tier', 'rationale'],
  waived: ['tier', 'rationale'],
  scaffold: ['tier', 'rationale'],
  alternate: ['rationale', 'verification', 'private'],
};

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function validateCoveragePolicy(entries, workspaces, baseEntries) {
  if (!Array.isArray(entries)) throw new Error('Coverage policy must be an array');
  const failures = [];
  const byPath = new Map();
  for (const [index, entry] of entries.entries()) {
    const path = entry?.path;
    if (
      typeof path !== 'string' ||
      !/^[\w.-]+(?:\/[\w.-]+)*$/.test(path) ||
      path.split('/').some((segment) => segment === '.' || segment === '..')
    ) {
      failures.push(`Invalid coverage policy path at row ${index + 1}: ${JSON.stringify(path)}`);
      continue;
    }
    if (byPath.has(path)) failures.push(`Duplicate coverage disposition: ${path}`);
    byPath.set(path, entry);

    const { status, tier, interimFloor, rationale, verification, issue } = entry;
    if (typeof status !== 'string' || !Object.hasOwn(fields, status)) {
      failures.push(`Invalid coverage disposition for ${path}: ${JSON.stringify(status)}`);
      continue;
    }
    for (const key of Object.keys(entry)) {
      if (key !== 'path' && key !== 'status' && !fields[status].includes(key)) {
        failures.push(`Unexpected ${key} on ${status} coverage disposition for ${path}`);
      }
    }
    const validTier = status === 'scaffold'
      ? tier === 'T4'
      : typeof tier === 'string' && Object.hasOwn(FLOORS, tier);
    if (status !== 'alternate' && !validTier) {
      failures.push(`Invalid tier for ${path}: ${JSON.stringify(tier)}`);
    }
    if (status === 'enforced' && !/^packages\/[^/]+$/.test(path)) {
      failures.push(`Coverage gate cannot select enforced package path: ${path}`);
    }
    if (
      interimFloor !== undefined &&
      (!validTier || !Number.isFinite(interimFloor) || interimFloor <= 0 || interimFloor >= FLOORS[tier])
    ) {
      failures.push(`Interim floor for ${path} must be positive and below its tier floor`);
    }
    if ((status !== 'enforced' || interimFloor !== undefined) && !hasText(rationale)) {
      failures.push(`Missing coverage rationale for ${path}`);
    }
    if (status === 'pending') {
      if (!hasText(entry.name)) failures.push(`Missing pending package name for ${path}`);
      if (!Number.isSafeInteger(issue) || issue <= 0) {
        failures.push(`Missing coverage activation issue for ${path}`);
      }
    }
    if (
      status === 'alternate' &&
      (!hasText(verification) || typeof entry.private !== 'boolean')
    ) {
      failures.push(`Alternate coverage for ${path} requires verification and expected package visibility`);
    }
  }

  for (const [path, entry] of byPath) {
    const workspace = workspaces.get(path);
    if (!workspace) {
      failures.push(`Stale coverage disposition: ${path}`);
    } else if (entry.status === 'pending' && entry.name !== workspace.name) {
      failures.push(`Pending coverage package identity changed: ${path} (${workspace.name})`);
    } else if (entry.status === 'alternate' && entry.private !== workspace.private) {
      failures.push(`Alternate coverage package visibility changed: ${path}`);
    }
  }
  for (const path of workspaces.keys()) {
    if (!byPath.has(path)) failures.push(`Missing coverage disposition: ${path}`);
  }

  if (baseEntries !== undefined) {
    const baseByPath = new Map(baseEntries.map((entry) => [entry.path, entry]));
    const pendingNames = new Set(
      baseEntries.filter(({ status }) => status === 'pending').map(({ name }) => name),
    );
    for (const [path, { status, name, private: isPrivate }] of byPath) {
      const previous = baseByPath.get(path);
      if (
        status === 'pending' &&
        (previous?.status !== 'pending' || previous.name !== name)
      ) {
        failures.push(`New pending coverage dispositions are not allowed: ${path}`);
      }
      if (
        status === 'alternate' &&
        previous?.status === 'alternate' && previous.private && !isPrivate
      ) {
        failures.push(`Publishing private alternate-lane workspace requires coverage reclassification: ${path}`);
      }
      const wasPending = previous?.status === 'pending' ||
        pendingNames.has(workspaces.get(path)?.name);
      if (wasPending && status !== 'pending' && status !== 'enforced') {
        failures.push(`Pending coverage must graduate to an enforced floor: ${path}`);
      }
    }
  }
  return failures;
}

function readBasePolicy(root, base) {
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const commit = git([
    'rev-parse', '--verify', '--end-of-options', `${base}^{commit}`,
  ]).trim();
  // A PR head can predate an activation that landed on main after it branched.
  // A merge-group head descends from the event base, so its merge base is unchanged.
  const ancestor = git(['merge-base', commit, 'HEAD']).trim();
  // The introducing PR has no baseline policy yet. Propagate any Git or JSON errors.
  if (!git(['ls-tree', ancestor, '--', policyPath]).trim()) return undefined;
  return JSON.parse(git(['show', `${ancestor}:${policyPath}`]));
}

export async function checkCoveragePolicy(repoRoot, base) {
  const root = await realpath(repoRoot);
  const workspaces = new Map(
    (await discoverWorkspaces(root)).map((workspace) => [
      relative(root, workspace.path).split(sep).join('/'),
      workspace,
    ]),
  );
  const basePolicy = base === undefined ? undefined : readBasePolicy(root, base);
  return validateCoveragePolicy(policy, workspaces, basePolicy);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { base: { type: 'string' } } });
    const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
    const failures = await checkCoveragePolicy(root, values.base);
    if (failures.length > 0) {
      console.error(failures.join('\n'));
      process.exitCode = 1;
    } else {
      console.log(`Coverage policy accounts for ${policy.length} workspaces.`);
    }
  } catch (error) {
    console.error(`Coverage policy check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
