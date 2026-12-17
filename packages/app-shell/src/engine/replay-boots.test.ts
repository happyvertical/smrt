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
const started = vi.hoisted(() => ({ count: 0 }));
vi.mock('node:worker_threads', async (original) => {
  const real = await original<typeof import('node:worker_threads')>();
  class CountingWorker extends real.Worker {
    constructor(...args: ConstructorParameters<typeof real.Worker>) {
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
      .filter((t) => t === '_app_meta' || t.startsWith('u_'))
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

let n = 0;
type Cmd = Parameters<AppHost['execute']>[1];
const COMMANDS: Cmd[] = [
  { type: 'hideField', model: 'Chore', field: 'notes' },
  { type: 'hideField', model: 'Other', field: 'label' },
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
      // 7 versions; the 3 hides in between are skipped (addField, removeField,
      // addField and the last version boot).
      expect(started.count - before).toBe(4);
      expect(preview.versions).toHaveLength(COMMANDS.length);
      expect(preview.versions.map((v) => v.version)).toEqual(
        COMMANDS.map((_, i) => preview.fromVersion + 1 + i),
      );
      // The version that drops a column still reports its statements.
      expect(preview.versions[4].statements.join('\n')).toMatch(/DROP COLUMN/);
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
      expect(a.live.def).toEqual(b.draft.def);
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

  it('does not skip a version that un-hides a field, or one whose successor previews data', async () => {
    const w = await world();
    try {
      await w.draft.execute(
        hostOwner(w.draft),
        { type: 'hideField', model: 'Chore', field: 'notes' },
        AUTHOR,
      );
      await w.draft.execute(
        hostOwner(w.draft),
        { type: 'hideField', model: 'Other', field: 'label' },
        AUTHOR,
      );
      await w.draft.execute(
        hostOwner(w.draft),
        {
          type: 'loadRecords',
          model: 'Chore',
          mode: 'insert',
          rows: [{ title: 'Loaded' }],
        },
        AUTHOR,
      );
      const before = started.count;
      const preview = await w.live.previewPublish(w.draft);
      // hide notes: skipped (hide label's neighbour is not a data step); hide
      // label boots because the next version previews on its worker; the load
      // boots (it is last) and its preview reads the carried worker.
      expect(started.count - before).toBe(2);
      expect(preview.versions[2].dataSteps).toEqual([
        expect.objectContaining({ op: 'loadRecords', model: 'Chore' }),
      ]);
      const published = await w.live.publishDraft(hostOwner(w.live), w.draft, {
        ...OK,
        expect: preview.digest,
        draftName: 'Load',
      });
      expect(published.versions).toHaveLength(3);
      expect(
        query(join(w.dir, 'user-app'), 'select count(*) as n from u_chores')[0]
          .n,
      ).toBe(3);
    } finally {
      await w.draft.close().catch(() => {});
      await w.live.close();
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
