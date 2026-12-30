/**
 * Media upload queue for large files (#6664, slice U6 of #6569).
 *
 * Web apps import one interface. A Capacitor Android shell supplies the native
 * `SmrtUpload` plugin, which sends the file from its path on the device with
 * no WebView alive: in the background, with the screen off, and again after a
 * dropped connection or a killed process. A browser gets a fallback that sends
 * while the page is open.
 *
 * Invariants:
 * - File bytes never cross the Capacitor bridge; the queue takes a
 *   {@link DeviceFileRef}.
 * - The server is the record of which parts arrived. A resume asks it and
 *   never re-sends a part it holds.
 * - The bearer is sent to the API origin only, never to a part URL.
 *
 * ## The contract a server implements
 *
 * Every API call carries `Authorization: Bearer <token>` and JSON.
 *
 * | Call | Request | Response |
 * | --- | --- | --- |
 * | `POST createUrl` | `{ captureId, sha256, sizeBytes, contentType, fileName, capturedAt?, ...createFields }` | `{ upload: { uploadId, partSize, status } }` |
 * | `GET statusUrl` | | `{ upload: { status, message? }, receivedParts: number[] }` |
 * | `POST signPartsUrl` | `{ parts: [{ partNumber, sha256 }] }` | `{ expiresInSeconds?, parts: [{ partNumber, url, headers? }] }` |
 * | `PUT part url` | the part's bytes, with `headers`, no bearer | 2xx |
 * | `POST commitUrl` | `{}` | `{ upload: { status } }` |
 * | `POST abortUrl` | `{}` | any 2xx |
 *
 * `create` is idempotent on `captureId` while the upload is live: the same
 * capture and file returns the same upload. Once an upload has a
 * `statuses.failed` status, `create` for the same capture starts a new attempt
 * and `statusUrl` reports an uploading status again; `retry()` relies on this,
 * and against a server that keeps the failure it fails again. `sha256` values are lower-case hex. Part numbers start at 1 and
 * every part but the last is `partSize` bytes. After `commit` the queue polls
 * `statusUrl` until the status is one of `statuses.complete` or
 * `statuses.failed`.
 */

import type { DeviceBridge, DeviceFileRef } from './device.js';
import {
  assertValidStorageKey,
  DEFAULT_SESSION_TOKEN_KEY,
  type SecureTokenStore,
} from './storage.js';

/** Server status words, grouped by what they mean to the queue. */
export interface UploadStatusWords {
  /** Parts may still be sent. */
  readonly uploading: readonly string[];
  /** Committed; the server is still checking the file. */
  readonly verifying: readonly string[];
  /** The server has the whole file. */
  readonly complete: readonly string[];
  /** The upload ended without the file; retrying starts again. */
  readonly failed: readonly string[];
}

export const DEFAULT_UPLOAD_STATUS_WORDS: UploadStatusWords = {
  uploading: ['uploading'],
  verifying: ['verifying'],
  complete: ['complete'],
  failed: ['failed', 'aborted'],
};

/** Where and how to call the consumer's upload API. */
export interface UploadProtocol {
  /** `POST`: create, or find again, the upload for a capture. */
  readonly createUrl: string;
  /** `GET`: status and received parts. Must contain `{uploadId}`. */
  readonly statusUrl: string;
  /** `POST`: presigned part URLs. Must contain `{uploadId}`. */
  readonly signPartsUrl: string;
  /** `POST`: join the parts. Must contain `{uploadId}`. */
  readonly commitUrl: string;
  /** `POST`: give the upload up. Must contain `{uploadId}` when set. */
  readonly abortUrl?: string;
  /** Secure-storage key holding the bearer (default: the session token key). */
  readonly tokenKey?: string;
  /** Extra fields merged into the create request. */
  readonly createFields?: Readonly<Record<string, string | number | boolean>>;
  /** Status words, where the server's differ from the defaults. */
  readonly statuses?: Partial<UploadStatusWords>;
}

