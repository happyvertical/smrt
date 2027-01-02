/**
 * Read table ownership from retired editor journals before lazy activation.
 * Old tables still belong to their applications even when no editor is installed.
 */
import type { DatabaseInterface } from '@happyvertical/sql';
import { runtimeListTableName } from '../runtime-list-table.js';
import { getDatabaseEngine } from '../system/compatibility.js';

/** Tables of lists declared by legacy journals, by table. */
export async function journalListTables(
  db: DatabaseInterface,
  engine: string = getDatabaseEngine(db),
): Promise<Map<string, string>> {
  const present = await db.query(
    engine === 'postgres'
      ? "SELECT 1 AS live FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = current_schema() AND c.relname = '_smrt_app_model_changes'"
      : "SELECT 1 AS live FROM sqlite_master WHERE type = 'table' AND name = '_smrt_app_model_changes'",
  );
  const tables = new Map<string, string>();
  if (!present.rows.length) return tables;
  const { rows } = await db.query(
    'SELECT before_doc, after_doc FROM _smrt_app_model_changes',
  );
  for (const row of rows) {
    for (const raw of [row.before_doc, row.after_doc]) {
      let lists: Record<string, unknown> | undefined;
      let packageName = '';
      try {
        const parsed = JSON.parse(String(raw)) as {
          models?: { packageName?: string; lists?: Record<string, unknown> };
        };
        lists = parsed.models?.lists;
        packageName = parsed.models?.packageName ?? '';
      } catch {
        continue;
      }
      for (const name of Object.keys(lists ?? {}))
        tables.set(runtimeListTableName(name), `${packageName}:${name}`);
    }
  }
  return tables;
}
