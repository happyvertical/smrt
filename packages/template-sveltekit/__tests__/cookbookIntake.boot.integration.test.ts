// Boot and migration for document intake, through the real activation path
// (a compiled host with a generated activation manifest). The intake closure
// is additive and forward-only: booting a profile that lacks its tables creates
// them, leaves every other table's rows alone, a second boot changes nothing,
// and a build that does not know the models still boots a profile that has them.
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { INTAKE_MODEL_IDS } from '../host/intake-models.js';
import { uploadFile } from './support/intakeRequests.js';
import {
  application,
  compileFixture,
  type Fixture,
} from './support/nativeCookbookApp.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

/** The build before intake had none of ingestion's models; assets and tags it already had. */
const INGESTION_MODEL_IDS = INTAKE_MODEL_IDS.filter((id) =>
  id.startsWith('@happyvertical/smrt-ingestion:'),
);
const INTAKE_TABLES = [
  'intake_actions',
  'intake_analyses',
  'intake_analysis_attempts',
  'intake_deletions',
  'intake_dispatches',
  'intake_dispositions',
  'intake_evidence',
  'intake_executions',
  'intake_feedback',
  'intake_items',
  'intake_plans',
  'intake_proposals',
  'intake_review_decisions',
];
const STORAGE_TABLES = [
  'asset_associations',
  'asset_metafields',
  'asset_statuses',
  'asset_tags',
  'asset_types',
  'assets',
  'folders',
  'tag_aliases',
  'tags',
];
const TABLES = [...INTAKE_TABLES, ...STORAGE_TABLES];

let root: string;
let fixtureData: Fixture;
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-intake-boot-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});
afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

type Db = {
  query(sql: string, ...p: unknown[]): Promise<{ rows: any[] }>;
  tableExists(name: string): Promise<boolean>;
};
const tableNames = async (db: Db) =>
  (
    await db.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    )
  ).rows.map((row) => String(row.name));

/** Rows of the tables a boot must never touch: identity, access and app state. */
async function snapshot(db: Db) {
  const names = (await tableNames(db)).filter((name) =>
    /^(users|tenants|memberships|profiles|roles|role_permissions|_smrt_cookbook_host)$/.test(
      name,
    ),
  );
  const out: Record<string, { count: number; digest: string }> = {};
  for (const name of names) {
    const rows = (await db.query(`SELECT * FROM "${name}"`)).rows
      .map((r) => JSON.stringify(r))
      .sort();
    out[name] = {
      count: rows.length,
      digest: createHash('sha256').update(rows.join('\n')).digest('hex'),
    };
  }
  return out;
}

/** The owner's own upload, through the host's real handler. */
async function upload(
  app: Awaited<ReturnType<typeof application>>,
  pages: string[],
  name = 'invoice.pdf',
) {
  const response = await uploadFile(app, { pages, name });
  expect(response.status, await response.clone().text()).toBe(202);
  return ((await response.json()) as { id: string }).id;
}
const intakeRows = async (app: Awaited<ReturnType<typeof application>>) =>
  JSON.stringify(
    (
      await (
        await app.runtime().database()
      ).query(
        'SELECT id, receipt_state, delivery_key FROM intake_items ORDER BY id',
      )
    ).rows,
  );

it('the generated activation manifest registers the intake models, and no recipe or route for them', () => {
  const models = Object.keys(fixtureData.activationManifest.models);
  for (const id of INTAKE_MODEL_IDS) expect(models, id).toContain(id);
  expect(
    fixtureData.app.catalog.recipes.filter((recipe: { id: string }) =>
      recipe.id.startsWith('ingestion.'),
    ),
  ).toEqual([]);
});

it('boot adds the intake tables to a profile without them, leaves every other row alone, and is idempotent', async () => {
  let unknown: readonly string[] = [...INGESTION_MODEL_IDS];
  const app = await application(join(root, 'profile'), fixtureData, {
    unknownModels: () => unknown,
  });
  try {
    // A profile from before intake: this build did not register its models.
    const before = await app.runtime().database();
    for (const table of INTAKE_TABLES)
      expect(await before.tableExists(table), table).toBe(false);
    const baseline = await tableNames(before);
    const seeded = await snapshot(before);
    expect(Object.keys(seeded).length).toBeGreaterThan(3);

    unknown = [];
    await app.reopen();
    const first = await app.runtime().database();
    for (const table of TABLES)
      expect(await first.tableExists(table), table).toBe(true);
    // Only tables were added: every baseline table is still there, unchanged.
    const added = (await tableNames(first)).filter(
      (name) => !baseline.includes(name),
    );
    expect(added).toEqual(expect.arrayContaining(INTAKE_TABLES));
    expect(added.every((name) => TABLES.includes(name))).toBe(true);
    expect(await snapshot(first)).toEqual(seeded);

    // Use them, then boot twice more: rows survive, the schema is unchanged.
    const id = await upload(app, ['Invoice 4417']);
    const rows = await intakeRows(app);
    expect(rows).toContain(id);
    const schema = async () =>
      JSON.stringify(
        (
          await (
            await app.runtime().database()
          ).query(
            `SELECT name, sql FROM sqlite_master WHERE name IN (${TABLES.map(() => '?').join(',')}) ORDER BY name`,
            ...TABLES,
          )
        ).rows,
      );
    const shape = await schema();
    const used = await snapshot(await app.runtime().database());
    await app.reopen();
    await app.reopen();
    expect(await intakeRows(app)).toBe(rows);
    expect(await schema()).toBe(shape);
    expect(await snapshot(await app.runtime().database())).toEqual(used);
  } finally {
    await app.close();
  }
});

it('boot completes a partly present table set: missing tables appear, present ones keep every row', async () => {
  const app = await application(join(root, 'profile-partial'), fixtureData);
  try {
    const id = await upload(app, ['Keep me']);
    const db = await app.runtime().database();
    const before = await intakeRows(app);
    expect(before).toContain(id);
    // Some are present, some are not.
    for (const table of ['intake_feedback', 'intake_dispositions'])
      await db.query(`DROP TABLE IF EXISTS "${table}"`);
    expect(await db.tableExists('intake_items')).toBe(true);
    expect(await db.tableExists('intake_feedback')).toBe(false);

    await app.reopen();
    const booted = await app.runtime().database();
    for (const table of TABLES)
      expect(await booted.tableExists(table), table).toBe(true);
    expect(await intakeRows(app)).toBe(before);
  } finally {
    await app.close();
  }
});

it('an older build that does not know the intake models boots a profile that has them, and drops nothing', async () => {
  let unknown: readonly string[] = [];
  const app = await application(join(root, 'profile-older'), fixtureData, {
    unknownModels: () => unknown,
  });
  try {
    const id = await upload(app, ['Older build']);
    const seeded = await snapshot(await app.runtime().database());
    const before = await intakeRows(app);
    expect(before).toContain(id);

    // The build before intake: its manifest has none of these models.
    unknown = [...INGESTION_MODEL_IDS];
    await app.reopen();
    const older = await app.runtime().database();
    for (const table of TABLES)
      expect(await older.tableExists(table), table).toBe(true);
    expect(await intakeRows(app)).toBe(before);
    expect(await snapshot(older)).toEqual(seeded);

    // Back on the newer build: the same rows, still usable.
    unknown = [];
    await app.reopen();
    expect(await intakeRows(app)).toBe(before);
    await expect(upload(app, ['Back again'])).resolves.toBeTruthy();
  } finally {
    await app.close();
  }
});
