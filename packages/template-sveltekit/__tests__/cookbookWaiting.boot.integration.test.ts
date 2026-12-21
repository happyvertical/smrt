// Boot and migration for "Waiting on you", through the real activation path
// (a compiled host with generated activation manifest, not the fake runtime of
// the unit harness). The questions closure is five models, additive and
// forward-only: booting a profile that does not have them creates them, leaves
// every other table's rows alone, and a second boot changes nothing.
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { disableTenancy, withTenant } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  createCookbookQuestions,
  QUESTION_MODEL_IDS,
} from '../host/questions.js';
import {
  application,
  compileFixture,
  type Fixture,
} from './support/nativeCookbookApp.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

const TABLES = [
  'project_questions',
  'project_decisions',
  'project_governance_events',
  'project_waiting_items',
  'project_question_effects',
];

let root: string;
let fixtureData: Fixture;
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-waiting-boot-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});
afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

/** Rows of the tables a boot must never touch: identity, access and app state. */
async function snapshot(db: {
  query(sql: string, ...p: unknown[]): Promise<{ rows: any[] }>;
}) {
  const names = (
    await db.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    )
  ).rows
    .map((row) => String(row.name))
    .filter(
      (name) =>
        !TABLES.includes(name) &&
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

it('the generated activation manifest carries the narrow questions set, and nothing else of smrt-projects', () => {
  const models = Object.keys(fixtureData.activationManifest.models);
  for (const id of QUESTION_MODEL_IDS) expect(models, id).toContain(id);
  expect(
    models
      .filter((id) => id.startsWith('@happyvertical/smrt-projects:'))
      .sort(),
  ).toEqual([...QUESTION_MODEL_IDS].sort());
});

it('boot adds the five tables to a profile without them, leaves every other row alone, and is idempotent', async () => {
  const app = await application(join(root, 'profile'), fixtureData);
  try {
    const owner = app.owner as {
      tenantId: string;
      userId?: string;
      user?: { id: string };
    };
    const db = await app.runtime().database();
    for (const table of TABLES)
      expect(await db.tableExists(table), table).toBe(true);
    const seeded = await snapshot(db);
    expect(Object.keys(seeded).length).toBeGreaterThan(3);
    // A profile from before this change: no questions tables.
    for (const table of TABLES)
      await db.query(`DROP TABLE IF EXISTS "${table}"`);
    for (const table of TABLES) expect(await db.tableExists(table)).toBe(false);

    await app.reopen();
    const first = await app.runtime().database();
    for (const table of TABLES)
      expect(await first.tableExists(table), table).toBe(true);
    expect(await snapshot(first)).toEqual(seeded);

    // Use them, then boot twice more: rows survive, nothing is recreated empty.
    const userId = owner.userId ?? owner.user!.id;
    const questions = createCookbookQuestions({
      database: async () => first,
      isOwner: async () => true,
    });
    const raised = await withTenant({ tenantId: owner.tenantId, userId }, () =>
      questions.tools.raise(
        { tenantId: owner.tenantId, userId },
        { surface: 'assistant' },
        { prompt: 'Keep me?', waiting: { brief: 'b', recommendation: 'r' } },
      ),
    );
    const row = async (db: typeof first) =>
      JSON.stringify(
        (
          await db.query(
            'SELECT id, status, revision, prompt FROM project_questions',
          )
        ).rows,
      );
    const before = await row(first);
    expect(before).toContain(raised.id);
    await app.reopen();
    await app.reopen();
    const last = await app.runtime().database();
    expect(await row(last)).toBe(before);
    expect(await snapshot(last)).toEqual(seeded);
    // A fresh table set, no more: no second copy of any table appears.
    const tables = (
      await last.query(
        `SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'project_%'`,
      )
    ).rows
      .map((r) => String(r.name))
      .sort();
    expect(tables).toEqual([...TABLES].sort());
  } finally {
    await app.close();
  }
});

/** One raised decision, through the real tool side. Returns its id. */
async function raiseOne(
  app: Awaited<ReturnType<typeof application>>,
  requestKey: string,
) {
  const owner = app.owner as {
    tenantId: string;
    userId?: string;
    user?: { id: string };
  };
  const userId = owner.userId ?? owner.user!.id;
  const db = await app.runtime().database();
  const questions = createCookbookQuestions({
    database: async () => db,
    isOwner: async () => true,
  });
  return withTenant({ tenantId: owner.tenantId, userId }, () =>
    questions.tools.raise(
      { tenantId: owner.tenantId, userId },
      { surface: 'assistant', threadId: 'boot-thread' },
      {
        prompt: `Keep ${requestKey}?`,
        requestKey,
        waiting: { brief: 'b', recommendation: 'r' },
      },
    ),
  );
}
const questionRows = async (app: Awaited<ReturnType<typeof application>>) =>
  JSON.stringify(
    (
      await (
        await app.runtime().database()
      ).query(
        'SELECT id, status, revision, prompt FROM project_questions ORDER BY id',
      )
    ).rows,
  );

it('boot completes a partly present table set: missing tables appear, present ones keep every row', async () => {
  const app = await application(join(root, 'profile-partial'), fixtureData);
  try {
    const first = await raiseOne(app, 'partial-1');
    const db = await app.runtime().database();
    const before = await questionRows(app);
    expect(before).toContain(first.id);
    // Some of the five are already there, some are not.
    for (const table of ['project_decisions', 'project_question_effects'])
      await db.query(`DROP TABLE IF EXISTS "${table}"`);
    expect(await db.tableExists('project_questions')).toBe(true);
    expect(await db.tableExists('project_decisions')).toBe(false);

    await app.reopen();
    const booted = await app.runtime().database();
    for (const table of TABLES)
      expect(await booted.tableExists(table), table).toBe(true);
    expect(await questionRows(app)).toBe(before);
    // And the set still works end to end.
    await expect(raiseOne(app, 'partial-2')).resolves.toMatchObject({
      status: 'open',
    });
  } finally {
    await app.close();
  }
});

it('an older build that does not know the questions models boots a profile that has them, and drops nothing', async () => {
  let unknown: readonly string[] = [];
  const app = await application(join(root, 'profile-older'), fixtureData, {
    unknownModels: () => unknown,
  });
  try {
    const first = await raiseOne(app, 'older-1');
    const seeded = await snapshot(await app.runtime().database());
    const before = await questionRows(app);
    expect(before).toContain(first.id);

    // The build before this change: no questions models in its manifest.
    unknown = [...QUESTION_MODEL_IDS];
    await app.reopen();
    const older = await app.runtime().database();
    for (const table of TABLES)
      expect(await older.tableExists(table), table).toBe(true);
    expect(await questionRows(app)).toBe(before);
    expect(await snapshot(older)).toEqual(seeded);

    // Back on the newer build: the same rows, still usable.
    unknown = [];
    await app.reopen();
    expect(await questionRows(app)).toBe(before);
    await expect(raiseOne(app, 'older-2')).resolves.toMatchObject({
      status: 'open',
    });
  } finally {
    await app.close();
  }
});
