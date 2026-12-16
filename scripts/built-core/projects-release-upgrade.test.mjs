/**
 * Release rehearsal on a real PostgreSQL server. Build this checkout (or set
 * SMRT_PROJECTS_CANDIDATE_ROOT to a built candidate) and clean v0.78.10, then run:
 *
 * SMRT_PROJECTS_PRIOR_ROOT=<built v0.78.10 checkout> \
 * SMRT_TEST_POSTGRES_URL=<disposable server URL with CREATEDB> \
 * node --test scripts/built-core/projects-release-upgrade.test.mjs
 * Set SMRT_PROJECTS_FULL_PHASE_A=1 for the combined release candidate.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dropScratchDatabase } from '../../packages/core/src/__tests__/fixtures/postgres-scratch-database.ts';
import {
  connectPostgres,
  globalProviderProjectId,
  ids,
  loadMigrationBuild,
  migrateSchema,
  providerProjectId,
  tenantA,
  tenantB,
  trackerMetadata,
} from '../lib/projects-release-upgrade-fixture.mjs';

const candidateRoot = resolve(
  process.env.SMRT_PROJECTS_CANDIDATE_ROOT ??
    fileURLToPath(new URL('../..', import.meta.url)),
);
const priorRoot = process.env.SMRT_PROJECTS_PRIOR_ROOT;
const pgUrl = process.env.SMRT_TEST_POSTGRES_URL ?? process.env.DATABASE_URL;
const fullPhaseA = process.env.SMRT_PROJECTS_FULL_PHASE_A === '1';
const candidatePackage = (name) =>
  import(
    pathToFileURL(join(candidateRoot, 'packages', name, 'dist', 'index.js'))
      .href
  );

const preservedColumns = {
  projects: `id, tenant_id, slug, title, description, owner, url, kind,
    project_id, project_number, provider_type, token_config_key, statuses,
    fields, status_field_id, status_options, last_synced_at`,
  repositories: 'id, tenant_id, owner, name',
  project_repositories: 'id, tenant_id, project_id, repository_id, role',
  issues: 'id, tenant_id, project_id, repository_id, number, title, _meta_type',
  labels: 'id, project_id, repository_id, name',
  dns_zones: 'id, tenant_id, name',
  domains: 'id, tenant_id, zone_id, hostname',
  project_domains: 'id, tenant_id, project_id, domain_id, role',
  project_questions: 'id, tenant_id, meta_type, meta_id, prompt, status',
};

async function preservedRows(db) {
  const rows = {};
  for (const [table, columns] of Object.entries(preservedColumns)) {
    rows[table] = (
      await db.query(`SELECT ${columns} FROM ${table} ORDER BY id`)
    ).rows;
  }
  return rows;
}

async function catalogLinks(db) {
  return (
    await db.query(`
    SELECT child.relname AS child, src.attname AS column, parent.relname AS parent
    FROM pg_constraint AS fk
    JOIN pg_class AS child ON fk.conrelid = child.oid
    JOIN pg_class AS parent ON fk.confrelid = parent.oid
    JOIN pg_namespace AS ns ON ns.oid = child.relnamespace
    JOIN pg_attribute AS src ON src.attrelid = child.oid AND src.attnum = ANY(fk.conkey)
    WHERE fk.contype = 'f' AND ns.nspname = 'public'
      AND child.relname IN ('project_boards', 'project_repositories', 'project_domains', 'issues', 'labels')
    ORDER BY 1, 2, 3
  `)
  ).rows;
}

async function boardRows(db) {
  return (
    await db.query(`
    SELECT id, tenant_id, project_id, provider_project_id, provider_type, is_default,
           title, description, owner, url,
           project_number::integer, token_config_key, statuses::jsonb,
           fields::jsonb, status_field_id, status_options::jsonb, last_synced_at
    FROM project_boards ORDER BY project_id
  `)
  ).rows;
}

function proveBoards(boards) {
  assert.deepEqual(
    boards.map(({ project_id, tenant_id, provider_project_id, is_default }) => [
      project_id,
      tenant_id,
      provider_project_id,
      is_default,
    ]),
    [
      [ids.trackedA, tenantA, providerProjectId, true],
      [ids.trackedB, tenantB, providerProjectId, true],
      [ids.trackedGlobal, null, globalProviderProjectId, true],
      [ids.incomplete, tenantA, '', true],
    ],
  );
  assert.equal(new Set(boards.map(({ id }) => id)).size, boards.length);
  const storedMetadata = Object.fromEntries(
    Object.keys(trackerMetadata).map((key) => [key, boards[0][key]]),
  );
  storedMetadata.last_synced_at = new Date(
    storedMetadata.last_synced_at,
  ).toISOString();
  assert.deepEqual(storedMetadata, trackerMetadata);
  assert.equal(boards[3].status_field_id, 'field-incomplete');
}

async function proveIntegratedProjectFields(db, projects, withTenant, api) {
  const columns = (
    await db.query(`
    SELECT table_name, column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND (
      (table_name = 'projects' AND column_name IN (
        'project_type_key', 'capability_overrides', 'external_project_ref'
      )) OR (table_name = 'project_questions' AND column_name = 'external_project_ref')
    )
  `)
  ).rows;
  const types = Object.fromEntries(
    columns.map(({ table_name, column_name, data_type, is_nullable }) => [
      `${table_name}.${column_name}`,
      [data_type, is_nullable],
    ]),
  );
  const projectRefColumn = types['projects.external_project_ref'];
  assert.ok(['json', 'jsonb'].includes(projectRefColumn?.[0]));
  assert.deepEqual(types, {
    'projects.project_type_key': ['text', 'YES'],
    'projects.capability_overrides': ['text', 'YES'],
    'projects.external_project_ref': [projectRefColumn[0], 'YES'],
    'project_questions.external_project_ref': ['text', 'YES'],
  });
  const oldProjects = (
    await db.query(
      'SELECT project_type_key, capability_overrides, external_project_ref FROM projects',
    )
  ).rows;
  assert.equal(oldProjects.length, 6);
  for (const row of oldProjects)
    assert.deepEqual(row, {
      project_type_key: null,
      capability_overrides: null,
      external_project_ref: null,
    });
  const oldQuestions = (
    await db.query('SELECT id, external_project_ref FROM project_questions')
  ).rows;
  assert.deepEqual(oldQuestions, [
    { id: ids.legacyQuestion, external_project_ref: null },
  ]);

  const {
    createDefaultProjectTypeRegistry,
    withProjectTypeRegistry,
    ProjectQuestionsService,
    ProjectQuestionNotFoundError,
  } = api;
  const registry = createDefaultProjectTypeRegistry({
    capabilities: [
      { key: 'fixture-reports', permission: 'fixture.reports.read' },
    ],
    types: [
      {
        key: 'fixture-production',
        label: 'Fixture production',
        capabilities: ['questions'],
      },
    ],
  });
  const target = {
    type: '@happyvertical/smrt-projects:Project',
    id: ids.mirror,
  };
  const externalProjectRef = {
    product: 'fixture-destination',
    tenantId: tenantB,
    projectId: randomUUID(),
    projectTypeKey: 'future-destination-type',
  };
  const capabilityOverrides = {
    enable: ['fixture-reports'],
    disable: ['questions'],
  };

  const updated = await withTenant({ tenantId: tenantA }, () =>
    withProjectTypeRegistry(tenantA, registry, async () => {
      const project = await projects.findById(ids.mirror);
      assert.ok(project);
      project.projectTypeKey = 'fixture-production';
      project.setCapabilityOverrides(capabilityOverrides);
      project.externalProjectRef = externalProjectRef;
      await project.save();
      return project;
    }),
  );
  await withTenant({ tenantId: tenantB }, async () => {
    assert.equal(await projects.findById(ids.mirror), null);
    await assert.rejects(updated.save(), /outside the active tenant/);
  });
  await withTenant({ tenantId: tenantA }, async () => {
    const reloaded = await projects.findById(ids.mirror);
    assert.ok(reloaded);
    assert.equal(reloaded.kind, 'internal');
    assert.deepEqual(reloaded.getProjectTypeSelection(), {
      projectTypeKey: 'fixture-production',
      capabilityOverrides,
    });
    assert.deepEqual(reloaded.externalProjectRef, externalProjectRef);
  });

  const questions = await ProjectQuestionsService.create(
    { db },
    { authorize: () => true },
  );
  const actor = { type: 'user', id: randomUUID() };
  const source = { actor, tenantId: tenantA };
  const destination = { actor, tenantId: tenantB };
  const legacy = await questions.get(source, ids.legacyQuestion);
  assert.equal(legacy.prompt, 'A question asked before the upgrade');
  assert.equal(legacy.externalProjectRef, undefined);
  const { question } = await questions.ask(source, {
    target,
    prompt: 'A correlated question asked after the upgrade',
    externalProjectRef,
  });
  assert.deepEqual(
    (await questions.get(source, question.id)).externalProjectRef,
    externalProjectRef,
  );
  await assert.rejects(
    questions.get(destination, question.id),
    ProjectQuestionNotFoundError,
  );
}

test('populated v0.78.10 PostgreSQL upgrades twice with project identity and tenant isolation', {
  skip:
    !priorRoot &&
    'Set SMRT_PROJECTS_PRIOR_ROOT to run the prior-release rehearsal',
  timeout: 240_000,
}, async () => {
  assert.ok(
    pgUrl,
    'Set SMRT_TEST_POSTGRES_URL to the release proof PostgreSQL server',
  );
  const trackedCheckout = resolve(priorRoot);
  const database = `smrt_phase_a_${randomUUID().replaceAll('-', '')}`;
  const scratchUrl = new URL(pgUrl);
  scratchUrl.pathname = `/${database}`;
  const admin = await connectPostgres(candidateRoot, pgUrl);
  let db;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE ${database}`);
    created = true;
    const fixture = new URL(
      '../lib/projects-release-upgrade-fixture.mjs',
      import.meta.url,
    );
    // Registry definitions and SDK pools never cross from the prior process.
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        'const { seedPriorRelease } = await import(process.argv[1]); await seedPriorRelease(process.cwd(), process.env.SMRT_PROJECTS_FIXTURE_URL);',
        fixture.href,
      ],
      {
        cwd: trackedCheckout,
        env: { ...process.env, SMRT_PROJECTS_FIXTURE_URL: scratchUrl.href },
        timeout: 120_000,
        stdio: 'inherit',
      },
    );

    db = await connectPostgres(candidateRoot, scratchUrl.href);
    const prior = await preservedRows(db);
    assert.equal(prior.projects.length, 6);
    assert.equal(prior.project_repositories[0].project_id, ids.mirror);
    assert.equal(prior.project_domains[0].project_id, ids.mirror);
    assert.equal(prior.issues[0].project_id, ids.trackedA);
    assert.equal(prior.labels[0].project_id, ids.trackedA);
    const priorLinks = await catalogLinks(db);
    assert.ok(
      priorLinks.some(
        ({ child, column, parent }) =>
          child === 'project_repositories' &&
          column === 'project_id' &&
          parent === 'projects',
      ),
    );
    const defaults = (
      await db.query(
        `
      SELECT project_id, provider_type, token_config_key, project_number::integer,
             statuses::jsonb, fields::jsonb, status_field_id, status_options::jsonb
      FROM projects WHERE id = $1
    `,
        [ids.mirror],
      )
    ).rows[0];
    assert.deepEqual(defaults, {
      project_id: '',
      provider_type: 'github',
      token_config_key: 'GITHUB_TOKEN',
      project_number: 0,
      statuses: [],
      fields: [],
      status_field_id: '',
      status_options: {},
    });

    const build = await loadMigrationBuild(candidateRoot);
    await migrateSchema(build, db, 'phase_a_upgrade_first');
    assert.equal(
      (
        await db.query(
          "SELECT to_regclass('public.project_boards')::text AS relation",
        )
      ).rows[0].relation,
      'project_boards',
      'Candidate migration did not create the ProjectBoard schema',
    );
    const projectsApi = await candidatePackage('projects');
    const {
      migrateProjectBoards,
      PROJECT_BOARDS_BACKFILL,
      ProjectBoardCollection,
      ProjectCollection,
    } = projectsApi;
    assert.deepEqual(await migrateProjectBoards(db), { ran: true, result: 4 });
    const firstBoards = await boardRows(db);
    proveBoards(firstBoards);
    const { title, description, owner, url } = firstBoards[0];
    assert.deepEqual(
      { title, description, owner, url },
      {
        title: 'Tenant A canonical title',
        description: 'Tenant A canonical description',
        owner: 'fictional-owner',
        url: 'https://boards.example.test/a',
      },
    );

    await migrateSchema(build, db, 'phase_a_upgrade_second');
    assert.equal((await migrateProjectBoards(db)).ran, false);
    assert.equal(
      await new build.BackfillTracker({ db }).isApplied(
        PROJECT_BOARDS_BACKFILL,
      ),
      true,
    );
    assert.deepEqual(await preservedRows(db), prior);
    const upgradedLinks = await catalogLinks(db);
    for (const link of priorLinks)
      assert.ok(
        upgradedLinks.some(
          (current) =>
            current.child === link.child &&
            current.column === link.column &&
            current.parent === link.parent,
        ),
        `Lost ${link.child}.${link.column} -> ${link.parent}`,
      );
    assert.ok(
      upgradedLinks.some(
        ({ child, column, parent }) =>
          child === 'project_boards' &&
          column === 'project_id' &&
          parent === 'projects',
      ),
    );
    const nativeIds = (
      await db.query(
        `
      SELECT pg_typeof(projects.id)::text AS project,
             pg_typeof(project_boards.project_id)::text AS board_project,
             pg_typeof(project_boards.provider_project_id)::text AS provider_project
      FROM project_boards JOIN projects ON project_boards.project_id = projects.id
      WHERE projects.id = $1
    `,
        [ids.trackedA],
      )
    ).rows[0];
    assert.deepEqual(nativeIds, {
      project: 'uuid',
      board_project: 'uuid',
      provider_project: 'text',
    });
    assert.deepEqual(await boardRows(db), firstBoards);
    const pending = await build.getPendingSchemaStatements(db, {
      engineHint: 'postgres',
    });
    assert.equal(pending.hasManualDrift, false);
    assert.equal(pending.hasChanges, false);
    assert.deepEqual(pending.statements, []);

    const { enableTenancy, disableTenancy, withTenant } =
      await candidatePackage('tenancy');
    enableTenancy();
    try {
      const projects = await ProjectCollection.create({ db });
      const boards = await ProjectBoardCollection.create({ db });
      await withTenant({ tenantId: tenantA }, async () => {
        assert.equal((await projects.findById(ids.trackedA))?.id, ids.trackedA);
        assert.equal(
          (await boards.findById(firstBoards[0].id))?.projectId,
          ids.trackedA,
        );
        assert.equal(
          (
            await boards.findByProviderProjectId(
              providerProjectId,
              tenantA,
              'github',
            )
          )?.projectId,
          ids.trackedA,
        );
        assert.equal(await projects.findById(ids.trackedB), null);
        assert.equal(await boards.findById(firstBoards[1].id), null);
        assert.equal(await boards.findById(firstBoards[2].id), null);
        assert.equal(await boards.resolve(ids.mirror, tenantA), null);
        const incomplete = await boards.resolve(ids.incomplete, tenantA);
        assert.ok(incomplete);
        await assert.rejects(incomplete.getClient(), /no provider project ID/);
      });
      await withTenant({ tenantId: tenantB }, async () => {
        assert.equal(
          (
            await boards.findByProviderProjectId(
              providerProjectId,
              tenantB,
              'github',
            )
          )?.projectId,
          ids.trackedB,
        );
        assert.equal(await projects.findById(ids.trackedA), null);
        assert.equal(await boards.findById(firstBoards[0].id), null);
      });
      if (fullPhaseA)
        await proveIntegratedProjectFields(
          db,
          projects,
          withTenant,
          projectsApi,
        );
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
