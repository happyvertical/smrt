import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  publishCatalogRefresh,
  requireScheduledMain,
  verifyChangedPaths,
} from './publish-sdk-catalog-refresh.mjs';

const base = 'a'.repeat(40);
const parent = 'b'.repeat(40);
const head = 'c'.repeat(40);
const tree = 'd'.repeat(40);
const newTree = 'e'.repeat(40);
const repository = 'happyvertical/smrt';
const data = 'packages/smrt-dev-mcp/src/knowledge/sdk-catalog-data';
const version = '1.2.3';
const branch = `chore/sdk-catalog-refresh/${version}`;
const message = `chore: refresh SDK capability catalog to ${version}`;
const ref = `/git/ref/heads/${branch}`;
const openList = '/pulls?state=open&per_page=100&page=1';
const history = `/pulls?state=all&head=${encodeURIComponent(`happyvertical:${branch}`)}`;
const files = ['capability-catalog.json', 'pin.json'].map((name, index) => ({
  path: `${data}/${name}`,
  bytes: Buffer.from(name),
  sha: String(index + 1).repeat(40),
  priorSha: String(index + 3).repeat(40),
}));
const plan = { base, version, tree, files };

function pull(overrides = {}) {
  return {
    base: { repo: { full_name: repository }, ref: 'main' },
    head: { repo: { full_name: repository }, ref: branch, sha: head },
    number: 42,
    draft: false,
    state: 'open',
    user: { login: 'have-release-bot[bot]' },
    ...overrides,
  };
}

function comparison(mergeBase = base) {
  return {
    ahead_by: 1,
    merge_base_commit: { sha: mergeBase },
    commits: [
      { sha: head, commit: { message }, parents: [{ sha: mergeBase }] },
    ],
    files: files.map(({ path, sha }) => ({
      filename: path,
      status: 'modified',
      sha,
    })),
  };
}

function mockGitHub(replies) {
  const calls = [];
  const api = async (method, route, body, allowMissing) => {
    const expected = replies[calls.length];
    calls.push({ method, route, body, allowMissing });
    assert.ok(expected, `Unexpected ${method} ${route}`);
    assert.equal(method, expected[0]);
    assert.equal(route, expected[1]);
    if (expected[2] instanceof Error) throw expected[2];
    return expected[2];
  };
  return { api, calls };
}

const mainRef = (sha = base) => [
  'GET',
  '/git/ref/heads/main',
  { object: { sha } },
];
const existingRef = ['GET', ref, { object: { sha: head } }];
const compare = (value = comparison()) => [
  'GET',
  `/compare/${base}...${head}`,
  value,
];
const emptyLists = [
  ['GET', openList, []],
  ['GET', history, []],
];
const successfulWrites = [
  ...files.map(({ sha }) => ['POST', '/git/blobs', { sha }]),
  ['POST', '/git/trees', { sha: newTree }],
  ['POST', '/git/commits', { sha: head }],
  ['POST', '/git/refs', { object: { sha: head } }],
];

test('the schedule checks verified output before minting the scoped app token', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/sdk-catalog-refresh.yml', import.meta.url),
    'utf8',
  );
  assert.match(workflow, /^on:\n  schedule:\n    - cron: [^\n]+\n\n/m);
  assert.match(workflow, /^permissions:\n  contents: read\n\n/m);
  assert.match(workflow, /github\.event\.repository\.default_branch == 'main'/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(
    workflow,
    /ref: \$\{\{ github\.sha \}\}\n          persist-credentials: false/,
  );
  assert.match(workflow, /package-manager-cache: false/);
  const generation = workflow.indexOf(
    'node scripts/refresh-sdk-catalog.mjs --latest',
  );
  const validation = workflow.indexOf(
    'node scripts/publish-sdk-catalog-refresh.mjs --check',
  );
  const mint = workflow.indexOf('uses: tibdex/github-app-token@');
  const publication = workflow.indexOf(
    'run: node scripts/publish-sdk-catalog-refresh.mjs',
  );
  assert.ok(
    generation >= 0 &&
      generation < validation &&
      validation < mint &&
      mint < publication,
  );
  assert.match(
    workflow.slice(validation, mint),
    /if: steps\.generate\.outputs\.changed == 'true'/,
  );
  assert.match(workflow.slice(mint, publication), /repositories: '\["smrt"\]'/);
  assert.match(
    workflow.slice(mint, publication),
    /permissions: '\{"contents":"write","pull_requests":"write","metadata":"read"\}'/,
  );
  assert.match(
    workflow.slice(mint, publication),
    /if: steps\.generate\.outputs\.changed == 'true'/,
  );
});

