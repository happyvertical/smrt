// What a principal may ask of an app worker (#5188), decided in the worker
// before any operation runs. Core's REST server enforces sign-in, write slugs
// and `<collection>.read` itself (`resolvePrincipal`), but it does not know the
// app's separate `.list` and `.get`, and the direct record, report, count and
// tool ops never reach it, so this module
// gates every op on the `<collection>.<action>` slug of the model it touches.
//
// - `system` (the engine's own authority) may do everything.
// - A guest (#5197) may only run `list`, `get`, `countRows`, and `guestCreate`
//   on own unshared, non-recipe models on PostgreSQL (refused on SQLite in
//   `app-worker.ts`, where no RLS exists).
// - Ops that exist for the change engine (previews, counts of values, dumps,
//   archive purges, imports) are system-only.

import type { AppDefinition } from './definition.ts';
import { recipeModelFor, routeFor, tableFor } from './definition.ts';
import { PermissionDeniedError } from './errors.ts';
import { modelOfTable, slugFor, toolTarget } from './permissions.ts';
import { type EnginePrincipal, holds, OWNER_SLUG } from './principal.ts';
import { relatedParentModel } from './transaction-document.ts';
import { MAX_PACKAGE_BATCH, type WorkerOp } from './worker-protocol.ts';

const SYSTEM_ONLY = new Set<WorkerOp>([
  'previewMerge',
  'previewExtract',
  'previewLoad',
  'previewConversion',
  'previewUndo',
  'countValues',
  'countArchives',
  'countOverwrites',
  'snapshot',
  'copyTo',
  'pruneSnapshots',
  'purgeArchives',
  'importRecords',
  'hasOfficialHistory',
  'officialHistoryState',
  'officialBusinessIdentity',
]);

function deny(what: string): never {
  throw new PermissionDeniedError(`permission denied: ${what}`);
}

/**
 * Require the slug of `action` on `model`. A name the app does not have is
 * let through: the runtime refuses it as unknown (nothing to read or change),
 * and the caller learns no more than it would from the unknown-name error.
 */
function need(
  def: AppDefinition,
  p: EnginePrincipal,
  model: unknown,
  action: string,
): void {
  if (typeof model !== 'string') deny('a model is needed');
  if (typeof model !== 'string' || !Object.hasOwn(def.models, model)) return;
  const md = def.models[model];
  const known =
    ['list', 'get', 'create', 'update', 'delete'].includes(action) ||
    Object.hasOwn(md.methods ?? {}, action);
  if (known && !holds(p, slugFor(def, model, action)))
    deny(`${action} on ${model}`);
}

/**
 * Guest ceiling per model (#5197 G1): only own models that do not share a
 * table with another model and are not shipped recipe subclasses. Unknown,
 * shared, recipe-backed, and ungranted models all fail with the same
 * `PermissionDeniedError` so model names cannot be enumerated.
 */
function needForGuest(
  def: AppDefinition,
  p: EnginePrincipal,
  model: unknown,
  action: 'list' | 'get' | 'create',
): void {
  if (typeof model !== 'string' || !Object.hasOwn(def.models, model))
    deny('guest access denied');
  const md = def.models[model];
  if (md.extends || recipeModelFor(model, md)) deny('guest access denied');
  const table = tableFor(model, md);
  let shared = 0;
  for (const [m, other] of Object.entries(def.models))
    if (tableFor(m, other) === table) shared++;
  if (shared !== 1) deny('guest access denied');
  if (!holds(p, slugFor(def, model, action))) deny('guest access denied');
}

/** Models a report reads: its source and the models its source references. */
export function reportModels(def: AppDefinition, input: unknown): string[] {
  let spec: unknown = input;
  if (typeof input === 'string')
    spec = Object.hasOwn(def.reports ?? {}, input)
      ? def.reports?.[input]?.spec
      : undefined;
  const source = (spec as { source?: unknown } | undefined)?.source;
  if (typeof source !== 'string' || !Object.hasOwn(def.models, source))
    return [];
  const refs = Object.values(def.models[source].fields)
    .map((f) => f.ref)
    .filter((r): r is string => typeof r === 'string');
  return [source, ...refs];
}

/** The model and read/write action a REST request reaches (`null`: not one of the app's routes). */
export function restTarget(
  def: AppDefinition,
  req: { method: string; url: string },
): { model: string; action: string } | null {
  let parts: string[];
  try {
    parts = new URL(req.url, 'http://app.local').pathname
      .split('/')
      .filter(Boolean);
  } catch {
    return null;
  }
  const hit = Object.entries(def.models).find(
    ([m, md]) => routeFor(m, md) === parts[1],
  );
  if (!hit) return null;
  const read = ['GET', 'HEAD'].includes(req.method.toUpperCase());
  if (!read) return null; // writes are core's: `requirePermission`
  return {
    model: hit[0],
    action: parts.length < 3 || parts[2] === 'count' ? 'list' : 'get',
  };
}

