/**
 * `beforeRowDelete()` (#6675): what a model writes with every delete of its
 * rows is committed or rolled back with the delete.
 */
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SmrtObject } from '../object';
import { ObjectRegistry, smrt } from '../registry';
import { getTestDatabase } from '../testing/database';

@smrt()
class RowDeleteAudit extends SmrtObject {
  note = '';
}

let refuse = false;

@smrt()
class RowDeleteNote extends SmrtObject {
  title = '';

  protected override async beforeRowDelete(
    db: DatabaseInterface,
  ): Promise<void> {
    await super.beforeRowDelete(db);
    const stored = await db.get(this.tableName, { id: this.id });
    const audit = new RowDeleteAudit({
      db,
      slug: `audit-${this.id}`,
      note: String(stored?.title),
    } as never);
    await audit.initialize();
    await audit.save();
    if (refuse) throw new Error('refused');
  }
}

describe('beforeRowDelete (#6675)', () => {
  let db: DatabaseInterface;
  const auditTable = () =>
    ObjectRegistry.getTableName('RowDeleteAudit') as string;
  const notes = async () =>
    (await db.list(auditTable(), {})).map((row) => row.note);

  beforeEach(async () => {
    refuse = false;
    db = await getTestDatabase({
      type: 'sqlite',
      url: ':memory:',
      classes: ['RowDeleteAudit', 'RowDeleteNote'],
    });
  });
  afterEach(async () => db.close?.());

  const note = async () => {
    const row = new RowDeleteNote({ db, title: 'stored' } as never);
    await row.initialize();
    await row.save();
    return row;
  };

  it('sees the stored row and commits with the delete', async () => {
    const row = await note();
    row.title = 'unsaved';
    await row.delete();
    expect(await db.get(row.tableName, { id: row.id })).toBeFalsy();
    expect(await notes()).toEqual(['stored']);
  });

  it('undoes both when it or the caller fails', async () => {
    const row = await note();
    refuse = true;
    await expect(row.delete()).rejects.toThrow('refused');
    refuse = false;
    await expect(
      row.withTransaction(async () => {
        await row.delete();
        throw new Error('undo');
      }),
    ).rejects.toThrow('undo');
    expect(await db.get(row.tableName, { id: row.id })).toBeTruthy();
    expect(await notes()).toEqual([]);
  });

  it('is no method of a generated surface', async () => {
    const methods = await ObjectRegistry.getAllMethods('RowDeleteNote');
    expect(methods.get('beforeRowDelete')?.isPublic ?? false).toBe(false);
  });
});
