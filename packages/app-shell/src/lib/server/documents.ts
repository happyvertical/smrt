// Document intake: the owner adds a PDF, it is kept in the profile and its
// text is read on this computer. The intake itself is
// `@happyvertical/smrt-ingestion/local-intake`, shared with the cookbook host;
// this file is the shell's whole use of it.
//
// A product turns it on (`SMRT_APP_SHELL_DOCUMENTS=1`, or
// `configureShell({ documents: true })`). Desktop only: the hosted app has no
// profile folder and no job runner of its own, so every surface here is a 404
// there. It is not a recipe of the app: its records are the shell's, never an
// app list, a record route, a builder tool or the change feed.
//
// Who reaches a document:
//   - the owner's own browser session, through `documentSession` (the routes
//     under `/api/shell/documents` and the pages under `/documents`);
//   - the owner's AI, read only, through `runDocumentTool`, and only a
//     document the owner allowed on its own page. Every caller of a tool
//     counts as online: nothing here can tell that an answer stays on this
//     computer, so no AI reads a document until the owner allows that one.

import { join } from 'node:path';
import { isApprovalOwner } from '@happyvertical/smrt-app-runtime';
import { ObjectRegistry } from '@happyvertical/smrt-core';
import {
  createDocumentTools,
  createIntakeApi,
  createLocalIntake,
  DOCUMENT_TOOLS,
  IntakeError,
  type IntakePrincipal,
  type LocalIntake,
  type OwnerSession,
  type SharedDocumentStore,
} from '@happyvertical/smrt-ingestion/local-intake';
import {
  createPreferenceStore,
  registerPreferenceKind,
} from '@happyvertical/smrt-preferences';
import { registerPermissionDefinitions } from '@happyvertical/smrt-users';
import {
  dataRoot,
  documentsConfigured,
  getShellDb,
  shellProfile,
} from './host.ts';
import { isOwner, principalFromLocals, runAs } from './owner.ts';
import { isPhoneRequest } from './phone-sessions.ts';

/** Where the owner's routes are mounted; the pages and the viewer use it too. */
export const DOCUMENTS_API_BASE = '/api/shell/documents';

/** The packages whose models hold documents: never offered outside this file. */
export const DOCUMENT_PACKAGES = [
  '@happyvertical/smrt-assets',
  '@happyvertical/smrt-ingestion',
  '@happyvertical/smrt-tags',
] as const;

/** The tables behind documents and their stored originals. */
export function documentTables(): Set<string> {
  const tables = new Set<string>();
  for (const packageName of DOCUMENT_PACKAGES)
    for (const name of ObjectRegistry.getClassesByPackage(packageName).keys()) {
      const table = ObjectRegistry.getTableName(name);
      if (table) tables.add(table);
    }
  return tables;
}

/** Turned on by the product, and this is the desktop. */
export async function documentsAvailable(): Promise<boolean> {
  return documentsConfigured() && (await shellProfile()) === 'local';
}

// ---------------------------------------------------------------------------
// The owner's per-document choice to let online AI read it. Absent means no.

const SHARED_KIND = 'documents-online-ai';
const SHARED_PERMISSION = 'documents.share';
/** More than one owner allows by hand; a bound, so the record stays small. */
export const MAX_SHARED_DOCUMENTS = 5_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

registerPreferenceKind(
  {
    kind: SHARED_KIND,
    formatVersion: 1,
    permissions: { tenant: SHARED_PERMISSION, user: SHARED_PERMISSION },
    validate(payload) {
      const value = payload as { ids?: unknown } | null;
      if (value === null || value === undefined)
        return { ok: true, canonical: null, issues: [] };
      const ids = value.ids;
      const ok =
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.keys(value).every((key) => key === 'ids') &&
        Array.isArray(ids) &&
        ids.length <= MAX_SHARED_DOCUMENTS &&
        ids.every((id) => typeof id === 'string' && UUID.test(id));
      return {
        ok,
        canonical: ok
          ? ids.length
            ? { ids: [...new Set(ids as string[])].sort() }
            : null
          : null,
        issues: ok
          ? []
          : [
              {
                path: 'ids',
                code: 'invalid_setting',
                message: 'That is not a list of documents.',
              },
            ],
      };
    },
  },
  { replace: true },
);
registerPermissionDefinitions([
  {
    slug: SHARED_PERMISSION,
    category: 'documents',
    name: 'Let online AI read a document',
    description: 'Choose which imported documents an online AI may read',
  },
]);

