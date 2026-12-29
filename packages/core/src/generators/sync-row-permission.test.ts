/**
 * A `sync/apply` item is decided for the row it names, by the runtime REST
 * handler and the emitted SvelteKit route alike: a subtype's row through its
 * base needs the subtype's own permission, and a caller who may not read a row
 * learns neither whether a guessed value is the stored one nor `updatedAt`.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type EmittedProject,
  emitTransports,
} from '../__tests__/fixtures/emitted-transports.js';
import { field } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import type { SyncApplyItemResult } from '../sync/apply.js';
import { getTestDatabase } from '../testing/database.js';
import { APIGenerator } from './rest.js';

@smrt({ packageName: '@fixture/sync-rows' })
class SyncNote extends SmrtObject {
  @field() body = '';
}
@smrt({ packageName: '@fixture/sync-rows', api: { public: true } })
class SyncOpen extends SmrtObject {
  @field() body = '';
}
/** Two fields a caller may write and not read. */
@smrt({ packageName: '@fixture/sync-rows' })
class SyncVault extends SmrtObject {
  @field() body = '';
  @field({ sensitive: true }) code = '';
  @field({ readPermission: 'vault.margin' }) margin = '';
}
@smrt({ packageName: '@fixture/sync-rows', tableStrategy: 'sti' })
class SyncBase extends SmrtObject {
  @field() body = '';
  @field({ readonly: true }) stage = 'draft';
}
@smrt({ packageName: '@fixture/sync-rows', collection: 'syncspecials' })
class SyncSpecial extends SyncBase {}
@smrt({
  packageName: '@fixture/sync-rows',
  collection: 'syncclosed',
  api: { include: ['list', 'get'] },
})
class SyncClosed extends SyncBase {}

const CLASSES = [
  SyncNote,
  SyncOpen,
  SyncVault,
  SyncBase,
  SyncSpecial,
  SyncClosed,
].map(({ name }) => name);
const segmentOf = (model: string) =>
  ObjectRegistry.getClass(model)?.collection as string;
const grants = (model: string, ...actions: string[]) =>
  actions.map((action) => `${segmentOf(model)}.${action}`);
const OLD = '2001-01-01T00:00:00.000Z';

type Item = {
  object: string;
  op: 'create' | 'update' | 'delete';
  id: string;
  payload?: Record<string, unknown>;
  baseUpdatedAt?: string;
};
type Apply = (
  item: Item,
  permissions: string[],
) => Promise<SyncApplyItemResult>;

