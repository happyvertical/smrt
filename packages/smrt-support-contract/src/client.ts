import { signSupportRequest } from './signing.js';
import {
  isSupportAttachmentId,
  isSupportExternalUserId,
  SUPPORT_API_BASE_PATH,
  SUPPORT_CONTENT_SHA256_HEADER,
  type SupportAdminCaseResponse,
  type SupportAdminListQuery,
  type SupportAdminListResponse,
  type SupportClaimRequest,
  type SupportClaimResponse,
  type SupportReplyRequest,
  type SupportReplyResponse,
  type SupportSubmissionView,
  type SupportSubmitRequest,
  type SupportSubmitResponse,
  type SupportTranscribeResponse,
  type SupportUploadResponse,
  type SupportUserSubmissionsQuery,
  type SupportUserSubmissionsResponse,
} from './types.js';

export class SupportApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(`Work support API responded ${status}: ${code}`);
    this.name = 'SupportApiError';
  }
}

/** Rejects ids the server would reject, before they reach a signed URL (`.`/`..` would be normalised away). */
function assertExternalUserId(value: string): void {
  if (!isSupportExternalUserId(value))
    throw new SupportApiError(400, 'externalUserId is invalid');
}

export interface SupportClientOptions {
  /** Origin of the Work deployment, e.g. `https://work.happyvertical.com`. */
  baseUrl: string;
  productKey: string;
  secret: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export interface SupportClient {
  submit(request: SupportSubmitRequest): Promise<SupportSubmitResponse>;
  /** Submitter read-back: the client-visible timeline for one submission. */
  getSubmission(
    submissionId: string,
    options?: { externalUserId?: string },
  ): Promise<SupportSubmissionView>;
  /** Post the user's follow-up to their own submission. Idempotent on `messageId`. */
  replyToSubmission(
    submissionId: string,
    request: SupportReplyRequest,
  ): Promise<SupportReplyResponse>;
  /** The user's own submissions, newest activity first. Scoped to this product. */
  listUserSubmissions(
    externalUserId: string,
    query?: SupportUserSubmissionsQuery,
  ): Promise<SupportUserSubmissionsResponse>;
  /** Move an anonymous user's submissions to an account. Idempotent. */
  claimUserSubmissions(
    request: SupportClaimRequest,
  ): Promise<SupportClaimResponse>;
  /**
   * Uploads one binary attachment (png, jpeg, webp, webm/wav/ogg/mp4 audio) and
   * returns its id for `attachmentIds`. The HMAC covers the bytes. `contentType`
   * must match what Work sniffs from them (parameters such as `;codecs=opus`
   * are ignored); `sha256` is an optional lowercase-hex integrity check.
   */
  uploadAttachment(
    bytes: Uint8Array,
    options: { contentType: string; sha256?: string },
  ): Promise<SupportUploadResponse>;
  /**
   * Transcribes one short voice clip (at most `SUPPORT_LIMITS.transcribeMaxSeconds`
   * seconds and `transcribeMaxBytes` bytes; same media types and `contentType` rule
   * as `uploadAttachment`). Nothing is stored. Counts against this product's daily
   * transcription budget: a spent budget answers 429.
   */
  transcribe(
    bytes: Uint8Array,
    options: { contentType: string },
  ): Promise<SupportTranscribeResponse>;
  /**
   * Product-admin tier: the bytes of one attachment on one of this product's
   * cases. Work checks the product and the case binding; the product's own
   * backend must gate which admins may call it.
   */
  downloadAttachment(
    caseNumber: string,
    attachmentId: string,
  ): Promise<{ bytes: Uint8Array; contentType: string }>;
  /** Product-admin tier. The product's own backend must gate who may call it. */
  listCases(query?: SupportAdminListQuery): Promise<SupportAdminListResponse>;
  getCase(caseNumber: string): Promise<SupportAdminCaseResponse>;
}

export function createSupportClient(
  options: SupportClientOptions,
): SupportClient {
  const doFetch = options.fetch ?? fetch;
  const origin = options.baseUrl.replace(/\/+$/, '');

  async function send(
    method: 'GET' | 'POST',
    pathWithQuery: string,
    body?: string | Uint8Array,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const headers: Record<string, string> = signSupportRequest(
      options.productKey,
      {
        secret: options.secret,
        method,
        pathWithQuery,
        body,
        timestamp: options.now ? Math.floor(options.now() / 1000) : undefined,
      },
    );
    if (typeof body === 'string') headers['content-type'] = 'application/json';
    const response = await doFetch(`${origin}${pathWithQuery}`, {
      method,
      headers: { ...headers, ...extraHeaders },
      body: body as RequestInit['body'],
    });
    if (!response.ok) {
      let parsed: unknown = null;
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
      const code =
        parsed && typeof parsed === 'object' && 'error' in parsed
          ? String((parsed as { error: unknown }).error)
          : 'request failed';
      throw new SupportApiError(response.status, code);
    }
    return response;
  }

  async function call<T>(
    method: 'GET' | 'POST',
    pathWithQuery: string,
    body?: string,
  ): Promise<T> {
    const response = await send(method, pathWithQuery, body);
    try {
      return (await response.json()) as T;
    } catch {
      return null as T;
    }
  }

  return {
    submit: (request) =>
      call('POST', SUPPORT_API_BASE_PATH, JSON.stringify(request)),
    getSubmission: (submissionId, options = {}) => {
      const qs = options.externalUserId
        ? `?${new URLSearchParams({ externalUserId: options.externalUserId })}`
        : '';
      return call(
        'GET',
        `${SUPPORT_API_BASE_PATH}/submissions/${encodeURIComponent(submissionId)}${qs}`,
      );
    },
    replyToSubmission: (submissionId, request) =>
      call(
        'POST',
        `${SUPPORT_API_BASE_PATH}/submissions/${encodeURIComponent(submissionId)}/messages`,
        JSON.stringify(request),
      ),
    listUserSubmissions: async (externalUserId, query = {}) => {
      assertExternalUserId(externalUserId);
      const params = new URLSearchParams();
      if (query.limit !== undefined) params.set('limit', String(query.limit));
      if (query.cursor) params.set('cursor', query.cursor);
      if (query.since) params.set('since', query.since);
      const qs = params.toString();
      return call(
        'GET',
        `${SUPPORT_API_BASE_PATH}/users/${encodeURIComponent(externalUserId)}/submissions${qs ? `?${qs}` : ''}`,
      );
    },
    claimUserSubmissions: async (request) => {
      assertExternalUserId(request.fromExternalUserId);
      return call(
        'POST',
        `${SUPPORT_API_BASE_PATH}/users/claim`,
        JSON.stringify(request),
      );
    },
    uploadAttachment: async (bytes, uploadOptions) => {
      const response = await send(
        'POST',
        `${SUPPORT_API_BASE_PATH}/attachments`,
        bytes,
        {
          'content-type': uploadOptions.contentType,
          ...(uploadOptions.sha256
            ? { [SUPPORT_CONTENT_SHA256_HEADER]: uploadOptions.sha256 }
            : {}),
        },
      );
      return (await response.json()) as SupportUploadResponse;
    },
    transcribe: async (bytes, transcribeOptions) => {
      const response = await send(
        'POST',
        `${SUPPORT_API_BASE_PATH}/transcribe`,
        bytes,
        {
          'content-type': transcribeOptions.contentType,
        },
      );
      return (await response.json()) as SupportTranscribeResponse;
    },
    downloadAttachment: async (caseNumber, attachmentId) => {
      if (!isSupportAttachmentId(attachmentId)) {
        throw new SupportApiError(400, 'attachmentId is invalid');
      }
      const response = await send(
        'GET',
        `${SUPPORT_API_BASE_PATH}/admin/${encodeURIComponent(caseNumber)}/attachments/${attachmentId}`,
      );
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        contentType:
          response.headers.get('content-type') ?? 'application/octet-stream',
      };
    },
    listCases: (query = {}) => {
      const params = new URLSearchParams();
      if (query.limit !== undefined) params.set('limit', String(query.limit));
      if (query.cursor) params.set('cursor', query.cursor);
      if (query.since) params.set('since', query.since);
      const qs = params.toString();
      return call('GET', `${SUPPORT_API_BASE_PATH}/admin${qs ? `?${qs}` : ''}`);
    },
    getCase: (caseNumber) =>
      call(
        'GET',
        `${SUPPORT_API_BASE_PATH}/admin/${encodeURIComponent(caseNumber)}`,
      ),
  };
}
