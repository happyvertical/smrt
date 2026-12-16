import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { loadPinnedSdkCatalog } from '../packages/smrt-dev-mcp/src/knowledge/sdk-catalog.ts';
import { catalogDirectory } from './refresh-sdk-catalog.mjs';
import {
  compareVersions,
  isStableVersion,
} from './sdk-catalog-pin-advisory.mjs';

const repository = 'happyvertical/smrt';
const branchPrefix = 'chore/sdk-catalog-refresh/';
const appAuthor = 'have-release-bot[bot]';
const objectId = /^[a-f0-9]{40}$/;
const apiRoot = `https://api.github.com/repos/${repository}`;
const catalogPath = 'packages/smrt-dev-mcp/src/knowledge/sdk-catalog-data';
const filenames = ['capability-catalog.json', 'pin.json'];
const paths = filenames.map((name) => `${catalogPath}/${name}`);
const changeMessage = (version) =>
  `chore: refresh SDK capability catalog to ${version}`;

function requireObjectId(sha) {
  if (typeof sha !== 'string' || !objectId.test(sha)) {
    throw new Error('Expected a full Git object ID.');
  }
  return sha;
}

export function requireScheduledMain(env, event) {
  if (
    env.GITHUB_EVENT_NAME !== 'schedule' ||
    env.GITHUB_REPOSITORY !== repository ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    event.repository?.full_name !== repository ||
    event.repository.fork !== false ||
    event.repository.default_branch !== 'main'
  ) {
    throw new Error(
      'Catalog publication requires the scheduled SMRT main workflow.',
    );
  }
  return requireObjectId(env.GITHUB_SHA);
}

function git(...args) {
  return execFileSync('git', args, {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
  }).trimEnd();
}

function blobId(bytes) {
  return createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
}

export function verifyChangedPaths(status) {
  const changes = status.split('\0').filter(Boolean).sort();
  if (changes.length === 0) return false;
  if (
    changes.length !== paths.length ||
    changes.some((description, index) => description !== ` M ${paths[index]}`)
  ) {
    throw new Error(
      'Expected the two catalog files as the only checkout changes.',
    );
  }
  return true;
}

export function readPlan(base) {
  if (git('rev-parse', 'HEAD') !== base) {
    throw new Error('The checkout does not match the scheduled main revision.');
  }
  if (
    !verifyChangedPaths(
      git('status', '--porcelain=v1', '-z', '--untracked-files=all'),
    )
  ) {
    return undefined;
  }
  const loaded = loadPinnedSdkCatalog();
  const priorVersion = JSON.parse(
    git('show', `${base}:${paths[1]}`),
  ).releaseVersion;
  if (
    loaded.status !== 'available' ||
    !isStableVersion(priorVersion) ||
    compareVersions(loaded.pin.releaseVersion, priorVersion) <= 0
  ) {
    throw new Error(
      'The generated catalog pair must verify and advance the main pin.',
    );
  }
  const files = filenames.map((name, index) => {
    const bytes = readFileSync(new URL(name, catalogDirectory));
    const path = paths[index];
    return {
      path,
      bytes,
      sha: blobId(bytes),
      priorSha: requireObjectId(git('rev-parse', `${base}:${path}`)),
    };
  });
  if (
    !loaded.bytes.equals(files[0].bytes) ||
    files[1].bytes.toString('utf8') !==
      `${JSON.stringify(loaded.pin, null, 2)}\n`
  ) {
    throw new Error('The catalog files changed during publication validation.');
  }
  return {
    base,
    tree: requireObjectId(git('rev-parse', `${base}^{tree}`)),
    version: loaded.pin.releaseVersion,
    files,
  };
}

