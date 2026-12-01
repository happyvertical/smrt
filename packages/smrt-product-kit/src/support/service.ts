import { createHash, randomUUID } from 'node:crypto';
import {
  isSupportAttachmentId,
  normalizeSupportCategory,
  SUPPORT_ATTACHMENT_MIME_TYPES,
  SUPPORT_LIMITS,
  SUPPORT_SEVERITY_HINTS,
  type SupportAdminCaseResponse,
  type SupportAdminListResponse,
  type SupportAttachmentMimeType,
  type SupportCategory,
  type SupportClaimResponse,
  type SupportClient,
  type SupportReplyResponse,
  type SupportSeverityHint,
  type SupportSubmissionView,
  type SupportSubmitRequest,
  type SupportSubmitResponse,
  type SupportTranscribeResponse,
  type SupportUserSubmissionsResponse,
  supportAttachmentKind,
  validateSupportDiagnostics,
} from '@happyvertical/smrt-support-contract';
import {
  forbiddenError,
  mapUpstreamError,
  unavailableError,
  validationError,
} from './errors.js';
import {
  type SupportCallerIdentity,
  verifyGuestSupportToken,
} from './guest.js';

const IDENTIFIER_PATTERN = /^[A-Za-z0-9_.:-]{1,100}$/;

function requireClient(client: SupportClient | null): SupportClient {
  if (!client) throw unavailableError('Support is not configured');
  return client;
}

function normalizeMimeType(
  raw: unknown,
  expectedKind?: 'image' | 'audio',
): SupportAttachmentMimeType {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw validationError('Attachment mimeType is required');
  }
  const base = (raw.split(';', 1)[0] as string).trim().toLowerCase();
  if (!(SUPPORT_ATTACHMENT_MIME_TYPES as readonly string[]).includes(base)) {
    throw validationError(`Unsupported attachment type: ${base}`);
  }
  const typed = base as SupportAttachmentMimeType;
  if (expectedKind && supportAttachmentKind(typed) !== expectedKind) {
    throw validationError(`Expected ${expectedKind} attachment, got ${typed}`);
  }
  return typed;
}

function decodeBase64Attachment(
  rawBase64: unknown,
  maxBytes: number,
  label: string,
): Buffer {
  if (typeof rawBase64 !== 'string' || rawBase64.trim().length === 0) {
    throw validationError(`${label} base64 payload is required`);
  }
  let cleaned = rawBase64.trim();
  const commaIdx = cleaned.indexOf(',');
  if (cleaned.startsWith('data:') && commaIdx > 0) {
    cleaned = cleaned.slice(commaIdx + 1).trim();
  }
  const limit = `${label} exceeds ${Math.round(maxBytes / (1024 * 1024))} MiB limit`;
  // Refuse before allocating a buffer for an oversized string.
  if (Math.floor((cleaned.length * 3) / 4) > maxBytes) {
    throw validationError(limit);
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.byteLength === 0)
    throw validationError(`${label} decoded to 0 bytes`);
  if (buf.byteLength > maxBytes) throw validationError(limit);
  return buf;
}

function sanitizeIdentifier(raw: unknown, fallbackPrefix: string): string {
  if (raw === undefined || raw === null || raw === '') {
    return `${fallbackPrefix}-${randomUUID()}`;
  }
  if (typeof raw !== 'string' || !IDENTIFIER_PATTERN.test(raw.trim())) {
    throw validationError(
      'Identifier must be 1..100 ASCII alphanumeric/._:- characters',
    );
  }
  return raw.trim();
}