test('only the canonical scheduled main event can reach publication', () => {
  const env = {
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: base,
  };
  const repo = { full_name: repository, fork: false, default_branch: 'main' };
  assert.equal(requireScheduledMain(env, { repository: repo }), base);
  for (const envOverride of [
    { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_EVENT_NAME: 'pull_request_target' },
    { GITHUB_REPOSITORY: 'other/smrt' },
    { GITHUB_REF: 'refs/heads/chore/test' },
    { GITHUB_SHA: 'main' },
  ]) {
    assert.throws(() =>
      requireScheduledMain({ ...env, ...envOverride }, { repository: repo }),
    );
  }
  for (const repoOverride of [
    { full_name: 'other/smrt' },
    { fork: true },
    { default_branch: 'development' },
  ]) {
    assert.throws(() =>
      requireScheduledMain(env, { repository: { ...repo, ...repoOverride } }),
    );
  }
});

test('the worktree fence allows a no-op or two modifications only', () => {
  const allowed = files.map(({ path }) => ` M ${path}\0`).join('');
  assert.equal(verifyChangedPaths(''), false);
  assert.equal(verifyChangedPaths(allowed), true);
  for (const unexpected of [
    allowed + ' M pnpm-lock.yaml\0',
    ' M package.json\0',
    allowed.replace(' M ', ' D '),
    allowed.replace(' M ', ' T '),
    allowed.replace(' M ', 'M  '),
    ` M ${files[1].path}\0`,
  ]) {
    assert.throws(
      () => verifyChangedPaths(unexpected),
      /only checkout changes/,
    );
  }
});

