/**
 * SvelteKit `_changes` route generation for the change feed (issue #1758).
 *
 * Emits `{routesDir}/_changes/+server.ts` — an auth-guarded, tenant-scoped
 * GET endpoint over the `_smrt_changes` log, part of the client/mobile sync
 * contract (PRD #1755). Kept in its own module so `sveltekit-generator.ts`
 * only carries a one-line registration.
 *
 * Design notes:
 * - **Fail-closed auth** (#1540 posture): the handler requires an
 *   authenticated principal on `locals`. The feed spans every table, so
 *   per-model `api: { public }` opt-outs deliberately do not apply.
 * - **Tenant scoping**: when the project has tenant-scoped objects, the
 *   route establishes tenant context from `locals` exactly like generated
 *   collection routes, then reads through
 *   `getAuthorizedTenantScopedChangesSince()` — a tenant only ever sees its
 *   own changes plus global rows.
 * - **Table/row authorization** (#3020): the same call additionally applies
 *   the consumer-supplied `authorizeChangeFeed`/`isChangeFeedEntryVisible`
 *   hooks (`@happyvertical/smrt-core`'s `change-feed-authz.ts`), if
 *   registered — a table-level and row-level seam beyond tenant scope (e.g. a
 *   station principal reading only its own rows of a table the office can
 *   read in full). Unregistered, behavior is unchanged from pre-#3020.
 * - **Database resolution**: the route anchors on the project's first
 *   generated collection (alphabetical) via the embedded access prelude's
 *   `getCollection()` (the app runtime's request-scoped accessor),
 *   inheriting its configuration, request-scoped database support and
 *   system-table bootstrap. Multi-database projects
 *   (per-object `db` overrides) see the anchor collection's feed.
 * - Cleanup rides the existing generated-route sweep: the emitted file
 *   starts with {@link AUTO_GENERATED_ROUTE_HEADER}.
 */

import { join } from 'node:path';
import type {
  SmartObjectDefinition,
  SmartObjectManifest,
} from '../scanner/types';
import type { RouteFilePlan } from './generated-route-files.js';
import { applyRouteCors } from './route-cors.js';
import { AUTO_GENERATED_ROUTE_HEADER } from './route-header.js';
import { applyRouteMetering } from './route-metering.js';
import { generateCollectionAccessImports } from './sveltekit-config-import.js';
import type { SvelteKitOptions } from './sveltekit-generator.js';

/**
 * Mirrors `isCollectionClass` in `sveltekit-generator.ts` (module-private
 * there): collection classes share route paths with their item class and
 * never anchor routes themselves.
 */
function isCollectionDefinition(objectDef: SmartObjectDefinition): boolean {
  return objectDef.extends === 'SmrtCollection' || !!objectDef.extendsTypeArg;
}

/**
 * Pick the class the route resolves its database through: the first
 * non-collection object by sorted manifest key, for determinism across
 * builds.
 *
 * Returns the manifest **registry key** verbatim (which may be
 * package-qualified, e.g. `@happyvertical/smrt-ledgers:Account`) — the emitted
 * route passes it straight to `getCollection()`, exactly as the generated CRUD
 * routes do. Collapsing it to a simple class name would resolve ambiguously
 * when two loaded packages declare the same simple name (mirrors the #1778
 * verbatim-key fix and the sync-apply route's `registryKey`).
 */
export function resolveAnchorClassName(
  manifest: SmartObjectManifest,
): string | null {
  const sortedNames = Object.keys(manifest.objects).sort();
  for (const name of sortedNames) {
    const def = manifest.objects[name];
    if (def && !isCollectionDefinition(def)) {
      return name;
    }
  }
  return null;
}

export function manifestHasTenantScopedObject(
  manifest: SmartObjectManifest,
): boolean {
  return Object.values(manifest.objects).some(
    (def) =>
      !isCollectionDefinition(def) && !!def.decoratorConfig?.tenantScoped,
  );
}

/**
 * Plan the `_changes/+server.ts` route. Returns true when a route was
 * emitted into `plan`. Disabled with `sveltekit: { changesRoute: { enabled:
 * false } }`; skipped (with a log line) when the manifest has no objects to
 * anchor the database on.
 */
export function generateChangesRoute(
  projectRoot: string,
  manifest: SmartObjectManifest,
  options: SvelteKitOptions,
  plan: RouteFilePlan,
): boolean {
  if (options.changesRoute?.enabled === false) {
    return false;
  }

  const anchorClassName = resolveAnchorClassName(manifest);
  if (!anchorClassName) {
    console.log(
      '[smrt] Skipping _changes route - no SMRT objects to anchor the database on',
    );
    return false;
  }

  const routeDir = join(projectRoot, options.routesDir, '_changes');
  const content = generateChangesRouteTemplate(
    anchorClassName,
    manifestHasTenantScopedObject(manifest),
    generateCollectionAccessImports(projectRoot, routeDir, options, [
      'getCollection',
    ]),
  );

  plan.emit({
    root: join(projectRoot, options.routesDir),
    routeDir,
    content: applyRouteCors(applyRouteMetering(content), options.cors),
    label: '_changes',
  });
  return true;
}

