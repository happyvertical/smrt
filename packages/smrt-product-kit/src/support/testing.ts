import { createHash, randomUUID } from 'node:crypto';
import {
  normalizeSupportCategory,
  SUPPORT_ATTACHMENT_MIME_TYPES,
  SUPPORT_LIMITS,
  type SupportAdminCaseSummary,
  SupportApiError,
  type SupportAttachmentDescriptor,
  type SupportAttachmentMimeType,
  type SupportAttachmentSummary,
  type SupportCategory,
  type SupportClient,
  type SupportClientStatus,
  type SupportClientTimelineEntry,
  type SupportSeverityHint,
  type SupportSubmitRequest,
  type SupportTranscribeResponse,
  type SupportUserSubmissionSummary,
  supportAttachmentKind,
} from '@happyvertical/smrt-support-contract';

/** Same rule the kit applies: a base type from the contract's allowed list. */
function normalizeMimeType(raw: unknown): SupportAttachmentMimeType {
  const base =
    typeof raw === 'string' ? raw.split(';', 1)[0]?.trim().toLowerCase() : '';
  if (
    !base ||
    !(SUPPORT_ATTACHMENT_MIME_TYPES as readonly string[]).includes(base)
  ) {
    throw new SupportApiError(400, 'unsupported attachment type');
  }
  return base as SupportAttachmentMimeType;
}

interface StoredUpload {
  id: string;
  kind: 'image' | 'audio';
  mimeType: SupportAttachmentMimeType;
  bytes: Uint8Array;
  sha256: string;
  createdAt: string;
  linkedCaseNumber: string | null;
  interactionId: string | null;
  transcript?: string;
}

interface StoredCase {
  caseNumber: string;
  submissionId: string;
  subject: string;
  category: SupportCategory;
  severity: SupportSeverityHint;
  status: SupportClientStatus;
  workStatus: string;
  externalUser: {
    id: string;
    displayName?: string;
    email?: string;
    isAnonymous?: boolean;
  };
  product?: SupportSubmitRequest['product'];
  openedAt: string;
  lastActivityAt: string;
  lastOutboundAt: string | null;
  timeline: Array<{
    id: string;
    messageId: string;
    direction: 'inbound' | 'outbound';
    body: string;
    occurredAt: string;
    attachmentIds: string[];
  }>;
  attachmentIds: string[];
}

export interface InMemorySupportClientHarness {
  client: SupportClient;
  /** Simulate an outbound support specialist / automation reply in tests. */
  pushSupportReply(
    submissionId: string,
    body: string,
    nextStatus?: SupportClientStatus,
  ): void;
}

