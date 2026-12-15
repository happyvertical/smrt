import { usesPostgresDialect } from '@happyvertical/smrt-core';
import { runBackfillOnceInTransaction } from '@happyvertical/smrt-core/migrations';
import type { DatabaseInterface } from '@happyvertical/sql';

export const WORK_ITEMS_BACKFILL = '@happyvertical/smrt-projects:work-items:v1';

const CORE = [
  'id',
  'slug',
  'context',
  'created_at',
  'updated_at',
  '_sync_revision',
  '_sync_origin_device_id',
] as const;
const DISCUSSION = [
  ...CORE,
  'repository_id',
  'project_id',
  'number',
  'node_id',
  'title',
  'body',
  'state',
  'author',
  'labels',
  'assignees',
  'comments_count',
  'last_synced_at',
  'original_body',
  'synthesis_count',
] as const;
const PULL_REQUEST = [
  ...DISCUSSION,
  'head_ref',
  'base_ref',
  'merged',
  'merged_at',
  'mergeable',
  'draft',
  'additions',
  'deletions',
  'changed_files',
] as const;
const COMMENT = [...CORE, 'comment_id', 'body', 'author', 'url'] as const;

const CANONICAL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PREFIX = '@happyvertical/smrt-projects:';
type Target = 'work_items' | 'pull_requests';

function targetFor(type: unknown): Target | null {
  if (type === 'Issue' || type === `${PREFIX}Issue`) return 'work_items';
  if (type === 'PullRequest' || type === `${PREFIX}PullRequest`)
    return 'pull_requests';
  return null;
}

export interface MigrateWorkItemsOptions {
  /** Exact persisted discriminators from trusted host #4931 deployments. */
  legacyReplacements?: Readonly<Record<string, 'Issue' | 'PullRequest'>>;
  /** Explicit disposition for legacy types the operator intends to retain privately. */
  archiveDiscriminators?: readonly string[];
}

const QUALIFIED_REPLACEMENT =
  /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*:(Issue|PullRequest)$/;

function prepareDiscriminators(options: MigrateWorkItemsOptions) {
  const replacements = new Map<string, Target>();
  for (const [discriminator, kind] of Object.entries(
    options.legacyReplacements ?? {},
  )) {
    if (
      (kind !== 'Issue' && kind !== 'PullRequest') ||
      QUALIFIED_REPLACEMENT.exec(discriminator)?.[1] !== kind ||
      targetFor(discriminator)
    ) {
      throw new TypeError(
        `Invalid legacy #4931 discriminator mapping: ${JSON.stringify(discriminator)}.`,
      );
    }
    replacements.set(
      discriminator,
      kind === 'Issue' ? 'work_items' : 'pull_requests',
    );
  }
  const archive = new Set(options.archiveDiscriminators);
  for (const discriminator of archive) {
    if (
      typeof discriminator !== 'string' ||
      !discriminator ||
      discriminator.trim() !== discriminator ||
      replacements.has(discriminator) ||
      targetFor(discriminator)
    ) {
      throw new TypeError(
        'Archived discriminators must be distinct exact names outside the supported mappings.',
      );
    }
  }
  return { replacements, archive };
}

export interface WorkItemsBackfillResult {
  workItems: number;
  pullRequests: number;
  comments: number;
  archivedDiscussions: number;
  archivedComments: number;
}

/**
 * Run after applying the generated schema and quiescing legacy writers.
 * Source rows and discriminators remain untouched, including unresolved rows.
 * The completion marker and all destination rows commit together.
 */