export type QueuedUploadState =
  | 'queued'
  | 'sending'
  | 'verifying'
  /** Stopped for now (no connection, server trouble); it will be tried again. */
  | 'waiting'
  /** The server refused the bearer; call `resume()` after signing in. */
  | 'needs-sign-in'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface QueuedUpload {
  /** The capture ID: stable for this file, and the idempotency key. */
  readonly id: string;
  readonly fileId: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly state: QueuedUploadState;
  readonly bytesSent: number;
  readonly partCount: number;
  readonly partsDone: number;
  /** The server's upload ID, once created. */
  readonly uploadId?: string;
  /** The server's last status word. */
  readonly serverStatus?: string;
  /** Why it is waiting or failed, in plain words. */
  readonly message?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface EnqueueUploadOptions {
  /** Capture ID (default: a new random ID). 1..64 of `[A-Za-z0-9._-]`. */
  captureId?: string;
  /** ISO-8601 time the file was captured (default: the file's `createdAt`). */
  capturedAt?: string;
}

/** Structural contract implemented by the native Capacitor `SmrtUpload` plugin. */
export interface SmrtUploadPlugin {
  enqueue(options: {
    fileId: string;
    /** Display name; the native side cannot tell it from `fileId`. */
    fileName: string;
    /** MIME type sent as `contentType` in the create call. */
    contentType: string;
    captureId: string;
    capturedAt?: string;
    sha256?: string;
    protocol: UploadProtocol;
  }): Promise<{ upload: QueuedUpload }>;
  list(): Promise<{ uploads: QueuedUpload[] }>;
  resume(): Promise<void>;
  retry(options: { id: string }): Promise<void>;
  cancel(options: { id: string }): Promise<void>;
  remove(options: { id: string }): Promise<void>;
  addListener?(
    event: 'uploadChanged',
    listener: (event: { upload: QueuedUpload }) => void,
  ):
    | Promise<{ remove: () => Promise<void> | void }>
    | { remove: () => Promise<void> | void };
}

/** Upload queue imported by web apps. */
export interface UploadQueue {
  readonly backend: 'native' | 'browser';
  /** Add a durable file to the queue and start sending. Call while the app is visible. */
  enqueue(
    file: DeviceFileRef,
    protocol: UploadProtocol,
    options?: EnqueueUploadOptions,
  ): Promise<QueuedUpload>;
  list(): Promise<QueuedUpload[]>;
  /**
   * Start unfinished uploads again. Call when the app opens and after sign-in:
   * Android does not reliably restart them after a reboot.
   */
  resume(): Promise<void>;
  /** Try a failed or waiting upload again now. Parts the server still holds are kept. */
  retry(id: string): Promise<void>;
  /** Stop an upload and ask the server to drop it. */
  cancel(id: string): Promise<void>;
  /** Forget a finished, failed or cancelled upload. */
  remove(id: string): Promise<void>;
  /** Hear about changes while the page is alive. Returns an unsubscribe function. */
  subscribe(listener: (upload: QueuedUpload) => void): () => void;
}

const CAPTURE_ID = /^[A-Za-z0-9._-]{1,64}$/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;
const UPLOAD_ID_TOKEN = '{uploadId}';
/** Stands in for the upload ID while a template is checked. */
const UPLOAD_ID_PROBE = 'smrt-upload-id-probe';

/** Largest file the browser fallback hashes itself when the ref has no digest. */
export const BROWSER_HASH_LIMIT_BYTES = 512 * 1024 * 1024;
const SIGN_BATCH = 4;
const SIGN_MARGIN_SECONDS = 30;
const DEFAULT_URL_LIFETIME_SECONDS = 300;

/** A failure that trying again cannot fix. */
export class UploadRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadRejectedError';
  }
}

/** The server refused the bearer. */
export class UploadSignedOutError extends Error {
  constructor() {
    super('Sign in to continue uploading.');
    this.name = 'UploadSignedOutError';
  }
}

export function assertValidCaptureId(id: string): string {
  if (typeof id !== 'string' || !CAPTURE_ID.test(id)) {
    throw new TypeError(
      `Invalid capture ID ${JSON.stringify(id)}; expected 1..64 characters matching [A-Za-z0-9._-].`,
    );
  }
  return id;
}

