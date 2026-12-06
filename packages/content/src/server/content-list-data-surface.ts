/** Principal-bound, silent ContentList query discovery and execution (#2456). */

import {
  assertIdFieldConditions,
  type DataSurfaceDefinition,
  type DataSurfaceExecutionContext,
  type DataSurfaceSchema,
  uuidColumnFieldIds,
} from '@happyvertical/smrt-agents';
import { normalizeDataQueryRequest } from '@happyvertical/smrt-core';
import type { DataQuerySchema } from '@happyvertical/smrt-types';
import {
  assertContentQuerySchema,
  buildContentQuerySchema,
  CONTENT_QUERY_CLASS_NAME,
  type ContentQueryCollection,
  type ContentQueryScope,
  executeContentQuery,
} from '../content-query.js';

export const CONTENT_LIST_DATA_SURFACE_ID = 'content-list';
export const CONTENT_LIST_DATA_SURFACE_COLLECTION = 'contents';

export interface ContentListDataSurfaceOptions {
  /** Stable catalog id. Defaults to the mounted ContentList surface id. */
  id?: string;
  /** Permission-catalog collection checked by the generic agent tools. */
  collectionName?: string;
  label?: string;
  description?: string;
  /** Optional request-local translator for discovery chrome only. */
  translate?: (key: string) => string;
  metadata?: NonNullable<DataSurfaceDefinition['metadata']>;
  /** Host-supplied discovery size hint; never computed by querying. */
  rowCountHint?: DataSurfaceDefinition['rowCountHint'];
  /** Resolve a collection from the live principal context, never model input. */
  collection:
    | ContentQueryCollection
    | ((
        context: DataSurfaceExecutionContext,
      ) => ContentQueryCollection | Promise<ContentQueryCollection>);
  /** Trusted application narrowing applied in addition to tenant isolation. */
  scope?:
    | ContentQueryScope
    | ((
        context: DataSurfaceExecutionContext,
      ) =>
        | ContentQueryScope
        | undefined
        | Promise<ContentQueryScope | undefined>);
  /** Trusted policy override; defaults to the canonical Content query schema. */
  schema?: DataSurfaceSchema;
}

function requiredName(
  value: string | undefined,
  fallback: string,
  label: string,
) {
  const resolved = value ?? fallback;
  if (resolved.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return resolved;
}

function querySchema(schema: DataSurfaceSchema): DataQuerySchema {
  return {
    ...schema,
    // A host descriptor is untrusted at this boundary. Discovery redacts
    // protected fields, and execution uses the same principal-aware field set
    // so a direct data.query request cannot bypass that policy.
    fields: schema.fields
      .filter(({ sensitive, readPermission }) => {
        if (sensitive) return false;
        return !readPermission;
      })
      .map(
        ({
          sensitive: _sensitive,
          readPermission: _readPermission,
          metadata: _metadata,
          ...field
        }) => field,
      ),
  };
}

async function resolveCollection(
  options: ContentListDataSurfaceOptions,
  context: DataSurfaceExecutionContext,
): Promise<ContentQueryCollection> {
  return typeof options.collection === 'function'
    ? options.collection(context)
    : options.collection;
}

async function resolveScope(
  options: ContentListDataSurfaceOptions,
  context: DataSurfaceExecutionContext,
): Promise<ContentQueryScope | undefined> {
  return typeof options.scope === 'function'
    ? options.scope(context)
    : options.scope;
}

/**
 * Build one server-owned ContentList surface for `data.discover`,
 * `data.inspect`, and silent/background `data.query` calls.
 *
 * The returned executor resolves its collection and application scope from the
 * live principal context. The request can only narrow that trusted scope, and
 * every projection/count/facet/page still passes through `executeContentQuery`.
 */
export async function createContentListDataSurfaceDefinition(
  options: ContentListDataSurfaceOptions,
): Promise<DataSurfaceDefinition> {
  const schema = options.schema ?? (await buildContentQuerySchema());
  // `SmrtCollection.list({ select })` intentionally refuses model fields with
  // readPermission because that projection primitive has no permission
  // context. Publishing one here would let discovery promise a query that the
  // real collection cannot execute. Keep the server data surface fail-closed:
  // only universally executable, non-sensitive fields are advertised.
  const executableSchema = querySchema(schema);
  assertContentQuerySchema(executableSchema);

  return {
    id: requiredName(
      options.id,
      CONTENT_LIST_DATA_SURFACE_ID,
      'ContentList data surface id',
    ),
    collection: requiredName(
      options.collectionName,
      CONTENT_LIST_DATA_SURFACE_COLLECTION,
      'ContentList permission collection',
    ),
    className: CONTENT_QUERY_CLASS_NAME,
    label:
      options.label ??
      discoveryText(
        'content.content_list.table_caption',
        'Contents',
        options.translate,
      ),
    description:
      options.description ??
      discoveryText(
        'content.descriptor.server_description',
        'Bounded, tenant-safe content rows, counts, facets, and continuations.',
        options.translate,
      ),
    ...(options.rowCountHint !== undefined
      ? { rowCountHint: options.rowCountHint }
      : {}),
    metadata: {
      domain: 'content',
      adapter: 'ContentList',
      views: ['grid', 'detailed', 'compact'],
      queryModes: ['rows', 'count', 'facets'],
      ...options.metadata,
    },
    schema: executableSchema,
    execute: async (_surface, request, context) => {
      // Validate before resolving the host collection. This makes a rejected
      // protected projection a zero-I/O failure, even for hostile descriptors.
      const normalized = normalizeDataQueryRequest(request, executableSchema);
      // A non-UUID value for an id column is refused here, as the caller's
      // error, instead of reaching PostgreSQL as `invalid input syntax for
      // type uuid` (an opaque query failure to the agent).
      assertIdFieldConditions(
        normalized.filter,
        uuidColumnFieldIds(
          CONTENT_QUERY_CLASS_NAME,
          executableSchema.fields.map((field) => field.id),
        ),
      );
      return executeContentQuery(
        await resolveCollection(options, context),
        request,
        {
          schema: executableSchema,
          scope: await resolveScope(options, context),
        },
      );
    },
  };
}

function discoveryText(
  key: string,
  fallback: string,
  translate?: (key: string) => string,
): string {
  const text = translate?.(key);
  return text && text !== key ? text : fallback;
}