/** Throws `PermissionDeniedError` unless `p` may run `op` with `args` on `def`. */
export function authorizeOp(
  def: AppDefinition,
  p: EnginePrincipal,
  op: WorkerOp,
  args: unknown[],
): void {
  if (p.kind === 'system') return;
  if (p.kind === 'guest') {
    if (holds(p, OWNER_SLUG)) deny('guests cannot hold owner authority');
    switch (op) {
      case 'list':
        needForGuest(def, p, args[0], 'list');
        return;
      case 'get':
        needForGuest(def, p, args[0], 'get');
        return;
      case 'countRows': {
        const model =
          typeof args[0] === 'string' ? modelOfTable(def, args[0]) : null;
        needForGuest(def, p, model, 'list');
        return;
      }
      case 'guestCreate':
        needForGuest(def, p, args[0], 'create');
        return;
      default:
        deny('guests cannot run this operation');
    }
  }
  if (p.kind !== 'user') deny('guests cannot use this app');
  if (op === 'guestCreate') deny('guestCreate is for guest callers only');
  if (SYSTEM_ONLY.has(op)) deny(`${op} is for the engine`);
  switch (op) {
    case 'listRelatedExact': {
      need(def, p, args[0], 'list');
      const parent = relatedParentModel(def, args[0], args[1]);
      if (parent) need(def, p, parent, 'get');
      break;
    }
    case 'list':
    case 'listByIds':
    case 'searchRecords':
    case 'readStoredRows':
    case 'lockedDocumentRecords':
      need(def, p, args[0], 'list');
      break;
    case 'get':
    case 'getSalePostingState':
    case 'checkTransactionLineParents':
      need(def, p, args[0], 'get');
      break;
    case 'checkTransactionParentForCreate':
    case 'create':
      need(def, p, args[0], 'create');
      break;
    case 'update':
      need(def, p, args[0], 'update');
      break;
    case 'checkRecordDelete':
    case 'remove':
      need(def, p, args[0], 'delete');
      break;
    case 'postSale':
      if (!holds(p, OWNER_SLUG)) deny('only the app owner can post a sale');
      break;
    case 'packageOperations':
      break; // filtered to the permissions held, in the runtime
    case 'packageOperation':
      // The recipe must be on in this app. The operation's own permission is
      // checked in the runtime, which alone has loaded the package's list; an
      // operation with no permission check there does not run (`permit`).
      if (typeof args[0] !== 'string' || !def.recipes.includes(args[0]))
        deny('that package is not on in this app');
      break;
    case 'packageBindings':
    case 'approvePackageBinding':
      // How two packages work together is the owner's decision.
      if (!holds(p, OWNER_SLUG))
        deny('only the app owner sets up how features work together');
      break;
    case 'packageOperationBatch': {
      // The same rule for every step: its recipe must be on in this app, and
      // the runtime checks each operation's own permission as it runs it.
      const steps: unknown = args[0];
      if (
        !Array.isArray(steps) ||
        !steps.length ||
        steps.length > MAX_PACKAGE_BATCH
      )
        deny('that package is not on in this app');
      // By place, so a gap in the list is looked at too.
      else
        for (let at = 0; at < steps.length; at++)
          if (
            typeof steps[at]?.recipe !== 'string' ||
            !def.recipes.includes(steps[at].recipe)
          )
            deny('that package is not on in this app');
      break;
    }
    case 'describeInvoiceDraft':
    case 'createInvoiceDraft':
    case 'prepareDocumentIssue':
    case 'issueDocument':
    case 'previewOfficialDocumentNumber':
    case 'adoptOfficialDocumentNumber':
      if (!holds(p, OWNER_SLUG))
        deny('only the app owner can prepare or issue a document');
      break;
    case 'documentListCounterparties':
      need(def, p, args[0], 'list');
      need(def, p, args[0], 'get');
      break;
    case 'documentRecordState':
      need(def, p, args[0], 'get');
      break;
    case 'runMethod':
      need(def, p, args[0], String(args[1]));
      break;
    case 'countRows':
    case 'columnInfo': {
      const model =
        typeof args[0] === 'string' ? modelOfTable(def, args[0]) : null;
      need(def, p, model, 'list');
      break;
    }
    case 'compileReport':
    case 'runReport': {
      const models = reportModels(def, args[0]);
      for (const m of models) need(def, p, m, 'list');
      break;
    }
    case 'tools':
      break; // filtered to the slugs held, in the runtime
    case 'callTool': {
      const t = typeof args[0] === 'string' ? toolTarget(def, args[0]) : null;
      if (t) need(def, p, t.model, t.action); // unknown: the runtime says so
      break;
    }
    case 'rest': {
      const r = args[0] as { method?: unknown; url?: unknown } | undefined;
      if (typeof r?.method !== 'string' || typeof r.url !== 'string')
        deny('malformed request');
      else {
        const t = restTarget(def, { method: r.method, url: r.url });
        // Writes are core's: `requirePermission` under resolvePrincipal.
        if (t) need(def, p, t.model, t.action);
      }
      break;
    }
    default:
      deny(op);
  }
}
