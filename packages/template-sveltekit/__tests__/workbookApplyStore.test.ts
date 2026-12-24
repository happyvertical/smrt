import { getDatabase } from '@happyvertical/sql';
import { expect, it } from 'vitest';
import {
  initializeWorkbookApplyStore,
  workbookApplyStore,
} from '../host/workbook-apply-store.js';

it('keeps and names the imports an earlier version saved', async () => {
  const db = await getDatabase({ type: 'sqlite', url: ':memory:' });
  // The table as it was before it had a column for the file's name.
  await db.query(`
    CREATE TABLE _smrt_cookbook_workbook_imports (
      tenant_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      id TEXT NOT NULL,
      source_key TEXT NOT NULL,
      source_digest TEXT NOT NULL,
      digest TEXT NOT NULL,
      authority TEXT NOT NULL,
      plan TEXT NOT NULL,
      receipt TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (tenant_id, id)
    )
  `);
  const plan = JSON.stringify({ filename: 'farm stock.xlsx' });
  const insert = (id: string, receipt: string | null) =>
    db.query(
      `INSERT INTO _smrt_cookbook_workbook_imports
         (tenant_id, owner_id, id, source_key, source_digest, digest, authority, plan, receipt, created_at)
       VALUES ('t', 'o', ?, ?, ?, ?, 'a', ?, ?, ?)`,
      ...[id, `key-${id}`, `source-${id}`, `digest-${id}`],
      ...[plan, receipt, `2026-12-0${id}T00:00:00.000Z`],
    );
  await insert('1', '{}');
  await insert('2', null);

  await initializeWorkbookApplyStore(db);
  // Starting again changes nothing.
  await initializeWorkbookApplyStore(db);

  const store = workbookApplyStore(db, 't', 'o');
  const filename = 'farm stock.xlsx';
  expect((await store.list()).entries).toEqual([
    { proposalId: '2', filename, applied: false },
    { proposalId: '1', filename, applied: true },
  ]);
  expect(await store.listPending()).toEqual([
    { proposalId: '2', filename, applied: false },
  ]);
});
