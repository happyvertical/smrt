// Local document intake for a host with one owner per tenant: the owner
// uploads a PDF, the host keeps the original in the profile and extracts its
// embedded text on this machine.
//
// A host (the App Shell, the cookbook host) hands in its database, its owner
// check and its assets directory; this file is its whole use of the ingestion
// service. Local-first
// rules this module enforces and `intake.test.ts` pins:
//
// - Only the tenant's human owner reaches a document, through a session the
//   host verified (`intake.session`). The assistant and MCP clients run under
//   the owner's own user id, so the id alone proves nothing: services are only
//   minted here, with an actor the authorizer recognises as an owner session
//   or this host's own worker, and no tool, MCP route or generic REST surface
//   takes either (see agents/ui-api-mcp-parity.md).
// - Text only. No ai, vision, ocr, speech or proposals provider is configured,
//   so document content cannot reach a model or the network. A page without
//   embedded text is read on this Mac by the desktop helper when there is one
//   (page-text-recognition.ts), and otherwise reported as unsupported.
// - The service is created without handlers: nothing can be resolved, decided
//   or applied through it in this slice.
// - Bytes live under the profile's assets directory, nowhere else.

import { createHash } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import {
  type AssetRuntime,
  createAssetRuntime,
} from '@happyvertical/smrt-assets';
import {
  jobHandlerTarget,
  listJobHandlers,
  registerJobHandler,
  TaskRunner,
  unregisterJobHandler,
} from '@happyvertical/smrt-jobs';
import { getTenantId, withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { IntakeLimits } from '../dto.js';
import type { InboxEntry, InboxState, ItemReviewView } from '../review-dto.js';
import {
  type AnalysisLease,
  createIntakeReviewHost,
  createSDKExtractionAdapter,
  type ExtractionAdapter,
  type ExtractionLimits,
  extractAnalysis,
  type IngestionOptions,
  IngestionService,
} from '../server.js';
import {
  desktopPageTextRecognizer,
  type PageTextRecognizer,
  withPageTextRecognition,
} from './page-text-recognition.js';

/**
 * Whether `userId` is the tenant's human owner. Inside an ingestion
 * transaction the check must read through the executor it is handed (`db`):
 * the root database refuses reads while a transaction callback is active.
 */
export type IntakeOwnerCheck = (
  tenantId: string,
  userId: string,
  db?: DatabaseInterface,
) => Promise<boolean>;

/** The verified principal of an owner session; the caller proves it. */
export interface IntakePrincipal {
  tenantId: string;
  userId: string;
}

export class IntakeError extends Error {
  constructor(
    readonly code:
      | 'unauthenticated'
      | 'forbidden'
      | 'invalid'
      | 'precondition_required'
      | 'stale'
      | 'too_large'
      | 'unsupported'
      | 'not_found'
      | 'unavailable',
    message: string,
  ) {
    super(message);
    this.name = 'IntakeError';
  }
}

// ---------------------------------------------------------------------------
// Limits. Every number below is a deliberate cap, not a library default.

/**
 * Largest upload. Tricia's request body limit is 64 MiB; a multipart body adds
 * a little framing, so the file itself stays well under it.
 */
export const MAX_INTAKE_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Pages read from one PDF; a longer document is reported partial, never skipped silently. */
export const MAX_INTAKE_PAGES = 1_000;

/** Wall-clock cap on one extraction child. */
export const INTAKE_EXTRACTION_TIMEOUT_MS = 10 * 60_000;

/** V8 heap cap of the extraction child. Native memory is the host's promise: see below. */
export const INTAKE_WORKER_HEAP_MB = 2048;

/** Serialized extraction result cap (text of every page plus provenance). */
export const MAX_INTAKE_OUTPUT_BYTES = 16 * 1024 * 1024;

/**
 * How long an intake receipt is kept. OWNER-DECISION PLACEHOLDER: the owner has
 * not chosen a retention period, so this is the longest ingestion allows (it
 * has no cap; the host stays under year 9999 because deadlines are stored as
 * ISO text that is compared as text). About 7,900 years: effectively "until
 * the owner removes it". The same value is the execution policy's
 * `retentionMs`, which ingestion applies as `min(expiry, receipt + retentionMs)`
 * whenever review or execution reads an item, so it must never be shorter.
 * `sweepRetention` only removes items past this deadline.
 */
export const INTAKE_RETENTION_MS = 250_000_000_000_000;

/** One confidential scope: this app has one owner per tenant. */
export const INTAKE_CONFIDENTIAL_SCOPE = 'owner-documents';

/**
 * The names a host's intake is stored and run under. They are persisted (on
 * attempts, policies and queued jobs), so a host that already has documents
 * keeps passing the names it started with.
 */
export interface IntakeNames {
  /** Bump when the extraction configuration changes: it is persisted per attempt. */
  extractionConfiguration: string;
  /** The only job handler: it drives claim, extract, complete for one dispatch. */
  jobHandler: string;
  /** The review-only handler and its operation (see `reviewOnlyHandler`). */
  reviewHandler: string;
  /** Versions of the application, tenant and source policy layers. */
  policyVersions: readonly [string, string, string];
  /** The same-origin address the viewer loads one stored original from. */
  evidenceUrl(itemId: string, evidenceId: string): string;
}

export const DEFAULT_INTAKE_NAMES: IntakeNames = {
  extractionConfiguration: 'local-intake-pdf-text-v1',
  jobHandler: '@happyvertical/smrt-ingestion:local-intake',
  reviewHandler: 'local-intake.review',
  policyVersions: [
    'local-intake-app-1',
    'local-intake-tenant-1',
    'local-intake-source-1',
  ],
  evidenceUrl: (itemId, evidenceId) =>
    `/api/intake/items/${encodeURIComponent(itemId)}/evidence/${encodeURIComponent(evidenceId)}`,
};

export const INTAKE_QUEUE = 'ingestion';

const EXTRACTION_LIMITS: ExtractionLimits = Object.freeze({
  maxBytes: MAX_INTAKE_UPLOAD_BYTES,
  maxPages: MAX_INTAKE_PAGES,
  // Ingestion decodes no raster here; the value still has to be positive.
  maxPixels: 10_000_000,
  maxOutputBytes: MAX_INTAKE_OUTPUT_BYTES,
  timeoutMs: INTAKE_EXTRACTION_TIMEOUT_MS,
  // No model is called; the value still has to be positive.
  maxTokens: 1000,
  workerHeapMb: INTAKE_WORKER_HEAP_MB,
});

const RECEIPT_LIMITS: IntakeLimits = Object.freeze({
  maxBytes: MAX_INTAKE_UPLOAD_BYTES,
  maxParts: 1,
  // A crashed or timed-out attempt is retried twice more, then shown as
  // needing attention; it never stays "running".
  maxAttempts: 3,
  // Longer than the extraction timeout, so a live attempt is never reclaimed.
  leaseMs: INTAKE_EXTRACTION_TIMEOUT_MS + 5 * 60_000,
  maxOutputBytes: MAX_INTAKE_OUTPUT_BYTES,
});

/**
 * ingestion lets a reviewer close an item ("handled, no action") only under a
 * handler the item's captured ceiling offers, and 0.79.8 has no handler-free
 * way to review. This is that handler, and it can do nothing: it has no
 * operation to run, nothing proposes it (no proposals provider is
 * configured), it cannot be previewed, validated, expanded or applied, and
 * the host's transport offers no start-action call. It exists only so
 * `resolveItem` has a reviewer to authorize. Upstream need: handler-free
 * resolve (see the host's own notes).
 */
const refuse = async (): Promise<never> => {
  throw new IntakeError('unavailable', 'This slice has no targets.');
};
export const reviewOnlyHandler = (
  names: Pick<IntakeNames, 'reviewHandler'> = DEFAULT_INTAKE_NAMES,
): NonNullable<IngestionOptions['execution']>['handlers'][number] => ({
  id: names.reviewHandler,
  version: '1',
  description: 'Review only. Closes a document as handled; changes nothing.',
  argsSchema: { type: 'object', properties: {}, additionalProperties: false },
  resultSchema: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
  resultModels: {},
  operation: {
    playbookKey: names.reviewHandler,
    definitionHash: '0'.repeat(64),
  },
  preview: refuse,
  validate: async () => ({ ok: false }),
  expand: refuse,
});

// ---------------------------------------------------------------------------
// Principals and authorization.

const OWNER_ACTOR = 'owner:';
/** The host's own job worker; it exists only inside this module. */
const WORKER_ACTOR = 'worker:intake';
const CEILING_KIND = 'intake-pdf';

type Authorize = IngestionOptions['authorize'];

/**
 * Who may do what with an intake item. An owner session acts only on its own
 * items. The worker acts (process, read, delete) only for a receipt a live
 * owner submitted, and never receives. Any other actor, including a bare user
 * id (what an assistant or MCP client runs as), is refused for every operation.
 */
export function intakeAuthorize(isOwner: IntakeOwnerCheck): Authorize {
  return async ({ scope, operation, capturedCeiling, db }) => {
    const ownerId = capturedCeiling.ownerId;
    const captured = capturedCeiling.kind === CEILING_KIND;
    if (scope.confidentialScopeId !== INTAKE_CONFIDENTIAL_SCOPE) return false;
    if (scope.actorId.startsWith(OWNER_ACTOR)) {
      const userId = scope.actorId.slice(OWNER_ACTOR.length);
      return (
        !!userId &&
        captured &&
        ownerId === userId &&
        (await isOwner(scope.tenantId, userId, db))
      );
    }
    if (scope.actorId === WORKER_ACTOR) {
      return (
        operation !== 'receive' &&
        captured &&
        typeof ownerId === 'string' &&
        (await isOwner(scope.tenantId, ownerId, db))
      );
    }
    return false;
  };
}

/**
 * Policy layers (application, tenant, source). The one review-only handler is
 * offered, so the owner can read and close an item; retention is kept.
 */
function policyLayers(
  reviewer: string,
  names: IntakeNames,
): [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>] {
  const layer = (version: string) => ({
    version,
    enabled: true,
    handlers: [names.reviewHandler],
    operations: [names.reviewHandler],
    // Only the owner session that is asking; never a worker or a bare id.
    reviewers: [reviewer],
    providers: [],
    access: [INTAKE_CONFIDENTIAL_SCOPE],
    requireReview: true,
    retentionMs: INTAKE_RETENTION_MS,
  });
  const [application, tenant, source] = names.policyVersions;
  return [layer(application), layer(tenant), layer(source)];
}

function executionOptions(
  isOwner: IntakeOwnerCheck,
  names: IntakeNames,
): NonNullable<IngestionOptions['execution']> {
  return {
    handlers: [reviewOnlyHandler(names)],
    authorize: async ({ scope, capturedCeiling, db }) => {
      const userId = scope.actorId.startsWith(OWNER_ACTOR)
        ? scope.actorId.slice(OWNER_ACTOR.length)
        : '';
      const allowed =
        !!userId &&
        capturedCeiling.principalId === userId &&
        (await isOwner(scope.tenantId, userId, db));
      return {
        allowed,
        reviewer: allowed,
        submitter: false,
        principalId: allowed ? userId : '',
        permissions: [],
        policy: policyLayers(scope.actorId, names) as never,
        mutationBoundary: 'serialized' as const,
      };
    },
    assertTarget: async () => {
      throw new IntakeError('unavailable', 'This slice has no targets.');
    },
  };
}

// ---------------------------------------------------------------------------
// What the owner's inbox pages read.

/** Why an item needs the owner's eyes, in words the page can translate. */
export type IntakeReason =
  | 'no_text'
  | 'some_pages_no_text'
  | 'cut_short'
  | 'failed';

export interface IntakeListView {
  items: InboxEntry[];
  nextCursor?: string;
  /** `ETag` of each listed item: what a decision on it must send back. */
  etags: Record<string, string>;
  /** Why each failed row failed (never text). */
  reasons: Record<string, IntakeReason>;
}

export interface IntakeLoadView {
  view: ItemReviewView;
  etag: string;
  reason?: IntakeReason;
}

const INBOX_STATE_NAMES: readonly string[] = [
  'processing',
  'unresolved',
  'waiting',
  'failed',
  'deferred',
  'partially_completed',
  'completed',
  'resolved',
];
/** The owner's own words on closing a document, in characters. */
export const MAX_RESOLVE_REASON = 500;
const DEFAULT_LIST_LIMIT = 20;
/** At most this many 100-row pages are read for the attention count. */
const MAX_PENDING_PAGES = 10;
const MAX_LIST_LIMIT = 50;

/**
 * What the owner saw of an item: its extraction revision, processing state and
 * whether it is closed. A decision is refused when any of them has moved.
 */
export function itemEtag(item: {
  id: string;
  analysisRevision: number;
  processingState: string;
  disposition?: { at: string };
}): string {
  return `"${createHash('sha256')
    .update(
      `${item.id}\n${item.analysisRevision}\n${item.processingState}\n${item.disposition?.at ?? ''}`,
    )
    .digest('hex')
    .slice(0, 32)}"`;
}

// ---------------------------------------------------------------------------
// Upload checks.

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/** A name for display only; never used to build a path. */
export function displayFilename(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  const base = name.split(/[\\/]/).pop() ?? '';
  const clean = Array.from(base)
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code > 0x1f && code !== 0x7f;
    })
    .join('')
    .trim()
    .slice(0, 200);
  return clean || undefined;
}

