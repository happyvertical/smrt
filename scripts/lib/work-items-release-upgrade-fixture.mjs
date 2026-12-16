/** Isolate registries and SQL pools when rehearsing the published and Phase A builds. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  connectPostgres,
  ids,
  insert,
  loadMigrationBuild,
  migrateSchema,
  seedPriorRelease,
  tenantA,
  tenantB,
} from './projects-release-upgrade-fixture.mjs';

export const PHASE_A_COMMIT = 'b8f0570eedd0a959fbb9f224b988c9557049dc1f';

export const replacementIssueType = '@fixture/legacy:Issue';
export const archivedDiscussionType = '@fixture/legacy:HistoricalTask';
export const malformedDiscussionTypes = { emptyType: '', whitespaceType: ' \t ' };

export const workIds = Object.fromEntries(
  ['forgeIssue', 'forgePr', 'inferred', 'global', 'issueNote', 'prNote', 'globalNote', 'inconsistent', 'replacement', 'historical', 'historicalNote', 'emptyType', 'whitespaceType', 'malformedNote'].map(
    (name, i) => [name, `936e0aa1-2297-44cc-b925-${String(i + 1).padStart(12, '0')}`],
  ),
);

export const loadProjects = (root) =>
  import(pathToFileURL(join(root, 'packages/projects/dist/index.js')).href);

export async function populateLegacyWorkItems(db) {
  await db.transaction(async (tx) => {
    for (const [key, type, tenantId, repositoryId, projectId, number] of [
      ['forgeIssue', 'Issue', tenantA, ids.repository, ids.trackedA, 81],
      ['forgePr', 'PullRequest', tenantA, ids.repository, ids.trackedA, 81],
      ['inferred', 'Issue', null, ids.repository, null, 82],
      ['global', 'Issue', null, null, null, 83],
      ['inconsistent', 'Issue', tenantB, ids.repository, ids.trackedA, 84],
      ['replacement', replacementIssueType, tenantA, ids.repository, ids.trackedA, 85],
      ['historical', archivedDiscussionType, tenantA, null, ids.trackedA, 86],
      ['emptyType', malformedDiscussionTypes.emptyType, tenantA, null, ids.trackedA, 87],
      ['whitespaceType', malformedDiscussionTypes.whitespaceType, tenantA, null, ids.trackedA, 88],
    ]) {
      await insert(tx, 'issues', {
        id: workIds[key],
        slug: key,
        tenant_id: tenantId,
        repository_id: repositoryId,
        project_id: projectId,
        number,
        title: `Legacy ${key}`,
        _meta_type: type === 'Issue' || type === 'PullRequest' ? `@happyvertical/smrt-projects:${type}` : type,
        ...(type === 'PullRequest' ? { head_ref: 'fixture-branch', base_ref: 'main' } : {}),
      });
    }
    for (const [note, owner, tenant] of [
      ['issueNote', 'forgeIssue', tenantA],
      ['prNote', 'forgePr', tenantA],
      ['globalNote', 'global', null],
      ['historicalNote', 'historical', tenantA],
      ['malformedNote', 'whitespaceType', tenantA],
    ]) {
      await insert(tx, 'comments', {
        id: workIds[note],
        slug: note,
        issue_id: workIds[owner],
        tenant_id: tenant,
        body: `Legacy ${note}`,
      });
    }
  });
}

export async function runBaseline(step, root, url) {
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      'const { baseline } = await import(process.argv[1]); await baseline(process.argv[2], process.cwd(), process.env.SMRT_WORK_ITEMS_FIXTURE_URL);',
      import.meta.url,
      step,
    ],
    {
      cwd: root,
      env: { ...process.env, SMRT_WORK_ITEMS_FIXTURE_URL: url },
      stdio: 'inherit',
      timeout: 120_000,
    },
  );
}

export async function baseline(step, root, url) {
  if (step === 'prior') {
    await seedPriorRelease(root, url);
    const db = await connectPostgres(root, url);
    try {
      await populateLegacyWorkItems(db);
    } finally {
      await db.close();
    }
    return;
  }
  assert.equal(step, 'phase-a');
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  assert.equal(git('rev-parse', 'HEAD'), PHASE_A_COMMIT);
  assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
  const db = await connectPostgres(root, url);
  try {
    await migrateSchema(await loadMigrationBuild(root), db, 'phase_a_exact');
    const { migrateProjectBoards } = await loadProjects(root);
    assert.deepEqual(await migrateProjectBoards(db), { ran: true, result: 4 });
    assert.equal((await db.query("SELECT to_regclass('public.work_items') AS name")).rows[0].name, null);
  } finally {
    await db.close();
  }
}
