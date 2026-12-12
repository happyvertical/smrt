/**
 * Browser client for the kit's `/api/support/*` routes. It never imports the
 * contract's runtime (that pulls Node-only signing code into the bundle), only
 * its types, and it never sends or holds the product secret: identity is the
 * product's own session cookie, or a guest token the kit minted.
 */
import type {
  SupportCategory,
  SupportReplyResponse,
  SupportSubmissionView,
  SupportSubmitResponse,
  SupportTranscribeResponse,
  SupportUserSubmissionsResponse,
} from '@happyvertical/smrt-support-contract';

/** Mirrors `SUPPORT_CATEGORIES`; a test pins the two lists together. */
export const SUPPORT_CATEGORY_VALUES = [
  'bug',
  'feature_request',
  'question',
  'account',
  'other',
] as const satisfies readonly SupportCategory[];

/** Plain labels for each contract category. */
export const SUPPORT_CATEGORY_LABELS: Record<SupportCategory, string> = {
  bug: 'Bug',
  feature_request: 'Suggestion',
  question: 'Question',
  account: 'Account',
  other: 'Other',
};

export const DEFAULT_SUPPORT_API_PATH = '/api/support';
const GUEST_HEADER = 'x-support-guest-token';

export interface SupportMedia {
  mimeType: string;
  /** Base64 of the bytes, with or without a `data:` prefix. */
  base64: string;
}

export interface SubmitSupportInput {
  submissionId?: string;
  category: SupportCategory;
  description: string;
  subject?: string;
  clientInfo?: { version?: string; platform?: string; build?: string };
  diagnostics?: Record<string, unknown>;
  screenshot?: SupportMedia;
  voiceNote?: SupportMedia;
}

export interface TokenStore {
  get(): string | null;
  set(token: string | null): void;
}

export interface SupportApiOptions {
  /** Where the kit mounted its routes. Default `/api/support`. */
  basePath?: string;
  /** Default: global `fetch`. */
  fetch?: typeof fetch;
  /**
   * Where a guest token is kept. Default: `localStorage` when usable, else
   * memory. Pass your own to share or clear it.
   */
  tokenStore?: TokenStore;
  /**
   * When the person is not signed in (401), start a guest session and retry
   * once. Default true. Set false for products that require sign-in.
   */
  allowGuest?: boolean;
}

/** An error from the support routes. `message` is safe to show. */
export class SupportClientError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'SupportClientError';
    this.status = status;
    this.code = code;
  }
}

export interface SupportApi {
  /** Opt in only when `submit` persists its `voiceNote` attachment. */
  supportsVoiceReports?: boolean;
  status(): Promise<{ enabled: boolean }>;
  submit(
    input: SubmitSupportInput,
  ): Promise<SupportSubmitResponse & { transcript?: string }>;
  /** Draft transcription when the relay exposes `/transcribe`. */
  transcribe?(voiceNote: SupportMedia): Promise<SupportTranscribeResponse>;
  list(): Promise<SupportUserSubmissionsResponse>;
  get(submissionId: string): Promise<SupportSubmissionView>;
  reply(
    submissionId: string,
    body: string,
    messageId?: string,
  ): Promise<SupportReplyResponse>;
  /** Optional so existing text-only client implementations keep working. */
  replyWithVoice?(
    submissionId: string,
    body: string,
    voiceNote: SupportMedia,
    messageId?: string,
  ): Promise<SupportReplyResponse & { transcript?: string }>;
}

export function createMemoryTokenStore(): TokenStore {
  let token: string | null = null;
  return {
    get: () => token,
    set: (value) => {
      token = value;
    },
  };
}