/**
 * The owner's own record, in the shell's preference store (one row per owner,
 * no table of its own). A change that lost a race is read again and retried.
 */
const sharedDocuments: SharedDocumentStore = {
  ids: (principal) => readShared(principal).then(({ ids }) => new Set(ids)),
  async set(principal, itemId, on) {
    if (!UUID.test(itemId))
      throw new IntakeError('not_found', 'No such document.');
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await readShared(principal);
      const ids = new Set(current.ids);
      if (ids.has(itemId) === on) return;
      if (on) ids.add(itemId);
      else ids.delete(itemId);
      if (ids.size > MAX_SHARED_DOCUMENTS)
        throw new IntakeError('invalid', 'Too many documents are shared.');
      const saved = await asSharer(principal, async (store) =>
        store.save(SHARED_KIND, 'default', {
          scope: 'user',
          payload: { ids: [...ids] },
          revision: current.revision,
        }),
      );
      if (saved.ok) return;
      if (saved.reason !== 'conflict')
        throw new IntakeError('unavailable', 'That choice was not saved.');
    }
    throw new IntakeError('unavailable', 'That choice was not saved.');
  },
};

function asSharer<T>(
  principal: IntakePrincipal,
  run: (store: ReturnType<typeof createPreferenceStore>) => Promise<T>,
): Promise<T> {
  return runAs(
    {
      id: principal.userId,
      tenantId: principal.tenantId,
      scopes: [SHARED_PERMISSION],
    },
    async () => run(createPreferenceStore({ db: await getShellDb() })),
  );
}

async function readShared(
  principal: IntakePrincipal,
): Promise<{ ids: string[]; revision: string | null }> {
  const state = await asSharer(principal, (store) =>
    store.load(SHARED_KIND, 'default'),
  );
  // The owner's own tier only: nothing is ever shared for a whole tenant.
  const row = state.user;
  const ids = (row?.payload as { ids?: unknown } | null | undefined)?.ids;
  return {
    ids: Array.isArray(ids) ? ids.map(String) : [],
    revision: row?.revision ?? null,
  };
}

// ---------------------------------------------------------------------------
// The intake, built once.

interface ShellDocuments {
  intake: LocalIntake;
  tools: ReturnType<typeof createDocumentTools>;
  api: ReturnType<typeof createIntakeApi>;
}

/** Test seams: the extraction adapter, page recognition and the clock. */
export type DocumentSeams = Pick<
  Parameters<typeof createLocalIntake>[0],
  'adapter' | 'recognizePages' | 'now' | 'onRun'
>;

let seams: DocumentSeams = {};
let built: ShellDocuments | undefined;
let started: Promise<void> | undefined;

/** Tests only: replace what reads a PDF. Call before the first use. */
export function setDocumentSeams(next: DocumentSeams): void {
  if (built) throw new Error('document intake is already built');
  seams = next;
}

function documents(): ShellDocuments {
  if (built) return built;
  const intake = createLocalIntake({
    database: () => getShellDb(),
    // Inside ingestion's own transactions only the handed executor may be
    // read, so the check there is the owner role on that handle. Minting a
    // session (no handle) asks the shell's own owner check, the one every
    // other route follows.
    isOwner: async (tenantId, userId, tx) =>
      tx
        ? isApprovalOwner(tx, { id: userId, tenantId })
        : isOwner({ id: userId, tenantId }),
    assetsDirectory: async () => join(await dataRoot(), 'assets'),
    names: {
      evidenceUrl: (itemId, evidenceId) =>
        `${DOCUMENTS_API_BASE}/items/${encodeURIComponent(itemId)}/evidence/${encodeURIComponent(evidenceId)}`,
    },
    ...seams,
  });
  built = {
    intake,
    tools: createDocumentTools({
      shared: sharedDocuments,
      owner: intake.owner,
      session: intake.session,
    }),
    api: createIntakeApi({
      base: DOCUMENTS_API_BASE,
      owner: intake.owner,
      session: (event, changing) =>
        documentSession(event as DocumentEvent, changing),
    }),
  };
  return built;
}

// ---------------------------------------------------------------------------
// Lifecycle: registered before any job runner of this process starts, started
// with the desktop's other background work, stopped by the drain.

/**
 * Register the one job handler. smrt-jobs closes registration once a runner
 * starts, so `hooks.server.ts` calls this before workbook import's runner.
 */