/** Throws unless this is one PDF: extension, size and `%PDF-` signature. */
export function assertPdfUpload(filename: unknown, bytes: Uint8Array): void {
  if (typeof filename !== 'string' || !/\.pdf$/i.test(filename.trim()))
    throw new IntakeError('unsupported', 'Choose a PDF file.');
  if (bytes.byteLength === 0)
    throw new IntakeError('invalid', 'That file is empty.');
  if (bytes.byteLength > MAX_INTAKE_UPLOAD_BYTES)
    throw new IntakeError('too_large', 'That file is too large.');
  if (!PDF_MAGIC.every((value, index) => bytes[index] === value))
    throw new IntakeError('unsupported', 'Choose a PDF file.');
}

/** Header and framing allowance on top of the file itself (Tricia's body limit is 64 MiB). */
const MULTIPART_OVERHEAD = 512 * 1024;

/**
 * Exactly one file, from a multipart form. The name is returned for display
 * and the extension check only. Throws before reading a body that declares
 * itself too large.
 */
export async function readPdfUpload(
  request: Request,
): Promise<{ filename: string; bytes: Uint8Array }> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_INTAKE_UPLOAD_BYTES + MULTIPART_OVERHEAD)
    throw new IntakeError('too_large', 'That file is too large.');
  if (
    !/^multipart\/form-data\b/i.test(request.headers.get('content-type') ?? '')
  )
    throw new IntakeError('unsupported', 'Choose a PDF file.');
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new IntakeError('invalid', 'That upload could not be read.');
  }
  const entries = [...form.entries()];
  const files = entries.filter(([, value]) => typeof value !== 'string');
  const file = files[0]?.[1];
  if (
    files.length !== 1 ||
    entries.length !== 1 ||
    files[0][0] !== 'file' ||
    typeof file === 'string' ||
    !file
  )
    throw new IntakeError('invalid', 'Choose one PDF file.');
  if (file.size > MAX_INTAKE_UPLOAD_BYTES)
    throw new IntakeError('too_large', 'That file is too large.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  assertPdfUpload(file.name, bytes);
  return { filename: file.name, bytes };
}