function githubApi(token) {
  if (!token) throw new Error('The repository-scoped App token is missing.');
  return async (method, endpoint, body, allowMissing = false) => {
    const response = await fetch(`${apiRoot}${endpoint}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2022-11-28',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (allowMissing && response.status === 404) return null;
    if (!response.ok) {
      throw new Error(
        `GitHub ${method} ${endpoint} failed (HTTP ${response.status}). Inspect the run and any reserved catalog branch before retrying.`,
      );
    }
    return response.json();
  };
}

function sameRepo(ref) {
  return ref?.repo?.full_name === repository;
}

function isCatalogPull(pull) {
  return sameRepo(pull.head) && pull.head.ref.startsWith(branchPrefix);
}

function requireBotPull(pull) {
  if (
    !sameRepo(pull.base) ||
    pull.base.ref !== 'main' ||
    pull.user?.login !== appAuthor ||
    pull.draft !== false ||
    !isStableVersion(pull.head.ref.slice(branchPrefix.length))
  ) {
    throw new Error(
      'A pull request occupies the reserved catalog branch namespace. Inspect it before retrying.',
    );
  }
}

async function findOpenPull(api) {
  let found;
  // Page through normal open PRs instead of relying on GitHub search indexing.
  for (let page = 1; page <= 20; page++) {
    const pulls = await api(
      'GET',
      `/pulls?state=open&per_page=100&page=${page}`,
    );
    for (const pull of pulls.filter(isCatalogPull)) {
      requireBotPull(pull);
      if (found)
        throw new Error(
          'Multiple SDK catalog PRs are open. Inspect them before retrying.',
        );
      found = pull;
    }
    if (pulls.length < 100) return found;
  }
  throw new Error(
    'Could not check all open pull requests for a catalog refresh.',
  );
}

async function verifyExistingCommit(api, plan, head) {
  const comparison = await api(
    'GET',
    `/compare/${plan.base}...${requireObjectId(head)}`,
  );
  const commit = comparison.commits?.[0];
  // GitHub compares the branch against the merge base. Require a single
  // catalog-only commit and confirm its inputs still equal current main.
  if (
    comparison.ahead_by !== 1 ||
    commit?.sha !== head ||
    commit.commit?.message !== changeMessage(plan.version) ||
    commit.parents?.length !== 1 ||
    commit.parents[0].sha !== comparison.merge_base_commit?.sha ||
    comparison.files?.length !== plan.files.length ||
    !plan.files.every((file) =>
      comparison.files.some(
        (change) =>
          change.filename === file.path &&
          change.status === 'modified' &&
          change.sha === file.sha,
      ),
    )
  ) {
    throw new Error(
      'The reserved catalog branch contains an unexpected commit. Inspect it before retrying.',
    );
  }
  const parent = requireObjectId(commit.parents[0].sha);
  if (parent === plan.base) return;
  for (const file of plan.files) {
    const prior = await api('GET', `/contents/${file.path}?ref=${parent}`);
    if (prior.sha !== file.priorSha) {
      throw new Error(
        'Main changed the catalog pair since this refresh branch was created. Inspect the existing branch.',
      );
    }
  }
}

async function createCatalogRef(api, plan, branch) {
  const tree = [];
  for (const file of plan.files) {
    const blob = await api('POST', '/git/blobs', {
      content: file.bytes.toString('base64'),
      encoding: 'base64',
    });
    if (blob.sha !== file.sha)
      throw new Error('GitHub returned an unexpected catalog blob ID.');
    tree.push({ path: file.path, mode: '100644', type: 'blob', sha: file.sha });
  }
  const createdTree = await api('POST', '/git/trees', {
    base_tree: plan.tree,
    tree,
  });
  const commit = await api('POST', '/git/commits', {
    message: changeMessage(plan.version),
    tree: requireObjectId(createdTree.sha),
    parents: [plan.base],
  });
  const head = requireObjectId(commit.sha);
  // Creating a ref is atomic and fails if a ref already occupies the name.
  // This workflow has no ref-update or ref-delete operation.
  await api('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: head });
  return head;
}

export async function publishCatalogRefresh(api, plan) {
  requireObjectId(plan.base);
  if (!isStableVersion(plan.version))
    throw new Error('Expected an exact stable SDK version.');
  const branch = `${branchPrefix}${plan.version}`;
  const main = () => api('GET', '/git/ref/heads/main');
  if ((await main()).object.sha !== plan.base) {
    return 'Main advanced before publication. The next scheduled run will verify its catalog.';
  }

  const open = await findOpenPull(api);
  if (open) {
    if (open.head.ref === branch)
      await verifyExistingCommit(api, plan, open.head.sha);
    return `Catalog PR #${open.number} is already open. The workflow leaves it in place.`;
  }

  const history = await api(
    'GET',
    `/pulls?state=all&head=${encodeURIComponent(`happyvertical:${branch}`)}`,
  );
  const prior = history.find(
    (pull) => sameRepo(pull.head) && pull.head.ref === branch,
  );
  if (prior) {
    requireBotPull(prior);
    if (prior.state !== 'closed') {
      throw new Error(
        'A catalog PR appeared while checking GitHub. The next scheduled run will recheck it.',
      );
    }
    return `Catalog PR #${prior.number} was closed. The workflow leaves that version alone.`;
  }

  const existing = await api(
    'GET',
    `/git/ref/heads/${branch}`,
    undefined,
    true,
  );
  let head;
  if (existing) {
    head = requireObjectId(existing.object.sha);
    await verifyExistingCommit(api, plan, head);
  } else {
    head = await createCatalogRef(api, plan, branch);
  }

  if ((await main()).object.sha !== plan.base) {
    return 'Main advanced before PR creation. The next run will recheck the reserved branch.';
  }
  const current = await api('GET', `/git/ref/heads/${branch}`);
  if (current.object.sha !== head) {
    throw new Error(
      'The reserved catalog branch changed before PR creation. Inspect it before retrying.',
    );
  }
  const pull = await api('POST', '/pulls', {
    title: changeMessage(plan.version),
    body: `Verified the exact SDK registry archive and catalog at main revision \`${plan.base}\`. This PR updates the vendored catalog and its pin together. See the SDK catalog maintenance instructions in \`agents/knowledge-artifacts.md\`.`,
    base: 'main',
    head: branch,
    draft: false,
  });
  requireBotPull(pull);
  if (pull.head.ref !== branch || pull.head.sha !== head) {
    throw new Error(
      'The catalog branch changed during PR creation. Inspect the new PR.',
    );
  }
  return `Opened catalog PR #${pull.number} for SDK ${plan.version}.`;
}

if (import.meta.main) {
  try {
    const event = JSON.parse(
      readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'),
    );
    const base = requireScheduledMain(process.env, event);
    const plan = readPlan(base);
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--check') {
      appendFileSync(process.env.GITHUB_OUTPUT, `changed=${Boolean(plan)}\n`);
    } else if (args.length === 0 && plan) {
      const result = await publishCatalogRefresh(
        githubApi(process.env.GH_TOKEN),
        plan,
      );
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${result}\n`);
      process.stdout.write(`${result}\n`);
    } else {
      throw new Error('Publication requires the verified two-file change.');
    }
  } catch (error) {
    process.stderr.write(`SDK catalog publication failed. ${error.message}\n`);
    process.exitCode = 1;
  }
}
