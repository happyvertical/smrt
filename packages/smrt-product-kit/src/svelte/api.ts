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
const browserTokenStores = new Map<string, TokenStore>();
const guestRenewals = new WeakMap<TokenStore, Promise<void>>();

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
  /**
   * Expose voice-note reporting, replies, and draft transcription. Default true.
   * Set false when talking to `createSupportSurface`, which is text/screenshot only.
   */
  voiceNotes?: boolean;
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
  /** Share an opaque token across wrappers only while the route and caller stay the same. */
  retryScope?: object;
  status(): Promise<{ enabled: boolean }>;
  submit(
    input: SubmitSupportInput,
  ): Promise<SupportSubmitResponse & { transcript?: string }>;
  /** Draft transcription when the relay exposes `/transcribe`. */
  transcribe?(voiceNote: SupportMedia): Promise<SupportTranscribeResponse>;
  list(query?: {
    limit?: number;
    cursor?: string;
    since?: string;
  }): Promise<SupportUserSubmissionsResponse>;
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
  if (typeof window === 'undefined') return createMemoryTokenStore();

  const existing = browserTokenStores.get(basePath);
  if (existing) return existing;

  const key = `support-guest-token:${basePath}`;
  const memory = createMemoryTokenStore();
  let storageWritable = true;
  const store: TokenStore = {
    get() {
      try {
        if (storageWritable && globalThis.localStorage) {
          const token = globalThis.localStorage.getItem(key);
          memory.set(token);
          return token;
        }
      } catch {
        // Storage can be blocked by the browser.
      }
      return memory.get();
    },
    set(value) {
      memory.set(value);
      try {
        const storage = globalThis.localStorage;
        if (storage) {
          if (value) storage.setItem(key, value);
          else storage.removeItem(key);
          storageWritable = true;
        }
      } catch {
        storageWritable = false;
      }
    },
  };
  browserTokenStores.set(basePath, store);
  return store;
}

export function newSupportId(prefix: string): string {
  const uuid =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${uuid}`;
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
  const voiceNotes = options.voiceNotes ?? true;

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
    let renewal = guestRenewals.get(store);
    if (!renewal) {
      renewal = startGuest(rejectedToken).finally(() => {
        guestRenewals.delete(store);
      });
      guestRenewals.set(store, renewal);
    }
    await renewal;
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

  return {
    ...(voiceNotes ? { supportsVoiceReports: true } : {}),
    async status() {
      const res = await send('GET', '/status');
      if (!res.ok) throw await toError(res);
      return (await res.json()) as { enabled: boolean };
    },
    submit(input) {
      return call('POST', '/requests', {
        ...input,
        submissionId: input.submissionId ?? newSupportId('sub'),
      });
    },
    ...(voiceNotes
      ? {
          transcribe(voiceNote) {
            return call('POST', '/transcribe', voiceNote);
          },
        }
      : {}),
    list(query = {}) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query))
        if (value !== undefined) params.set(key, String(value));
      const search = params.toString();
      return call('GET', search ? `/requests?${search}` : '/requests');
    },
    get(submissionId) {
      return call('GET', `/requests/${encodeURIComponent(submissionId)}`);
    },
    reply(submissionId, body, messageId) {
      return call(
        'POST',
        `/requests/${encodeURIComponent(submissionId)}/messages`,
        { body, messageId: messageId ?? newSupportId('msg') },
      );
    },
    ...(voiceNotes
      ? {
          replyWithVoice(submissionId, body, voiceNote, messageId) {
            return call(
              'POST',
              `/requests/${encodeURIComponent(submissionId)}/messages`,
              { body, voiceNote, messageId: messageId ?? newSupportId('msg') },
            );
          },
        }
      : {}),
  };
}