function createDefaultTokenStore(basePath: string): TokenStore {
  const key = `support-guest-token:${basePath}`;
  const memory = createMemoryTokenStore();
  return {
    get() {
      const cached = memory.get();
      if (cached) return cached;
      try {
        return globalThis.localStorage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(value) {
      memory.set(value);
      try {
        if (value) globalThis.localStorage?.setItem(key, value);
        else globalThis.localStorage?.removeItem(key);
      } catch {
        // Storage may be blocked; the in-memory copy still works.
      }
    },
  };
}

export function newSupportId(prefix: string): string {
  const uuid =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${uuid}`;
}

type WriteId = 'submissionId' | 'messageId';

interface PendingWrite {
  key: string;
  id: string;
  inFlight?: Promise<unknown>;
}

export function createSupportApi(options: SupportApiOptions = {}): SupportApi {
  const base = (options.basePath ?? DEFAULT_SUPPORT_API_PATH).replace(
    /\/+$/,
    '',
  );
  const doFetch = (input: string, init?: RequestInit) =>
    (options.fetch ?? globalThis.fetch)(input, init);
  const store = options.tokenStore ?? createDefaultTokenStore(base);
  const allowGuest = options.allowGuest ?? true;
  const pendingWrites: Partial<Record<WriteId, PendingWrite>> = {};
  let guestRenewal: Promise<void> | undefined;

  async function send(
    method: string,
    path: string,
    body?: unknown,
    token = store.get(),
  ): Promise<Response> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers[GUEST_HEADER] = token;
    return doFetch(`${base}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function toError(res: Response): Promise<SupportClientError> {
    let code = 'request_failed';
    let message = 'Support request failed';
    try {
      const parsed = (await res.json()) as { error?: unknown; code?: unknown };
      if (typeof parsed.code === 'string') code = parsed.code;
      if (typeof parsed.error === 'string') message = parsed.error;
    } catch {
      // Non-JSON error body: keep the generic message.
    }
    return new SupportClientError(res.status, code, message);
  }

  async function startGuest(rejectedToken: string | null): Promise<void> {
    const res = await send('POST', '/guest-session', {}, rejectedToken);
    if (!res.ok) throw await toError(res);
    const session = (await res.json()) as { guestToken?: unknown };
    if (typeof session.guestToken !== 'string') {
      throw new SupportClientError(
        502,
        'bad_guest_session',
        'Could not start a support session',
      );
    }
    if (store.get() === rejectedToken) store.set(session.guestToken);
  }

  async function renewGuest(rejectedToken: string | null): Promise<void> {
    const current = store.get();
    if (current && current !== rejectedToken) return;
    guestRenewal ??= startGuest(rejectedToken).finally(() => {
      guestRenewal = undefined;
    });
    await guestRenewal;
  }

  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const token = store.get();
    let res = await send(method, path, body, token);
    if (res.status === 401 && allowGuest) {
      await renewGuest(token);
      res = await send(method, path, body);
    }
    if (!res.ok) throw await toError(res);
    return (await res.json()) as T;
  }

  function write<T>(
    path: string,
    body: object,
    field: WriteId,
    id?: string,
  ): Promise<T> {
    if (id !== undefined) return call('POST', path, { ...body, [field]: id });

    const key = JSON.stringify([path, body]);
    const previous = pendingWrites[field];
    const pending: PendingWrite =
      previous?.key === key
        ? previous
        : { key, id: newSupportId(field === 'submissionId' ? 'sub' : 'msg') };
    if (pending.inFlight) return pending.inFlight as Promise<T>;
    pendingWrites[field] = pending;

    function clear() {
      if (pendingWrites[field] === pending) delete pendingWrites[field];
    }
    const result = call<T>('POST', path, { ...body, [field]: pending.id }).then(
      (value) => {
        clear();
        return value;
      },
      (error: unknown) => {
        // Keep the ID when a committed response may have been lost.
        if (error instanceof SupportClientError && error.status < 500) clear();
        pending.inFlight = undefined;
        throw error;
      },
    );
    pending.inFlight = result;
    return result;
  }

  return {
    supportsVoiceReports: true,
    async status() {
      const res = await send('GET', '/status');
      if (!res.ok) throw await toError(res);
      return (await res.json()) as { enabled: boolean };
    },
    submit(input) {
      return write('/requests', input, 'submissionId', input.submissionId);
    },
    transcribe(voiceNote) {
      return call('POST', '/transcribe', voiceNote);
    },
    list() {
      return call('GET', '/requests');
    },
    get(submissionId) {
      return call('GET', `/requests/${encodeURIComponent(submissionId)}`);
    },
    reply(submissionId, body, messageId) {
      return write(
        `/requests/${encodeURIComponent(submissionId)}/messages`,
        { body },
        'messageId',
        messageId,
      );
    },
    replyWithVoice(submissionId, body, voiceNote, messageId) {
      return write(
        `/requests/${encodeURIComponent(submissionId)}/messages`,
        { body, voiceNote },
        'messageId',
        messageId,
      );
    },
  };
}
