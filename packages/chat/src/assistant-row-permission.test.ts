/**
 * The assistant writes a stored row only for a principal allowed that write on
 * the row's own model: a create that matches a row needs its update permission.
 */

import { PrincipalToolNotAllowedError } from '@happyvertical/smrt-agents';
import {
  field,
  foreignKey,
  getTestDatabase,
  linkedWritePermissions,
  ObjectRegistry,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { setRuntimeExposureGate } from '@happyvertical/smrt-core/runtime-exposure';
import { OperationPermissionError } from '@happyvertical/smrt-users';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { snapshotObjectRegistryState } from '../../core/src/test-utils.js';
import { invokeManifestTool, type ManifestTool } from './tool-loop.js';

@smrt({
  packageName: '@happyvertical/smrt-chat',
  collection: 'assistant_rows',
  tableName: 'assistant_rows',
  tableStrategy: 'sti',
  conflictColumns: ['code'],
})
class AssistantRow extends SmrtObject {
  @field() code = '';
  @field() title = '';

  async markDone(): Promise<{ done: boolean }> {
    this.title = 'done';
    await this.save();
    return { done: true };
  }
}
@smrt({
  packageName: '@happyvertical/smrt-chat',
  collection: 'assistant_row_specials',
  operationPermissions: { markDone: { action: 'update' } },
})
class AssistantRowSpecial extends AssistantRow {}
@smrt({
  packageName: '@happyvertical/smrt-chat',
  collection: 'assistant_owners',
  tableName: 'assistant_owners',
})
class AssistantOwner extends SmrtObject {
  @field() name = '';
}
@smrt({
  packageName: '@happyvertical/smrt-chat',
  collection: 'assistant_memos',
  tableName: 'assistant_memos',
  display: { label: { via: 'ownerId', field: 'name', fallback: 'No owner' } },
})
class AssistantMemo extends SmrtObject {
  @foreignKey(AssistantOwner) ownerId = '';
  @field() body = '';
}

/** Writes its owner in the same save. */
@smrt({
  packageName: '@happyvertical/smrt-chat',
  collection: 'assistant_cards',
  tableName: 'assistant_cards',
  writeThrough: { ownerId: { fields: ['name'] } },
})
class AssistantCard extends SmrtObject {
  @foreignKey(AssistantOwner) ownerId: string | null = null;
  @field() title = '';
}

const card = '@happyvertical/smrt-chat:AssistantCard';
const base = '@happyvertical/smrt-chat:AssistantRow';
const special = '@happyvertical/smrt-chat:AssistantRowSpecial';
const owner = '@happyvertical/smrt-chat:AssistantOwner';
const memo = '@happyvertical/smrt-chat:AssistantMemo';
const toolFor = (action: string): ManifestTool => ({
  slug: `assistant_rows.${action}`,
  collection: 'assistant_rows',
  action,
  className: 'AssistantRow',
  qualifiedName: base,
});

describe('assistant writes to a stored row', () => {
  let restore: () => void;
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  const runWith = (...permissions: string[]) =>
    ({
      context: { database: db, tenantId: null },
      permissions,
      assertToolAllowed: () => {},
      assertOperation: async (collection: string, action: string) => {
        const permission = `${collection}.${action}`;
        if (!permissions.includes(permission)) {
          throw new OperationPermissionError({
            allowed: false,
            permission,
          } as never);
        }
      },
    }) as unknown as Parameters<typeof invokeManifestTool>[0];
  /** `runWith`, for a persona offered only `tools`. */
  const offered = (tools: string[], ...permissions: string[]) => ({
    ...runWith(...permissions),
    assertToolAllowed: (tool: string) => {
      if (!tools.includes(tool)) throw new PrincipalToolNotAllowedError(tool);
    },
  });
  const seed = async (model: string, code: string) => {
    const rows = await ObjectRegistry.getCollection(model, { db });
    return String((await rows.create({ code, title: 'stored' })).id);
  };
  const titles = async () =>
    (await db.query('SELECT title FROM assistant_rows')).rows.map(
      ({ title }) => title,
    );

  beforeEach(async () => {
    restore = snapshotObjectRegistryState();
    db = await getTestDatabase({ classes: [base, special, owner, memo, card] });
  });
  afterEach(async () => {
    setRuntimeExposureGate(undefined);
    await db?.close?.();
    restore();
  });

  it('writes a linked record as its own model allows', async () => {
    const tool = (action: string): ManifestTool => ({
      slug: `assistant_cards.${action}`,
      collection: 'assistant_cards',
      action,
      className: 'AssistantCard',
      qualifiedName: card,
    });
    const names = async () =>
      (await db.query('SELECT name FROM assistant_owners')).rows.map(
        ({ name }) => name,
      );
    const own = ['assistant_cards.create', 'assistant_cards.update'];
    const cards = await ObjectRegistry.getCollection(card, { db });
    const id = String((await cards.create({ title: 'stored' })).id);

    for (const [action, args] of [
      ['create', { title: 'new', name: 'Ada' }],
      ['update', { id, title: 'new', name: 'Ada' }],
    ] as const) {
      await expect(
        invokeManifestTool(
          runWith(...own, 'assistant_owners.update'),
          tool(action),
          args,
        ),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    }
    expect(await names()).toEqual([]);
    await invokeManifestTool(
      runWith(...own, 'assistant_owners.create'),
      tool('update'),
      { id, name: 'Ada' },
    );
    expect(await names()).toEqual(['Ada']);

    await expect(
      invokeManifestTool(
        runWith(...own, 'assistant_owners.create'),
        tool('update'),
        { id, name: 'Bea' },
      ),
    ).rejects.toMatchObject({ code: 'CREATE_CONFLICT' });
    expect(await names()).toEqual(['Ada']);
    await invokeManifestTool(
      runWith(...own, 'assistant_owners.update'),
      tool('update'),
      { id, name: 'Bea' },
    );
    expect(await names()).toEqual(['Bea']);
  });

  it('replaces a matched row only for a persona offered its update', async () => {
    await seed(base, 'taken');
    const held = ['assistant_rows.create', 'assistant_rows.update'];
    const args = { code: 'taken', title: 'new' };
    const create = (...tools: string[]) =>
      invokeManifestTool(offered(tools, ...held), toolFor('create'), {
        ...args,
      });
    await expect(create('assistant_rows.create')).rejects.toMatchObject({
      code: 'CREATE_CONFLICT',
    });
    expect(await titles()).toEqual(['stored']);
    await create(...held);
    expect(await titles()).toEqual(['new']);
  });

  it('changes a stored linked record only for a persona offered its update', async () => {
    const tool: ManifestTool = {
      slug: 'assistant_cards.update',
      collection: 'assistant_cards',
      action: 'update',
      className: 'AssistantCard',
      qualifiedName: card,
    };
    const cards = await ObjectRegistry.getCollection(card, { db });
    const id = String((await cards.create({ title: 'stored' })).id);
    const held = [
      'assistant_cards.update',
      'assistant_owners.create',
      'assistant_owners.update',
    ];
    const update = (name: string, ...tools: string[]) =>
      invokeManifestTool(
        offered(['assistant_cards.update', ...tools], ...held),
        tool,
        { id, title: name, name },
      );
    const names = async () =>
      (await db.query('SELECT name FROM assistant_owners')).rows.map(
        ({ name }) => name,
      );
    // A new linked record is part of the offered tool.
    await update('Ada');
    expect(await names()).toEqual(['Ada']);
    await expect(
      update('Bea', 'assistant_owners.create'),
    ).rejects.toMatchObject({ code: 'CREATE_CONFLICT' });
    expect(await names()).toEqual(['Ada']);
    await update('Bea', 'assistant_owners.update');
    expect(await names()).toEqual(['Bea']);
    // What a host that runs one tool adds to its allow-list.
    await update('Cal', ...(await linkedWritePermissions(card, 'update')));
    expect(await names()).toEqual(['Cal']);
  });

  it('reaches no row of a subtype switched off for the assistant', async () => {
    const id = await seed(special, 'one');
    await seed(base, 'two');
    const actions = ['read', 'update', 'delete', 'markDone'];
    const run = runWith(
      ...actions.map((action) => `assistant_rows.${action}`),
      ...actions.map((action) => `assistant_row_specials.${action}`),
    );
    const call = (action: string, args: Record<string, unknown> = {}) =>
      invokeManifestTool(run, toolFor(action), args);
    let off = true;
    setRuntimeExposureGate({
      isEnabled: (model, { surface }) =>
        !(off && surface === 'assistant' && model.qualifiedName === special),
    });

    for (const action of ['update', 'delete', 'markDone']) {
      await expect(
        call(action, { id, ...(action === 'update' ? { title: 'new' } : {}) }),
      ).rejects.toBeInstanceOf(PrincipalToolNotAllowedError);
    }
    expect(await titles()).toEqual(['stored', 'stored']);
    expect(await call('read', { id })).toEqual({ found: false });
    expect(await call('read')).toMatchObject([{ code: 'two' }]);

    off = false;
    expect(await call('read', { id })).toMatchObject({ code: 'one' });
    expect(await call('read')).toHaveLength(2);
    await call('update', { id, title: 'new' });
    expect((await titles()).sort()).toEqual(['new', 'stored']);
  });

  it.each([
    ['its own model', base, ['assistant_rows.update']],
    [
      'a subtype',
      special,
      ['assistant_rows.update', 'assistant_row_specials.update'],
    ],
  ])('replaces a matched row of %s only with its update permission', async (_name, model, updates) => {
    await seed(model, 'taken');
    const args = { code: 'taken', title: 'new' };
    for (let held = 0; held < updates.length; held += 1) {
      await expect(
        invokeManifestTool(
          runWith('assistant_rows.create', ...updates.slice(0, held)),
          toolFor('create'),
          args,
        ),
      ).rejects.toMatchObject({ code: 'CREATE_CONFLICT' });
      expect(await titles()).toEqual(['stored']);
    }
    await invokeManifestTool(
      runWith('assistant_rows.create', ...updates),
      toolFor('create'),
      args,
    );
    expect(await titles()).toEqual(['new']);
  });

  it.each([
    ['update', { title: 'new' }, 'update', ['new']],
    ['delete', {}, 'delete', []],
    // The subtype's own alias for the action.
    ['markDone', {}, 'update', ['done']],
  ])("asks a subtype's own permission for %s on its row", async (action, args, own, after) => {
    const id = await seed(special, 'one');
    const call = (...held: string[]) =>
      invokeManifestTool(runWith(...held), toolFor(action), { id, ...args });
    await expect(call(`assistant_rows.${action}`)).rejects.toBeInstanceOf(
      OperationPermissionError,
    );
    expect(await titles()).toEqual(['stored']);
    await call(`assistant_rows.${action}`, `assistant_row_specials.${own}`);
    expect(await titles()).toEqual(after);
  });

  it("creates a subtype only with the subtype's own permission", async () => {
    const args = { _meta_type: special, code: 'one', title: 'new' };
    const call = (...held: string[]) =>
      invokeManifestTool(runWith(...held), toolFor('create'), { ...args });
    await expect(call('assistant_rows.create')).rejects.toBeInstanceOf(
      OperationPermissionError,
    );
    expect(await titles()).toEqual([]);
    await call('assistant_rows.create', 'assistant_row_specials.create');
    expect(await titles()).toEqual(['new']);
  });

  it("reads a subtype's row through its base only with both permissions", async () => {
    const id = await seed(special, 'one');
    await seed(base, 'two');
    const codes = async (args: object, ...held: string[]) => {
      const answer = await invokeManifestTool(
        runWith(...held),
        toolFor('read'),
        { ...args },
      );
      return Array.isArray(answer)
        ? answer.map((row: { code: string }) => row.code).sort()
        : answer;
    };
    const both = ['assistant_rows.read', 'assistant_row_specials.read'];
    expect(await codes({ id }, 'assistant_rows.read')).toEqual({
      found: false,
    });
    expect(await codes({ id }, ...both)).toMatchObject({ code: 'one' });
    expect(await codes({}, 'assistant_rows.read')).toEqual(['two']);
    expect(await codes({}, ...both)).toEqual(['one', 'two']);
    // The principal's own filter on the type narrows, and never widens.
    const where = { '_meta_type in': [special] };
    expect(await codes({ where }, 'assistant_rows.read')).toEqual([]);
    expect(await codes({ where }, ...both)).toEqual(['one']);
  });

  it('reads a linked label only with the read permission of its model', async () => {
    const owners = await ObjectRegistry.getCollection(owner, { db });
    const memos = await ObjectRegistry.getCollection(memo, { db });
    const ada = await owners.create({ name: 'Ada' });
    const id = String((await memos.create({ ownerId: String(ada.id) })).id);
    const tool: ManifestTool = {
      slug: 'assistant_memos.read',
      collection: 'assistant_memos',
      action: 'read',
      className: 'AssistantMemo',
      qualifiedName: memo,
    };
    const reader = runWith('assistant_memos.read');
    const both = runWith('assistant_memos.read', 'assistant_owners.read');
    for (const args of [{}, { id }]) {
      const hidden = JSON.stringify(
        await invokeManifestTool(reader, tool, args),
      );
      expect(hidden).toContain(id);
      expect(hidden).not.toContain('Ada');
      expect(
        JSON.stringify(await invokeManifestTool(both, tool, args)),
      ).toContain('Ada');
    }
    const byLabel = { where: { displayLabel: 'Ada' } };
    await expect(
      invokeManifestTool(reader, tool, byLabel),
    ).rejects.toMatchObject({ status: 403 });
    expect(await invokeManifestTool(both, tool, byLabel)).toHaveLength(1);
  });

  it('answers a write with the stored row for a reader only', async () => {
    const ownRead = 'assistant_row_specials.read';
    const writes = [
      'assistant_rows.create',
      'assistant_rows.update',
      'assistant_row_specials.create',
      'assistant_row_specials.update',
    ];
    const id = await seed(special, 'mine');
    const calls: Array<[string, Record<string, unknown>]> = [
      ['update', { id, code: 'mine' }],
      ['create', { code: 'made', createType: special }],
    ];
    for (const [action, args] of calls) {
      for (const held of [[], ['assistant_rows.read'], [ownRead]]) {
        const receipt = await invokeManifestTool(
          runWith(...writes, ...held),
          toolFor(action),
          args,
        );
        expect(receipt).toEqual({ id: expect.any(String), code: args.code });
      }
      expect(
        await invokeManifestTool(
          runWith(...writes, 'assistant_rows.read', ownRead),
          toolFor(action),
          args,
        ),
      ).toMatchObject({ code: args.code, title: expect.any(String) });
    }
  });
});
