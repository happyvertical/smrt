/**
 * `createForRequest()` replaces a stored row only when its caller is allowed
 * to, decided on the row the write matched. Runs on SQLite by default and on
 * PGlite under `pnpm test:pglite`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SmrtCollection } from '../collection.js';
import { field, foreignKey } from '../decorators/index.js';
import { normalizeTypedHttpError } from '../generators/typed-http-error.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import {
  CreateConflictError,
  createForRequest,
  type MatchedRow,
  UndecidedReplacement,
  writeForRequest,
} from '../request-create.js';
import { applyUpdateInput } from '../request-input.js';
import { snapshotObjectRegistryState } from '../test-utils.js';
import { getTestDatabase } from '../testing/database.js';

const TENANT_A = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1';
const TENANT_B = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2';

/** Runs once inside the next save, after it has decided to write. */
let duringSave: (() => Promise<void>) | undefined;

@smrt({ tableName: 'rc_owned' })
class RcOwned extends SmrtObject {
  @field({ type: 'text' }) title = '';
  @field({ type: 'text' }) tenantId: string | null = null;

  protected override async verifyStorageReady(): Promise<void> {
    await super.verifyStorageReady();
    const run = duringSave;
    duringSave = undefined;
    await run?.();
  }
}
class RcOwnedCollection extends SmrtCollection<RcOwned> {
  static readonly _itemClass = RcOwned;
}

/** A key that leaves the owner out, so it can match another tenant's row. */
@smrt({ tableName: 'rc_shared', conflictColumns: ['code'] })
class RcShared extends SmrtObject {
  @field({ type: 'text' }) code = '';
  @field({ type: 'text' }) title = '';
  @field({ type: 'text' }) tenantId: string | null = null;
}
class RcSharedCollection extends SmrtCollection<RcShared> {
  static readonly _itemClass = RcShared;
}

@smrt({ tableName: 'rc_identified', conflictColumns: ['id'] })
class RcIdentified extends SmrtObject {
  @field({ type: 'text' }) title = '';
}
class RcIdentifiedCollection extends SmrtCollection<RcIdentified> {
  static readonly _itemClass = RcIdentified;
}

/** Drops part of its key from the row it writes. */
@smrt({ tableName: 'rc_partial', conflictColumns: ['code', 'region'] })
class RcPartial extends SmrtObject {
  @field({ type: 'text' }) code = '';
  @field({ type: 'text' }) region = 'none';
  @field({ type: 'text' }) title = '';

  protected override transformJSON(
    data: Record<string, unknown>,
  ): Record<string, unknown> {
    const { region: _omitted, ...rest } = data;
    return rest;
  }
}
class RcPartialCollection extends SmrtCollection<RcPartial> {
  static readonly _itemClass = RcPartial;
}

@smrt({ tableName: 'rc_contacts', conflictColumns: ['email'] })
class RcContact extends SmrtObject {
  @field({ type: 'text', required: true }) name = '';
  @field({ type: 'text' }) email = '';
  @field({ type: 'text' }) tenantId: string | null = null;
}
class RcContactCollection extends SmrtCollection<RcContact> {
  static readonly _itemClass = RcContact;
}

/** Writes its linked contact in the same save. */
@smrt({
  tableName: 'rc_clients',
  conflictColumns: ['code'],
  writeThrough: { contactId: { fields: ['name', 'email'] } },
})
class RcClient extends SmrtObject {
  @field({ type: 'text' }) code = '';
  @field({ type: 'text' }) title = '';
  @foreignKey(RcContact, { required: true }) contactId = '';
  @field({ type: 'text' }) tenantId: string | null = null;
}
class RcClientCollection extends SmrtCollection<RcClient> {
  static readonly _itemClass = RcClient;
}

const MODELS = {
  RcContact: RcContactCollection,
  RcClient: RcClientCollection,
  RcOwned: RcOwnedCollection,
  RcShared: RcSharedCollection,
  RcIdentified: RcIdentifiedCollection,
  RcPartial: RcPartialCollection,
};
const deny = () => false;
const allow = () => true;
/** May create a linked record, and replace no stored row. */
const createOnly = (row: MatchedRow) => row.id === undefined;

