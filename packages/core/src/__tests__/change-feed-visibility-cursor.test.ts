/**
 * Paging over withheld change feed entries (#6675): a page is filled with
 * entries the caller may see, out of a range of sequences that follows from the
 * request and the feed horizon alone.
 */

import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendChange,
  type ChangeFeedPage,
  ensureChangeFeedTable,
} from '../change-feed';
import {
  type ChangeFeedVisibilityCheck,
  getAuthorizedChangesSince,
  getAuthorizedTenantScopedChangesSince,
  registerChangeFeedVisibilityCheck,
  setChangeFeedAuthorizer,
  setChangeFeedEntryVisibility,
} from '../change-feed-authz';
import { handleChangesRoute } from '../generators/changes-route';
import { buildChangeEventStream } from '../generators/events-route';
import { getTestDatabase } from '../testing/database';

const TABLE = 'issue6675_rows';
/** `v` is served, `h` is withheld; one letter per sequence, from 1. */
const FEED = 'hhvhvvhhhvhhvh';
const HORIZON = FEED.length;
const VISIBLE = [...FEED].flatMap((kind, i) => (kind === 'v' ? [i + 1] : []));

type Read = (since: number, limit: number) => Promise<ChangeFeedPage>;

describe('change feed paging over withheld entries (#6675)', () => {
  let db: DatabaseInterface;
  let dispose: () => void = () => {};

  const hideH: ChangeFeedVisibilityCheck = ({ entries }) =>
    entries.map((entry) => entry.rowId?.startsWith('v') === true);

  const read: Read = (since, limit) =>
    getAuthorizedTenantScopedChangesSince(db, {
      since,
      limit,
      locals: undefined,
    });

  const restRead: Read = async (since, limit) => {
    const response = await handleChangesRoute(
      new Request(
        `http://localhost/api/_changes?since=${since}&limit=${limit}`,
      ),
      { db, authMiddleware: () => async (req) => req },
    );
    expect(response.status).toBe(200);
    return (await response.json()) as ChangeFeedPage;
  };

  /** Page through the feed as a client does, until the cursor rests. */
  async function pages(from: Read, limit: number): Promise<ChangeFeedPage[]> {
    const all: ChangeFeedPage[] = [];
    let since = 0;
    for (let i = 0; i <= HORIZON + 1; i++) {
      const page = await from(since, limit);
      expect(page.resyncRequired).toBeUndefined();
      if (page.cursor === since) return all;
      expect(page.cursor).toBeGreaterThan(since);
      since = page.cursor;
      all.push(page);
    }
    throw new Error('paging did not end');
  }

  async function expectNoTrace(from: Read) {
    for (const limit of [1, 2, 3, 5, 1000]) {
      const read = await pages(from, limit);
      expect(
        read.flatMap((page) => page.changes.map((entry) => entry.seq)),
        `limit ${limit}`,
      ).toEqual(VISIBLE);
      for (const page of read) {
        // A short page says only that the horizon was reached.
        if (page.changes.length < limit) expect(page.cursor).toBe(HORIZON);
        else expect(page.cursor).toBe(page.changes.at(-1)?.seq);
      }
      expect(read.length).toBe(Math.floor(VISIBLE.length / limit) + 1);
    }
  }

  beforeEach(async () => {
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: [],
    });
    await ensureChangeFeedTable(db);
  });

  afterEach(async () => {
    dispose();
    dispose = () => {};
    setChangeFeedEntryVisibility(undefined);
    setChangeFeedAuthorizer(undefined);
    await db.close?.();
  });

  const appendFeed = async (
    entry: (kind: string) => { table: string; tenantId?: string },
  ) => {
    for (const [i, kind] of [...FEED].entries()) {
      await appendChange(db, { ...entry(kind), rowId: `${kind}${i + 1}` });
    }
  };

  it('fills pages past entries a contributed check withholds', async () => {
    await appendFeed(() => ({ table: TABLE }));
    dispose = registerChangeFeedVisibilityCheck('cursor', hideH);
    await expectNoTrace(read);
    await expectNoTrace(restRead);
  });

  it('fills pages past entries the hook of the app withholds', async () => {
    await appendFeed(() => ({ table: TABLE }));
    setChangeFeedEntryVisibility(
      ({ entry }) => entry.rowId?.startsWith('v') === true,
    );
    await expectNoTrace(read);
    await expectNoTrace(restRead);
  });

  it('fills pages past entries of a refused table', async () => {
    await appendFeed((kind) => ({ table: kind === 'v' ? TABLE : 'other' }));
    setChangeFeedAuthorizer(() => [TABLE]);
    await expectNoTrace(read);
    setChangeFeedAuthorizer(undefined);
    await expectNoTrace((since, limit) =>
      getAuthorizedTenantScopedChangesSince(db, {
        since,
        limit,
        locals: undefined,
        readAccess: { readable: new Set([TABLE]), refused: new Set(['other']) },
      }),
    );
  });

  it('fills pages past entries of another tenant', async () => {
    await appendFeed((kind) => ({ table: TABLE, tenantId: `tenant-${kind}` }));
    await expectNoTrace((since, limit) =>
      getAuthorizedChangesSince(db, {
        since,
        limit,
        tenantId: 'tenant-v',
        locals: undefined,
      }),
    );
  });

  /** Store `total` entries of `table(seq)`; `v` rows are the served ones. */
  const appendMany = async (
    total: number,
    served: (seq: number) => boolean,
    table: (seq: number) => string = () => TABLE,
  ) => {
    await db.query('DELETE FROM _smrt_changes');
    for (let from = 1; from <= total; from += 200) {
      const rows = Array.from(
        { length: Math.min(200, total - from + 1) },
        (_, i) => from + i,
      );
      await db.query(
        `INSERT INTO _smrt_changes (seq, table_name, row_id, operation, tenant_id, created_at) VALUES ${rows
          .map(
            (seq) =>
              `(${seq}, '${table(seq)}', '${served(seq) ? 'v' : 'h'}${seq}', 'create', NULL, '2026-01-01T00:00:00.000Z')`,
          )
          .join(', ')}`,
      );
    }
  };

  for (const [by, install] of [
    [
      'a contributed check',
      () => {
        dispose = registerChangeFeedVisibilityCheck('cursor', hideH);
      },
    ],
    [
      'the hook of the app',
      () =>
        setChangeFeedEntryVisibility(
          ({ entry }) => entry.rowId?.startsWith('v') === true,
        ),
    ],
  ] as const) {
    it(`ends a page at the same sequences whatever ${by} withholds`, async () => {
      const total = 10_300;
      const shapes: Array<(seq: number) => boolean> = [
        (seq) => seq !== 50,
        (seq) => seq < 60 || seq > 5_120,
        (seq) => seq % 3 === 0,
      ];
      install();
      for (const [shape, served] of shapes.entries()) {
        const pagesOf = async () => {
          const all: Array<{ seqs: number[]; cursor: number }> = [];
          for (const since of [0, 48, 49, 50, 51, 5_049, 5_300, total])
            for (const limit of [1, 1_000, 4_999, 5_000]) {
              const page = await getAuthorizedTenantScopedChangesSince(db, {
                since,
                limit,
                tables: [TABLE],
                locals: undefined,
              });
              const end = Math.min(since + 5_000, total);
              const visible: number[] = [];
              for (let seq = since + 1; seq <= end; seq++)
                if (served(seq) && visible.length < limit) visible.push(seq);
              const seqs = page.changes.map((entry) => entry.seq);
              const at = `shape ${shape} since ${since} limit ${limit}`;
              expect(seqs, at).toEqual(visible);
              expect(page.cursor, at).toBe(
                visible.length === limit ? visible.at(-1) : end,
              );
              all.push({ seqs, cursor: page.cursor });
            }
          return all;
        };
        await appendMany(total, served);
        const withheld = await pagesOf();
        // The same feed where those entries are of a table not asked for.
        await appendMany(
          total,
          () => true,
          (seq) => (served(seq) ? TABLE : 'other'),
        );
        expect(await pagesOf()).toEqual(withheld);
      }
    }, 60_000);
  }

  it('advances over empty pages to the horizon', async () => {
    const total = 12_400;
    await appendMany(total, (seq) => seq === total);
    const check = vi.fn(hideH);
    dispose = registerChangeFeedVisibilityCheck('cursor', check);
    const first = await read(13, 1);
    expect(first).toEqual({ changes: [], cursor: 5_013 });
    expect(check.mock.calls.flatMap(([{ entries }]) => entries)).toHaveLength(
      5_000,
    );
    expect(check.mock.calls.length).toBeLessThan(10);
    const second = await read(first.cursor, 1);
    expect(second).toEqual({ changes: [], cursor: 10_013 });
    const third = await read(second.cursor, 1);
    expect(third.changes.map((entry) => entry.seq)).toEqual([total]);
    expect(third.cursor).toBe(total);
  });

  it('keeps a page cut short by the bound free of repeats and gaps', async () => {
    const total = 6_000;
    await appendMany(total, (seq) => [2, 4_990, 5_500].includes(seq));
    dispose = registerChangeFeedVisibilityCheck('cursor', hideH);
    const first = await read(0, 5);
    expect(first.changes.map((entry) => entry.seq)).toEqual([2, 4_990]);
    expect(first.cursor).toBe(5_000);
    const second = await read(first.cursor, 5);
    expect(second.changes.map((entry) => entry.seq)).toEqual([5_500]);
    expect(second.cursor).toBe(total);
  });

  it('frames no id of a withheld entry on the event stream', async () => {
    await appendFeed(() => ({ table: TABLE }));
    dispose = registerChangeFeedVisibilityCheck('cursor', hideH);
    const reader = buildChangeEventStream(db, {
      cursor: 0,
      tenantScope: { enforced: false, tenantId: null },
      locals: undefined,
    }).getReader();
    let text = '';
    while (!text.includes(`id: ${VISIBLE.at(-1)}\n`)) {
      const { done, value } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    await reader.cancel();
    const ids = [...text.matchAll(/^id: (\d+)$/gm)].map(([, id]) => Number(id));
    expect(ids).toEqual([0, ...VISIBLE]);
  });
});
