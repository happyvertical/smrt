/** Populate a scratch database using the prior release's shipped model schema. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PRIOR_RELEASE = '0.78.10';
export const PRIOR_COMMIT = '32886b55a28b31212fd949f0d0d0ffc9e52ac822';
const PUBLISHED_RELEASES = new Map([
  [PRIOR_COMMIT, PRIOR_RELEASE],
  ['fb8e99f1ef939372aac6f00ef4b4d0c71e753625', '0.78.11'],
]);
const appPackages = ['core', 'projects', 'sites', 'users'];

export const tenantA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const tenantB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const ids = Object.fromEntries(
  [
    'trackedA',
    'trackedB',
    'trackedGlobal',
    'incomplete',
    'mirror',
    'boardless',
    'repository',
    'repositoryLink',
    'issue',
    'label',
    'zone',
    'domain',
    'domainLink',
    'legacyQuestion',
  ].map((name, index) => [
    name,
    `00000000-0000-4000-8000-${(index + 1).toString().padStart(12, '0')}`,
  ]),
);

export const providerProjectId = 'PVT_opaque-shared-provider-id';
export const globalProviderProjectId = 'PVT_opaque-global-provider-id';
export const trackerMetadata = {
  project_number: 42,
  provider_type: 'github',
  token_config_key: 'SMRT_TEST_BOARD_TOKEN_KEY',
  statuses: [{ id: 'option-a', name: 'Review', color: 'PURPLE' }],
  fields: [{ id: 'field-priority', name: 'Priority', type: 'text' }],
  status_field_id: 'field-status',
  status_options: { Review: 'option-a' },
  last_synced_at: '2024-03-04T05:06:07.000Z',
};

export async function connectPostgres(root, url) {
  const sqlPackage = findPackageJSON(
    '@happyvertical/sql',
    pathToFileURL(join(root, 'packages/cli/package.json')).href,
  );
  assert.ok(sqlPackage, 'Install the workspace dependencies first');
  const sqlEntry = JSON.parse(readFileSync(sqlPackage, 'utf8')).exports['.']
    .import;
  const { getDatabase } = await import(
    pathToFileURL(resolve(dirname(sqlPackage), sqlEntry)).href
  );
  return getDatabase({ type: 'postgres', url });
}

export async function loadMigrationBuild(root) {
  const { loadBuild, registerBuiltManifest } = await import(
    pathToFileURL(join(root, 'scripts/lib/release-upgrade-gate.mjs')).href
  );
  const build = await loadBuild(root, { manifests: false });
  build.ObjectRegistry.clear();
  // Model the same app in both versions. Register the shipped manifests for
  // its projects, linked sites and tenants, independently of which unrelated
  // optional packages happen to have build outputs in either checkout.
  for (const name of appPackages) {
    const file = join(root, 'packages', name, 'dist', 'manifest.json');
    registerBuiltManifest(build, JSON.parse(readFileSync(file, 'utf8')), file);
  }
  return build;
}

export async function migrateSchema(build, db, name) {
  const result = await build.migrateSmrtSchemas({
    db,
    packageName: '@happyvertical/smrt-release-proof',
    engineHint: 'postgres',
    name,
    version: build.release,
    postgresSafe: false,
    useConcurrentIndexes: false,
  });
  if (result.refused) {
    const { headline, stopLines } = build.describeMigrationRefusal(result);
    throw new Error([`${name}: ${headline}`, ...stopLines].join('\n'));
  }
  assert.equal(
    result.hasManualDrift,
    false,
    result.unactionableChanges
      .map(({ table, name, type }) => `${table}.${name ?? '(table)'}: ${type}`)
      .join('\n'),
  );
}

// All identifiers are from the literal fixture below. Bind the row data and omit
// unspecified columns so the prior release supplies its own defaults.
export async function insert(db, table, row) {
  const columns = Object.keys(row);
  await db.query(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})`,
    Object.values(row).map((value) =>
      value && typeof value === 'object' ? JSON.stringify(value) : value,
    ),
  );
}

async function populatePriorSchema(db) {
  await db.transaction(async (tx) => {
    for (const [slug, id] of [
      ['tenant-a', tenantA],
      ['tenant-b', tenantB],
    ]) {
      await insert(tx, 'tenants', {
        id,
        slug,
        name: slug,
        _meta_type: '@happyvertical/smrt-users:Tenant',
      });
    }
    const projects = [
      {
        id: ids.trackedA,
        slug: 'tracked-a',
        tenant_id: tenantA,
        title: 'Tenant A canonical title',
        kind: 'client',
        owner: 'fictional-owner',
        description: 'Tenant A canonical description',
        url: 'https://boards.example.test/a',
        project_id: providerProjectId,
        ...trackerMetadata,
      },
      {
        id: ids.trackedB,
        slug: 'tracked-b',
        tenant_id: tenantB,
        title: 'Tenant B canonical title',
        kind: 'product',
        project_id: providerProjectId,
      },
      {
        id: ids.trackedGlobal,
        slug: 'tracked-global',
        tenant_id: null,
        title: 'Global tracker',
        project_id: globalProviderProjectId,
      },
      {
        id: ids.incomplete,
        slug: 'incomplete',
        tenant_id: tenantA,
        title: 'Incomplete tracker',
        provider_type: 'jira',
        status_field_id: 'field-incomplete',
      },
      {
        id: ids.mirror,
        slug: 'mirror',
        tenant_id: tenantA,
        title: 'Workspace mirror',
        kind: 'internal',
        owner: 'work-fixture',
        description: 'Header and relations only',
        url: 'https://workspace.example.test/project',
      },
      {
        id: ids.boardless,
        slug: 'boardless',
        tenant_id: tenantB,
        title: 'Boardless project',
      },
    ];
    for (const row of projects) await insert(tx, 'projects', row);

    await insert(tx, 'repositories', {
      id: ids.repository,
      slug: 'repository',
      tenant_id: tenantA,
      owner: 'fixture',
      name: 'repository',
    });
    await insert(tx, 'project_repositories', {
      id: ids.repositoryLink,
      slug: 'repository-link',
      tenant_id: tenantA,
      project_id: ids.mirror,
      repository_id: ids.repository,
      role: 'shared-library',
    });
    await insert(tx, 'issues', {
      id: ids.issue,
      slug: 'project-native-issue',
      tenant_id: tenantA,
      project_id: ids.trackedA,
      number: 17,
      title: 'Native issue',
      _meta_type: '@happyvertical/smrt-projects:Issue',
    });
    await insert(tx, 'labels', {
      id: ids.label,
      slug: 'project-label',
      project_id: ids.trackedA,
      name: 'Fixture label',
    });
    await insert(tx, 'dns_zones', {
      id: ids.zone,
      slug: 'zone',
      tenant_id: tenantA,
      name: 'example.test',
    });
    await insert(tx, 'domains', {
      id: ids.domain,
      slug: 'domain',
      tenant_id: tenantA,
      zone_id: ids.zone,
      hostname: 'workspace.example.test',
    });
    await insert(tx, 'project_domains', {
      id: ids.domainLink,
      slug: 'domain-link',
      tenant_id: tenantA,
      project_id: ids.mirror,
      domain_id: ids.domain,
      role: 'production',
    });
    await insert(tx, 'project_questions', {
      id: ids.legacyQuestion,
      slug: 'legacy-project-question',
      tenant_id: tenantA,
      meta_type: '@happyvertical/smrt-projects:Project',
      meta_id: ids.mirror,
      role: 'question',
      prompt: 'A question asked before the upgrade',
      question_options: '[]',
      context_references: '[]',
    });
  });
}

export async function seedPriorRelease(root, url) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const release = PUBLISHED_RELEASES.get(head);
  assert.ok(release, 'Build the clean v0.78.10 or v0.78.11 checkout first');
  const dirty = execFileSync(
    'git',
    ['status', '--porcelain', '--untracked-files=no'],
    {
      cwd: root,
      encoding: 'utf8',
    },
  );
  assert.equal(dirty, '', 'Prior release has modified tracked sources');
  for (const name of appPackages) {
    const metadata = JSON.parse(
      readFileSync(join(root, 'packages', name, 'package.json'), 'utf8'),
    );
    const manifest = JSON.parse(
      readFileSync(
        join(root, 'packages', name, 'dist', 'manifest.json'),
        'utf8',
      ),
    );
    assert.equal(metadata.version, release);
    assert.equal(
      manifest.packageName,
      metadata.name,
      `Rebuild the ${name} manifest at v${PRIOR_RELEASE}`,
    );
    assert.equal(
      manifest.packageVersion,
      release,
      `Rebuild the ${name} manifest at v${PRIOR_RELEASE}`,
    );
  }

  const build = await loadMigrationBuild(root);
  const db = await connectPostgres(root, url);
  try {
    await migrateSchema(build, db, 'phase_a_prior_release');
    assert.equal(
      (
        await db.query(
          "SELECT to_regclass('public.project_boards') AS relation",
        )
      ).rows[0].relation,
      null,
    );
    await populatePriorSchema(db);
  } finally {
    await db.close();
  }
}