function deriveSubject(
  rawSubject: unknown,
  description: string,
  category: SupportCategory,
): string {
  if (typeof rawSubject === 'string' && rawSubject.trim().length > 0) {
    return rawSubject
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, SUPPORT_LIMITS.subjectMax);
  }
  const firstLine = description
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  const base = (firstLine ?? description).replace(/\s+/g, ' ').trim();
  if (base.length > 0) {
    return base.length <= SUPPORT_LIMITS.subjectMax
      ? base
      : `${base.slice(0, SUPPORT_LIMITS.subjectMax - 1).trimEnd()}…`;
  }
  switch (category) {
    case 'bug':
      return 'Bug report';
    case 'feature_request':
      return 'Suggestion';
    case 'account':
      return 'Account support request';
    default:
      return 'Support request';
  }
}

function ensureMinDescription(text: string, category: SupportCategory): string {
  const trimmed = text.trim();
  if (trimmed.length >= SUPPORT_LIMITS.descriptionMin) {
    return trimmed.slice(0, SUPPORT_LIMITS.descriptionMax);
  }
  const prefix =
    category === 'bug'
      ? 'Bug report'
      : category === 'feature_request'
        ? 'Suggestion'
        : 'Support note';
  const padded = `${prefix}: ${trimmed}`;
  return padded.length >= SUPPORT_LIMITS.descriptionMin
    ? padded
    : `${padded} (no further detail)`;
}

/**
 * Validates a client-supplied diagnostics object against the contract. A
 * payload slightly over the size cap is trimmed by dropping `recentEvents`
 * from the tail; anything still invalid is refused.
 */
export function prepareSupportDiagnostics(
  raw: unknown,
): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError('diagnostics must be a JSON object');
  }
  const copy: Record<string, unknown> = {
    ...(raw as Record<string, unknown>),
  };
  if (validateSupportDiagnostics(copy) === null) return copy;
  if (Array.isArray(copy.recentEvents)) {
    const events = [...copy.recentEvents];
    while (events.length > 0) {
      events.pop();
      copy.recentEvents = events;
      if (validateSupportDiagnostics(copy) === null) return copy;
    }
    delete copy.recentEvents;
    if (validateSupportDiagnostics(copy) === null) return copy;
  }
  const problem = validateSupportDiagnostics(copy);
  if (problem !== null) throw validationError(`diagnostics ${problem}`);
  return copy;
}

async function uploadMedia(
  client: SupportClient,
  rawMedia: unknown,
  expectedKind: 'image' | 'audio',
  label: string,
): Promise<{
  attachmentId: string;
  bytes: Buffer;
  mimeType: SupportAttachmentMimeType;
}> {
  if (!rawMedia || typeof rawMedia !== 'object' || Array.isArray(rawMedia)) {
    throw validationError(
      `${label} must be an object with base64 and mimeType`,
    );
  }
  const rec = rawMedia as Record<string, unknown>;
  const mimeType = normalizeMimeType(rec.mimeType, expectedKind);
  const bytes = decodeBase64Attachment(
    rec.base64,
    SUPPORT_LIMITS.attachmentMaxBytes,
    label,
  );
  const uploaded = await client.uploadAttachment(new Uint8Array(bytes), {
    contentType: mimeType,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
  return { attachmentId: uploaded.attachmentId, bytes, mimeType };
}

function pageQuery(searchParams: URLSearchParams) {
  const rawLimit = searchParams.get('limit');
  let limit: number | undefined;
  if (rawLimit !== null && rawLimit.trim() !== '') {
    const n = Number(rawLimit);
    if (!Number.isInteger(n) || n < 1 || n > SUPPORT_LIMITS.pageSizeMax) {
      throw validationError(`limit must be 1..${SUPPORT_LIMITS.pageSizeMax}`);
    }
    limit = n;
  }
  return {
    limit,
    cursor: searchParams.get('cursor')?.trim() || undefined,
    since: searchParams.get('since')?.trim() || undefined,
  };
}

function requireObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError('Request body must be a JSON object');
  }
  return raw as Record<string, unknown>;
}

function optionalString(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, max)
    : undefined;
}