const engine = process.env.SMRT_TEST_PGLITE === '1' ? 'pglite' : 'sqlite';

describe(`createForRequest on ${engine}`, () => {
  let restore: () => void;
  let db: Awaited<ReturnType<typeof getTestDatabase>>;

  beforeEach(async () => {
    restore = snapshotObjectRegistryState();
    duringSave = undefined;
    for (const [name, collection] of Object.entries(MODELS)) {
      ObjectRegistry.registerCollection(name, collection as never);
    }
    db = await getTestDatabase({
      type: engine,
      ...(engine === 'sqlite' ? { url: ':memory:' } : {}),
      classes: Object.keys(MODELS),
    });
  });
  afterEach(async () => {
    await db?.close?.();
    restore();
  });

  const open = async (name: keyof typeof MODELS) =>
    (await (MODELS[name] as unknown as typeof RcOwnedCollection).create({
      db,
    })) as unknown as SmrtCollection<SmrtObject>;
  const rowsOf = async (table: string) =>
    (await db.query(`SELECT * FROM ${table} ORDER BY title`)).rows as Array<
      Record<string, unknown>
    >;

  it.each([
    ['a tenant key', TENANT_A],
    ['a key holding NULL', null],
  ])('refuses and allows a slug match under %s', async (_name, tenantId) => {
    const notes = await open('RcOwned');
    const seeded = await notes.create({
      slug: 'taken',
      title: 'stored',
      tenantId,
    } as never);
    const before = await rowsOf('rc_owned');
    const asked: MatchedRow[] = [];

    const refusal = await createForRequest(
      notes,
      { slug: 'taken', title: 'new', tenantId },
      (row) => {
        asked.push(row);
        return false;
      },
    ).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(CreateConflictError);
    expect(refusal).toMatchObject({ status: 409, code: 'CREATE_CONFLICT' });
    expect(JSON.stringify(refusal)).not.toContain(String(seeded.id));
    expect(asked).toEqual([
      {
        id: String(seeded.id),
        model: ObjectRegistry.getClass('RcOwned')?.qualifiedName,
      },
    ]);
    expect(await rowsOf('rc_owned')).toEqual(before);

    const replaced = await createForRequest(
      notes,
      { slug: 'taken', title: 'new', tenantId },
      allow,
    );
    expect(replaced.id).toBe(seeded.id);
    expect(await rowsOf('rc_owned')).toMatchObject([
      { title: 'new', created_at: before[0].created_at },
    ]);
  });

  it('answers a match the same whoever owns the row', async () => {
    const shared = await open('RcShared');
    await shared.create({
      code: 'c1',
      title: 'stored',
      tenantId: TENANT_A,
    } as never);
    const before = await rowsOf('rc_shared');
    const refusals: unknown[] = [];
    for (const [tenantId, decide] of [
      [TENANT_A, deny],
      [TENANT_B, deny],
      [TENANT_B, allow],
      [null, allow],
    ] as const) {
      refusals.push(
        await createForRequest(
          shared,
          { code: 'c1', title: 'new', tenantId },
          decide,
        ).catch((error) => JSON.stringify(normalizeTypedHttpError(error))),
      );
    }
    expect(new Set(refusals).size).toBe(1);
    expect(refusals[0]).toContain('CREATE_CONFLICT');
    expect(await rowsOf('rc_shared')).toEqual(before);
  });

  it.each([
    ['a tenant key', TENANT_A],
    ['a key holding NULL', null],
  ])('decides on a row another create stored meanwhile under %s', async (_name, tenantId) => {
    const notes = await open('RcOwned');
    let winner: SmrtObject | undefined;
    const compete = () => {
      duringSave = async () => {
        winner = await notes.create({
          slug: 'raced',
          title: 'winner',
          tenantId,
        } as never);
      };
    };
    compete();
    await expect(
      createForRequest(notes, { slug: 'raced', title: 'late', tenantId }, deny),
    ).rejects.toBeInstanceOf(CreateConflictError);
    expect(await rowsOf('rc_owned')).toMatchObject([
      { id: winner?.id, title: 'winner' },
    ]);
  });

  it('decides again when another row takes the key after the decision', async () => {
    const notes = await open('RcOwned');
    const first = await notes.create({
      slug: 'moved',
      title: 'first',
    } as never);
    let second: SmrtObject | undefined;
    const asked: string[] = [];
    await expect(
      createForRequest(notes, { slug: 'moved', title: 'late' }, async (row) => {
        asked.push(String(row.id));
        if (asked.length > 1) return false;
        await notes.delete(String(row.id));
        second = await notes.create({
          slug: 'moved',
          title: 'second',
        } as never);
        return true;
      }),
    ).rejects.toBeInstanceOf(CreateConflictError);
    expect(asked).toEqual([first.id, second?.id]);
    expect(await rowsOf('rc_owned')).toMatchObject([
      { id: second?.id, title: 'second' },
    ]);
  });

  // The race itself needs PostgreSQL (create-replace-race-postgres).
  it.each([
    ['undecided', 1, 'CREATE_CONFLICT'],
    ['refused', 0, 'CREATE_CONFLICT'],
  ])('neither wraps nor retries a row found %s by the write itself', async (_name, asks, code) => {
    const notes = await open('RcOwned');
    const row = { id: 'found-late', model: 'RcOwned' };
    const write = vi
      .spyOn(
        SmrtObject.prototype as unknown as {
          writeNaturalKeyUpsert(): Promise<unknown>;
        },
        'writeNaturalKeyUpsert',
      )
      .mockRejectedValue(
        asks ? new UndecidedReplacement(row) : new CreateConflictError(),
      );
    const decide = vi.fn(deny);
    try {
      await expect(
        createForRequest(notes, { slug: 'late', title: 'late' }, decide),
      ).rejects.toMatchObject({ status: 409, code });
      expect(write).toHaveBeenCalledTimes(1);
      expect(decide.mock.calls).toEqual(asks ? [[row]] : []);
    } finally {
      write.mockRestore();
    }
  });

  it('lets one of several concurrent creates through', async () => {
    const notes = await open('RcOwned');
    const answers = await Promise.allSettled(
      ['a', 'b', 'c', 'd'].map((title) =>
        createForRequest(notes, { slug: 'many', title }, deny),
      ),
    );
    const created = answers.filter(({ status }) => status === 'fulfilled');
    expect(created).toHaveLength(1);
    for (const answer of answers) {
      if (answer.status === 'rejected') {
        expect(answer.reason).toBeInstanceOf(CreateConflictError);
      }
    }
    expect(await rowsOf('rc_owned')).toHaveLength(1);
  });

  it('never upserts by id or by an incomplete key', async () => {
    const identified = await open('RcIdentified');
    const seeded = await identified.create({ title: 'stored' } as never);
    await expect(
      createForRequest(identified, { id: seeded.id, title: 'new' }, allow),
    ).rejects.toBeInstanceOf(CreateConflictError);
    expect(await rowsOf('rc_identified')).toMatchObject([{ title: 'stored' }]);

    const partial = await open('RcPartial');
    await createForRequest(partial, { code: 'p', title: 'stored' }, allow);
    await createForRequest(partial, { code: 'p', title: 'new' }, allow).catch(
      () => undefined,
    );
    expect((await rowsOf('rc_partial')).map(({ title }) => title)).toContain(
      'stored',
    );
  });

  it('still gives a derived slug a free one, and leaves in-process creates alone', async () => {
    const notes = await open('RcOwned');
    const first = await createForRequest(notes, { title: 'Same title' }, deny);
    const second = await createForRequest(notes, { title: 'Same title' }, deny);
    expect(second.slug).not.toBe(first.slug);

    await notes.create({ slug: 'plain', title: 'one' } as never);
    const adopted = await notes.getOrUpsert({ slug: 'plain' }, { title: 'x' });
    const again = await notes.create({ slug: 'plain', title: 'two' } as never);
    expect(again.id).toBe(adopted.id);
  });

  describe('with a linked record written in the same save', () => {
    const stored = { code: 'c1', title: 'stored', name: 'Ada', email: 'a@x' };
    const state = async () => ({
      clients: (await db.query('SELECT code, title FROM rc_clients')).rows.map(
        (row) => `${row.code}:${row.title}`,
      ),
      contacts: (
        await db.query('SELECT name, email FROM rc_contacts')
      ).rows.map((row) => `${row.name}:${row.email}`),
    });

    it('decides on the matched row and leaves no linked record behind', async () => {
      const clients = await RcClientCollection.create({ db });
      await clients.create(stored);
      const sent = { code: 'c1', title: 'new', name: 'Bea', email: 'b@x' };
      await expect(
        createForRequest(clients, sent, createOnly),
      ).rejects.toBeInstanceOf(CreateConflictError);
      expect(await state()).toEqual({
        clients: ['c1:stored'],
        contacts: ['Ada:a@x'],
      });
      await createForRequest(clients, sent, allow);
      expect((await state()).clients).toEqual(['c1:new']);
    });

    it('decides on a stored record the linked one matches', async () => {
      const clients = await RcClientCollection.create({ db });
      await clients.create(stored);
      const sent = { code: 'c2', title: 'new', name: 'Bea', email: 'a@x' };
      await expect(
        createForRequest(clients, sent, createOnly),
      ).rejects.toBeInstanceOf(CreateConflictError);
      expect(await state()).toEqual({
        clients: ['c1:stored'],
        contacts: ['Ada:a@x'],
      });
    });

    it('asks about the linked record and both rows a create matches', async () => {
      const clients = await RcClientCollection.create({ db });
      await clients.create(stored);
      const asked: MatchedRow[] = [];
      await createForRequest(
        clients,
        { code: 'c1', title: 'new', name: 'Bea', email: 'a@x' },
        (row) => {
          asked.push(row);
          return true;
        },
      );
      expect(
        asked.map(({ id, model, linked }) => [
          id === undefined ? 'new' : 'stored',
          model?.split(':').at(-1),
          linked?.split(':').at(-1),
        ]),
      ).toEqual([
        ['new', 'RcContact', 'RcContact'],
        ['stored', 'RcContact', 'RcContact'],
        ['stored', 'RcClient', undefined],
      ]);
      expect(await state()).toEqual({
        clients: ['c1:new'],
        contacts: ['Bea:a@x'],
      });
    });

    it('refuses a record stored while an update was being decided', async () => {
      const contacts = await RcContactCollection.create({ db });
      const clients = await RcClientCollection.create({ db });
      const unlinked = await clients.create(stored);
      unlinked.contactId = '';
      const update = (decide: (row: MatchedRow) => Promise<boolean>) =>
        writeForRequest(unlinked, decide, async () => {
          applyUpdateInput(unlinked, { name: 'Bea', email: 'late@x' });
          await unlinked.save();
        });
      await expect(
        update(async (row) => {
          if (row.id !== undefined) return false;
          await contacts.create({ name: 'Cid', email: 'late@x' });
          return true;
        }),
      ).rejects.toBeInstanceOf(CreateConflictError);
      expect((await state()).contacts.sort()).toEqual([
        'Ada:a@x',
        'Cid:late@x',
      ]);
      expect(unlinked.contactId).toBe('');

      await update(async () => true);
      expect((await state()).contacts.sort()).toEqual([
        'Ada:a@x',
        'Bea:late@x',
      ]);

      const asked: MatchedRow[] = [];
      await writeForRequest(
        unlinked,
        (row) => {
          asked.push(row);
          return true;
        },
        async () => {
          applyUpdateInput(unlinked, { name: 'Bea' });
          await unlinked.save();
        },
      );
      expect(
        asked.map(({ id, model }) => [id, model?.split(':').at(-1)]),
      ).toEqual([[unlinked.contactId, 'RcContact']]);

      // The decision ended with the call: an in-process save asks nobody.
      applyUpdateInput(unlinked, { name: 'Dee' });
      await unlinked.save();
      expect((await state()).contacts.sort()).toEqual([
        'Ada:a@x',
        'Dee:late@x',
      ]);
    });
  });
});
