import { usesPostgresDialect } from '@happyvertical/smrt-core';
import { runBackfillOnceInTransaction } from '@happyvertical/smrt-core/migrations';
import type { DatabaseInterface } from '@happyvertical/sql';
import { hasTrackerEvidence } from '../project-board-evidence.js';

/** Marker for the populated Project-to-ProjectBoard backfill. */
export const PROJECT_BOARDS_BACKFILL =
  '@happyvertical/smrt-projects:project-boards:v1';

const legacyColumns = {
  project_id: 'provider_project_id',
  project_number: 'project_number',
  provider_type: 'provider_type',
  token_config_key: 'token_config_key',
  statuses: 'statuses',
  fields: 'fields',
  status_field_id: 'status_field_id',
  status_options: 'status_options',
  last_synced_at: 'last_synced_at',
} as const;

/**
 * Copy tracker metadata after the generated schema is applied. Run during
 * deployment while legacy tracker writers are stopped. The source columns
 * stay intact, and the tracker marker commits with the copy.
 */
export async function migrateProjectBoards(db: DatabaseInterface) {
  if (!db.getTableSchema) {
    throw new Error('Project board migration requires schema introspection.');
  }
  const source = await db.getTableSchema('projects');
  if (!source || !(await db.getTableSchema('project_boards'))) {
    throw new Error(
      'Apply the generated projects schema before migrating project boards.',
    );
  }

  const postgres = usesPostgresDialect(db);
  const columns = new Set(Object.keys(source.columns));
  const tracker = Object.entries(legacyColumns).filter(([name]) =>
    columns.has(name),
  );
  return runBackfillOnceInTransaction(
    db,
    PROJECT_BOARDS_BACKFILL,
    async (tx) => {
      if (!tracker.length) return 0;
      // Cast UUIDs at this raw read boundary. DuckDB can otherwise return a
      // UUID wrapper that loses precision when used as a bound parameter.
      const { rows } = await tx.query(
        `SELECT CAST(id AS VARCHAR) AS id, ${tracker.map(([name]) => name).join(', ')}
       FROM projects ORDER BY id`,
      );
      let copied = 0;
      for (const row of rows) {
        if (
          !hasTrackerEvidence({
            providerProjectId: row.project_id,
            projectNumber: row.project_number,
            providerType: row.provider_type,
            tokenConfigKey: row.token_config_key,
            statuses: row.statuses,
            fields: row.fields,
            statusFieldId: row.status_field_id,
            statusOptions: row.status_options,
            lastSyncedAt: row.last_synced_at,
          })
        )
          continue;
        const existing = await tx.query(
          'SELECT CAST(project_id AS VARCHAR) AS project_id FROM project_boards WHERE id = ?',
          row.id,
        );
        if (existing.rows.length) {
          if (existing.rows[0].project_id !== row.id) {
            throw new Error(
              'A project board ID conflicts with a legacy project ID.',
            );
          }
          continue;
        }

        // Copy values with the database's original representation. JavaScript
        // array parameters can be PostgreSQL arrays instead of JSON values.
        await tx.query(
          `INSERT INTO project_boards
          (id, project_id, tenant_id, slug, context, created_at, updated_at,
           title, description, owner, url, is_default, ${tracker.map(([, name]) => name).join(', ')})
         SELECT id, id, tenant_id, 'legacy-' || CAST(id AS VARCHAR), context,
           created_at, updated_at, title, description, owner, url, TRUE,
           ${tracker.map(([name]) => (name === 'project_id' ? "COALESCE(project_id, '')" : name)).join(', ')}
         FROM projects WHERE id = ?`,
          row.id,
        );
        copied++;
      }
      return copied;
    },
    {
      description:
        'Copy explicit legacy tracker data into tenant-scoped project boards',
      packageName: '@happyvertical/smrt-projects',
      ...(postgres ? { engine: 'postgres' } : {}),
    },
  );
}
