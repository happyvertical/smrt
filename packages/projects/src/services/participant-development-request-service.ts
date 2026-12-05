import { createHash, randomUUID } from 'node:crypto';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import {
  assertTenantReadAllowed,
  getCurrentTenant,
  TenantIsolationError,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { DevelopmentRequestCollection } from '../collections/DevelopmentRequests.js';
import {
  hasUnverifiedParticipantSplitOccurrences,
  isParticipantSplitOccurrence,
  participantRequestIds,
  participantSplitRequestKey,
} from '../development-request-identity.js';
import {
  DEVELOPMENT_REQUEST_WORK_LINK_TYPE,
  isDevelopmentRequestId,
  listParticipantSplitOrigins,
  lockDevelopmentRequests,
  ParticipantDevelopmentRequestStateError,
  withDevelopmentRequestTransaction,
} from '../development-request-mutations.js';
import { normalizeDevelopmentRequestTitle } from '../development-request-title.js';
import type { DevelopmentRequest } from '../models/DevelopmentRequest.js';
import type {
  DevelopmentRequestEvidence,
  DevelopmentRequestVisibility,
} from '../types.js';

type ParticipantRequestDetails = Pick<
  ParticipantDevelopmentRequestInput,
  'title' | 'type' | 'description'
>;

interface ParticipantRequestContext {
  tenantId: string;
  projectId: string;
  /** Trusted identity supplied after the host authorizes project participation. */
  requesterId: string;
}

export interface ParticipantDevelopmentRequestInput
  extends ParticipantRequestContext {
  type: 'bug' | 'feature' | 'task';
  title?: string;
  description: string;
  requestKey: string;
  visibility?: DevelopmentRequestVisibility;
}

export interface ParticipantDevelopmentRequestIdentity
  extends ParticipantRequestContext {
  requestId: string;
}

export interface ParticipantDevelopmentRequestUpdateInput
  extends ParticipantDevelopmentRequestIdentity,
    ParticipantRequestDetails {}

export class ParticipantDevelopmentRequestConflictError extends Error {
  constructor() {
    super(
      'This request key has already been used for different request details.',
    );
    this.name = 'ParticipantDevelopmentRequestConflictError';
  }
}

export class ParticipantDevelopmentRequestUnavailableError extends Error {
  constructor() {
    super('Development request is unavailable.');
    this.name = 'ParticipantDevelopmentRequestUnavailableError';
  }
}

export { ParticipantDevelopmentRequestStateError };

/** Human participant intake, separate from credential-authenticated managed ingress. */
export class ParticipantDevelopmentRequestService {
  private constructor(
    private readonly requests: DevelopmentRequestCollection,
  ) {}

  static async create(
    options: SmrtClassOptions = {},
  ): Promise<ParticipantDevelopmentRequestService> {
    return new ParticipantDevelopmentRequestService(
      await DevelopmentRequestCollection.create(options),
    );
  }

  async submit(
    input: ParticipantDevelopmentRequestInput,
  ): Promise<DevelopmentRequest> {
    return this.persist(input, {
      participantId: input.requesterId,
      evidence: [],
      origin: 'participant',
      discussion: '',
      actorId: input.requesterId,
      actorType: 'participant',
    });
  }

  /** Replace the owner's submitted details. An omitted title clears it. */
  async update(
    input: ParticipantDevelopmentRequestUpdateInput,
  ): Promise<DevelopmentRequest> {
    return this.change(input, input);
  }

  /** Withdraw the owner's submitted request and retain its history. */
  async withdraw(
    input: ParticipantDevelopmentRequestIdentity,
  ): Promise<DevelopmentRequest> {
    return this.change(input);
  }

  private async change(
    input: ParticipantDevelopmentRequestIdentity,
    details?: ParticipantRequestDetails,
  ): Promise<DevelopmentRequest> {
    const { tenantId, projectId, requesterId, requestId } = input;
    const { db } = this.requests;
    if (
      ![tenantId, projectId, requesterId].every(isRequestContextValue) ||
      !isDevelopmentRequestId(requestId) ||
      ((db.engine === 'postgres' || db.engine === 'pglite') &&
        !isDevelopmentRequestId(tenantId))
    ) {
      throw new ParticipantDevelopmentRequestUnavailableError();
    }
    try {
      assertTenantReadAllowed(tenantId, 'ParticipantDevelopmentRequestService');
    } catch (error) {
      if (error instanceof TenantIsolationError)
        throw new ParticipantDevelopmentRequestUnavailableError();
      throw error;
    }
    return withDevelopmentRequestTransaction(db, tenantId, async (tx) => {
      await lockDevelopmentRequests(tx, tenantId, [requestId]);
      const requests = await DevelopmentRequestCollection.create({
        ...this.requests.options,
        db: tx,
      });
      const where = { id: requestId, tenantId, projectId, requesterId };
      const request = await requests.get(where, { cache: false });
      if (!request?.id)
        throw new ParticipantDevelopmentRequestUnavailableError();
      if (
        request.status !== 'submitted' ||
        request.origin !== 'participant' ||
        request.integrationId
      )
        throw new ParticipantDevelopmentRequestStateError();

      const links = await tx.query(
        `SELECT id FROM development_request_work_links
         WHERE tenant_id = ? AND
           (request_id = ? OR (work_item_type = ? AND work_item_id = ?))
         LIMIT 1`,
        tenantId,
        request.id,
        DEVELOPMENT_REQUEST_WORK_LINK_TYPE,
        request.id,
      );
      if (
        links.rows.length ||
        (await listParticipantSplitOrigins(tx, request)).length
      )
        throw new ParticipantDevelopmentRequestStateError();

      const updated = details
        ? validatedDetails(details)
        : {
            title: request.title,
            type: request.type,
            description: request.description,
          };
      if (
        details &&
        updated.title === request.title &&
        updated.type === request.type &&
        updated.description === request.description
      )
        return request;

      const status = details ? 'submitted' : 'withdrawn';
      const result = await tx.query(
        `UPDATE development_requests
         SET title = ?, type = ?, description = ?, status = ?, intake_fingerprint = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND tenant_id = ? AND project_id = ? AND requester_id = ?
           AND origin = 'participant' AND integration_id IS NULL AND status = 'submitted'
         RETURNING id`,
        updated.title,
        updated.type,
        updated.description,
        status,
        request.intakeFingerprint ?? fingerprint(legacyIntake(request)),
        requestId,
        tenantId,
        projectId,
        requesterId,
      );
      if (!result.rows.length)
        throw new ParticipantDevelopmentRequestStateError();
      const historyId = randomUUID();
      await tx.query(
        `INSERT INTO development_request_histories
          (id, slug, context, tenant_id, request_id, from_status, to_status, actor_type, actor_id, note)
         VALUES (?, ?, '', ?, ?, 'submitted', ?, 'participant', ?, ?)`,
        historyId,
        `participant-${historyId}`,
        tenantId,
        requestId,
        status,
        requesterId,
        details ? 'Updated request details.' : 'Withdrew the request.',
      );
      const saved = await requests.get(where, { cache: false });
      if (!saved) throw new ParticipantDevelopmentRequestUnavailableError();
      return saved;
    });
  }

  /** Trusted internal triage path; the host must authorize the supplied actor. */
  async splitFrom(
    parent: DevelopmentRequest,
    input: {
      type: 'bug' | 'feature' | 'task';
      description: string;
      actorRef: string;
      reason: string;
      /** Duplicate occurrence within identical type/description parts, independent of list order. */
      occurrence: number;
    },
  ): Promise<DevelopmentRequest> {
    if (
      !parent.id ||
      parent.integrationId ||
      !input.actorRef.trim() ||
      !input.reason.trim() ||
      !Number.isSafeInteger(input.occurrence) ||
      input.occurrence < 0
    ) {
      throw new TypeError(
        'A participant parent and trusted triage actor are required.',
      );
    }
    const id = parent.id;
    const { db } = this.requests;
    const { projectId } = parent;
    const suppliedTenantId = parent.tenantId;
    const nativeUuidTenant =
      (db.engine === 'postgres' || db.engine === 'pglite') &&
      isDevelopmentRequestId(suppliedTenantId);
    const tenantId = nativeUuidTenant
      ? suppliedTenantId.toLowerCase()
      : suppliedTenantId;
    const split = async (tx: DatabaseInterface) => {
      await lockDevelopmentRequests(tx, tenantId, [id]);
      const requests = await DevelopmentRequestCollection.create({
        ...this.requests.options,
        db: tx,
      });
      const current = await requests.get(
        { id, tenantId, projectId },
        { cache: false },
      );
      if (!current?.id || current.integrationId)
        throw new ParticipantDevelopmentRequestUnavailableError();
      if (current.status === 'withdrawn')
        throw new ParticipantDevelopmentRequestStateError();

      const description = input.description.trim();
      const canonicalOrigin = `split:${current.id}`;
      const identicalChildren = (
        await listParticipantSplitOrigins(tx, current)
      ).filter(
        (candidate) =>
          candidate.type === input.type &&
          candidate.description?.trim() === description,
      );
      const matchingOrigins = identicalChildren.filter((candidate) =>
        isParticipantSplitOccurrence(
          current,
          candidate,
          input.type,
          description,
          input.occurrence,
        ),
      );
      const canonicalMatch =
        matchingOrigins.find(
          (candidate) => candidate.origin === canonicalOrigin,
        ) ?? matchingOrigins[0];
      // The caller can prove an exact legacy replay by supplying the original
      // spelling of the same native tenant UUID. It is never used for creation.
      const historicalMatch =
        !canonicalMatch && suppliedTenantId !== tenantId
          ? identicalChildren.find((candidate) =>
              isParticipantSplitOccurrence(
                {
                  tenantId: suppliedTenantId,
                  projectId: current.projectId,
                  requesterId: current.requesterId,
                },
                candidate,
                input.type,
                description,
                input.occurrence,
              ),
            )
          : undefined;
      const existingOrigin = canonicalMatch?.origin ?? historicalMatch?.origin;
      if (
        !existingOrigin &&
        hasUnverifiedParticipantSplitOccurrences(current, identicalChildren, {
          ...input,
          description,
        })
      ) {
        throw new ParticipantDevelopmentRequestStateError(
          'An existing participant split requires reconciliation before creating another identical split.',
        );
      }
      const origin = existingOrigin ?? canonicalOrigin;
      const requestKey = participantSplitRequestKey(
        origin.slice('split:'.length),
        input.type,
        description,
        input.occurrence,
      );
      return this.persist(
        {
          tenantId: current.tenantId,
          projectId: current.projectId,
          requesterId: current.requesterId,
          requestKey,
          type: input.type,
          description,
          visibility: current.visibility,
        },
        {
          participantId: current.participantId,
          evidence: current.getEvidence(),
          origin,
          discussion: input.reason,
          actorId: input.actorRef,
          actorType: 'system',
        },
        tx,
        historicalMatch ? suppliedTenantId : undefined,
      );
    };
    const runSplit = () =>
      withDevelopmentRequestTransaction(db, tenantId, split);
    const activeTenant = getCurrentTenant();
    if (
      nativeUuidTenant &&
      activeTenant &&
      activeTenant.tenantId !== tenantId &&
      isDevelopmentRequestId(activeTenant.tenantId) &&
      activeTenant.tenantId.toLowerCase() === tenantId
    ) {
      // Preserve the authorized scope while using PostgreSQL's UUID spelling.
      assertTenantReadAllowed(
        activeTenant.tenantId,
        'ParticipantDevelopmentRequestService.splitFrom',
      );
      return withTenant({ ...activeTenant, tenantId }, runSplit);
    }
    return runSplit();
  }

  private async persist(
    input: ParticipantDevelopmentRequestInput,
    provenance: {
      participantId: string;
      evidence: DevelopmentRequestEvidence[];
      origin: string;
      discussion: string;
      actorId: string;
      actorType: 'participant' | 'system';
    },
    db: DatabaseInterface = this.requests.db,
    replayTenantSpelling?: string,
  ): Promise<DevelopmentRequest> {
    for (const value of [
      input.tenantId,
      input.projectId,
      input.requesterId,
      input.requestKey,
    ]) {
      if (!isRequestContextValue(value)) {
        throw new TypeError(
          'A tenant, project, participant and request key are required.',
        );
      }
    }
    const details = validatedDetails(input);
    const visibility = input.visibility ?? 'requester';
    if (
      ![
        'requester',
        'project_team',
        'workspace',
        'public',
        'internal',
      ].includes(visibility)
    ) {
      throw new TypeError('Choose a valid request visibility.');
    }
    const evidence = JSON.stringify(provenance.evidence);
    const { id, historyId } = participantRequestIds({
      ...input,
      tenantId: replayTenantSpelling ?? input.tenantId,
      origin: provenance.origin,
    });
    const intakeFingerprint = fingerprint({
      ...details,
      participantId: provenance.participantId,
      evidence,
      visibility,
      discussion: provenance.discussion,
    });
    return withDevelopmentRequestTransaction(db, input.tenantId, async (tx) => {
      // A proven historical ID is read only. New writes always use the
      // canonical scope and never replace mutable payload on conflict.
      if (!replayTenantSpelling)
        await tx.query(
          `INSERT INTO development_requests
          (id, slug, context, tenant_id, project_id, integration_id, requester_id,
           participant_id, type, title, description, evidence, visibility, origin, discussion, status,
           intake_fingerprint)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?)
         ON CONFLICT (id) DO NOTHING`,
          id,
          `participant-${id}`,
          '',
          input.tenantId,
          input.projectId,
          input.requesterId,
          provenance.participantId,
          details.type,
          details.title,
          details.description,
          evidence,
          visibility,
          provenance.origin,
          provenance.discussion,
          intakeFingerprint,
        );
      const requests = await DevelopmentRequestCollection.create({
        ...this.requests.options,
        db: tx,
      });
      const request = await requests.get(
        { id, tenantId: input.tenantId, projectId: input.projectId },
        { cache: false },
      );
      if (
        !request ||
        request.requesterId !== input.requesterId ||
        request.integrationId ||
        request.origin !== provenance.origin ||
        (request.intakeFingerprint ?? fingerprint(legacyIntake(request))) !==
          intakeFingerprint
      ) {
        throw new ParticipantDevelopmentRequestConflictError();
      }
      if (replayTenantSpelling) return request;
      await tx.query(
        `INSERT INTO development_request_histories
          (id, slug, context, tenant_id, request_id, from_status, to_status, actor_type, actor_id, note)
         VALUES (?, ?, '', ?, ?, '', 'submitted', ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
        historyId,
        `participant-${historyId}`,
        input.tenantId,
        id,
        provenance.actorType,
        provenance.actorId,
        provenance.discussion,
      );
      return request;
    });
  }
}

function isRequestContextValue(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= 200;
}

function validatedDetails(input: ParticipantRequestDetails) {
  if (!['bug', 'feature', 'task'].includes(input.type))
    throw new TypeError('Choose a valid request type.');
  const description =
    typeof input.description === 'string' ? input.description.trim() : '';
  if (!description || description.length > 8000)
    throw new TypeError('Describe the request in at most 8000 characters.');
  return {
    title: normalizeDevelopmentRequestTitle(input.title),
    type: input.type,
    description,
  };
}

function legacyIntake(request: DevelopmentRequest) {
  return {
    title: null as string | null,
    type: request.type,
    description: request.description,
    participantId: request.participantId,
    evidence: request.evidence,
    visibility: request.visibility,
    discussion: request.discussion,
  };
}

function fingerprint(input: ReturnType<typeof legacyIntake>): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.title,
        input.type,
        input.description,
        input.participantId,
        input.evidence,
        input.visibility,
        input.discussion,
      ]),
    )
    .digest('hex');
}