describe('a sync item is decided for the row it names', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  let emitted: EmittedProject;
  let directory: string;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'smrt-sync-rows-'));
    const dbUrl = join(directory, 'app.db');
    db = await getTestDatabase({
      type: 'sqlite',
      url: dbUrl,
      classes: CLASSES,
    });
    emitted = await emitTransports(CLASSES, { db, dbUrl });
  }, 60_000);
  afterAll(async () => {
    emitted?.dispose();
    await db?.close?.();
    rmSync(directory, { recursive: true, force: true });
  });

  const seed = async (model: string): Promise<string> => {
    const collection = await ObjectRegistry.getCollection(model, { db });
    return String((await collection.create({ body: 'stored' })).id);
  };
  const body = async (model: string, id: string) =>
    (
      await db.query(
        `SELECT body FROM ${ObjectRegistry.getTableName(model)} WHERE id = $1`,
        id,
      )
    ).rows[0]?.body;
  const batch = (item: Item) => ({ items: [{ itemId: 'one', ...item }] });

  const rest: Apply = async (item, permissions) => {
    const handler = new APIGenerator(
      {
        basePath: '/api',
        resolvePrincipal: () => ({
          tenantId: null,
          allowCrossTenant: false,
          authenticated: true,
          userId: 'member',
          permissions,
        }),
      },
      { db },
    ).generateHandler();
    const response = await handler(
      new Request('http://localhost/api/sync/apply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(batch(item)),
      }),
    );
    return (await response.json()).results[0];
  };
  const route: Apply = async (item, permissions) => {
    const { body } = await emitted.http('sync/apply/+server.ts', 'POST', {
      body: batch(item),
      locals: { user: { id: 'member' }, permissions },
    });
    return (body as { results: SyncApplyItemResult[] }).results[0];
  };

  describe.each<[string, Apply]>([
    ['runtime REST', rest],
    ['the emitted route', route],
  ])('%s', (_name, apply) => {
    const base = segmentOf('SyncBase');

    it("needs the subtype's own permission for its row", async () => {
      const held = grants('SyncBase', 'read', 'create', 'update', 'delete');
      for (const op of ['update', 'delete'] as const) {
        const id = await seed('SyncSpecial');
        const item: Item = {
          object: base,
          op,
          id,
          ...(op === 'update' ? { payload: { body: 'new' } } : {}),
        };
        const own = grants('SyncSpecial', 'read');
        expect(await apply(item, [...held, ...own])).toMatchObject({
          status: 'rejected',
          reason: 'forbidden',
        });
        expect(await body('SyncBase', id)).toBe('stored');
        expect(
          await apply(item, [...held, ...own, ...grants('SyncSpecial', op)]),
        ).toMatchObject({ status: 'applied' });
        expect(await body('SyncBase', id)).toBe(
          op === 'update' ? 'new' : undefined,
        );
      }
    });

    it('writes no row of a subtype that does not open the operation', async () => {
      const id = await seed('SyncClosed');
      const held = [
        ...grants('SyncBase', 'read', 'update', 'delete'),
        ...grants('SyncClosed', 'read', 'update', 'delete'),
      ];
      const item: Item = {
        object: base,
        op: 'update',
        id,
        payload: { body: 'new' },
      };
      expect((await apply(item, held)).status).toBe('rejected');
      await apply({ object: base, op: 'delete', id }, held);
      expect(await body('SyncBase', id)).toBe('stored');
    });

    it("answers a create over a subtype's row to its reader only", async () => {
      const id = await seed('SyncSpecial');
      const held = grants('SyncBase', 'read', 'create');
      for (const value of ['stored', 'guess']) {
        const item: Item = {
          object: base,
          op: 'create',
          id,
          payload: { body: value },
        };
        const refused = await apply(item, held);
        expect(refused).toMatchObject({
          status: 'rejected',
          reason: 'id_conflict',
        });
        expect(refused).not.toHaveProperty('updatedAt');
        expect(
          (await apply(item, [...held, ...grants('SyncSpecial', 'read')]))
            .status,
        ).toBe(value === 'stored' ? 'applied' : 'conflict');
      }
    });

    it("compares a protected field of a subtype's row for its reader only", async () => {
      const id = await seed('SyncSpecial');
      const held = [
        ...grants('SyncBase', 'read', 'update'),
        ...grants('SyncSpecial', 'update'),
      ];
      const item: Item = {
        object: base,
        op: 'update',
        id,
        payload: { body: 'stored', stage: 'draft' },
      };
      expect(await apply(item, held)).toMatchObject({
        status: 'rejected',
        reason: 'invalid_payload',
      });
      expect(
        await apply(item, [...held, ...grants('SyncSpecial', 'read')]),
      ).toMatchObject({ status: 'applied' });
    });

    it('answers a create over a stored row alike whatever was guessed', async () => {
      const id = await seed('SyncNote');
      const answers: SyncApplyItemResult[] = [];
      for (const value of ['stored', 'guess']) {
        answers.push(
          await apply(
            {
              object: segmentOf('SyncNote'),
              op: 'create',
              id,
              payload: { body: value },
            },
            grants('SyncNote', 'create', 'update'),
          ),
        );
      }
      expect(answers[0]).toEqual(answers[1]);
      expect(answers[0]).toEqual({
        itemId: 'one',
        id,
        status: 'rejected',
        reason: 'id_conflict',
      });
    });

    it('answers an update and a delete without the stored state', async () => {
      const object = segmentOf('SyncNote');
      const held = grants('SyncNote', 'update', 'delete', 'create');
      const id = await seed('SyncNote');
      const stale: SyncApplyItemResult[] = [];
      for (const value of ['stored', 'guess']) {
        stale.push(
          await apply(
            {
              object,
              op: 'update',
              id,
              payload: { body: value },
              baseUpdatedAt: OLD,
            },
            held,
          ),
        );
      }
      const conflict = {
        itemId: 'one',
        id,
        status: 'conflict',
        reason: 'stale_write',
      };
      expect(stale).toEqual([conflict, conflict]);
      expect(
        await apply({ object, op: 'delete', id, baseUpdatedAt: OLD }, held),
      ).toEqual(conflict);
      expect(await body('SyncNote', id)).toBe('stored');

      const applied = { itemId: 'one', id, status: 'applied' };
      expect(
        await apply(
          { object, op: 'update', id, payload: { body: 'new' } },
          held,
        ),
      ).toEqual(applied);
      expect(await body('SyncNote', id)).toBe('new');

      const created = randomUUID();
      expect(
        await apply(
          { object, op: 'create', id: created, payload: { body: 'mine' } },
          held,
        ),
      ).toEqual({ ...applied, id: created });
    });

    it.each([
      'code',
      'margin',
    ])('answers alike whatever is sent for %s, which the caller may not read', async (name) => {
      const object = segmentOf('SyncVault');
      const held = grants('SyncVault', 'read', 'create', 'update');
      const vaults = await ObjectRegistry.getCollection('SyncVault', { db });
      const row = await vaults.create({ body: 'b', [name]: 'stored' });
      const id = String(row.id);
      const send = (op: 'create' | 'update', value: string, held: string[]) =>
        apply(
          {
            object,
            op,
            id,
            payload: { body: 'b', [name]: value },
            ...(op === 'update' ? { baseUpdatedAt: OLD } : {}),
          },
          held,
        );
      for (const [op, reason] of [
        ['create', 'create_conflict'],
        ['update', 'stale_write'],
      ] as const) {
        const answers = [
          await send(op, 'stored', held),
          await send(op, 'guess', held),
        ];
        expect(answers[0]).toEqual(answers[1]);
        expect(answers[0]).toMatchObject({ status: 'conflict', reason });
      }
      // A holder of the field's permission is still answered a replay.
      const replay = await send('update', 'stored', [...held, 'vault.margin']);
      expect(replay.status).toBe(name === 'margin' ? 'applied' : 'conflict');
      const [stored] = (
        await db.query(
          `SELECT * FROM ${ObjectRegistry.getTableName('SyncVault')} WHERE id = $1`,
          id,
        )
      ).rows;
      expect(stored).toMatchObject({ body: 'b', [name]: 'stored' });
    });

    it('replays a write of a field its caller may not read without losing it', async () => {
      const object = segmentOf('SyncVault');
      const held = grants('SyncVault', 'read', 'create', 'update');
      const id = randomUUID();
      const code = async () =>
        (
          await db.query(
            `SELECT code FROM ${ObjectRegistry.getTableName('SyncVault')} WHERE id = $1`,
            id,
          )
        ).rows[0]?.code;
      const create: Item = { object, op: 'create', id, payload: { code: 'a' } };
      const created = await apply(create, held);
      expect(created.status).toBe('applied');
      expect(await apply(create, held)).toMatchObject({
        status: 'conflict',
        reason: 'create_conflict',
        updatedAt: created.updatedAt,
      });

      // Later than the base, whatever the clock's resolution.
      await new Promise((resolve) => setTimeout(resolve, 5));
      const update: Item = {
        object,
        op: 'update',
        id,
        payload: { code: 'b' },
        baseUpdatedAt: created.updatedAt,
      };
      const updated = await apply(update, held);
      expect(updated.status).toBe('applied');
      expect(await code()).toBe('b');
      expect(await apply(update, held)).toMatchObject({
        status: 'conflict',
        reason: 'stale_write',
        updatedAt: updated.updatedAt,
      });
      // Without a base there is no guard: the same values are written again.
      const { baseUpdatedAt: _base, ...unguarded } = update;
      expect((await apply(unguarded, held)).status).toBe('applied');
      expect(await code()).toBe('b');
    });

    it.each([
      ['SyncNote', ['read', 'create', 'update']],
      ['SyncOpen', []],
    ])('answers a reader of %s in full', async (model, actions) => {
      const permissions = grants(model, ...actions);
      const object = segmentOf(model);
      const id = randomUUID();
      const item: Item = {
        object,
        op: 'create',
        id,
        payload: { body: 'stored' },
      };
      for (let run = 0; run < 2; run += 1) {
        expect(await apply(item, permissions)).toMatchObject({
          status: 'applied',
          updatedAt: expect.any(String),
        });
      }
      expect(
        await apply({ ...item, payload: { body: 'other' } }, permissions),
      ).toMatchObject({
        status: 'conflict',
        reason: 'create_conflict',
        updatedAt: expect.any(String),
      });
      expect(
        await apply({ ...item, op: 'update', baseUpdatedAt: OLD }, permissions),
      ).toMatchObject({ status: 'applied', updatedAt: expect.any(String) });
    });
  });
});