export async function migrateWorkItems(
  db: DatabaseInterface,
  options: MigrateWorkItemsOptions = {},
) {
  const { replacements, archive } = prepareDiscriminators(options);
  if (!db.getTableSchema) {
    throw new Error('Work item migration requires schema introspection.');
  }
  const [issues, comments, workItems, pullRequests, workItemComments] =
    await Promise.all([
      db.getTableSchema('issues'),
      db.getTableSchema('comments'),
      db.getTableSchema('work_items'),
      db.getTableSchema('pull_requests'),
      db.getTableSchema('work_item_comments'),
    ]);
  if (!workItems || !pullRequests || !workItemComments) {
    throw new Error(
      'Apply the generated projects schema before migrating work items.',
    );
  }
  if (issues && !issues.columns._meta_type) {
    throw new Error(
      'Cannot classify the legacy issues table without its STI discriminator.',
    );
  }

  return runBackfillOnceInTransaction(
    db,
    WORK_ITEMS_BACKFILL,
    async (tx): Promise<WorkItemsBackfillResult> => {
      const result: WorkItemsBackfillResult = {
        workItems: 0,
        pullRequests: 0,
        comments: 0,
        archivedDiscussions: 0,
        archivedComments: 0,
      };
      const owners = new Map<string, { target: Target; tenant: string }>();

      if (issues) {
        const sourceColumns = new Set(Object.keys(issues.columns));
        const nullable = (tableAlias: string, column: string) =>
          sourceColumns.has(column)
            ? `CAST(${tableAlias}.${column} AS VARCHAR)`
            : 'NULL';
        const references = [
          { table: 'projects', alias: 'p', column: 'project_id' },
          { table: 'repositories', alias: 'r', column: 'repository_id' },
        ] as const;
        const { rows } = await tx.query(
          `SELECT CAST(i.id AS VARCHAR) AS id, i._meta_type,
             ${nullable('i', 'tenant_id')} AS tenant_id,
             ${nullable('i', 'project_id')} AS project_id,
             ${nullable('i', 'repository_id')} AS repository_id,
             ${references
               .map(({ alias, column }) =>
                 sourceColumns.has(column)
                   ? `CAST(${alias}.tenant_id AS VARCHAR) AS ${alias}_tenant`
                   : `NULL AS ${alias}_tenant`,
               )
               .join(', ')}
           FROM issues i ${references
             .filter(({ column }) => sourceColumns.has(column))
             .map(
               ({ table, alias, column }) =>
                 `LEFT JOIN ${table} ${alias} ON ${alias}.id = i.${column}`,
             )
             .join(' ')}
           ORDER BY i.id`,
        );

        for (const row of rows) {
          const discriminator = String(row._meta_type);
          const target =
            targetFor(discriminator) ?? replacements.get(discriminator);
          const id = String(row.id);
          const tenant = row.tenant_id || row.p_tenant || row.r_tenant;
          const consistent =
            (!row.project_id || row.p_tenant === tenant) &&
            (!row.repository_id || row.r_tenant === tenant);
          if (!tenant || !consistent || archive.has(discriminator)) {
            result.archivedDiscussions++;
            continue;
          }
          if (!target) {
            throw new Error(
              `Unclassified legacy discussion discriminator ${JSON.stringify(discriminator)}. Verify its deployment lineage and supply legacyReplacements, or explicitly retain it with archiveDiscriminators, before retrying.`,
            );
          }
          if (!CANONICAL_UUID.test(id)) {
            result.archivedDiscussions++;
            continue;
          }
          const projected = target === 'work_items' ? DISCUSSION : PULL_REQUEST;
          const destination =
            target === 'work_items' ? workItems : pullRequests;
          const columns = projected.filter(
            (column) =>
              sourceColumns.has(column) &&
              Object.hasOwn(destination.columns, column),
          );
          await tx.query(
            `INSERT INTO ${target} (tenant_id, ${columns.join(', ')})
             SELECT ?, ${columns.join(', ')} FROM issues WHERE id = ?`,
            tenant,
            id,
          );
          owners.set(id, { target, tenant });
          if (target === 'work_items') result.workItems++;
          else result.pullRequests++;
        }
      }

      if (comments?.columns.issue_id) {
        const columns = COMMENT.filter(
          (column) =>
            Object.hasOwn(comments.columns, column) &&
            Object.hasOwn(workItemComments.columns, column),
        );
        const { rows } = await tx.query(
          `SELECT CAST(id AS VARCHAR) AS id, CAST(issue_id AS VARCHAR) AS issue_id,
             ${comments.columns.tenant_id ? 'CAST(tenant_id AS VARCHAR)' : 'NULL'} AS tenant_id
             FROM comments ORDER BY id`,
        );
        for (const row of rows) {
          const owner = owners.get(String(row.issue_id));
          const id = String(row.id);
          if (
            !owner ||
            !CANONICAL_UUID.test(id) ||
            (row.tenant_id && row.tenant_id !== owner.tenant)
          ) {
            result.archivedComments++;
            continue;
          }
          const foreignKey =
            owner.target === 'work_items' ? 'work_item_id' : 'pull_request_id';
          await tx.query(
            `INSERT INTO work_item_comments (${foreignKey}, tenant_id, ${columns.join(', ')})
             SELECT issue_id, ?, ${columns.join(', ')} FROM comments WHERE id = ?`,
            owner.tenant,
            id,
          );
          result.comments++;
        }
      }
      return result;
    },
    {
      description:
        'Split the legacy issue STI table into tenant-proven work items and pull requests',
      packageName: '@happyvertical/smrt-projects',
      ...(usesPostgresDialect(db) ? { engine: 'postgres' } : {}),
    },
  );
}