export async function transcribeSupportAudio(
  client: SupportClient | null,
  input:
    | { kind: 'json'; body: unknown }
    | { kind: 'binary'; bytes: Uint8Array; contentType: string | null },
): Promise<SupportTranscribeResponse> {
  const work = requireClient(client);
  let bytes: Uint8Array;
  let mimeType: SupportAttachmentMimeType;
  if (input.kind === 'binary') {
    mimeType = normalizeMimeType(input.contentType, 'audio');
    if (
      input.bytes.byteLength === 0 ||
      input.bytes.byteLength > SUPPORT_LIMITS.transcribeMaxBytes
    ) {
      throw validationError('Audio clip must be non-empty and at most 4 MiB');
    }
    bytes = input.bytes;
  } else {
    const rec = requireObject(input.body);
    mimeType = normalizeMimeType(rec.mimeType, 'audio');
    bytes = decodeBase64Attachment(
      rec.audioBase64 ?? rec.base64,
      SUPPORT_LIMITS.transcribeMaxBytes,
      'audio',
    );
  }
  try {
    return await work.transcribe(new Uint8Array(bytes), {
      contentType: mimeType,
    });
  } catch (err) {
    return mapUpstreamError(err);
  }
}

/**
 * Transcribes a voice clip that arrived without typed text. A failure is not
 * an error: Work's own worker transcribes attached audio later.
 */
async function transcribeQuietly(
  work: SupportClient,
  audio: { bytes: Buffer; mimeType: SupportAttachmentMimeType },
): Promise<string | undefined> {
  if (audio.bytes.byteLength > SUPPORT_LIMITS.transcribeMaxBytes) {
    return undefined;
  }
  try {
    const tr = await work.transcribe(new Uint8Array(audio.bytes), {
      contentType: audio.mimeType,
    });
    const text = tr.transcript?.trim();
    return text ? text : undefined;
  } catch {
    return undefined;
  }
}

export async function submitSupportRequest(
  client: SupportClient | null,
  caller: SupportCallerIdentity,
  rawBody: unknown,
): Promise<SupportSubmitResponse & { transcript?: string }> {
  const work = requireClient(client);
  const body = requireObject(rawBody);
  const submissionId = sanitizeIdentifier(body.submissionId, 'sub');
  const category: SupportCategory =
    body.category !== undefined
      ? normalizeSupportCategory(body.category)
      : 'bug';

  let severity: SupportSeverityHint;
  if (
    body.severity !== undefined &&
    body.severity !== null &&
    body.severity !== ''
  ) {
    if (
      typeof body.severity !== 'string' ||
      !(SUPPORT_SEVERITY_HINTS as readonly string[]).includes(body.severity)
    ) {
      throw validationError(
        `severity must be one of: ${SUPPORT_SEVERITY_HINTS.join(', ')}`,
      );
    }
    severity = body.severity as SupportSeverityHint;
  } else {
    severity = category === 'feature_request' ? 'low' : 'normal';
  }

  let typedDescription =
    typeof body.description === 'string' ? body.description.trim() : '';
  if (typedDescription.length > SUPPORT_LIMITS.descriptionMax) {
    throw validationError(
      `description must be at most ${SUPPORT_LIMITS.descriptionMax} characters`,
    );
  }
  const hasVoice = body.voiceNote !== undefined && body.voiceNote !== null;
  if (!typedDescription && !hasVoice) {
    throw validationError('Please enter a message or record a voice note');
  }

  const attachmentIds: string[] = [];
  let autoTranscript: string | undefined;

  try {
    if (body.screenshot !== undefined && body.screenshot !== null) {
      const img = await uploadMedia(
        work,
        body.screenshot,
        'image',
        'screenshot',
      );
      attachmentIds.push(img.attachmentId);
    }
    if (hasVoice) {
      const audio = await uploadMedia(
        work,
        body.voiceNote,
        'audio',
        'voiceNote',
      );
      attachmentIds.push(audio.attachmentId);
      if (!typedDescription) {
        autoTranscript = await transcribeQuietly(work, audio);
        if (autoTranscript) typedDescription = autoTranscript;
      }
    }

    const finalDescription = typedDescription
      ? ensureMinDescription(typedDescription, category)
      : '(Voice support note attached - see audio recording)';
    const subject = deriveSubject(body.subject, finalDescription, category);

    const clientInfo =
      body.clientInfo &&
      typeof body.clientInfo === 'object' &&
      !Array.isArray(body.clientInfo)
        ? (body.clientInfo as Record<string, unknown>)
        : {};
    const version = optionalString(
      clientInfo.version,
      SUPPORT_LIMITS.productFieldMax,
    );
    const platform = optionalString(
      clientInfo.platform,
      SUPPORT_LIMITS.productFieldMax,
    );
    const build = optionalString(
      clientInfo.build,
      SUPPORT_LIMITS.productFieldMax,
    );
    const logExcerpt = optionalString(
      body.logExcerpt,
      SUPPORT_LIMITS.logExcerptMax,
    );
    const diagnostics = prepareSupportDiagnostics(body.diagnostics);

    const submitPayload: SupportSubmitRequest = {
      submissionId,
      subject,
      description: finalDescription,
      severity,
      category,
      externalUser: {
        id: caller.externalUserId,
        ...(caller.displayName
          ? {
              displayName: caller.displayName.slice(
                0,
                SUPPORT_LIMITS.displayNameMax,
              ),
            }
          : {}),
        ...(caller.email ? { email: caller.email } : {}),
        ...(caller.isAnonymous ? { isAnonymous: true } : {}),
      },
      product: {
        ...(version ? { version } : {}),
        ...(platform ? { platform } : {}),
        ...(build ? { build } : {}),
        ...(logExcerpt ? { logExcerpt } : {}),
        ...(diagnostics ? { diagnostics } : {}),
      },
      ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
    };

    const res = await work.submit(submitPayload);
    return {
      ...res,
      ...(autoTranscript ? { transcript: autoTranscript } : {}),
    };
  } catch (err) {
    return mapUpstreamError(err);
  }
}