// ---------------------------------------------------------------------------
// The service.

export interface IntakeText {
  page: number;
  text: string;
}

/** What the owner can see of one item: state and the text found, nothing else. */
export interface IntakeItemView {
  id: string;
  /** `queued`, `running`, `completed`, `partial`, `needs_attention`, `failed`, `cancelled`, `expired`. */
  state: string;
  pages: IntakeText[];
  /** Pages with no text: none embedded, and none recognised. */
  unsupportedPages: number[];
  errors: string[];
}

/** Some of it was read, but not all: too many pages, too much text or time. */
export const cutShort = (view: IntakeItemView) =>
  view.pages.length > 0 &&
  view.errors.some(
    (category) => category === 'limit' || category === 'timeout',
  );

export interface LocalIntakeOptions {
  database: () => Promise<DatabaseInterface>;
  isOwner: IntakeOwnerCheck;
  /** The profile's assets directory; bytes are stored beneath it and nowhere else. */
  assetsDirectory: () => Promise<string>;
  /** Test seam: the clock every deadline and lease reads. */
  now?: () => Date;
  /** Test seam: replaces the extraction adapter (the default is unpdf, text only). */
  adapter?: ExtractionAdapter;
  /** Test seam: reads pages with no embedded text; null for none. */
  recognizePages?: PageTextRecognizer | null;
  /** Test seam: observes a handler run (never given content). */
  onRun?: (event: { itemId: string; outcome: string }) => void;
  /** The names this host stores and runs intake under; the defaults for a new host. */
  names?: Partial<IntakeNames>;
}

