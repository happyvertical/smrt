// Replay boots a worker for a draft version only when the version can change
// the data (#6345). A version that only hides a field or changes presentation
// is skipped; the result must be exactly what booting every version gives.
// In-process, SQLite.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import type { AppDefinition } from './definition.ts';
import { AppHost, MemoryVersionStore } from './index.ts';
import { bootNeutralChange } from './publish.ts';

// Count the worker threads the engine starts.
const started = vi.hoisted(() => ({ count: 0, failNext: false }));
vi.mock('node:worker_threads', async (original) => {
  const real = await original<typeof import('node:worker_threads')>();
  class CountingWorker extends real.Worker {
    constructor(...args: ConstructorParameters<typeof real.Worker>) {
      if (started.failNext) {
        started.failNext = false;
        throw new Error('no thread');
      }
      super(...args);
      started.count++;
    }
  }
  return { ...real, Worker: CountingWorker };
});

const root = mkdtempSync(join(tmpdir(), 'engine-replay-boots-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const AUTHOR = { author: 'tester' };
const OK = { author: 'tester', approved: true };

const def = (over: Partial<AppDefinition> = {}): AppDefinition => ({
  format: 1,
  name: 'App',
  recipes: [],
  models: {
    Chore: {
      fields: {
        title: { type: 'text', required: true },
        notes: { type: 'text' },
      },
    },
  },
  ...over,
});

describe('bootNeutralChange', () => {
  it('accepts hiding a field and presentation-only changes', () => {
    const a = def();
    const hidden = def();
    hidden.models.Chore.fields.notes.hidden = true;
    expect(bootNeutralChange(a, hidden)).toBe(true);
    const labelled = def({ name: 'Renamed' });
    labelled.models.Chore.label = 'Chores';
    labelled.models.Chore.titleField = 'title';
    labelled.models.Chore.fields.notes.label = 'Notes';
    labelled.experience = { title: 'Home', navigation: [], tasks: [] };
    labelled.businessSettings = { name: 'Shop' } as never;
    expect(bootNeutralChange(a, labelled)).toBe(true);
  });

  it('refuses anything that can change the database or what boot checks', () => {
    const a = def();
    const hidden = def();
    hidden.models.Chore.fields.notes.hidden = true;
    // un-hiding may need a column planned
    expect(bootNeutralChange(hidden, a)).toBe(false);
    const added = def();
    added.models.Chore.fields.due = { type: 'date' };
    expect(bootNeutralChange(a, added)).toBe(false);
    const removed = def();
    delete removed.models.Chore.fields.notes;
    expect(bootNeutralChange(a, removed)).toBe(false);
    const retyped = def();
    retyped.models.Chore.fields.notes = { type: 'integer' };
    expect(bootNeutralChange(a, retyped)).toBe(false);
    const required = def();
    required.models.Chore.fields.notes.required = true;
    expect(bootNeutralChange(a, required)).toBe(false);
    const model = def();
    model.models.Other = { fields: { label: { type: 'text' } } };
    expect(bootNeutralChange(a, model)).toBe(false);
    const recipe = def({ recipes: ['profiles'] });
    expect(bootNeutralChange(a, recipe)).toBe(false);
    const method = def();
    method.models.Chore.methods = {
      go: { description: 'go', code: 'return 1;' },
    };
    expect(bootNeutralChange(a, method)).toBe(false);
  });
});

const query = (dir: string, q: string): Record<string, unknown>[] => {
  const db = new DatabaseSync(join(dir, 'app.db'), { readOnly: true });
  try {
    return db.prepare(q).all() as Record<string, unknown>[];
  } finally {
    db.close();
  }
};
const schemaAndRows = (dir: string) => {
  const tables = query(
    dir,
    "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name",
  ).map((r) => String(r.name));
  return Object.fromEntries(
    tables
      .filter((t) => t.startsWith('u_'))
      .map((t) => [
        t,
        {
          columns: query(
            dir,
            `select name, type from pragma_table_info('${t}')`,
          ),
          rows:
            t === '_app_meta'
              ? query(dir, `select key, value from ${t} order by key`).filter(
                  (r) => ['definition'].includes(String(r.key)),
                )
              : query(dir, `select * from ${t} order by rowid`).map((r) =>
                  Object.fromEntries(
                    Object.entries(r).filter(
                      ([k]) => !/^(id|slug|created_at|updated_at)$/.test(k),
                    ),
                  ),
                ),
        },
      ]),
  );
};

/** Each world's business has its own random identity; everything else must match. */
const sameShape = (def: AppDefinition): unknown => ({
  ...def,
  businessSettings: def.businessSettings && {
    ...def.businessSettings,
    businessId: 'x',
    revision: 0,
  },
});
const storedDefinition = (dir: string) =>
  JSON.parse(
    String(
      query(dir, "select value from _app_meta where key = 'definition'")[0]
        .value,
    ),
  ) as AppDefinition;

let n = 0;
type Cmd = Parameters<AppHost['execute']>[1];
const COMMANDS: Cmd[] = [
  { type: 'hideField', model: 'Chore', field: 'notes' },
  { type: 'hideField', model: 'Other', field: 'label' },
  {
    type: 'setBusinessSettings',
    expectedRevision: 0,
    patch: { organizationName: 'Tidy Co' },
  },
  {
    type: 'setAppExperience',
    experience: {
      title: 'Chores',
      navigation: [{ model: 'Chore', visible: true }],
      tasks: [
        { id: 'chores', label: 'Chores', model: 'Chore', kind: 'browse' },
      ],
    },
  },
  {
    type: 'addField',
    model: 'Chore',
    field: 'due',
    definition: { type: 'text' },
  },
  { type: 'hideField', model: 'Chore', field: 'due' },
  { type: 'removeField', model: 'Chore', field: 'points' },
  {
    type: 'addField',
    model: 'Chore',
    field: 'extra',
    definition: { type: 'text' },
  },
  { type: 'hideField', model: 'Chore', field: 'extra' },
];

/** Live with two models and rows, forked into a draft, live frozen. */
async function world() {
  const dir = join(root, `w${n++}`);
  const live = await AppHost.open(join(dir, 'user-app'), {
    store: new MemoryVersionStore(),
  });
  await live.execute(
    hostOwner(live),
    {
      type: 'defineModel',
      name: 'Chore',
      fields: {
        title: { type: 'text', required: true },
        notes: { type: 'text' },
        points: { type: 'text' },
      },
    },
    AUTHOR,
  );
  await live.execute(
    hostOwner(live),
    { type: 'defineModel', name: 'Other', fields: { label: { type: 'text' } } },
    AUTHOR,
  );
  for (const [title, notes, points] of [
    ['Bins', 'blue bin', '3'],
    ['Dishes', 'after dinner', '5'],
  ])
    await live.create(hostOwner(live), 'Chore', { title, notes, points });
  await live.create(hostOwner(live), 'Other', { label: 'o1' });
  const draft = await live.forkDraft(
    hostOwner(live),
    join(dir, 'user-app-draft'),
    {
      store: new MemoryVersionStore(),
    },
  );
  live.setFrozen(true);
  return { dir, live, draft };
}

const close = async (w: Awaited<ReturnType<typeof world>>) => {
  await w.draft.close().catch(() => {});
  await w.live.close();
};

describe('replay skips versions that cannot change the data', () => {
  it('boots only the versions that matter and publishes what booting every version gives', async () => {
    const a = await world();
    const b = await world();
    try {
      for (const cmd of COMMANDS) {
        await a.draft.execute(hostOwner(a.draft), cmd, AUTHOR);
        // The reference: the same commands, each one booted for real.
        await b.draft.execute(hostOwner(b.draft), cmd, AUTHOR);
      }
      const before = started.count;
      const preview = await a.live.previewPublish(a.draft);
      // 9 versions. The two hides, the settings and the Home experience at the
      // start and the hide of the field added just before are skipped; the
      // addFields, the removeField and the last version boot.
      expect(started.count - before).toBe(4);
      expect(preview.versions).toHaveLength(COMMANDS.length);
      expect(preview.versions.map((v) => v.version)).toEqual(
        COMMANDS.map((_, i) => preview.fromVersion + 1 + i),
      );
      // The version that drops a column still reports its statements.
      expect(preview.versions[6].statements.join('\n')).toMatch(/DROP COLUMN/);
      expect(preview.versions[0].statements).toEqual([]);
      const published = await a.live.publishDraft(hostOwner(a.live), a.draft, {
        ...OK,
        expect: preview.digest,
        draftName: 'Tidy',
      });
      expect(published.versions).toHaveLength(COMMANDS.length);
      // Same tables, columns, rows and stored definition as the reference.
      expect(schemaAndRows(join(a.dir, 'user-app'))).toEqual(
        schemaAndRows(join(b.dir, 'user-app-draft')),
      );
      expect(sameShape(a.live.def)).toEqual(sameShape(b.draft.def));
      expect(sameShape(storedDefinition(join(a.dir, 'user-app')))).toEqual(
        sameShape(b.draft.def),
      );
      // The hidden fields stayed hidden and their values stayed in place.
      expect(a.live.def.models.Chore.fields.notes.hidden).toBe(true);
      expect(a.live.def.models.Chore.fields.points).toBeUndefined();
      expect(
        query(join(a.dir, 'user-app'), 'select notes from u_chores order by id')
          .map((r) => r.notes)
          .sort(),
      ).toEqual(['after dinner', 'blue bin']);
    } finally {
      for (const w of [a, b]) {
        await w.draft.close().catch(() => {});
        await w.live.close();
      }
    }
  });

  it('keeps the version a data step is previewed on, and publishes what booting every version gives', async () => {
    const a = await world();
    const b = await world();
    try {
      const commands: Cmd[] = [
        { type: 'hideField', model: 'Chore', field: 'notes' },
        { type: 'hideField', model: 'Chore', field: 'points' },
        {
          type: 'loadRecords',
          model: 'Chore',
          mode: 'insert',
          rows: [{ title: 'Loaded' }],
        },
      ];
      for (const cmd of commands) {
        await a.draft.execute(hostOwner(a.draft), cmd, AUTHOR);
        await b.draft.execute(hostOwner(b.draft), cmd, AUTHOR);
      }
      const before = started.count;
      const preview = await a.live.previewPublish(a.draft);
      // Hiding notes is skipped; hiding points boots because the load after it
      // is previewed on that worker (which must already know both fields are
      // hidden); the load boots as the last version.
      expect(started.count - before).toBe(2);
      expect(preview.versions[2].dataSteps).toEqual([
        expect.objectContaining({ op: 'loadRecords', model: 'Chore' }),
      ]);
      const published = await a.live.publishDraft(hostOwner(a.live), a.draft, {
        ...OK,
        expect: preview.digest,
        draftName: 'Load',
      });
      expect(published.versions).toHaveLength(3);
      expect(schemaAndRows(join(a.dir, 'user-app'))).toEqual(
        schemaAndRows(join(b.dir, 'user-app-draft')),
      );
      expect(storedDefinition(join(a.dir, 'user-app'))).toEqual(b.draft.def);
      expect(
        query(join(a.dir, 'user-app'), 'select count(*) as n from u_chores')[0]
          .n,
      ).toBe(3);
    } finally {
      for (const w of [a, b]) {
        await w.draft.close().catch(() => {});
        await w.live.close();
      }
    }
  });
});

/** The worker a host is serving with (private; read to prove what it booted). */
const workerOf = (host: AppHost) =>
  (host as unknown as { app: { def: AppDefinition; version: number } }).app;

describe('a draft starts one worker for a run of changes that cannot change the data', () => {
  it('starts none while they are saved, and one with the latest definition when the app is next used', async () => {
    const w = await world();
    try {
      const draft = w.draft;
      const first = workerOf(draft);
      const before = started.count;
      for (const field of ['notes', 'points'])
        await draft.execute(
          hostOwner(draft),
          { type: 'hideField', model: 'Chore', field },
          AUTHOR,
        );
      await draft.execute(
        hostOwner(draft),
        { type: 'hideField', model: 'Other', field: 'label' },
        AUTHOR,
      );
      expect(started.count).toBe(before);
      expect(draft.def.models.Chore.fields.notes.hidden).toBe(true);
      // Saved: the version, the definition and the history all moved on.
      expect((await draft.versions()).length).toBe(4);
      expect(workerOf(draft)).toBe(first);
      // Next use: one worker, serving exactly the host's definition.
      await draft.list(hostOwner(draft), 'Chore');
      expect(started.count).toBe(before + 1);
      expect(workerOf(draft)).not.toBe(first);
      expect(workerOf(draft).version).toBe(draft.version);
      expect(workerOf(draft).def).toEqual(draft.def);
      // Used again: nothing more starts.
      await draft.list(hostOwner(draft), 'Other');
      expect(started.count).toBe(before + 1);
    } finally {
      await close(w);
    }
  });

  it('starts a worker for the first change that can change the data, over the latest definition', async () => {
    const w = await world();
    try {
      const draft = w.draft;
      await draft.execute(
        hostOwner(draft),
        { type: 'hideField', model: 'Chore', field: 'notes' },
        AUTHOR,
      );
      const before = started.count;
      await draft.execute(
        hostOwner(draft),
        { type: 'removeField', model: 'Chore', field: 'points' },
        AUTHOR,
      );
      // One for the removal's own check of the data (it reads the app, so the
      // hide is brought up first) and one for the change itself.
      expect(started.count - before).toBe(2);
      expect(workerOf(draft).version).toBe(draft.version);
      expect(workerOf(draft).def).toEqual(draft.def);
      expect(workerOf(draft).def.models.Chore.fields.notes.hidden).toBe(true);
      expect(workerOf(draft).def.models.Chore.fields.points).toBeUndefined();
      // Records are intact and the removed column's values were archived.
      expect(await draft.list(hostOwner(draft), 'Chore')).toHaveLength(3 - 1);
    } finally {
      await close(w);
    }
  });

  it('keeps refusing calls until the worker it waits for has started, and restarts a draft for real', async () => {
    const w = await world();
    try {
      const draft = w.draft;
      await draft.execute(
        hostOwner(draft),
        { type: 'hideField', model: 'Chore', field: 'notes' },
        AUTHOR,
      );
      started.failNext = true;
      await expect(draft.list(hostOwner(draft), 'Chore')).rejects.toThrow();
      // The failed start left the draft behind its definition, not serving on
      // the older one: the next call tries again and is answered by the new.
      expect(workerOf(draft).def).not.toEqual(draft.def);
      await draft.list(hostOwner(draft), 'Chore');
      expect(workerOf(draft).def).toEqual(draft.def);
      // A restart is a start, even when nothing changed.
      await draft.execute(
        hostOwner(draft),
        { type: 'hideField', model: 'Other', field: 'label' },
        AUTHOR,
      );
      const before = started.count;
      await draft.restartApp();
      expect(started.count - before).toBe(1);
      expect(draft.appAlive).toBe(true);
      expect(workerOf(draft).def).toEqual(draft.def);
    } finally {
      started.failNext = false;
      await close(w);
    }
  });

  it('does not defer on a live host', async () => {
    const w = await world();
    try {
      w.live.setFrozen(false);
      const before = started.count;
      await w.live.execute(
        hostOwner(w.live),
        { type: 'hideField', model: 'Chore', field: 'notes' },
        AUTHOR,
      );
      expect(started.count - before).toBe(1);
      expect(workerOf(w.live).def).toEqual(w.live.def);
    } finally {
      await close(w);
    }
  });
});

describe('a repeated preview of the same chain is reused only while nothing moved', () => {
  it('reuses it for the same chain and data, and rehearses again after a write or another change', async () => {
    const w = await world();
    try {
      const owner = () => hostOwner(w.draft);
      await w.draft.execute(
        owner(),
        {
          type: 'loadRecords',
          model: 'Chore',
          mode: 'insert',
          rows: [{ title: 'Loaded' }],
        },
        AUTHOR,
      );
      const first = await w.live.previewPublish(w.draft);
      const before = started.count;
      const again = await w.live.previewPublish(w.draft);
      expect(started.count).toBe(before);
      expect(again).toEqual(first);
      // A caller changing what it got must not change what the next one gets.
      again.versions[0].summary = 'tampered';
      expect((await w.live.previewPublish(w.draft)).versions[0].summary).toBe(
        first.versions[0].summary,
      );
      // Reading live data does not move it.
      await w.live.list(hostOwner(w.live), 'Chore');
      await w.live.previewPublish(w.draft);
      expect(started.count).toBe(before);
      // Writing to live does: the rehearsal is of the data as it is now.
      await w.live.create(hostOwner(w.live), 'Chore', { title: 'Late' });
      await w.live.previewPublish(w.draft);
      expect(started.count).toBeGreaterThan(before);
      // A longer chain is a different preview.
      const mid = started.count;
      await w.draft.execute(
        owner(),
        { type: 'hideField', model: 'Chore', field: 'notes' },
        AUTHOR,
      );
      const longer = await w.live.previewPublish(w.draft);
      expect(started.count).toBeGreaterThan(mid);
      expect(longer.versions).toHaveLength(first.versions.length + 1);
      expect(longer.digest).not.toBe(first.digest);
      // Publishing always rehearses again and still checks the digest.
      const reuse = started.count;
      const published = await w.live.publishDraft(hostOwner(w.live), w.draft, {
        ...OK,
        expect: longer.digest,
        draftName: 'Memo',
      });
      expect(started.count).toBeGreaterThan(reuse);
      expect(published.versions).toHaveLength(2);
      expect(w.live.version).toBe(published.version);
    } finally {
      await w.draft.close().catch(() => {});
      await w.live.close();
    }
  });
});