export async function listSupportRequests(
  client: SupportClient | null,
  caller: SupportCallerIdentity,
  searchParams: URLSearchParams,
): Promise<SupportUserSubmissionsResponse> {
  const work = requireClient(client);
  const query = pageQuery(searchParams);
  try {
    return await work.listUserSubmissions(caller.externalUserId, query);
  } catch (err) {
    return mapUpstreamError(err);
  }
}

export async function getSupportRequest(
  client: SupportClient | null,
  caller: SupportCallerIdentity,
  submissionId: string,
): Promise<SupportSubmissionView> {
  const work = requireClient(client);
  if (!IDENTIFIER_PATTERN.test(submissionId)) {
    throw validationError('Invalid submissionId');
  }
  try {
    return await work.getSubmission(submissionId, {
      externalUserId: caller.externalUserId,
    });
  } catch (err) {
    return mapUpstreamError(err);
  }
}

export async function replyToSupportRequest(
  client: SupportClient | null,
  caller: SupportCallerIdentity,
  submissionId: string,
  rawBody: unknown,
): Promise<SupportReplyResponse & { transcript?: string }> {
  const work = requireClient(client);
  if (!IDENTIFIER_PATTERN.test(submissionId)) {
    throw validationError('Invalid submissionId');
  }
  const body = requireObject(rawBody);
  const messageId = sanitizeIdentifier(body.messageId, 'msg');
  let replyText = typeof body.body === 'string' ? body.body.trim() : '';
  if (replyText.length > SUPPORT_LIMITS.replyBodyMax) {
    throw validationError(
      `Reply body must be at most ${SUPPORT_LIMITS.replyBodyMax} characters`,
    );
  }
  const hasVoice = body.voiceNote !== undefined && body.voiceNote !== null;
  if (!replyText && !hasVoice) {
    throw validationError('Reply message or voice note is required');
  }

  const attachmentIds: string[] = [];
  let autoTranscript: string | undefined;
  try {
    if (body.screenshot !== undefined && body.screenshot !== null) {
      const img = await uploadMedia(
        work,
        body.screenshot,
        'image',
        'screenshot',
      );
      attachmentIds.push(img.attachmentId);
    }
    if (hasVoice) {
      const audio = await uploadMedia(
        work,
        body.voiceNote,
        'audio',
        'voiceNote',
      );
      attachmentIds.push(audio.attachmentId);
      if (!replyText) {
        autoTranscript = await transcribeQuietly(work, audio);
        if (autoTranscript) replyText = autoTranscript;
      }
    }
    const res = await work.replyToSubmission(submissionId, {
      messageId,
      externalUser: { id: caller.externalUserId },
      body: replyText || '(Voice reply attached)',
      ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
    });
    return {
      ...res,
      ...(autoTranscript ? { transcript: autoTranscript } : {}),
    };
  } catch (err) {
    return mapUpstreamError(err);
  }
}