function parseApiUrl(raw: string, label: string, allowInsecure: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TypeError(`${label} is not an absolute URL.`);
  }
  if (
    url.protocol !== 'https:' &&
    !(allowInsecure && url.protocol === 'http:')
  ) {
    throw new TypeError(`${label} must use https.`);
  }
  if (url.username || url.password) {
    throw new TypeError(`${label} must not carry credentials.`);
  }
  return url;
}

/**
 * Validate a protocol and fill in its defaults. Every API URL must share the
 * origin of `createUrl`, so the bearer has exactly one destination.
 */
export function normalizeUploadProtocol(
  protocol: UploadProtocol,
  options: { allowInsecure?: boolean } = {},
): Required<Omit<UploadProtocol, 'abortUrl' | 'statuses'>> & {
  abortUrl?: string;
  statuses: UploadStatusWords;
} {
  const allowInsecure = options.allowInsecure === true;
  const origin = parseApiUrl(
    protocol.createUrl,
    'createUrl',
    allowInsecure,
  ).origin;
  const templated: Array<[string, string | undefined]> = [
    ['statusUrl', protocol.statusUrl],
    ['signPartsUrl', protocol.signPartsUrl],
    ['commitUrl', protocol.commitUrl],
    ['abortUrl', protocol.abortUrl],
  ];
  for (const [label, value] of templated) {
    if (value === undefined && label === 'abortUrl') continue;
    if (typeof value !== 'string' || !value.includes(UPLOAD_ID_TOKEN)) {
      throw new TypeError(`${label} must contain ${UPLOAD_ID_TOKEN}.`);
    }
    const url = parseApiUrl(
      value.replaceAll(UPLOAD_ID_TOKEN, UPLOAD_ID_PROBE),
      label,
      allowInsecure,
    );
    // A second, different stand-in: an upload ID in the host gives two
    // different origins, whatever createUrl's host is.
    const other = parseApiUrl(
      value.replaceAll(UPLOAD_ID_TOKEN, `${UPLOAD_ID_PROBE}-2`),
      label,
      allowInsecure,
    );
    if (url.origin !== origin || other.origin !== origin) {
      throw new TypeError(`${label} must share the origin of createUrl.`);
    }
    // The upload ID belongs in the path or query: in the host it would pick
    // where the bearer goes, and in the fragment it would never be sent.
    if (!`${url.pathname}${url.search}`.includes(UPLOAD_ID_PROBE)) {
      throw new TypeError(
        `${label} must carry ${UPLOAD_ID_TOKEN} in its path or query.`,
      );
    }
  }
  const createFields = { ...(protocol.createFields ?? {}) };
  for (const [key, value] of Object.entries(createFields)) {
    if (!['string', 'number', 'boolean'].includes(typeof value)) {
      throw new TypeError(
        `createFields.${key} must be a string, number or boolean.`,
      );
    }
  }
  const words = (key: keyof UploadStatusWords): readonly string[] => {
    const given = protocol.statuses?.[key];
    if (given === undefined) return DEFAULT_UPLOAD_STATUS_WORDS[key];
    if (
      !Array.isArray(given) ||
      given.some((word) => typeof word !== 'string' || !word)
    ) {
      throw new TypeError(`statuses.${key} must be a list of words.`);
    }
    return [...given];
  };
  return {
    createUrl: protocol.createUrl,
    statusUrl: protocol.statusUrl,
    signPartsUrl: protocol.signPartsUrl,
    commitUrl: protocol.commitUrl,
    ...(protocol.abortUrl ? { abortUrl: protocol.abortUrl } : {}),
    tokenKey: assertValidStorageKey(
      protocol.tokenKey ?? DEFAULT_SESSION_TOKEN_KEY,
    ),
    createFields,
    statuses: {
      uploading: words('uploading'),
      verifying: words('verifying'),
      complete: words('complete'),
      failed: words('failed'),
    },
  };
}

/** Number of parts for a file. */
export function uploadPartCount(sizeBytes: number, partSize: number): number {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    throw new TypeError('sizeBytes must be a positive integer.');
  }
  if (!Number.isSafeInteger(partSize) || partSize <= 0) {
    throw new TypeError('partSize must be a positive integer.');
  }
  return Math.ceil(sizeBytes / partSize);
}