export function createLocalIntake(options: LocalIntakeOptions) {
  const names: IntakeNames = { ...DEFAULT_INTAKE_NAMES, ...options.names };
  /** Sessions this instance minted; nothing else is accepted. */
  const sessions = new WeakSet<object>();
  const now = () => options.now?.() ?? new Date();
  const authorize = intakeAuthorize(options.isOwner);
  const jobTarget = jobHandlerTarget(names.jobHandler);
  let assets:
    | { db: DatabaseInterface; runtime: Promise<AssetRuntime> }
    | undefined;
  let adapter: ExtractionAdapter | undefined;
  let extraRunner: TaskRunner | undefined;
  let timer: NodeJS.Timeout | undefined;
  let handlerRegistered = false;

  const assetRuntime = async (db: DatabaseInterface) => {
    if (assets?.db !== db)
      assets = {
        db,
        runtime: (async () => {
          const base = await options.assetsDirectory();
          const directory = join(base, 'intake');
          await mkdir(directory, { recursive: true });
          const [root, real] = await Promise.all([
            realpath(base),
            realpath(directory),
          ]);
          const inside = relative(root, real);
          if (inside.startsWith('..') || isAbsolute(inside))
            throw new IntakeError(
              'unavailable',
              'Intake storage must stay inside the profile.',
            );
          return createAssetRuntime({ db, storage: real });
        })(),
      };
    return assets.runtime;
  };

  const service = async (tenantId: string, actorId: string) => {
    const db = await options.database();
    return new IngestionService({
      db,
      assets: await assetRuntime(db),
      scope: {
        tenantId,
        actorId,
        confidentialScopeId: INTAKE_CONFIDENTIAL_SCOPE,
      },
      authorize,
      jobTarget,
      // Nothing derived is kept outside ingestion's own tables (no preview,
      // index or cache), so there is nothing to purge. Idempotent by nature.
      purgeDerived: async () => {},
      execution: executionOptions(options.isOwner, names),
      now,
    });
  };
  const ownerService = (session: OwnerSession) =>
    service(session.tenantId, `${OWNER_ACTOR}${session.userId}`);
  const workerService = (tenantId: string) => service(tenantId, WORKER_ACTOR);

  /** Whether `session` was minted here for a verified owner. */
  const require = (session: unknown): OwnerSession => {
    if (!session || typeof session !== 'object' || !sessions.has(session))
      throw new IntakeError('forbidden', 'Only the owner can do this.');
    return session as OwnerSession;
  };

  const failure = (error: unknown): IntakeError => {
    if (error instanceof IntakeError) return error;
    const message = error instanceof Error ? error.message : '';
    if (/denied|not authorized|forbidden/i.test(message))
      return new IntakeError('forbidden', 'This is not allowed.');
    return new IntakeError('unavailable', 'Document intake is unavailable.');
  };

  /** Mint a session for a principal the host verified, or refuse. */
  async function session(principal: IntakePrincipal): Promise<OwnerSession> {
    if (!principal.tenantId || !principal.userId)
      throw new IntakeError('forbidden', 'Only the owner can do this.');
    if (!(await options.isOwner(principal.tenantId, principal.userId)))
      throw new IntakeError('forbidden', 'Only the owner can do this.');
    const minted = Object.freeze({ ...principal }) as OwnerSession;
    sessions.add(minted);
    return minted;
  }

  /** Review callbacks over this service: list and load only; nothing is offered to decide on. */
  const reviewHostOf = (svc: IngestionService) =>
    createIntakeReviewHost(svc, {
      upload: async () => {
        // Uploads take the host's own PDF route, never this callback.
        throw new IntakeError('unavailable', 'Upload from the app.');
      },
      assignment: async () => ({ assigneeId: null, version: 0 }),
      assign: async () => {
        throw new IntakeError('unavailable', 'Nothing can be assigned.');
      },
      evidence: async (part) => ({
        label: displayFilename(part.filename) ?? 'Document',
      }),
    });

  /** Why a failed item failed, from its own attempt row: categories and pages only. */
  async function failureOf(
    principal: OwnerSession,
    itemId: string,
  ): Promise<IntakeReason | undefined> {
    const view = await owner.get(principal, itemId);
    if (cutShort(view)) return 'cut_short';
    if (view.unsupportedPages.length)
      return view.pages.length ? 'some_pages_no_text' : 'no_text';
    return view.state === 'failed' || view.state === 'needs_attention'
      ? 'failed'
      : undefined;
  }

  const owner = {
    /** Keep one uploaded PDF and queue its text extraction. */
    async upload(
      verified: OwnerSession,
      input: { filename: unknown; bytes: Uint8Array },
    ): Promise<{ id: string; duplicate: boolean }> {
      const principal = require(verified);
      try {
        assertPdfUpload(input.filename, input.bytes);
        const at = now();
        const expiresAt = new Date(at.getTime() + INTAKE_RETENTION_MS);
        const receipt = await (await ownerService(principal)).receive({
          sourceId: 'owner-upload',
          sourceVersion: '1',
          // Opaque and unguessable: never derived from content, name or owner.
          deliveryKey: crypto.randomUUID(),
          deliveredAt: at,
          parts: [
            {
              partId: 'document',
              mediaType: 'application/pdf',
              bytes: input.bytes,
              filename: displayFilename(input.filename),
            },
          ],
          capturedCeiling: {
            kind: CEILING_KIND,
            ownerId: principal.userId,
            // What review reads: the review-only handler, which can act on nothing.
            execution: {
              principalId: principal.userId,
              permissions: [],
              handlers: [names.reviewHandler],
              operations: [names.reviewHandler],
            },
          },
          retention: {
            version: 'owner-placeholder-1',
            expiresAt,
            replayUntil: expiresAt,
            acceptAfter: new Date(at.getTime() - 60_000),
          },
          limits: { ...RECEIPT_LIMITS },
        });
        if (receipt.kind === 'retry')
          throw new IntakeError('unavailable', 'Try that again in a moment.');
        if (receipt.kind === 'rejected')
          throw new IntakeError(
            receipt.category === 'limit' ? 'too_large' : 'invalid',
            'That file could not be kept.',
          );
        return { id: receipt.itemId, duplicate: receipt.kind === 'duplicate' };
      } catch (error) {
        throw failure(error);
      }
    },

    /** The state of one item and the text found in it. */
    async get(verified: OwnerSession, itemId: string): Promise<IntakeItemView> {
      const principal = require(verified);
      try {
        const svc = await ownerService(principal);
        const item = await svc.getItem(itemId);
        const view: IntakeItemView = {
          id: item.id,
          state: item.processingState,
          pages: [],
          unsupportedPages: [],
          errors: [],
        };
        let results: Array<{
          segments?: Array<{
            text: string;
            location: { kind: string; page?: number };
          }>;
          errors?: Array<{
            category: string;
            location?: { kind: string; page?: number };
          }>;
        }> = [];
        if (['completed', 'partial'].includes(view.state)) {
          const analysis = await svc.getCompletedAnalysis(itemId);
          results =
            (analysis.result.output as { results?: typeof results } | undefined)
              ?.results ?? [];
        } else if (['needs_attention', 'failed'].includes(view.state)) {
          // The service hands out only a completed analysis, so a failed or
          // unsupported one is read from its own attempt row. Only the error
          // categories and pages are kept, never text; `getItem` above has
          // already authorized this owner for this exact item.
          const db = await options.database();
          const { rows } = await db.query(
            'SELECT data FROM intake_analysis_attempts WHERE tenant_id = ? AND confidential_scope_id = ? AND item_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
            principal.tenantId,
            INTAKE_CONFIDENTIAL_SCOPE,
            itemId,
          );
          try {
            const data = rows[0]?.data;
            const parsed = typeof data === 'string' ? JSON.parse(data) : data;
            results = (parsed?.output?.results ?? []).map(
              (result: { errors?: unknown[] }) => ({ errors: result.errors }),
            );
            if (parsed?.error && !results.length)
              view.errors.push(String(parsed.error));
          } catch {
            // An unreadable record is shown by its state alone.
          }
        }
        for (const result of results) {
          for (const segment of result.segments ?? [])
            if (segment.location.kind === 'page' && segment.location.page)
              view.pages.push({
                page: segment.location.page,
                text: segment.text,
              });
          for (const error of result.errors ?? []) {
            if (!view.errors.includes(error.category))
              view.errors.push(error.category);
            if (
              error.category === 'unsupported_type' &&
              error.location?.kind === 'page' &&
              error.location.page
            )
              view.unsupportedPages.push(error.location.page);
          }
        }
        return view;
      } catch (error) {
        throw failure(error);
      }
    },

    /**
     * The inbox page, newest first. Labels are the owner's own file names:
     * this is the owner's page only, never an attention or tool projection.
     */
    async list(
      verified: OwnerSession,
      input: { state?: unknown; cursor?: unknown; limit?: unknown },
    ): Promise<IntakeListView> {
      const principal = require(verified);
      try {
        const state = input.state === undefined ? undefined : input.state;
        if (
          state !== undefined &&
          !INBOX_STATE_NAMES.includes(state as InboxState)
        )
          throw new IntakeError('invalid', 'Unknown state.');
        const cursor = input.cursor === undefined ? undefined : input.cursor;
        if (
          cursor !== undefined &&
          (typeof cursor !== 'string' || !cursor || cursor.length > 512)
        )
          throw new IntakeError('invalid', 'Bad page.');
        const limit =
          input.limit === undefined
            ? DEFAULT_LIST_LIMIT
            : Math.min(MAX_LIST_LIMIT, Math.max(1, Number(input.limit) | 0));
        const svc = await ownerService(principal);
        const page = await reviewHostOf(svc).list({
          ...(state ? { state: state as InboxState } : {}),
          ...(cursor ? { cursor: cursor as string } : {}),
          limit,
        });
        const etags: Record<string, string> = {};
        const reasons: Record<string, IntakeReason> = {};
        for (const entry of page.items) {
          etags[entry.item.id] = itemEtag(entry.item);
          if (entry.state === 'failed') {
            const found = await failureOf(principal, entry.item.id);
            if (found) reasons[entry.item.id] = found;
          }
        }
        return { ...page, etags, reasons };
      } catch (error) {
        throw failure(error);
      }
    },

    /** One item for the review components, with the `ETag` a decision must send back. */
    async load(
      verified: OwnerSession,
      itemId: string,
      cursor?: string,
    ): Promise<IntakeLoadView> {
      const principal = require(verified);
      try {
        const svc = await ownerService(principal);
        const view = await reviewHostOf(svc).load(itemId, cursor);
        // The review-only handler is not something to offer.
        delete view.catalog;
        // The closing actor id is internal; the owner is the only one who can close.
        if (view.disposition)
          view.disposition = { ...view.disposition, reviewer: 'Owner' };
        // Same-origin URL the viewer shows; the bytes route re-checks the owner.
        for (const evidence of view.evidence)
          evidence.viewUrl = names.evidenceUrl(itemId, evidence.evidence.id);
        const reason = [
          'needs_attention',
          'failed',
          'partial',
          'completed',
        ].includes(view.entry.item.processingState)
          ? await failureOf(principal, itemId)
          : undefined;
        return {
          view,
          etag: itemEtag(view.entry.item),
          ...(reason ? { reason } : {}),
        };
      } catch (error) {
        throw failure(error);
      }
    },

    /**
     * Item ids and inbox states of everything waiting on the owner
     * (`unresolved`, `failed`). Nothing else: no file name, no text. This is
     * what the attention source reads, so it feeds the nav count and the
     * coarse MCP summary.
     */
    async pending(
      verified: OwnerSession,
    ): Promise<Array<{ id: string; state: 'unresolved' | 'failed' }>> {
      const principal = require(verified);
      try {
        const svc = await ownerService(principal);
        const out: Array<{ id: string; state: 'unresolved' | 'failed' }> = [];
        for (const state of ['unresolved', 'failed'] as const) {
          let cursor: string | undefined;
          for (let pages = 0; ; pages++) {
            if (pages >= MAX_PENDING_PAGES)
              throw new IntakeError('unavailable', 'Too many documents.');
            const page = await svc.listItemsPage({
              state,
              cursor,
              limit: 100,
            });
            for (const row of page.items) out.push({ id: row.item.id, state });
            cursor = page.nextCursor;
            if (!cursor) break;
          }
        }
        return out;
      } catch (error) {
        throw failure(error);
      }
    },

    /**
     * Close an item as handled, with no action. Bound to the `etag` the owner
     * last saw: a changed item (re-extracted, already resolved) is refused.
     * Ingestion's resolve call carries no revision of its own, so the check
     * and the call are two steps; see the host's own notes.
     */
    async resolve(
      verified: OwnerSession,
      input: {
        itemId: string;
        etag: unknown;
        requestId: unknown;
        reason?: unknown;
      },
    ): Promise<void> {
      const principal = require(verified);
      try {
        if (typeof input.etag !== 'string' || !input.etag)
          throw new IntakeError(
            'precondition_required',
            'Reload the document first.',
          );
        if (
          typeof input.requestId !== 'string' ||
          !/^[A-Za-z0-9_.:-]{1,128}$/.test(input.requestId)
        )
          throw new IntakeError('invalid', 'Bad request id.');
        if (
          input.reason !== undefined &&
          (typeof input.reason !== 'string' ||
            input.reason.length > MAX_RESOLVE_REASON)
        )
          throw new IntakeError('invalid', 'That reason is too long.');
        const svc = await ownerService(principal);
        const item = await svc.getItem(input.itemId);
        if (itemEtag(item) !== input.etag)
          throw new IntakeError('stale', 'This document changed.');
        await svc.resolveItem({
          itemId: input.itemId,
          disposition: 'resolve_no_action',
          requestId: input.requestId,
          ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
        });
      } catch (error) {
        throw failure(error);
      }
    },

    /** The stored original of one item, for the owner's viewer. */
    async evidence(
      verified: OwnerSession,
      itemId: string,
      evidenceId: string,
    ): Promise<{ bytes: Uint8Array; mediaType: string }> {
      const principal = require(verified);
      try {
        const svc = await ownerService(principal);
        const part = (await svc.getEvidence(itemId)).find(
          (candidate) => candidate.id === evidenceId,
        );
        if (!part) throw new IntakeError('not_found', 'Not found.');
        return {
          bytes: await svc.readEvidence(itemId, evidenceId),
          mediaType: part.mediaType,
        };
      } catch (error) {
        throw failure(error);
      }
    },

    /** Remove an item and its stored original now (the owner's own delete). */
    async remove(verified: OwnerSession, itemId: string): Promise<void> {
      const principal = require(verified);
      try {
        await (await ownerService(principal)).expire(itemId);
      } catch (error) {
        throw failure(error);
      }
    },
  };

  // -------------------------------------------------------------------------
  // The worker: one dispatch is claim, extract, complete.

  const extractionAdapter = () => {
    if (adapter) return adapter;
    const text =
      options.adapter ??
      createSDKExtractionAdapter({
        // PDF text only. No ocr, vision or speech key is given, so none can run.
        pdf: {
          provider: 'unpdf',
          identity: { provider: 'unpdf', model: 'none', version: '1' },
        },
        // A PROMISE by this host, not something ingestion enforces: only the
        // V8 heap and the timeout are capped. The extraction child has no
        // OS-level memory ceiling in this app today; see the host's own notes.
        nativeMemoryIsolation: 'host-enforced',
      });
    const recognize =
      options.recognizePages === undefined
        ? desktopPageTextRecognizer()
        : options.recognizePages;
    adapter = recognize ? withPageTextRecognition(text, recognize) : text;
    return adapter;
  };

  /** Run one dispatch under the host's own worker scope. */
  async function run(
    payload: Record<string, unknown>,
  ): Promise<{ outcome: string }> {
    const tenantId = getTenantId();
    const itemId = payload.itemId;
    const revision = payload.revision;
    if (!tenantId || typeof itemId !== 'string' || typeof revision !== 'number')
      throw new Error('Malformed intake job');
    const svc = await workerService(tenantId);
    const analysis = await svc.analyze(
      itemId,
      {
        extraction: {
          configurationRevision: names.extractionConfiguration,
          limits: { ...EXTRACTION_LIMITS },
        },
      },
      `extract:${revision}`,
    );
    const lease: AnalysisLease | null = await svc.claimAnalysis(
      itemId,
      analysis.revision,
      'host-intake-worker',
    );
    if (!lease) {
      options.onRun?.({ itemId, outcome: 'skipped' });
      return { outcome: 'skipped' };
    }
    try {
      await extractAnalysis(svc, lease, extractionAdapter(), {
        limits: { ...EXTRACTION_LIMITS },
        configurationRevision: names.extractionConfiguration,
      });
    } catch (error) {
      // A crash or timeout must leave a visible failed item, never a running one.
      await svc
        .failAnalysis(
          lease,
          /time/i.test(String(error)) ? 'timeout' : 'unavailable',
        )
        .catch(() => false);
      options.onRun?.({ itemId, outcome: 'failed' });
      throw new Error('Document extraction failed');
    }
    options.onRun?.({ itemId, outcome: 'extracted' });
    return { outcome: 'extracted' };
  }

  /** Tenants that hold intake items: the only ones maintenance has work for. */
  async function tenants(): Promise<string[]> {
    const db = await options.database();
    if (!(await db.tableExists('intake_items'))) return [];
    const { rows } = await db.query(
      'SELECT DISTINCT tenant_id AS tenantId FROM intake_items',
    );
    return rows.map((row) => String((row as { tenantId: unknown }).tenantId));
  }

  /** Re-queue lost or failed dispatches, finish interrupted deletions, expire what is due. */
  async function maintain(): Promise<{ repaired: number; swept: number }> {
    let repaired = 0;
    let swept = 0;
    for (const tenantId of await tenants()) {
      await withTenant({ tenantId }, async () => {
        const svc = await workerService(tenantId);
        repaired += await svc.repairDispatches();
        await svc.repairDeletions();
        swept += await svc.sweepRetention();
      });
    }
    return { repaired, swept };
  }

  /**
   * Register the handler and start the ingestion queue. A runner of its own,
   * so a long extraction never holds up the default queue. Registration must
   * happen before any runner in this process starts.
   */
  function registerHandler(): void {
    if (handlerRegistered) return;
    // smrt-jobs keeps one process-wide registry: replace an entry a previous
    // host left. Unregistering throws while a runner runs, before any change.
    if (listJobHandlers().includes(names.jobHandler))
      unregisterJobHandler(names.jobHandler);
    registerJobHandler(names.jobHandler, (payload) => run(payload));
    handlerRegistered = true;
  }
  async function start(
    db: DatabaseInterface,
    interval = 60_000,
  ): Promise<void> {
    registerHandler();
    extraRunner = new TaskRunner({
      concurrency: 1,
      queues: [INTAKE_QUEUE],
      retention: false,
      claimFencing: true,
    });
    await extraRunner.initialize(db);
    await extraRunner.start();
    const tick = () =>
      maintain().catch(() => {
        // Maintenance is retried on the next tick; nothing here is secret.
      });
    void tick();
    timer = setInterval(tick, interval);
    timer.unref();
  }
  /** Stop the queue and timer. Call `release` once every runner has stopped. */
  async function stop(): Promise<void> {
    if (timer) clearInterval(timer);
    timer = undefined;
    await extraRunner?.stop();
    extraRunner = undefined;
  }
  /** Unregister the handler; smrt-jobs refuses while any runner still runs. */
  function release(): void {
    if (!handlerRegistered) return;
    try {
      unregisterJobHandler(names.jobHandler);
    } catch {
      // A runner is still draining; keep the flag so a later release retries.
      return;
    }
    handlerRegistered = false;
  }

  return {
    session,
    owner,
    registerHandler,
    start,
    stop,
    release,
    maintain,
    run,
  };
}

/** A principal the host verified as the tenant's human owner. */
export type OwnerSession = IntakePrincipal & { readonly __owner: never };

export type LocalIntake = ReturnType<typeof createLocalIntake>;
