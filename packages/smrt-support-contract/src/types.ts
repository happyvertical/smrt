/**
 * Wire contract for HappyVertical Work's product support API. Every shape here
 * is product-visible: Work never serialises tenant ids, profile ids, internal
 * events, AI-run internals or compensation data through these DTOs.
 */

export const SUPPORT_API_BASE_PATH = '/api/public/support-requests';

export const SUPPORT_PRODUCT_HEADER = 'x-hv-support-product';
export const SUPPORT_TIMESTAMP_HEADER = 'x-hv-support-timestamp';
export const SUPPORT_SIGNATURE_HEADER = 'x-hv-support-signature';
/**
 * Optional lowercase-hex SHA-256 of an upload's bytes. When sent, Work
 * recomputes the digest and rejects a mismatch (422); it is an integrity
 * check on top of the HMAC, which already covers the body.
 */
export const SUPPORT_CONTENT_SHA256_HEADER = 'x-hv-support-content-sha256';

export const SUPPORT_SEVERITY_HINTS = [
  'low',
  'normal',
  'high',
  'urgent',
] as const;
export type SupportSeverityHint = (typeof SUPPORT_SEVERITY_HINTS)[number];

/**
 * What the submitter says the request is about. Optional on intake (omitted
 * means `"other"`); Work stores it apart from its own AI-assigned triage
 * category and only ever returns one of these values.
 */
export const SUPPORT_CATEGORIES = [
  'bug',
  'feature_request',
  'question',
  'account',
  'other',
] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_DEFAULT_CATEGORY: SupportCategory = 'other';

/** Narrows any stored or received value to a known category, coercing everything else to `"other"`. */
export function normalizeSupportCategory(value: unknown): SupportCategory {
  return typeof value === 'string' &&
    (SUPPORT_CATEGORIES as readonly string[]).includes(value)
    ? (value as SupportCategory)
    : SUPPORT_DEFAULT_CATEGORY;
}

/** Field limits enforced by Work. Submissions over a limit are rejected, never truncated. */
export const SUPPORT_LIMITS = {
  /** Largest accepted request body, in bytes. */
  maxBodyBytes: 96 * 1024,
  submissionIdMax: 100,
  subjectMax: 160,
  descriptionMin: 10,
  descriptionMax: 8_000,
  externalUserIdMax: 200,
  emailMax: 320,
  productFieldMax: 100,
  logExcerptMax: 16_000,
  /** Largest serialized (UTF-8 JSON) `product.diagnostics`, in bytes. */
  diagnosticsMaxBytes: 16 * 1024,
  /** Deepest nesting of `product.diagnostics`; the object itself is depth 1. */
  diagnosticsMaxDepth: 6,
  pageSizeDefault: 50,
  pageSizeMax: 200,
  /** Longest `externalUser.displayName`. */
  displayNameMax: 120,
  /** Longest reply `messageId`. */
  messageIdMax: 100,
  /** Longest reply `body` (characters); replies must also fit `maxBodyBytes`. */
  replyBodyMax: 8_000,
  /** Most cases one claim call moves; call again while the response says `more`. */
  claimMaxCases: 50,
  /** Largest single attachment, in bytes. Also the upload route's request-body cap. */
  attachmentMaxBytes: 8 * 1024 * 1024,
  /** Most `attachmentIds` one submission or reply may reference. */
  attachmentIdsPerRequestMax: 5,
  /** Most attachments a case may hold across its whole lifetime. */
  attachmentsPerCaseMax: 10,
  /** Longest clip `transcribe` accepts, in seconds. */
  transcribeMaxSeconds: 60,
  /** Largest `transcribe` request body, in bytes (also its pre-auth read cap). */
  transcribeMaxBytes: 4 * 1024 * 1024,
  /** Longest stored or returned transcript, in characters; longer text is cut. */
  transcriptMaxChars: 20_000,
} as const;

/**
 * Media types Work accepts as attachments. Work sniffs the bytes, so the
 * declared `Content-Type` is only checked for consistency, never trusted.
 * `audio/mp4` and `audio/webm` are the ISO-BMFF and Matroska containers
 * browsers record voice notes in; their tracks are not inspected.
 */
export const SUPPORT_ATTACHMENT_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/webm',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
] as const;
export type SupportAttachmentMimeType =
  (typeof SUPPORT_ATTACHMENT_MIME_TYPES)[number];

export type SupportAttachmentKind = 'image' | 'audio';

export function supportAttachmentKind(
  mimeType: SupportAttachmentMimeType,
): SupportAttachmentKind {
  return mimeType.startsWith('image/') ? 'image' : 'audio';
}