export async function registerDocumentJobs(): Promise<void> {
  if (!(await documentsAvailable())) return;
  documents().intake.registerHandler();
}

/** Start the documents queue (a runner of its own, so reading a long PDF holds nothing up). */
export async function startDocuments(): Promise<void> {
  if (!(await documentsAvailable())) return;
  started ??= (async () => documents().intake.start(await getShellDb()))();
  const starting = started;
  starting.catch(() => {
    if (started === starting) started = undefined;
  });
  return starting;
}

/** Stop the queue and wait for the document being read. */
export async function stopDocuments(): Promise<void> {
  await started?.catch(() => {});
  started = undefined;
  await built?.intake.stop();
}

/** Unregister the handler, once every runner of this process has stopped. */
export function releaseDocuments(): void {
  built?.intake.release();
}

/** Tests only: forget the built intake (after `stopDocuments`). */
export function resetDocuments(): void {
  built?.intake.release();
  built = undefined;
  started = undefined;
  seams = {};
}

// ---------------------------------------------------------------------------
// The owner's browser session.

export interface DocumentEvent {
  request: Request;
  url: URL;
  locals: Parameters<typeof principalFromLocals>[0] & {
    principalKind?: string | null;
  };
  platform?: unknown;
}

/**
 * The owner's own browser session, or a thrown `IntakeError`. Stricter than
 * `ownerOf`: a bearer credential is refused outright, the session must be a
 * person's (an assistant or an MCP client acts under the owner's own id, so
 * the id alone proves nothing), and a paired phone is refused. A changing
 * request must carry this server's Origin; a missing one is refused.
 */
export async function documentSession(
  event: DocumentEvent,
  changing: boolean,
): Promise<OwnerSession> {
  if (!(await documentsAvailable()))
    throw new IntakeError('not_found', 'Documents are not available here.');
  if (event.request.headers.has('authorization'))
    throw new IntakeError('forbidden', 'Only the owner can do this.');
  const principal = principalFromLocals(event.locals);
  if (!principal) throw new IntakeError('unauthenticated', 'Sign in first.');
  if (
    event.locals.principalKind !== 'human' ||
    (await isPhoneRequest(event as never)) ||
    (changing && event.request.headers.get('origin') !== event.url.origin)
  )
    throw new IntakeError('forbidden', 'Only the owner can do this.');
  // Checks the owner again; refuses anyone else.
  return documents().intake.session({
    tenantId: principal.tenantId,
    userId: principal.id,
  });
}

/** The owner's JSON routes (list, upload, one item, close as handled, the original). */
export function handleDocumentsApi(event: DocumentEvent): Promise<Response> {
  return documents().api.handle(event);
}

/** Whether online AI may read this document: the owner's choice alone. */
export async function documentShared(
  event: DocumentEvent,
  itemId: string,
): Promise<boolean> {
  const session = await documentSession(event, false);
  return documents().tools.shared(session, itemId);
}

export async function shareDocument(
  event: DocumentEvent,
  itemId: string,
  on: boolean,
): Promise<void> {
  const session = await documentSession(event, true);
  await documents().tools.share(session, itemId, on);
}

/**
 * Documents waiting on the owner: ids and states only, never a name or any
 * text, because this feeds the count in the menu and the attention summary.
 */
export async function pendingDocuments(
  owner: IntakePrincipal,
): Promise<Array<{ id: string; state: 'unresolved' | 'failed' }>> {
  if (!(await documentsAvailable())) return [];
  const { intake } = documents();
  return intake.owner.pending(await intake.session(owner));
}

// ---------------------------------------------------------------------------
// The owner's AI: read only, and only what the owner allowed.

/** The document tools; none unless documents are available. */
export async function documentTools(): Promise<typeof DOCUMENT_TOOLS | []> {
  return (await documentsAvailable()) ? DOCUMENT_TOOLS : [];
}

export const isDocumentTool = (name: string): boolean =>
  DOCUMENT_TOOLS.some((tool) => tool.name === name);

/**
 * Run one document tool for the owner. Every call counts as leaving this
 * computer: a document the owner did not allow is neither listed nor read.
 */
export async function runDocumentTool(
  name: string,
  owner: IntakePrincipal,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!(await documentsAvailable()) || !isDocumentTool(name))
    throw new IntakeError('not_found', 'No such tool.');
  return documents().tools.run(name, owner, args, true);
}

export { IntakeError };