function generateChangesRouteTemplate(
  anchorClassName: string,
  tenantScoped: boolean,
  collectionAccessImports: string,
): string {
  const tenantHelper = tenantScoped
    ? `
import { enterTenantContext, hasTenantContext } from '@happyvertical/smrt-tenancy';

function establishTenantContext(locals: unknown): void {
  if (hasTenantContext()) return;
  if (!locals || typeof locals !== 'object') return;
  const l = locals as Record<string, unknown>;
  const user = l.user as Record<string, unknown> | undefined;
  const session = l.session as Record<string, unknown> | undefined;
  const tenantId = l.tenantId ?? user?.tenantId ?? session?.tenantId;
  if (typeof tenantId === 'string' && tenantId) {
    enterTenantContext({ tenantId });
  }
}
`
    : '';
  const tenantCall = tenantScoped ? '\n  establishTenantContext(locals);' : '';

  return `${AUTO_GENERATED_ROUTE_HEADER}
// DO NOT EDIT - changes will be overwritten
//
// GET /_changes — cursor read over the _smrt_changes change feed (#1758).
// Part of the client/mobile sync contract: poll with the returned cursor to
// observe every committed framework save/delete (deletes are tombstones)
// exactly once. Query params: since (cursor, default 0), tables
// (comma-separated), limit. A response with resyncRequired: true (still
// HTTP 200 — protocol state, not an error) means the cursor cannot be
// served incrementally (pruned or foreign) and the client must re-fetch
// in full before resuming polling from resyncCursor.
//
// Table/row authorization (#3020): beyond tenant scope, the read additionally
// applies the consumer-supplied \`authorizeChangeFeed\`/
// \`isChangeFeedEntryVisible\` hooks, if registered (see
// \`@happyvertical/smrt-core\`'s \`change-feed-authz.ts\`). A denied table or row
// is never returned — filtering happens before the response is built, not on
// the client — and the cursor still advances past a denied entry so polling
// never stalls or re-requests it.

import { error, json } from '@sveltejs/kit';
import {
  apiPrincipalFromLocals,
  authorize,
  changeFeedReadAccess,
  enforceRouteLimits,
  getRequestTenantContext,
  getAuthorizedTenantScopedChangesSince,
} from '@happyvertical/smrt-core';
import type { RequestHandler } from './$types';
${collectionAccessImports}

// Fail-closed authorization (#1540, #5195): the change feed spans every table,
// so it is never public. The shared decision REST makes for \`_changes\` is asked
// for the principal of \`locals\`: sign-in alone, on a collection that opens
// nothing (401 AUTHENTICATION_REQUIRED). The tables it then serves are those
// the principal's \`<collection>.read\` permissions open
// (\`changeFeedReadAccess\`).
function requireRouteAuth(locals: unknown): void {
  const decision = authorize({
    principal: apiPrincipalFromLocals(locals),
    op: 'read',
    permissionCollection: '_feed',
    publicAccess: false,
    signInOnly: true,
  });
  if (!decision.allow) {
    // A variable, not a literal: SvelteKit types the body of error() as
    // App.Error, which has no code, and only a literal is checked for it.
    const body: { message: string; code: string } = {
      message: decision.message,
      code: decision.code,
    };
    throw error(decision.status, body);
  }
}
${tenantHelper}
// Route limits (#5198), as REST applies them before \`onRequest\`.
function routeRateLimit(locals: unknown, request: Request, clientAddress: () => string): Response | undefined {
  const active = (getRequestTenantContext() as { tenantId?: unknown } | undefined)?.tenantId;
  const principal = apiPrincipalFromLocals(locals, typeof active === 'string' && active ? active : null);
  let address: string | null = null;
  try { address = clientAddress(); } catch { /* no peer address: the limiter falls back */ }
  return enforceRouteLimits({
    request,
    clientAddress: address,
    tenantId: principal.tenantId,
    userId: principal.userId ?? null,
    callerKind: principal.callerKind ?? null,
  });
}

export const GET: RequestHandler = async ({ locals, url, request, getClientAddress }) => {
  const limited = routeRateLimit(locals, request, getClientAddress);
  if (limited) return limited;
  requireRouteAuth(locals);${tenantCall}

  const since = Number(url.searchParams.get('since') ?? '0');
  if (!Number.isFinite(since) || since < 0) {
    throw error(400, "'since' must be a non-negative number");
  }

  let limit: number | undefined;
  const limitParam = url.searchParams.get('limit');
  if (limitParam !== null) {
    limit = Number(limitParam);
    if (!Number.isFinite(limit) || limit < 1) {
      throw error(400, "'limit' must be a positive number");
    }
  }

  const tablesParam = url.searchParams.get('tables');
  const tables = tablesParam
    ? tablesParam
        .split(',')
        .map((table) => table.trim())
        .filter(Boolean)
    : undefined;

  // The feed lives in the project's database; anchor on the
  // ${anchorClassName} collection to reuse its configured connection.
  const collection = await getCollection('${anchorClassName}');
  const page = await getAuthorizedTenantScopedChangesSince(collection.db, {
    since,
    tables,
    limit,
    locals,
    request,
    readAccess: changeFeedReadAccess(apiPrincipalFromLocals(locals)),
  });
  return json(page);
};
`;
}