const ATTACHMENT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Attachment ids are UUIDs minted by Work at upload. */
export function isSupportAttachmentId(value: unknown): value is string {
  return typeof value === 'string' && ATTACHMENT_ID_PATTERN.test(value);
}

/**
 * `externalUser.id` is the product's own account reference. 0.1.0 callers could
 * send any string up to the limit, so 0.2.0 stays permissive: any well-formed
 * Unicode string of 1..`SUPPORT_LIMITS.externalUserIdMax` UTF-16 units with no
 * control characters (`\p{Cc}`), and not `.` or `..` (URL normalisation would
 * collapse those path segments). Everything else (`|`, spaces, `/`, `#`, `%`,
 * non-ASCII) is safe because the contract client sends the id through
 * `encodeURIComponent` and the server decodes the route parameter.
 */
const CONTROL_CHARS = /\p{Cc}/u;
const LONE_SURROGATE =
  /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

export function isSupportExternalUserId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= SUPPORT_LIMITS.externalUserIdMax &&
    value !== '.' &&
    value !== '..' &&
    !CONTROL_CHARS.test(value) &&
    !LONE_SURROGATE.test(value)
  );
}

export interface SupportExternalUser {
  /**
   * The product's own account reference. Not a Work profile. Any string up to
   * `SUPPORT_LIMITS.externalUserIdMax` without control characters, other than
   * `.` or `..` (see `isSupportExternalUserId`).
   */
  id: string;
  email?: string;
  displayName?: string;
  /**
   * True for a guest/instant-play identity. Only submissions made by an
   * anonymous user can later be claimed into an account. Never returned.
   */
  isAnonymous?: boolean;
}

export interface SupportProductMetadata {
  version?: string;
  platform?: string;
  build?: string;
  /** Bounded log excerpt; stays internal to Work and is never returned to clients. */
  logExcerpt?: string;
  /**
   * Structured, machine-readable context captured when the issue occurred
   * (build, OS/GPU, route, telemetry snapshots, repro flags). JSON-serializable,
   * at most `SUPPORT_LIMITS.diagnosticsMaxBytes` serialized and
   * `diagnosticsMaxDepth` deep. Stays internal to Work and the product-admin
   * tier; never returned on submitter read-back.
   */
  diagnostics?: Record<string, unknown>;
}

export interface SupportUploadResponse {
  ok: true;
  /** Reference this from `attachmentIds` on a submission or reply. */
  attachmentId: string;
  kind: SupportAttachmentKind;
  /** The type Work sniffed from the bytes. */
  mimeType: SupportAttachmentMimeType;
  bytes: number;
  /** Lowercase-hex SHA-256 Work computed over the stored bytes. */
  sha256: string;
  /** An upload nothing has referenced by this time is deleted. */
  expiresAt: string;
}

export interface SupportTranscribeResponse {
  ok: true;
  /** What was said, as text. Untrusted: render it as text, never as markup. */
  transcript: string;
  /** Language the speech-to-text model detected, when it reports one. */
  language?: string;
  /** Clip length in milliseconds as the speech model reported it, when it did. */
  durationMs?: number;
}

/** Where an audio attachment's asynchronous transcription stands (product-admin tier). */
export type SupportTranscriptStatus =
  | 'pending'
  | 'processing'
  | 'done'
  | 'failed';

export interface SupportAttachmentTranscript {
  status: SupportTranscriptStatus;
  /** Present only when `status` is `done`. */
  text?: string;
  language?: string;
  durationMs?: number;
}

/**
 * What a participant (the submitter) may see of an attachment: no digest, type
 * or download route. A voice note's transcript is the participant's own words,
 * so it is returned once it exists.
 */
export interface SupportAttachmentSummary {
  id: string;
  kind: SupportAttachmentKind;
  bytes: number;
  /** The voice note's transcript, once transcribed. */
  transcript?: string;
}

/** Product-admin tier descriptor; bytes come from the signed admin download route. */
export interface SupportAttachmentDescriptor {
  id: string;
  kind: SupportAttachmentKind;
  mimeType: SupportAttachmentMimeType;
  bytes: number;
  sha256: string;
  createdAt: string;
  /** The timeline entry the attachment was sent with. */
  interactionId: string | null;
  /** Audio only. Absent for images and for audio that is not queued for transcription. */
  transcript?: SupportAttachmentTranscript;
}

