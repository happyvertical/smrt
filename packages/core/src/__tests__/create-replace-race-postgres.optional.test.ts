/**
 * A request's create under a key holding NULL, on PostgreSQL: a standard
 * unique index does not arbitrate such a key, so the write looks twice, the
 * second time inside its own transaction. A row stored between the two lookups
 * is decided on like any other matched row, and the decision is asked once.
 *
 * Runs only when `SMRT_TEST_POSTGRES_URL` is set (`pnpm test:postgres`).
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseInterface } from '@happyvertical/sql';
import { getDatabase } from '@happyvertical/sql';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { SmrtCollection } from '../collection.js';
import { field } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import {
  CreateConflictError,
  createForRequest,
  type MatchedRow,
} from '../request-create.js';

const pgUrl = process.env.SMRT_TEST_POSTGRES_URL;
const TABLE = 'cr_race_notes';

/** Its key leaves the owner out, so it can match another owner's row. */
@smrt({ tableName: 'cr_race_notes', conflictColumns: ['code', 'region'] })
class CrRaceNote extends SmrtObject {
  @field({ type: 'text' }) code = '';
  @field({ type: 'text', nullable: true }) region: string | null = null;
  @field({ type: 'text' }) title = '';
  @field({ type: 'text', nullable: true }) tenantId: string | null = null;
}
class CrRaceNoteCollection extends SmrtCollection<CrRaceNote> {
  static readonly _itemClass = CrRaceNote;
}

type Lookup = {
  readNaturalKeyRow(
    filter: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null>;
};

describe.skipIf(!pgUrl)('a create raced for a key holding NULL', () => {
  let db: DatabaseInterface;
  let other: DatabaseInterface;
  let notes: CrRaceNoteCollection;

  beforeAll(async () => {
    const connect = async (name: string) =>
      (await getDatabase({
        type: 'postgres',
        url: pgUrl,
        dbid: `smrt-test-create-race-${name}-${randomUUID()}`,
        max: 2,
      } as never)) as DatabaseInterface;
    db = await connect('writer');
    other = await connect('competitor');
    const ddl = ObjectRegistry.getSchemaDDL(
      ObjectRegistry.getClassByConstructor(CrRaceNote)?.qualifiedName ??
        'CrRaceNote',
      'postgres',
    );
    if (!ddl) throw new Error('Missing schema for CrRaceNote');
    await db.query(`DROP TABLE IF EXISTS "${TABLE}" CASCADE`);
    await db.query(ddl);
    notes = await CrRaceNoteCollection.create({ db } as never);
  });
  afterAll(async () => {
    await db?.query(`DROP TABLE IF EXISTS "${TABLE}" CASCADE`);
    await db?.close?.();
    await other?.close?.();
  });
  beforeEach(async () => {
    await db.query(`DELETE FROM "${TABLE}"`);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Store a competing row once the first lookup has found nothing. */
  const compete = (tenantId: string | null = null) => {
    const winner = randomUUID();
    const target = SmrtObject.prototype as unknown as Lookup;
    const lookup = target.readNaturalKeyRow;
    const lookups = vi
      .spyOn(target, 'readNaturalKeyRow')
      .mockImplementationOnce(async function (this: Lookup, filter) {
        const found = await lookup.call(this, filter);
        expect(found).toBeNull();
        await other.insert(TABLE, {
          id: winner,
          slug: 'winner',
          context: '',
          code: 'raced',
          region: null,
          title: 'winner',
          tenant_id: tenantId,
        });
        return found;
      });
    return { winner, lookups };
  };
  const late = { code: 'raced', region: null, title: 'late' };
  const stored = async () =>
    (await db.query(`SELECT id, title FROM "${TABLE}"`)).rows;

  it('refuses a caller who may not update the row that won', async () => {
    const { winner, lookups } = compete();
    const asked: MatchedRow[] = [];
    await expect(
      createForRequest(notes, { ...late }, (row) => {
        asked.push(row);
        return false;
      }),
    ).rejects.toMatchObject({ status: 409, code: 'CREATE_CONFLICT' });
    expect(asked.map(({ id }) => id)).toEqual([winner]);
    // Not retried: one lookup before the transaction and one inside it.
    expect(lookups).toHaveBeenCalledTimes(2);
    expect(await stored()).toEqual([{ id: winner, title: 'winner' }]);
  });

  it('updates the row that won for a caller who may', async () => {
    const { winner } = compete();
    const asked: MatchedRow[] = [];
    const saved = await createForRequest(notes, { ...late }, (row) => {
      asked.push(row);
      return true;
    });
    expect(asked.map(({ id }) => id)).toEqual([winner]);
    expect(saved.id).toBe(winner);
    expect(await stored()).toEqual([{ id: winner, title: 'late' }]);
  });

  it('answers the same when the row that won has another owner', async () => {
    const { winner, lookups } = compete('another-owner');
    await expect(
      createForRequest(notes, { ...late }, () => true),
    ).rejects.toBeInstanceOf(CreateConflictError);
    expect(lookups).toHaveBeenCalledTimes(2);
    expect(await stored()).toEqual([{ id: winner, title: 'winner' }]);
  });
});
