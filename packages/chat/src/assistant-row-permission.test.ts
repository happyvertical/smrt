/**
 * The assistant writes a stored row only for a principal allowed that write on
 * the row's own model: a create that matches a row needs its update permission.
 */
import {
  field,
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

const base = '@happyvertical/smrt-chat:AssistantRow';
const special = '@happyvertical/smrt-chat:AssistantRowSpecial';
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
    db = await getTestDatabase({ classes: [base, special] });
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
});