test('creates only the two exact blobs, a new reserved ref, and an ordinary ready PR', async () => {
  const replies = [
    mainRef(),
    ...emptyLists,
    ['GET', ref, null],
    ...successfulWrites,
    mainRef(),
    existingRef,
    ['POST', '/pulls', pull()],
  ];
  const { api, calls } = mockGitHub(replies);
  assert.match(await publishCatalogRefresh(api, plan), /Opened catalog PR #42/);
  assert.equal(calls.length, replies.length);
  const writes = calls.filter(({ method }) => method === 'POST');
  for (const [index, { bytes }] of files.entries()) {
    assert.deepEqual(writes[index].body, {
      content: bytes.toString('base64'),
      encoding: 'base64',
    });
  }
  assert.deepEqual(writes[2].body, {
    base_tree: tree,
    tree: files.map(({ path, sha }) => ({
      path,
      sha,
      mode: '100644',
      type: 'blob',
    })),
  });
  assert.deepEqual(writes[3].body, { message, tree: newTree, parents: [base] });
  assert.deepEqual(writes[4].body, { ref: `refs/heads/${branch}`, sha: head });
  assert.deepEqual(writes[5].body, {
    title: message,
    body: writes[5].body.body,
    base: 'main',
    head: branch,
    draft: false,
  });
  assert.match(writes[5].body.body, /Verified the exact SDK registry archive/);
});

test('reuses the open PR, waits for a prior version, and honors a closed release PR', async () => {
  const older = pull();
  older.head.ref = branch.replace(version, '1.2.2');
  for (const [replies, expected] of [
    [[mainRef(), ['GET', openList, [pull()]], compare()], /already open/],
    [[mainRef(), ['GET', openList, [older]]], /already open/],
    [
      [
        mainRef(),
        ['GET', openList, []],
        ['GET', history, [pull({ state: 'closed' })]],
      ],
      /was closed/,
    ],
  ]) {
    const { api, calls } = mockGitHub(replies);
    assert.match(await publishCatalogRefresh(api, plan), expected);
    assert.equal(calls.length, replies.length);
    assert.ok(calls.every(({ method }) => method === 'GET'));
  }
});

test('recovers an orphaned reserved ref after main advances without changing the catalog pair', async () => {
  const { api, calls } = mockGitHub([
    mainRef(),
    ...emptyLists,
    existingRef,
    compare(comparison(parent)),
    ...files.map(({ path, priorSha }) => [
      'GET',
      `/contents/${path}?ref=${parent}`,
      { sha: priorSha },
    ]),
    mainRef(),
    existingRef,
    ['POST', '/pulls', pull()],
  ]);
  assert.match(await publishCatalogRefresh(api, plan), /Opened catalog PR #42/);
  assert.deepEqual(
    calls.filter(({ method }) => method === 'POST').map(({ route }) => route),
    ['/pulls'],
  );
});

test('preserves human changes and blocks unexpected or stale reserved references', async () => {
  const unexpected = comparison();
  unexpected.files.push({
    filename: 'package.json',
    status: 'modified',
    sha: base,
  });
  const changedInput = comparison(parent);
  for (const [replies, diagnostic] of [
    [
      [mainRef(), ['GET', openList, [pull({ user: { login: 'person' } })]]],
      /reserved catalog branch namespace/,
    ],
    [
      [mainRef(), ...emptyLists, existingRef, compare(unexpected)],
      /unexpected commit/,
    ],
    [
      [
        mainRef(),
        ...emptyLists,
        existingRef,
        compare(changedInput),
        ['GET', `/contents/${files[0].path}?ref=${parent}`, { sha: tree }],
      ],
      /Main changed the catalog pair/,
    ],
    [
      [
        mainRef(),
        ...emptyLists,
        existingRef,
        compare(),
        mainRef(),
        ['GET', ref, { object: { sha: tree } }],
      ],
      /changed before PR creation/,
    ],
  ]) {
    const { api, calls } = mockGitHub(replies);
    await assert.rejects(publishCatalogRefresh(api, plan), diagnostic);
    assert.equal(calls.length, replies.length);
    assert.ok(calls.every(({ method }) => method === 'GET'));
  }
});

test('preserves a concurrently created ref and retries a failed PR on the next clean run', async () => {
  const writes = [
    ...successfulWrites.slice(0, -1),
    ['POST', '/git/refs', new Error('HTTP 422')],
  ];
  const { api, calls } = mockGitHub([
    mainRef(),
    ...emptyLists,
    ['GET', ref, null],
    ...writes,
  ]);
  await assert.rejects(publishCatalogRefresh(api, plan), /HTTP 422/);
  assert.equal(calls.at(-1).route, '/git/refs');
  const retry = mockGitHub([
    mainRef(),
    ...emptyLists,
    existingRef,
    compare(),
    mainRef(),
    existingRef,
    ['POST', '/pulls', new Error('HTTP 502')],
  ]);
  await assert.rejects(publishCatalogRefresh(retry.api, plan), /HTTP 502/);
  const recovered = mockGitHub([
    mainRef(),
    ...emptyLists,
    existingRef,
    compare(),
    mainRef(),
    existingRef,
    ['POST', '/pulls', pull()],
  ]);
  assert.match(
    await publishCatalogRefresh(recovered.api, plan),
    /Opened catalog PR #42/,
  );
  assert.deepEqual(
    recovered.calls
      .filter(({ method }) => method === 'POST')
      .map(({ route }) => route),
    ['/pulls'],
  );
});

test('skips stale main without publishing a PR', async () => {
  const stale = mockGitHub([mainRef(parent)]);
  assert.match(
    await publishCatalogRefresh(stale.api, plan),
    /advanced before publication/,
  );
  assert.equal(stale.calls.length, 1);

  const advanced = mockGitHub([
    mainRef(),
    ...emptyLists,
    ['GET', ref, null],
    ...successfulWrites,
    mainRef(parent),
  ]);
  assert.match(
    await publishCatalogRefresh(advanced.api, plan),
    /advanced before PR creation/,
  );
  assert.equal(advanced.calls.at(-1).route, '/git/ref/heads/main');
});

test('does not mistake a fork pull request for the app-owned catalog PR', async () => {
  const fork = pull();
  fork.head.repo.full_name = 'fork/smrt';
  const { api } = mockGitHub([
    mainRef(),
    ['GET', openList, [fork]],
    ['GET', history, []],
    existingRef,
    compare(),
    mainRef(),
    existingRef,
    ['POST', '/pulls', pull()],
  ]);
  assert.match(await publishCatalogRefresh(api, plan), /Opened catalog PR #42/);
});