export interface SupportSubmitRequest {
  /** Product-generated idempotency key; resubmitting the same id returns the same case. */
  submissionId: string;
  subject: string;
  description: string;
  severity?: SupportSeverityHint;
  /** Request intent; defaults to `"other"` when omitted. */
  category?: SupportCategory;
  externalUser: SupportExternalUser;
  product?: SupportProductMetadata;
  /**
   * Uploads (see `uploadAttachment`) to link to the case, at most
   * `SUPPORT_LIMITS.attachmentIdsPerRequestMax`. An id that is unknown, from
   * another product, expired or already linked elsewhere fails the whole
   * request with one uniform 400; nothing is created.
   */
  attachmentIds?: string[];
}

/**
 * Coarse, client-facing status. Work's finer lifecycle collapses to these so
 * products never depend on internal triage states.
 */
export const SUPPORT_CLIENT_STATUSES = [
  'received',
  'in_progress',
  'waiting_on_you',
  'resolved',
  'closed',
] as const;
export type SupportClientStatus = (typeof SUPPORT_CLIENT_STATUSES)[number];

export interface SupportSubmitResponse {
  ok: true;
  caseNumber: string;
  submissionId: string;
  status: SupportClientStatus;
  /** False when the submissionId was already known and the original case was returned. */
  created: boolean;
}

export interface SupportClientTimelineEntry {
  id: string;
  /** `inbound` is what the submitter wrote; `outbound` is a reply from support. */
  direction: 'inbound' | 'outbound';
  body: string;
  occurredAt: string;
  /** Participant-safe metadata of what this message carried; omitted when none. */
  attachments?: SupportAttachmentSummary[];
}

export interface SupportSubmissionView {
  ok: true;
  submissionId: string;
  caseNumber: string;
  subject: string;
  category: SupportCategory;
  status: SupportClientStatus;
  openedAt: string;
  lastActivityAt: string;
  timeline: SupportClientTimelineEntry[];
}

export interface SupportReplyRequest {
  /** Product-generated idempotency key for this message, unique within the submission. */
  messageId: string;
  /** Must be the user who owns the submission. */
  externalUser: { id: string };
  body: string;
  /** Uploads to link to this message; same rules as `SupportSubmitRequest.attachmentIds`. */
  attachmentIds?: string[];
}

export interface SupportReplyResponse {
  ok: true;
  submissionId: string;
  messageId: string;
  /** The timeline entry id of the recorded message. */
  interactionId: string;
  status: SupportClientStatus;
  /** False when the messageId was already recorded and the original is returned. */
  created: boolean;
}

/** One row of a user's submission list. Client-safe fields only. */
export interface SupportUserSubmissionSummary {
  submissionId: string;
  caseNumber: string;
  subject: string;
  category: SupportCategory;
  status: SupportClientStatus;
  openedAt: string;
  /** Latest participant-visible message (yours or support's); never internal activity. */
  lastActivityAt: string;
  /** Latest message from support, or null when support has not replied. */
  lastOutboundAt: string | null;
}

export interface SupportUserSubmissionsQuery {
  /** Page size, 1..`SUPPORT_LIMITS.pageSizeMax`. */
  limit?: number;
  /** Opaque cursor from a previous page's `nextCursor`. */
  cursor?: string;
  /** ISO timestamp; only submissions with visible activity strictly after it. */
  since?: string;
}

export interface SupportUserSubmissionsResponse {
  ok: true;
  submissions: SupportUserSubmissionSummary[];
  nextCursor: string | null;
  /** Use as `since` on the next poll; slightly behind the server clock so no activity is missed. */
  serverTime: string;
}

export interface SupportClaimRequest {
  /** The anonymous identity whose submissions move. */
  fromExternalUserId: string;
  /** The account that takes them over. */
  toExternalUser: { id: string; displayName?: string; email?: string };
}

export interface SupportClaimResponse {
  ok: true;
  /** Submissions moved by this call; 0 when nothing was left to claim. */
  claimed: number;
  /** True when more than `SUPPORT_LIMITS.claimMaxCases` were found: call again. */
  more: boolean;
}

export interface SupportAdminCaseSummary {
  caseNumber: string;
  subject: string;
  /** The product-declared category (`"other"` when none was given). */
  category: SupportCategory;
  /** Work's case lifecycle status (e.g. `new`, `triaged`, `in_progress`, `resolved`). */
  status: string;
  severity: string | null;
  priority: string | null;
  openedAt: string | null;
  lastActivityAt: string | null;
  /** The product's submissionId, when the case came from this API. */
  submissionId: string | null;
}

