import { randomUUID } from 'node:crypto';
import { usesPostgresDialect } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';

/**
 * Make sure the tenant's key settings row exists, then lock it (row lock on
 * PostgreSQL; embedded writers are already serialized) until the caller's
 * transaction ends. Every path that checks or writes a work item key prefix
 * takes this lock first, so a workspace prefix and a project prefix can never
 * be checked against each other at the same time. A losing concurrent first
 * insert is ignored and reads the winner's row.
 */
export async function lockWorkItemKeySettings(
  db: DatabaseInterface,
  tenantId: string,
): Promise<{ prefix: string | null; sequence: number }> {
  const id = randomUUID();
  await db.query(
    'INSERT INTO work_item_key_settings (id, slug, tenant_id, sequence) VALUES (?, ?, ?, 0) ON CONFLICT DO NOTHING',
    id,
    id,
    tenantId,
  );
  const lock = usesPostgresDialect(db) ? ' FOR UPDATE' : '';
  const { rows } = await db.query(
    `SELECT prefix, sequence FROM work_item_key_settings WHERE tenant_id = ?${lock}`,
    tenantId,
  );
  const prefix = rows[0]?.prefix;
  return {
    prefix: typeof prefix === 'string' && prefix ? prefix : null,
    sequence: Number(rows[0]?.sequence ?? 0),
  };
}
