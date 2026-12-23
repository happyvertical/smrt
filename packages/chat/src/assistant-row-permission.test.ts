/**
 * The assistant writes a stored row only for a principal allowed that write on
 * the row's own model: a create that matches a row needs its update permission.
 */
import {
  field,
  foreignKey,
  getTestDatabase,
  ObjectRegistry,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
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
}
@smrt({
  packageName: '@happyvertical/smrt-chat',
  collection: 'assistant_row_specials',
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
    db = await getTestDatabase({ classes: [base, special, owner, memo] });
  });
  afterEach(async () => {
    await db?.close?.();
    restore();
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
});