/** Byte range of a part (1-based), end exclusive. */
export function uploadPartRange(
  sizeBytes: number,
  partSize: number,
  partNumber: number,
): { start: number; end: number } {
  const count = uploadPartCount(sizeBytes, partSize);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count) {
    throw new RangeError(`Part ${partNumber} is outside 1..${count}.`);
  }
  const start = (partNumber - 1) * partSize;
  return { start, end: Math.min(sizeBytes, start + partSize) };
}

function fillUploadId(template: string, uploadId: string): string {
  return template.replaceAll(UPLOAD_ID_TOKEN, encodeURIComponent(uploadId));
}

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomId(): string {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  if (cryptoApi?.getRandomValues) {
    return hex(cryptoApi.getRandomValues(new Uint8Array(16)).buffer);
  }
  return `capture-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Wrap the native `SmrtUpload` plugin. */
export function createCapacitorUploadQueue(
  plugin: SmrtUploadPlugin,
): UploadQueue {
  const listeners = new Set<(upload: QueuedUpload) => void>();
  let native: Promise<{ remove: () => Promise<void> | void }> | null = null;
  const attach = (): void => {
    if (native || !plugin.addListener) return;
    native = Promise.resolve(
      plugin.addListener('uploadChanged', ({ upload }) => {
        for (const listener of listeners) listener(upload);
      }),
    );
  };
  return {
    backend: 'native',
    async enqueue(file, protocol, options = {}) {
      const normalized = normalizeUploadProtocol(protocol, {
        allowInsecure: true,
      });
      const captureId = assertValidCaptureId(options.captureId ?? randomId());
      const { upload } = await plugin.enqueue({
        fileId: file.id,
        fileName: file.name,
        contentType: file.mimeType,
        captureId,
        capturedAt: options.capturedAt ?? file.createdAt,
        ...(file.sha256 ? { sha256: file.sha256.toLowerCase() } : {}),
        protocol: normalized,
      });
      return upload;
    },
    async list() {
      return (await plugin.list()).uploads;
    },
    resume: () => plugin.resume(),
    retry: (id) => plugin.retry({ id: assertValidCaptureId(id) }),
    cancel: (id) => plugin.cancel({ id: assertValidCaptureId(id) }),
    remove: (id) => plugin.remove({ id: assertValidCaptureId(id) }),
    subscribe(listener) {
      listeners.add(listener);
      attach();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && native) {
          const handle = native;
          native = null;
          void handle.then((h) => h.remove());
        }
      };
    },
  };
}

/** Where the browser fallback keeps its queue between page loads. */
export interface UploadRecordStore {
  load(): Promise<BrowserUploadRecord[]>;
  save(records: BrowserUploadRecord[]): Promise<void>;
}

/** A queued upload plus what the browser fallback needs to continue it. */
export interface BrowserUploadRecord extends QueuedUpload {
  readonly file: DeviceFileRef;
  readonly protocol: ReturnType<typeof normalizeUploadProtocol>;
  readonly capturedAt?: string;
  readonly sha256?: string;
  readonly partSize?: number;
}

export function createMemoryUploadRecordStore(): UploadRecordStore {
  let records: BrowserUploadRecord[] = [];
  return {
    load: async () => records.map((record) => ({ ...record })),
    save: async (next) => {
      records = next.map((record) => ({ ...record }));
    },
  };
}

/** Keep the queue in Web Storage; falls back to memory when storage throws. */
export function createWebStorageUploadRecordStore(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  key = 'smrt.uploadQueue.v1',
): UploadRecordStore {
  const memory = createMemoryUploadRecordStore();
  let broken = false;
  return {
    async load() {
      if (broken) return memory.load();
      try {
        const raw = storage.getItem(key);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? (parsed as BrowserUploadRecord[]) : [];
      } catch {
        broken = true;
        return memory.load();
      }
    },
    async save(records) {
      await memory.save(records);
      if (broken) return;
      try {
        storage.setItem(key, JSON.stringify(records));
      } catch {
        broken = true;
      }
    },
  };
}

export interface BrowserUploadQueueOptions {
  /** Reads the durable file back as a `Blob`. */
  device: Pick<DeviceBridge, 'readFile'>;
  /** Supplies the bearer. */
  tokens: Pick<SecureTokenStore, 'get'>;
  fetch?: typeof fetch;
  store?: UploadRecordStore;
  /** Allow `http:` API and part URLs (local development only). */
  allowInsecure?: boolean;
  /** Milliseconds between status checks after commit (default 3000). */
  verifyPollMs?: number;
  /** Status checks after commit before leaving the upload `verifying` (default 200). */
  verifyPollLimit?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

interface StatusAnswer {
  status: string;
  message?: string;
  receivedParts: number[];
}

/**
 * Browser fallback: sends while the page is open, one upload at a time.
 * The bucket must allow the page's origin (CORS) for `PUT`.
 */
export function createBrowserUploadQueue(
  options: BrowserUploadQueueOptions,
): UploadQueue {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const store = options.store ?? createMemoryUploadRecordStore();
  const now = options.now ?? (() => new Date());
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const allowInsecure = options.allowInsecure === true;
  const listeners = new Set<(upload: QueuedUpload) => void>();
  /** The upload being sent now; `stop` asks it to give up at its next step. */
  let current: { id: string; stop: boolean; abort: AbortController } | null =
    null;
  let loading: Promise<BrowserUploadRecord[]> | null = null;
  let draining: Promise<void> | null = null;

  // One load, shared: two first calls must not each get their own list.
  const all = (): Promise<BrowserUploadRecord[]> => {
    loading ??= store.load().catch((error: unknown) => {
      // Not kept: the next call tries the store again.
      loading = null;
      throw error;
    });
    return loading;
  };
  const stopCurrent = (id: string): void => {
    if (current?.id === id) {
      current.stop = true;
      // Cut the part in flight so the next upload is not kept waiting.
      current.abort.abort();
    }
  };
  const notify = (record: BrowserUploadRecord): void => {
    const view = publicView(record);
    for (const listener of listeners) {
      try {
        listener(view);
      } catch {
        // A listener's mistake must not stop or fail an upload.
      }
    }
  };
  const publicView = (record: BrowserUploadRecord): QueuedUpload => {
    const {
      file: _file,
      protocol: _protocol,
      capturedAt: _capturedAt,
      sha256: _sha,
      partSize: _size,
      ...view
    } = record;
    return view;
  };
  const patch = async (
    id: string,
    change: Partial<BrowserUploadRecord>,
  ): Promise<BrowserUploadRecord | null> => {
    const list = await all();
    const index = list.findIndex((record) => record.id === id);
    if (index < 0) return null;
    const applied = { ...change };
    if (list[index].state === 'cancelled') {
      // Cancelled is final: a request still in flight must not undo it.
      delete applied.state;
      delete applied.message;
    }
    const next = {
      ...list[index],
      ...applied,
      updatedAt: now().toISOString(),
    } as BrowserUploadRecord;
    list[index] = next;
    await store.save(list);
    notify(next);
    return next;
  };

  /**
   * `fetch` rejects with a `TypeError` when there is no connection. That is
   * not a refusal, so it is rethrown as a plain error and tried again later.
   */
  const request = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await doFetch(url, init);
    } catch (error) {
      throw new Error(
        `Could not reach the server: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  const api = async (
    record: BrowserUploadRecord,
    method: 'GET' | 'POST',
    url: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> => {
    const token = await options.tokens.get(record.protocol.tokenKey);
    if (!token) throw new UploadSignedOutError();
    const response = await request(url, {
      method,
      redirect: 'error',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status === 401) throw new UploadSignedOutError();
    if (
      response.status >= 500 ||
      response.status === 408 ||
      response.status === 429
    ) {
      throw new Error(`The server answered ${response.status}.`);
    }
    const text = await response.text();
    let parsed: unknown = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = {};
    }
    const answer = (
      parsed && typeof parsed === 'object' ? parsed : {}
    ) as Record<string, unknown>;
    if (!response.ok) {
      const message =
        typeof answer.message === 'string'
          ? answer.message
          : `HTTP ${response.status}`;
      throw new UploadRejectedError(message);
    }
    return answer;
  };

  const readStatus = (answer: Record<string, unknown>): StatusAnswer => {
    const upload = (
      answer.upload && typeof answer.upload === 'object'
        ? answer.upload
        : answer
    ) as Record<string, unknown>;
    const received = Array.isArray(answer.receivedParts)
      ? answer.receivedParts
      : [];
    return {
      status: String(upload.status ?? ''),
      ...(typeof upload.message === 'string'
        ? { message: upload.message }
        : {}),
      receivedParts: received.filter((n): n is number => Number.isInteger(n)),
    };
  };

  const abort = async (
    record: BrowserUploadRecord,
    uploadId: string,
  ): Promise<void> => {
    if (!record.protocol.abortUrl) return;
    // Best effort; a server expires abandoned uploads anyway.
    await api(
      record,
      'POST',
      fillUploadId(record.protocol.abortUrl, uploadId),
      {},
    ).catch(() => undefined);
  };

  const send = async (
    start: BrowserUploadRecord,
    run: { stop: boolean; abort: AbortController },
  ): Promise<void> => {
    let record = start;
    const words = record.protocol.statuses;
    const blob = await options.device.readFile(record.file);
    if (blob.size !== record.sizeBytes) {
      throw new UploadRejectedError('The file changed after it was queued.');
    }
    let sha256 = record.sha256;
    if (!sha256) {
      if (blob.size > BROWSER_HASH_LIMIT_BYTES) {
        throw new UploadRejectedError(
          'This file is too large to send from a browser.',
        );
      }
      sha256 = hex(
        await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
      );
      record = (await patch(record.id, { sha256 })) ?? record;
    }
    const created = await api(record, 'POST', record.protocol.createUrl, {
      ...record.protocol.createFields,
      captureId: record.id,
      sha256,
      sizeBytes: record.sizeBytes,
      contentType: record.file.mimeType,
      fileName: record.fileName,
      ...(record.capturedAt ? { capturedAt: record.capturedAt } : {}),
    });
    const upload = (
      created.upload && typeof created.upload === 'object'
        ? created.upload
        : created
    ) as Record<string, unknown>;
    const uploadId = String(upload.uploadId ?? '');
    const partSize = Number(upload.partSize);
    if (!uploadId)
      throw new UploadRejectedError('The server did not name the upload.');
    if (run.stop) {
      // Cancelled while the create call was in flight: cancel() could not
      // name the upload then, so drop it here.
      await abort(record, uploadId);
      return;
    }
    const partCount = uploadPartCount(record.sizeBytes, partSize);
    record =
      (await patch(record.id, {
        uploadId,
        partSize,
        partCount,
        state: 'sending',
        message: undefined,
      })) ?? record;

    const statusUrl = fillUploadId(record.protocol.statusUrl, uploadId);
    let status = readStatus(await api(record, 'GET', statusUrl));
    if (run.stop) return;
    const settle = async (answer: StatusAnswer): Promise<boolean> => {
      if (words.complete.includes(answer.status)) {
        await patch(record.id, {
          state: 'done',
          serverStatus: answer.status,
          bytesSent: record.sizeBytes,
          partsDone: partCount,
          message: undefined,
        });
        return true;
      }
      if (words.failed.includes(answer.status)) {
        throw new UploadRejectedError(
          answer.message ?? 'The server could not accept the file.',
        );
      }
      return false;
    };
    if (await settle(status)) return;

    if (!words.verifying.includes(status.status)) {
      const held = new Set(
        status.receivedParts.filter((n) => n >= 1 && n <= partCount),
      );
      const missing = Array.from({ length: partCount }, (_, i) => i + 1).filter(
        (n) => !held.has(n),
      );
      let done = held.size;
      await patch(record.id, {
        partsDone: done,
        bytesSent: Math.min(record.sizeBytes, done * partSize),
      });
      for (let at = 0; at < missing.length; at += SIGN_BATCH) {
        const batch = missing.slice(at, at + SIGN_BATCH);
        const slices = await Promise.all(
          batch.map(async (partNumber) => {
            const { start: from, end } = uploadPartRange(
              record.sizeBytes,
              partSize,
              partNumber,
            );
            const slice = blob.slice(from, end);
            return {
              partNumber,
              slice,
              sha256: hex(
                await crypto.subtle.digest(
                  'SHA-256',
                  await slice.arrayBuffer(),
                ),
              ),
            };
          }),
        );
        let signedAt = 0;
        let lifetime = DEFAULT_URL_LIFETIME_SECONDS;
        let signed = new Map<
          number,
          { url: string; headers: Record<string, string> }
        >();
        for (const part of slices) {
          if (run.stop) return;
          const age = (now().getTime() - signedAt) / 1000;
          if (
            !signed.has(part.partNumber) ||
            age > lifetime - SIGN_MARGIN_SECONDS
          ) {
            const remaining = slices.filter(
              (s) => s.partNumber >= part.partNumber,
            );
            const answer = await api(
              record,
              'POST',
              fillUploadId(record.protocol.signPartsUrl, uploadId),
              {
                parts: remaining.map((s) => ({
                  partNumber: s.partNumber,
                  sha256: s.sha256,
                })),
              },
            );
            signedAt = now().getTime();
            lifetime =
              Number(answer.expiresInSeconds) > 0
                ? Number(answer.expiresInSeconds)
                : lifetime;
            signed = new Map();
            for (const entry of Array.isArray(answer.parts)
              ? answer.parts
              : []) {
              const item = entry as {
                partNumber?: unknown;
                url?: unknown;
                headers?: unknown;
              };
              if (
                !Number.isInteger(item.partNumber) ||
                typeof item.url !== 'string'
              )
                continue;
              parsePartUrl(item.url, allowInsecure);
              signed.set(item.partNumber as number, {
                url: item.url,
                headers: (item.headers && typeof item.headers === 'object'
                  ? item.headers
                  : {}) as Record<string, string>,
              });
            }
          }
          // A cancel that arrived while the parts were being signed.
          if (run.stop) return;
          const target = signed.get(part.partNumber);
          if (!target)
            throw new Error(`The server did not sign part ${part.partNumber}.`);
          const headers = Object.fromEntries(
            Object.entries(target.headers).filter(
              ([name, value]) =>
                typeof value === 'string' &&
                !FORBIDDEN_PART_HEADERS.has(name.trim().toLowerCase()),
            ),
          );
          const response = await request(target.url, {
            method: 'PUT',
            headers,
            body: part.slice,
            redirect: 'error',
            signal: run.abort.signal,
          });
          if (!response.ok)
            throw new Error(
              `Storage answered ${response.status} for part ${part.partNumber}.`,
            );
          done += 1;
          await patch(record.id, {
            partsDone: done,
            bytesSent: Math.min(record.sizeBytes, done * partSize),
          });
        }
      }
      if (run.stop) return;
      status = readStatus(
        await api(
          record,
          'POST',
          fillUploadId(record.protocol.commitUrl, uploadId),
          {},
        ),
      );
      if (run.stop) return;
      if (await settle(status)) return;
    }
    await patch(record.id, { state: 'verifying', serverStatus: status.status });
    const limit = options.verifyPollLimit ?? 200;
    for (let i = 0; i < limit; i += 1) {
      await sleep(options.verifyPollMs ?? 3000);
      if (run.stop) return;
      status = readStatus(await api(record, 'GET', statusUrl));
      if (run.stop) return;
      if (await settle(status)) return;
    }
    // Still verifying after the poll limit: left for the next resume().
  };

  const sendNext = async (): Promise<boolean> => {
    const next = (await all()).find(
      (record) => record.state === 'queued' || record.state === 'sending',
    );
    if (!next) return false;
    const run = { id: next.id, stop: false, abort: new AbortController() };
    current = run;
    try {
      await send(next, run);
    } catch (error) {
      // Cancelled or removed while it was being sent: cancel() already
      // recorded that, whatever the last request answered.
      if (run.stop) return true;
      if (error instanceof UploadSignedOutError) {
        await patch(next.id, {
          state: 'needs-sign-in',
          message: error.message,
        });
        // The same bearer would fail the rest too.
        return false;
      }
      const permanent =
        error instanceof UploadRejectedError || error instanceof TypeError;
      await patch(next.id, {
        state: permanent ? 'failed' : 'waiting',
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      current = null;
    }
    return true;
  };
  const drain = async (): Promise<void> => {
    try {
      while (await sendNext());
    } catch {
      // The record store failed; the next kick starts again.
    } finally {
      // Cleared in the same step that found nothing left to send, so a kick
      // arriving just as the drain ends is never lost.
      draining = null;
    }
  };
  const kick = (): void => {
    draining ??= drain();
  };

  return {
    backend: 'browser',
    async enqueue(file, protocol, enqueueOptions = {}) {
      const normalized = normalizeUploadProtocol(protocol, { allowInsecure });
      const id = assertValidCaptureId(enqueueOptions.captureId ?? randomId());
      const list = await all();
      const existing = list.find((record) => record.id === id);
      if (existing) return publicView(existing);
      if (file.sha256 && !SHA256_HEX.test(file.sha256.toLowerCase())) {
        throw new TypeError('The file reference carries an invalid SHA-256.');
      }
      const stamp = now().toISOString();
      const record: BrowserUploadRecord = {
        id,
        fileId: file.id,
        fileName: file.name,
        sizeBytes: file.size,
        state: 'queued',
        bytesSent: 0,
        partCount: 0,
        partsDone: 0,
        createdAt: stamp,
        updatedAt: stamp,
        file,
        protocol: normalized,
        capturedAt: enqueueOptions.capturedAt ?? file.createdAt,
        ...(file.sha256 ? { sha256: file.sha256.toLowerCase() } : {}),
      };
      list.push(record);
      await store.save(list);
      kick();
      return publicView(record);
    },
    async list() {
      return (await all()).map(publicView);
    },
    async resume() {
      for (const record of await all()) {
        // The one being sent now is already on its way.
        if (record.id === current?.id) continue;
        if (
          ['waiting', 'needs-sign-in', 'verifying', 'sending'].includes(
            record.state,
          )
        ) {
          await patch(record.id, { state: 'queued' });
        }
      }
      kick();
    },
    async retry(id) {
      const record = (await all()).find((entry) => entry.id === id);
      if (!record || record.state === 'done' || record.state === 'cancelled')
        return;
      if (id === current?.id) return;
      await patch(id, { state: 'queued', message: undefined });
      kick();
    },
    async cancel(id) {
      const record = (await all()).find((entry) => entry.id === id);
      if (!record || record.state === 'done') return;
      stopCurrent(id);
      const latest = (await patch(id, { state: 'cancelled' })) ?? record;
      if (latest.uploadId) await abort(latest, latest.uploadId);
    },
    async remove(id) {
      const list = await all();
      const record = list.find((entry) => entry.id === id);
      if (!record || !['done', 'failed', 'cancelled'].includes(record.state))
        return;
      stopCurrent(id);
      list.splice(list.indexOf(record), 1);
      await store.save(list);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Headers a server may not put on a part request: the bearer stays with the API. */
const FORBIDDEN_PART_HEADERS = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'host',
  'content-length',
  'transfer-encoding',
]);

function parsePartUrl(raw: string, allowInsecure: boolean): URL {
  return parseApiUrl(raw, 'A part URL', allowInsecure);
}

function findNativePlugin(): SmrtUploadPlugin | null {
  const cap = (
    globalThis as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: Record<string, unknown>;
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  const candidate = cap.Plugins?.SmrtUpload as SmrtUploadPlugin | undefined;
  return candidate && typeof candidate.enqueue === 'function'
    ? candidate
    : null;
}

/** Use the native `SmrtUpload` plugin when present, else the browser fallback. */
export function createUploadQueue(
  options: BrowserUploadQueueOptions & { plugin?: SmrtUploadPlugin },
): UploadQueue {
  const plugin = options.plugin ?? findNativePlugin();
  return plugin
    ? createCapacitorUploadQueue(plugin)
    : createBrowserUploadQueue(options);
}