export interface SupportAdminListQuery {
  /** Page size, 1..`SUPPORT_LIMITS.pageSizeMax`. */
  limit?: number;
  /** Opaque cursor from a previous page's `nextCursor`. */
  cursor?: string;
  /** ISO timestamp; only cases with activity strictly after it are returned. */
  since?: string;
}

export interface SupportAdminListResponse {
  ok: true;
  cases: SupportAdminCaseSummary[];
  /** Pass as `cursor` for the next page; null when exhausted. */
  nextCursor: string | null;
  /** Use as `since` on the next poll to receive only newer activity. */
  serverTime: string;
}

/** Product-supplied context returned only on the product-admin case detail. */
export interface SupportAdminProductContext {
  version?: string;
  platform?: string;
  build?: string;
  logExcerpt?: string;
  diagnostics?: Record<string, unknown>;
}

export interface SupportAdminCaseResponse {
  ok: true;
  case: SupportAdminCaseSummary;
  /** Present when the product supplied metadata at intake. */
  product?: SupportAdminProductContext;
  timeline: SupportClientTimelineEntry[];
  /** Every attachment on the case; download through `downloadAttachment`. */
  attachments: SupportAttachmentDescriptor[];
}

export interface SupportApiErrorBody {
  ok: false;
  error: string;
}

/**
 * Structural twin of smrt-support's `SupportCaseView` (what `CaseQueue` /
 * `CaseDetail` render), declared here so products need no Work or smrt
 * dependency to adapt an admin summary into it.
 */
export interface SupportCaseViewLike {
  id: string;
  caseNumber: string;
  subject: string;
  category: SupportCategory;
  status: string;
  priority: string;
  severity: string;
  channelKind: string;
  clientProfileId: string | null;
  projectId: string | null;
  assignedSpecialistId: string | null;
  assignedSpecialistName: string | null;
  reopenCount: number;
  createdAt: string | null;
  updatedAt: string | null;
  resolutionSummary: string;
}

/** Adapts an admin-list row to the `SupportCaseView` that smrt-support's Svelte components take. */
export function adminSummaryToCaseView(
  summary: SupportAdminCaseSummary,
): SupportCaseViewLike {
  return {
    id: summary.caseNumber,
    caseNumber: summary.caseNumber,
    subject: summary.subject,
    category: normalizeSupportCategory(summary.category),
    status: summary.status,
    priority: summary.priority ?? 'normal',
    severity: summary.severity ?? '',
    channelKind: 'api',
    clientProfileId: null,
    projectId: null,
    assignedSpecialistId: null,
    assignedSpecialistName: null,
    reopenCount: 0,
    createdAt: summary.openedAt,
    updatedAt: summary.lastActivityAt,
    resolutionSummary: '',
  };
}

/** Structural twin of smrt-support's `CaseTimelineItemView`, for `CaseDetail`'s timeline. */
export interface SupportTimelineItemViewLike {
  kind: 'interaction' | 'event';
  occurredAt: string;
  actorKind: string;
  summary: string;
  body: string;
  direction: string | null;
  channelKind: string | null;
  eventType: string | null;
}

export function timelineEntryToItemView(
  entry: SupportClientTimelineEntry,
): SupportTimelineItemViewLike {
  return {
    kind: 'interaction',
    occurredAt: entry.occurredAt,
    actorKind: entry.direction === 'inbound' ? 'client' : 'specialist',
    summary: `${entry.direction} api`,
    body: entry.body,
    direction: entry.direction,
    channelKind: 'api',
    eventType: null,
  };
}

/**
 * Validates `product.diagnostics` against the contract bounds. Returns a
 * human-readable problem, or `null` when the value is acceptable. Shared by
 * Work's intake and by products that want to check before sending.
 */
export function validateSupportDiagnostics(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return 'must be an object';
  }
  if (!withinDepth(value, 1)) {
    return `is nested deeper than ${SUPPORT_LIMITS.diagnosticsMaxDepth} levels`;
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return 'is not JSON-serializable';
  }
  if (serialized === undefined) return 'is not JSON-serializable';
  if (
    new TextEncoder().encode(serialized).byteLength >
    SUPPORT_LIMITS.diagnosticsMaxBytes
  ) {
    return `exceeds ${SUPPORT_LIMITS.diagnosticsMaxBytes} bytes`;
  }
  return null;
}

function withinDepth(value: unknown, depth: number): boolean {
  if (!value || typeof value !== 'object') return true;
  if (depth > SUPPORT_LIMITS.diagnosticsMaxDepth) return false;
  const children = Array.isArray(value) ? value : Object.values(value);
  return children.every((child) => withinDepth(child, depth + 1));
}