export function createInMemorySupportClient(options?: {
  now?: () => number;
  transcribeFn?: (
    bytes: Uint8Array,
    contentType: string,
  ) => Promise<SupportTranscribeResponse> | SupportTranscribeResponse;
}): InMemorySupportClientHarness {
  const now = options?.now ?? (() => Date.now());
  let seq = 1000;
  const uploads = new Map<string, StoredUpload>();
  const bySubmissionId = new Map<string, StoredCase>();
  const byCaseNumber = new Map<string, StoredCase>();

  function toAttachmentSummary(id: string): SupportAttachmentSummary | null {
    const u = uploads.get(id);
    if (!u) return null;
    return {
      id: u.id,
      kind: u.kind,
      bytes: u.bytes.byteLength,
      ...(u.transcript ? { transcript: u.transcript } : {}),
    };
  }

  function toAttachmentDescriptor(
    id: string,
  ): SupportAttachmentDescriptor | null {
    const u = uploads.get(id);
    if (!u) return null;
    return {
      id: u.id,
      kind: u.kind,
      mimeType: u.mimeType,
      bytes: u.bytes.byteLength,
      sha256: u.sha256,
      createdAt: u.createdAt,
      interactionId: u.interactionId,
      ...(u.kind === 'audio'
        ? {
            transcript: u.transcript
              ? { status: 'done', text: u.transcript }
              : { status: 'pending' },
          }
        : {}),
    };
  }

  function mapTimeline(c: StoredCase): SupportClientTimelineEntry[] {
    return c.timeline.map((t) => {
      const atts = t.attachmentIds
        .map(toAttachmentSummary)
        .filter((x): x is SupportAttachmentSummary => x !== null);
      return {
        id: t.id,
        direction: t.direction,
        body: t.body,
        occurredAt: t.occurredAt,
        ...(atts.length > 0 ? { attachments: atts } : {}),
      };
    });
  }

  const client: SupportClient = {
    async uploadAttachment(bytes, uploadOptions) {
      const mimeType = normalizeMimeType(uploadOptions.contentType);
      const computedSha = createHash('sha256').update(bytes).digest('hex');
      if (
        uploadOptions.sha256 &&
        uploadOptions.sha256.toLowerCase() !== computedSha
      ) {
        throw new SupportApiError(422, 'sha256 mismatch');
      }
      const id = randomUUID();
      const createdAt = new Date(now()).toISOString();
      const expiresAt = new Date(now() + 3600_000).toISOString();
      uploads.set(id, {
        id,
        kind: supportAttachmentKind(mimeType),
        mimeType,
        bytes: new Uint8Array(bytes),
        sha256: computedSha,
        createdAt,
        linkedCaseNumber: null,
        interactionId: null,
      });
      return {
        ok: true,
        attachmentId: id,
        kind: supportAttachmentKind(mimeType),
        mimeType,
        bytes: bytes.byteLength,
        sha256: computedSha,
        expiresAt,
      };
    },

    async transcribe(bytes, transcribeOptions) {
      normalizeMimeType(transcribeOptions.contentType);
      if (options?.transcribeFn) {
        return await options.transcribeFn(bytes, transcribeOptions.contentType);
      }
      return {
        ok: true,
        transcript: 'Transcribed voice note.',
        language: 'en',
        durationMs: Math.max(
          500,
          Math.round((bytes.byteLength / 16000) * 1000),
        ),
      };
    },

    async submit(request) {
      const existing = bySubmissionId.get(request.submissionId);
      if (existing) {
        return {
          ok: true,
          caseNumber: existing.caseNumber,
          submissionId: existing.submissionId,
          status: existing.status,
          created: false,
        };
      }
      const attIds = request.attachmentIds ?? [];
      for (const aid of attIds) {
        const up = uploads.get(aid);
        if (!up || up.linkedCaseNumber !== null) {
          throw new SupportApiError(400, 'invalid attachmentId');
        }
      }
      seq += 1;
      const caseNumber = `SUP-${seq}`;
      const openedAt = new Date(now()).toISOString();
      const interactionId = randomUUID();
      const category = normalizeSupportCategory(request.category);
      for (const aid of attIds) {
        const up = uploads.get(aid) as StoredUpload;
        up.linkedCaseNumber = caseNumber;
        up.interactionId = interactionId;
        if (up.kind === 'audio' && !up.transcript) {
          up.transcript = request.description;
        }
      }
      const stored: StoredCase = {
        caseNumber,
        submissionId: request.submissionId,
        subject: request.subject,
        category,
        severity: request.severity ?? 'normal',
        status: 'received',
        workStatus: 'new',
        externalUser: { ...request.externalUser },
        product: request.product ? { ...request.product } : undefined,
        openedAt,
        lastActivityAt: openedAt,
        lastOutboundAt: null,
        timeline: [
          {
            id: interactionId,
            messageId: request.submissionId,
            direction: 'inbound',
            body: request.description,
            occurredAt: openedAt,
            attachmentIds: [...attIds],
          },
        ],
        attachmentIds: [...attIds],
      };
      bySubmissionId.set(stored.submissionId, stored);
      byCaseNumber.set(stored.caseNumber, stored);
      return {
        ok: true,
        caseNumber,
        submissionId: stored.submissionId,
        status: stored.status,
        created: true,
      };
    },

    async getSubmission(submissionId, opts = {}) {
      const c = bySubmissionId.get(submissionId);
      if (!c) throw new SupportApiError(404, 'not found');
      if (opts.externalUserId && c.externalUser.id !== opts.externalUserId) {
        throw new SupportApiError(404, 'not found');
      }
      return {
        ok: true,
        submissionId: c.submissionId,
        caseNumber: c.caseNumber,
        subject: c.subject,
        category: c.category,
        status: c.status,
        openedAt: c.openedAt,
        lastActivityAt: c.lastActivityAt,
        timeline: mapTimeline(c),
      };
    },

    async replyToSubmission(submissionId, request) {
      const c = bySubmissionId.get(submissionId);
      if (!c || c.externalUser.id !== request.externalUser.id) {
        throw new SupportApiError(404, 'not found');
      }
      const dup = c.timeline.find(
        (t) => t.direction === 'inbound' && t.messageId === request.messageId,
      );
      if (dup) {
        return {
          ok: true,
          submissionId,
          messageId: request.messageId,
          interactionId: dup.id,
          status: c.status,
          created: false,
        };
      }
      const attIds = request.attachmentIds ?? [];
      for (const aid of attIds) {
        const up = uploads.get(aid);
        if (!up || up.linkedCaseNumber !== null) {
          throw new SupportApiError(400, 'invalid attachmentId');
        }
      }
      const interactionId = randomUUID();
      const occurredAt = new Date(now()).toISOString();
      for (const aid of attIds) {
        const up = uploads.get(aid) as StoredUpload;
        up.linkedCaseNumber = c.caseNumber;
        up.interactionId = interactionId;
      }
      c.timeline.push({
        id: interactionId,
        messageId: request.messageId,
        direction: 'inbound',
        body: request.body,
        occurredAt,
        attachmentIds: [...attIds],
      });
      c.attachmentIds.push(...attIds);
      c.lastActivityAt = occurredAt;
      if (c.status === 'waiting_on_you' || c.status === 'resolved') {
        c.status = 'in_progress';
        c.workStatus = 'in_progress';
      }
      return {
        ok: true,
        submissionId,
        messageId: request.messageId,
        interactionId,
        status: c.status,
        created: true,
      };
    },

    async listUserSubmissions(externalUserId, query = {}) {
      const sinceMs = query.since ? Date.parse(query.since) : null;
      const items: SupportUserSubmissionSummary[] = [...bySubmissionId.values()]
        .filter((c) => c.externalUser.id === externalUserId)
        .filter((c) =>
          sinceMs !== null && Number.isFinite(sinceMs)
            ? Date.parse(c.lastActivityAt) > sinceMs
            : true,
        )
        .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
        .slice(0, query.limit ?? SUPPORT_LIMITS.pageSizeDefault)
        .map((c) => ({
          submissionId: c.submissionId,
          caseNumber: c.caseNumber,
          subject: c.subject,
          category: c.category,
          status: c.status,
          openedAt: c.openedAt,
          lastActivityAt: c.lastActivityAt,
          lastOutboundAt: c.lastOutboundAt,
        }));
      return {
        ok: true,
        submissions: items,
        nextCursor: null,
        serverTime: new Date(now()).toISOString(),
      };
    },

    async claimUserSubmissions(request) {
      let claimed = 0;
      for (const c of bySubmissionId.values()) {
        if (
          c.externalUser.id === request.fromExternalUserId &&
          c.externalUser.isAnonymous
        ) {
          c.externalUser = {
            id: request.toExternalUser.id,
            ...(request.toExternalUser.displayName
              ? { displayName: request.toExternalUser.displayName }
              : {}),
            ...(request.toExternalUser.email
              ? { email: request.toExternalUser.email }
              : {}),
            isAnonymous: false,
          };
          claimed += 1;
        }
      }
      return { ok: true, claimed, more: false };
    },

    async listCases(query = {}) {
      const sinceMs = query.since ? Date.parse(query.since) : null;
      const cases: SupportAdminCaseSummary[] = [...byCaseNumber.values()]
        .filter((c) =>
          sinceMs !== null && Number.isFinite(sinceMs)
            ? Date.parse(c.lastActivityAt) > sinceMs
            : true,
        )
        .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
        .slice(0, query.limit ?? SUPPORT_LIMITS.pageSizeDefault)
        .map((c) => ({
          caseNumber: c.caseNumber,
          subject: c.subject,
          category: c.category,
          status: c.workStatus,
          severity: c.severity,
          priority: c.severity,
          openedAt: c.openedAt,
          lastActivityAt: c.lastActivityAt,
          submissionId: c.submissionId,
        }));
      return {
        ok: true,
        cases,
        nextCursor: null,
        serverTime: new Date(now()).toISOString(),
      };
    },

    async getCase(caseNumber) {
      const c = byCaseNumber.get(caseNumber);
      if (!c) throw new SupportApiError(404, 'not found');
      return {
        ok: true,
        case: {
          caseNumber: c.caseNumber,
          subject: c.subject,
          category: c.category,
          status: c.workStatus,
          severity: c.severity,
          priority: c.severity,
          openedAt: c.openedAt,
          lastActivityAt: c.lastActivityAt,
          submissionId: c.submissionId,
        },
        ...(c.product ? { product: c.product } : {}),
        timeline: mapTimeline(c),
        attachments: c.attachmentIds
          .map(toAttachmentDescriptor)
          .filter((x): x is SupportAttachmentDescriptor => x !== null),
      };
    },

    async downloadAttachment(caseNumber, attachmentId) {
      const c = byCaseNumber.get(caseNumber);
      const u = uploads.get(attachmentId);
      if (!c || !u || u.linkedCaseNumber !== c.caseNumber) {
        throw new SupportApiError(404, 'not found');
      }
      return {
        bytes: new Uint8Array(u.bytes),
        contentType: u.mimeType,
      };
    },
  };

  return {
    client,
    pushSupportReply(submissionId, body, nextStatus = 'waiting_on_you') {
      const c = bySubmissionId.get(submissionId);
      if (!c) throw new Error(`Unknown submissionId: ${submissionId}`);
      const occurredAt = new Date(now()).toISOString();
      c.timeline.push({
        id: randomUUID(),
        messageId: randomUUID(),
        direction: 'outbound',
        body,
        occurredAt,
        attachmentIds: [],
      });
      c.lastActivityAt = occurredAt;
      c.lastOutboundAt = occurredAt;
      c.status = nextStatus;
      c.workStatus =
        nextStatus === 'waiting_on_you' ? 'waiting_on_client' : nextStatus;
    },
  };
}