/**
 * Moves a guest's cases to a signed-in account. The guest token proves the
 * caller held the guest session; the account caller must not be anonymous.
 */
export async function claimGuestSupportRequests(
  client: SupportClient | null,
  caller: SupportCallerIdentity,
  rawGuestToken: unknown,
  secret: string,
  nowMs: number = Date.now(),
): Promise<{ ok: true; claimed: number }> {
  if (caller.isAnonymous) {
    throw forbiddenError('An account is required to claim guest requests');
  }
  if (typeof rawGuestToken !== 'string' || !rawGuestToken.trim()) {
    throw validationError('guestToken is required');
  }
  const guest = verifyGuestSupportToken(rawGuestToken.trim(), secret, nowMs);
  if (!client) return { ok: true, claimed: 0 };

  let claimed = 0;
  try {
    for (let pass = 0; pass < 10; pass++) {
      const res: SupportClaimResponse = await client.claimUserSubmissions({
        fromExternalUserId: guest.externalUserId,
        toExternalUser: {
          id: caller.externalUserId,
          ...(caller.displayName ? { displayName: caller.displayName } : {}),
          ...(caller.email ? { email: caller.email } : {}),
        },
      });
      claimed += res.claimed;
      if (!res.more) break;
    }
    return { ok: true, claimed };
  } catch (err) {
    return mapUpstreamError(err);
  }
}

// Product-admin tier. The product decides who may call these; the kit only
// exposes them behind the handler's `authorizeAdmin` hook.

export interface AdminSupportListResult {
  configured: boolean;
  cases: SupportAdminListResponse['cases'];
  nextCursor: string | null;
  serverTime: string;
}

export async function listAdminSupportCases(
  client: SupportClient | null,
  searchParams: URLSearchParams,
  nowMs: number = Date.now(),
): Promise<AdminSupportListResult> {
  if (!client) {
    return {
      configured: false,
      cases: [],
      nextCursor: null,
      serverTime: new Date(nowMs).toISOString(),
    };
  }
  const query = pageQuery(searchParams);
  try {
    const res = await client.listCases(query);
    return {
      configured: true,
      cases: res.cases,
      nextCursor: res.nextCursor,
      serverTime: res.serverTime,
    };
  } catch (err) {
    return mapUpstreamError(err);
  }
}

export async function getAdminSupportCase(
  client: SupportClient | null,
  caseNumber: string,
): Promise<SupportAdminCaseResponse> {
  const work = requireClient(client);
  try {
    return await work.getCase(caseNumber);
  } catch (err) {
    return mapUpstreamError(err);
  }
}

export async function downloadAdminSupportAttachment(
  client: SupportClient | null,
  caseNumber: string,
  attachmentId: string,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const work = requireClient(client);
  if (!isSupportAttachmentId(attachmentId)) {
    throw validationError('Invalid attachmentId');
  }
  try {
    return await work.downloadAttachment(caseNumber, attachmentId);
  } catch (err) {
    return mapUpstreamError(err);
  }
}
