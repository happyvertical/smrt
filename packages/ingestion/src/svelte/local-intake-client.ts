// The browser half of local document intake (`../local-intake`): the
// `IntakeReviewHost` for the review components, over the owner's same-origin
// JSON routes (`local-intake/intake-api.ts`, mounted where the host says).
//
// Only what the routes offer is implemented: list, load, upload, and "handled,
// no action". Everything else the contract requires (preview, decide, apply,
// candidates, assign, split) rejects here without a request, and the optional
// calls (start action, instruct, retry, feedback, assignees, plan edits) are
// left out so the components draw no control for them. Nothing here holds a
// document's content; a decision is bound to the ETag of the item the owner
// last saw.

import type {
  InboxEntry,
  InboxState,
  IntakeReviewHost,
  ItemReviewView,
} from '../review-dto.js';

/** The same 50 MiB the server accepts (`MAX_INTAKE_UPLOAD_BYTES`; a test pins them equal). */
export const INTAKE_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Why a document needs the owner, as the host classifies it (never text). */
export type IntakeReason =
  | 'no_text'
  | 'some_pages_no_text'
  | 'cut_short'
  | 'failed';

/** Reasons an upload was refused, worded by the caller (so they pass through the catalogs). */
export interface IntakeRefusalTexts {
  tooLarge: string;
  unsupported: string;
  invalid: string;
}

/** A failed request: the stable code the host answered with, never a message. */
export class IntakeRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`Intake request failed (${status} ${code})`);
    this.name = 'IntakeRequestError';
  }
}

/** Carries a reason the owner may read; the inbox shows it (a duck-typed `IntakeUploadRefusedError`). */
class UploadRefused extends Error {
  readonly code = 'INTAKE_UPLOAD_REFUSED';
  constructor(readonly userMessage: string) {
    super(userMessage);
    this.name = 'IntakeUploadRefusedError';
  }
}

export interface IntakeClientOptions {
  fetch?: typeof fetch;
  refusals: IntakeRefusalTexts;
  /** Told why each failed row failed, after every list read. */
  onreasons?: (reasons: Record<string, IntakeReason>) => void;
  /** Told about one loaded item: its reason, if it needs the owner. */
  onitem?: (itemId: string, reason: IntakeReason | undefined) => void;
  /** Where the host mounted the routes; `/api/intake` when left out. */
  base?: string;
}

/**
 * Every string the two pages show, by name. A host words them in its own
 * catalog (`text(key, vars)`), so the pages carry no wording of their own.
 */
export const LOCAL_INTAKE_TEXT_KEYS = [
  'title',
  'intro',
  'privacy',
  'not_shared',
  'shared',
  'share',
  'stop_sharing',
  'share_failed',
  'limits',
  'refuse_too_large',
  'refuse_unsupported',
  'refuse_invalid',
  'processing',
  'reason_no_text',
  'reason_cut_short',
  'reason_some_pages',
  'reason_failed',
  'back',
  'document',
  'pick_help',
  'add',
  'drop_help',
  'adding',
  'add_failed',
  'search',
  'search_none',
  'search_partial',
  'list',
  'loading',
  'load_failed',
  'retry',
  'empty',
  'empty_help',
  'more',
  'open',
  'unnamed',
  'state_unresolved',
  'state_failed',
  'state_closed',
  'close',
  'close_note',
  'original',
  'text',
] as const;
export type LocalIntakeTextKey = (typeof LOCAL_INTAKE_TEXT_KEYS)[number];
export type LocalIntakeText = (
  key: LocalIntakeTextKey,
  vars?: Record<string, string | number>,
) => string;

const unavailable = (what: string) => () =>
  Promise.reject(new Error(`${what} is not offered`));

export function createIntakeClient(
  options: IntakeClientOptions,
): IntakeReviewHost {
  const send = options.fetch ?? ((...args) => fetch(...args));
  const BASE = `${options.base ?? '/api/intake'}/items`;
  /** The ETag each item was last shown with; a decision sends it back. */
  const etags = new Map<string, string>();

  async function request(path: string, init: RequestInit = {}) {
    const response = await send(path, {
      credentials: 'same-origin',
      ...init,
    });
    if (!response.ok) {
      let code = 'unavailable';
      try {
        const body = (await response.json()) as { code?: unknown };
        if (typeof body.code === 'string') code = body.code;
      } catch {
        // A body that is not ours is shown by its status alone.
      }
      throw new IntakeRequestError(response.status, code);
    }
    return response;
  }

  return {
    uploadAccept: 'application/pdf,.pdf',

    async list(input) {
      const query = new URLSearchParams();
      if (input.state) query.set('state', input.state satisfies InboxState);
      if (input.cursor) query.set('cursor', input.cursor);
      if (input.limit) query.set('limit', String(input.limit));
      const suffix = query.size ? `?${query}` : '';
      const page = (await (await request(`${BASE}${suffix}`)).json()) as {
        items: InboxEntry[];
        nextCursor?: string;
        etags?: Record<string, string>;
        reasons?: Record<string, IntakeReason>;
      };
      for (const [id, etag] of Object.entries(page.etags ?? {}))
        etags.set(id, etag);
      options.onreasons?.(page.reasons ?? {});
      return {
        items: page.items,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      };
    },

    async load(itemId, cursor) {
      const query = cursor ? `?${new URLSearchParams({ cursor })}` : '';
      const loaded = (await (
        await request(`${BASE}/${encodeURIComponent(itemId)}${query}`)
      ).json()) as {
        view: ItemReviewView;
        etag: string;
        reason?: IntakeReason;
      };
      etags.set(itemId, loaded.etag);
      options.onitem?.(itemId, loaded.reason);
      return loaded.view;
    },

    async upload(files, requestId) {
      if (files.length !== 1) throw new UploadRefused(options.refusals.invalid);
      const [file] = files;
      if (file.size > INTAKE_MAX_UPLOAD_BYTES)
        throw new UploadRefused(options.refusals.tooLarge);
      if (!/\.pdf$/i.test(file.name))
        throw new UploadRefused(options.refusals.unsupported);
      const body = new FormData();
      body.set('file', file);
      try {
        const response = await request(BASE, {
          method: 'POST',
          headers: { 'idempotency-key': requestId },
          body,
        });
        const kept = (await response.json()) as { id: string };
        return { itemId: kept.id };
      } catch (error) {
        if (error instanceof IntakeRequestError) {
          if (error.code === 'too_large')
            throw new UploadRefused(options.refusals.tooLarge);
          if (error.code === 'unsupported')
            throw new UploadRefused(options.refusals.unsupported);
          if (error.code === 'invalid')
            throw new UploadRefused(options.refusals.invalid);
        }
        throw error;
      }
    },

    async resolve(input) {
      const etag = etags.get(input.itemId);
      // A decision is only ever for an item the owner was just shown.
      if (!etag) throw new IntakeRequestError(412, 'stale');
      await request(`${BASE}/${encodeURIComponent(input.itemId)}/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'if-match': etag },
        body: JSON.stringify({
          requestId: input.requestId,
          ...(input.reason ? { reason: input.reason } : {}),
        }),
      });
      // Whatever it was, the item has moved on; the next read sets a new one.
      etags.delete(input.itemId);
    },

    preview: unavailable('Preview'),
    decide: unavailable('Decide'),
    apply: unavailable('Apply'),
    candidates: unavailable('Candidates'),
    assign: unavailable('Assign'),
    split: unavailable('Split'),
  };
}
