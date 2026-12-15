/** Native PostgreSQL proof for the populated published → Phase A → A.5 path. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dropScratchDatabase } from '../../packages/core/src/__tests__/fixtures/postgres-scratch-database.ts';
import {
  connectPostgres,
  ids,
  loadMigrationBuild,
  migrateSchema,
  tenantA,
  tenantB,
} from '../lib/projects-release-upgrade-fixture.mjs';
import {
  archivedDiscussionType,
  loadProjects,
  malformedDiscussionTypes,
  replacementIssueType,
  runBaseline,
  workIds,
} from '../lib/work-items-release-upgrade-fixture.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const prior = process.env.SMRT_PROJECTS_PRIOR_ROOT;
const phaseA = process.env.SMRT_PROJECTS_PHASE_A_ROOT;
const adminUrl = process.env.SMRT_TEST_POSTGRES_URL;

async function rows(db, sql, params = []) {
  return (await db.query(sql, ...params)).rows;
}

async function dependencies(db) {
  return {
    projects: await rows(db, 'SELECT id, tenant_id, title, kind FROM projects ORDER BY id'),
    boards: await rows(db, 'SELECT * FROM project_boards ORDER BY id'),
    repositories: await rows(db, 'SELECT * FROM project_repositories ORDER BY id'),
    domains: await rows(db, 'SELECT * FROM project_domains ORDER BY id'),
    labels: await rows(db, 'SELECT * FROM labels ORDER BY id'),
    questions: await rows(db, 'SELECT * FROM project_questions ORDER BY id'),
    links: await rows(db, `
      SELECT conrelid::regclass::text AS source, pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE contype = 'f' AND conrelid IN (
        'project_boards'::regclass, 'project_repositories'::regclass, 'project_domains'::regclass
      )
      ORDER BY 1, 2
    `),
  };
}

async function upgradedItems(db) {
  return {
    work: await rows(db, 'SELECT id, tenant_id, project_id, repository_id, number::integer, title FROM work_items ORDER BY id'),
    pull: await rows(db, 'SELECT id, tenant_id, project_id, repository_id, number::integer, head_ref, base_ref FROM pull_requests ORDER BY id'),
    comments: await rows(db, 'SELECT id, body, work_item_id, pull_request_id FROM work_item_comments ORDER BY id'),
  };
}

test('populated published and Phase A PostgreSQL artifacts upgrade twice with WorkItem identity', {
  skip: !prior && !phaseA && 'Set both built baseline roots to run native PostgreSQL rehearsal',
  timeout: 240_000,
}, async () => {
  assert.ok(prior && phaseA && adminUrl, 'Set SMRT_PROJECTS_PRIOR_ROOT, SMRT_PROJECTS_PHASE_A_ROOT and SMRT_TEST_POSTGRES_URL');
  const database = `smrt_phase_a5_${randomUUID().replaceAll('-', '')}`;
  const scratch = new URL(adminUrl);
  scratch.pathname = `/${database}`;
  const admin = await connectPostgres(root, adminUrl);
  let db;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE ${database}`);
    created = true;
    await runBaseline('prior', prior, scratch.href);
    await runBaseline('phase-a', phaseA, scratch.href);
    db = await connectPostgres(root, scratch.href);
    const before = await dependencies(db);
    assert.equal(before.projects.length, 6);
    assert.equal(before.boards.length, 4);
    assert.equal(before.repositories[0].project_id, ids.mirror);
    assert.equal(before.domains[0].project_id, ids.mirror);
    const build = await loadMigrationBuild(root);
    const api = await loadProjects(root);

    await migrateSchema(build, db, 'phase_a5_first');
    const empty = await upgradedItems(db);
    const legacyReplacements = { [replacementIssueType]: 'Issue' };
    const disposition = { legacyReplacements, archiveDiscriminators: [archivedDiscussionType] };
    const marker = () => rows(db, 'SELECT name FROM _smrt_backfills WHERE name = $1', [api.WORK_ITEMS_BACKFILL]);
    await assert.rejects(api.migrateWorkItems(db), /Unclassified legacy discussion discriminator "@fixture\/legacy:Issue"/);
    assert.deepEqual(await upgradedItems(db), empty);
    await assert.rejects(
      api.migrateWorkItems(db, { legacyReplacements }),
      /Unclassified legacy discussion discriminator "@fixture\/legacy:HistoricalTask"/,
    );
    assert.deepEqual(await upgradedItems(db), empty);
    for (const raw of Object.values(malformedDiscussionTypes)) {
      await assert.rejects(
        api.migrateWorkItems(db, disposition),
        (error) => error.message.startsWith(`Unclassified legacy discussion discriminator ${JSON.stringify(raw)}.`),
      );
      assert.deepEqual(await upgradedItems(db), empty);
      assert.deepEqual(await marker(), []);
      disposition.archiveDiscriminators.push(raw);
    }
    await db.query(`
      CREATE FUNCTION smrt_proof_reject_copy() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'fixture rejected migration comment';
      END;
      $$
    `);
    await db.query(`
      CREATE TRIGGER smrt_proof_reject_copy BEFORE INSERT ON work_item_comments
      FOR EACH ROW EXECUTE FUNCTION smrt_proof_reject_copy()
    `);
    try {
      await assert.rejects(api.migrateWorkItems(db, disposition), /fixture rejected migration comment/);
      assert.deepEqual(await upgradedItems(db), empty);
    } finally {
      await db.query('DROP TRIGGER smrt_proof_reject_copy ON work_item_comments');
      await db.query('DROP FUNCTION smrt_proof_reject_copy()');
    }
    await api.migrateWorkItems(db, disposition);
    assert.deepEqual(await marker(), [{ name: api.WORK_ITEMS_BACKFILL }]);
    const first = await upgradedItems(db);
    assert.deepEqual(first.work.map((item) => item.id), [ids.issue, workIds.forgeIssue, workIds.inferred, workIds.replacement]);
    assert.equal(first.work[0].project_id, ids.trackedA);
    assert.equal(first.work[1].repository_id, ids.repository);
    assert.equal(first.work[2].tenant_id, tenantA);
    assert.equal(first.work[2].project_id, null);
    assert.deepEqual(first.pull, [{
      id: workIds.forgePr,
      tenant_id: tenantA,
      project_id: ids.trackedA,
      repository_id: ids.repository,
      number: 81,
      head_ref: 'fixture-branch',
      base_ref: 'main',
    }]);
    assert.deepEqual(first.comments, [
      { id: workIds.issueNote, body: 'Legacy issueNote', work_item_id: workIds.forgeIssue, pull_request_id: null },
      { id: workIds.prNote, body: 'Legacy prNote', work_item_id: null, pull_request_id: workIds.forgePr },
    ]);
    assert.deepEqual(await rows(db, 'SELECT id, tenant_id FROM issues WHERE id = $1', [workIds.global]), [
      { id: workIds.global, tenant_id: null },
    ]);
    assert.equal((await rows(db, 'SELECT issue_id FROM comments WHERE id = $1', [workIds.globalNote]))[0].issue_id, workIds.global);
    assert.deepEqual(await rows(db, 'SELECT id, tenant_id, _meta_type FROM issues WHERE id = $1', [workIds.historical]), [
      { id: workIds.historical, tenant_id: tenantA, _meta_type: archivedDiscussionType },
    ]);
    assert.equal((await rows(db, 'SELECT issue_id FROM comments WHERE id = $1', [workIds.historicalNote]))[0].issue_id, workIds.historical);

    await migrateSchema(build, db, 'phase_a5_second');
    assert.equal((await api.migrateWorkItems(db, disposition)).ran, false);
    assert.deepEqual(await upgradedItems(db), first);
    assert.deepEqual(await dependencies(db), before);
    for (const [key, raw] of Object.entries(malformedDiscussionTypes)) {
      assert.deepEqual(await rows(db, 'SELECT id, tenant_id, _meta_type FROM issues WHERE id = $1', [workIds[key]]), [
        { id: workIds[key], tenant_id: tenantA, _meta_type: raw },
      ]);
    }
    assert.deepEqual(await rows(db, 'SELECT issue_id, tenant_id, body FROM comments WHERE id = $1', [workIds.malformedNote]), [
      { issue_id: workIds.whitespaceType, tenant_id: tenantA, body: 'Legacy malformedNote' },
    ]);
    const columns = await rows(db, `
      SELECT column_name AS name, udt_name AS type, is_nullable = 'YES' AS optional
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'work_items'
        AND column_name IN ('id', 'tenant_id', 'project_id')
      ORDER BY column_name`);
    assert.deepEqual(columns, [
      { name: 'id', type: 'uuid', optional: false },
      { name: 'project_id', type: 'uuid', optional: true },
      { name: 'tenant_id', type: 'uuid', optional: false },
    ]);
    const pending = await build.getPendingSchemaStatements(db, { engineHint: 'postgres' });
    assert.equal(pending.hasManualDrift, false);
    assert.deepEqual(pending.statements, []);

    const { enableTenancy, disableTenancy, withTenant } = await import('../../packages/tenancy/dist/index.js');
    enableTenancy();
    try {
      const issues = await api.IssueCollection.create({ db });
      const pulls = await api.PullRequestCollection.create({ db });
      const comments = await api.CommentCollection.create({ db });
      await withTenant({ tenantId: tenantA }, async () => {
        const issue = await issues.findByNumber(ids.repository, 81);
        const pull = await pulls.findByNumber(ids.repository, 81);
        assert.equal(issue?.id, workIds.forgeIssue);
        assert.equal((await issues.findByNumber(ids.repository, 85))?.id, workIds.replacement);
        assert.equal(pull?.id, workIds.forgePr);
        assert.equal((await issue.loadRelated('projectId'))?.id, ids.trackedA);
        assert.equal((await issue.loadRelated('repositoryId'))?.id, ids.repository);
        await issue.getRepository();
        await pull.getRepository();
        assert.equal(issue.getUrl(), 'https://github.com/fixture/repository/issues/81');
        assert.equal(pull.getUrl(), 'https://github.com/fixture/repository/pull/81');
        assert.equal(await issues.findById(workIds.global), null);
        assert.equal(await issues.findById(workIds.inconsistent), null);
        assert.equal(await issues.findById(workIds.historical), null);
        assert.equal(await comments.findById(workIds.historicalNote), null);
        assert.equal(await issues.findById(workIds.emptyType), null);
        assert.equal(await issues.findById(workIds.whitespaceType), null);
        assert.equal(await comments.findById(workIds.malformedNote), null);
        assert.equal(await comments.findById(workIds.globalNote), null);
        assert.equal(await issues.findById(workIds.forgePr), null);
        assert.equal(await pulls.findById(workIds.forgeIssue), null);
        const note = await comments.findById(workIds.issueNote);
        assert.equal((await note?.loadRelated('workItemId'))?.id, workIds.forgeIssue);
      });
      await withTenant({ tenantId: tenantB }, async () => {
        assert.equal(await issues.findById(workIds.forgeIssue), null);
        assert.equal(await pulls.findById(workIds.forgePr), null);
        assert.equal(await comments.findById(workIds.issueNote), null);
        const foreignLink = new api.Comment({ db, tenantId: tenantB, workItemId: workIds.forgeIssue });
        assert.equal(await foreignLink.loadRelated('workItemId'), null);
        assert.equal(await issues.findById(workIds.global), null);
        assert.equal(await issues.findById(workIds.inconsistent), null);
        assert.equal(await issues.findById(workIds.historical), null);
        assert.equal(await comments.findById(workIds.historicalNote), null);
        assert.equal(await comments.findById(workIds.globalNote), null);
      });
    } finally {
      disableTenancy();
    }
  } finally {
    try {
      await db?.close();
      if (created) await dropScratchDatabase(admin, database);
    } finally {
      await admin.close();
    }
  }
});
