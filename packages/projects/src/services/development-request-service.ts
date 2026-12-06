import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { DevelopmentRequestCollection } from '../collections/DevelopmentRequests.js';
import { isParticipantSplitOccurrence } from '../development-request-identity.js';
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
import {
  type DevelopmentRequestWorkLink,
  DevelopmentRequestWorkLinkCollection,
} from '../models/delivery-control-plane.js';
import type { DevelopmentTriageDecision } from '../types.js';
import { ParticipantDevelopmentRequestService } from './participant-development-request-service.js';

export interface DevelopmentWorkItem {
  type: string;
  id: string;
  canonicalStatus: string;
  /** Original canonical request title recorded at creation, independent of the work item's editable display title. */
  requestTitle?: string | null;
  providerRef?: string;
  metadata?: Record<string, unknown>;
}

export interface DevelopmentWorkAdapter {
  /**
   * Opt in to titled work creation. Every create or replay must report the
   * original canonical request title for its idempotency key, including null
   * when that request was untitled. Keep this capability and the title binding
   * available while the namespace can replay an outstanding work creation.
   */
  verifiesRequestTitle?: true;
  createWorkItem(input: {
    request: DevelopmentRequest;
    /** Stable for the request across retries, even when its proposed title changes. */
    idempotencyKey: string;
  }): Promise<DevelopmentWorkItem>;
  getWorkItem(link: DevelopmentRequestWorkLink): Promise<DevelopmentWorkItem>;
  requestApproval?(input: {
    request: DevelopmentRequest;
    previewId: string;
    /** Stable across retries; adapters must deduplicate this operation. */
    idempotencyKey: string;
    approved: boolean;
    reason: string;
  }): Promise<void>;
}

export interface DevelopmentViewer {
  tenantId: string;
  projectId: string;
  requesterId?: string;
  roles?: Array<'workspace' | 'project_team' | 'internal'>;
}

interface TriageInput {
  decision: DevelopmentTriageDecision;
  reason: string;
  actorRef: string;
  title?: string;
  mergeIntoRequestId?: string;
  split?: Array<{ description: string; type?: string }>;
}

interface TriageResult {
  request: DevelopmentRequest;
  links: DevelopmentRequestWorkLink[];
  splitRequests: DevelopmentRequest[];
}

const INVALID_MERGE_TARGET =
  'Merge target must be a Development Request in the same project and tenant.';

export class DevelopmentRequestService {
  constructor(
    private readonly requests: DevelopmentRequestCollection,
    private readonly links: DevelopmentRequestWorkLinkCollection,
    readonly workAdapter?: DevelopmentWorkAdapter,
  ) {}

  static async create(
    options: SmrtClassOptions = {},
    workAdapter?: DevelopmentWorkAdapter,
  ): Promise<DevelopmentRequestService> {
    const requests = await DevelopmentRequestCollection.create(options);
    return new DevelopmentRequestService(
      requests,
      await DevelopmentRequestWorkLinkCollection.create({
        ...options,
        db: requests.db,
      }),
      workAdapter,
    );
  }

  /** Visibility is evaluated after tenant and project scoping. */
  async visibleFor(viewer: DevelopmentViewer): Promise<DevelopmentRequest[]> {
    const all = await this.requests.listForProject(
      viewer.tenantId,
      viewer.projectId,
    );
    const roles = new Set(viewer.roles ?? []);
    return all.filter((request) => {
      if (roles.has('internal')) return true;
      if (request.requesterId === viewer.requesterId) return true;
      if (
        request.visibility === 'internal' ||
        request.visibility === 'requester'
      )
        return false;
      if (request.visibility === 'public') return true;
      if (roles.has('project_team'))
        return (
          request.visibility === 'workspace' ||
          request.visibility === 'project_team'
        );
      return roles.has('workspace') && request.visibility === 'workspace';
    });
  }

  async linksFor(
    request: DevelopmentRequest,
  ): Promise<DevelopmentRequestWorkLink[]> {
    return withTenant({ tenantId: request.tenantId }, () =>
      this.links.list({
        where: { requestId: request.id },
        orderBy: 'createdAt ASC',
        cache: false,
      }),
    );
  }

  async triage(
    request: DevelopmentRequest,
    input: TriageInput,
  ): Promise<TriageResult> {
    if (!input.reason.trim()) throw new Error('Triage reason is required.');
    if (!['accept', 'decline', 'merge', 'split'].includes(input.decision))
      throw new TypeError(
        'Choose a valid development request triage decision.',
      );
    const id = requiredId(request.id, 'Development Request');
    const { tenantId, projectId } = request;
    const ids = [id];
    if (input.decision === 'merge') {
      if (!input.mergeIntoRequestId)
        throw new Error('mergeIntoRequestId is required.');
      if (!isDevelopmentRequestId(input.mergeIntoRequestId))
        throw new Error(INVALID_MERGE_TARGET);
      if (input.mergeIntoRequestId.toLowerCase() === id.toLowerCase())
        throw new Error('A Development Request cannot be merged into itself.');
      ids.push(input.mergeIntoRequestId);
    }

    const result = await withDevelopmentRequestTransaction(
      this.requests.db,
      tenantId,
      async (tx) => {
        await lockDevelopmentRequests(tx, tenantId, ids);
        const service =
          tx === this.requests.db
            ? this
            : await DevelopmentRequestService.create(
                { ...this.requests.options, db: tx },
                this.workAdapter,
              );
        const current = await service.requests.get(
          { id, tenantId, projectId },
          { cache: false },
        );
        if (!current) throw new Error('Development Request is unavailable.');
        if (current.status === 'withdrawn')
          throw new ParticipantDevelopmentRequestStateError();
        return service.triageLocked(current, input);
      },
    );
    // Preserve the existing in-memory updates for callers holding the input model.
    request.status = result.request.status;
    request.title = result.request.title;
    return result;
  }

  private async triageLocked(
    request: DevelopmentRequest,
    input: TriageInput,
  ): Promise<TriageResult> {
    const createdLinks: DevelopmentRequestWorkLink[] = [];
    const splitRequests: DevelopmentRequest[] = [];
    const existingLinks = await this.linksFor(request);
    const title = normalizeDevelopmentRequestTitle(input.title);
    if (input.decision !== 'accept' && existingLinks.length === 0)
      await this.saveTriageTitle(request, title);

    if (input.decision === 'accept') {
      if (existingLinks.length > 0) createdLinks.push(...existingLinks);
      else createdLinks.push(await this.createLinkedWork(request, title));
      if (request.status !== 'planned')
        await this.transition(request, 'planned', input.actorRef, input.reason);
    }

    if (input.decision === 'decline' && request.status !== 'declined')
      await this.transition(request, 'declined', input.actorRef, input.reason);

    if (input.decision === 'merge') {
      const target = await this.requests.get(
        {
          id: input.mergeIntoRequestId,
          tenantId: request.tenantId,
          projectId: request.projectId,
        },
        { cache: false },
      );
      if (!target) throw new Error(INVALID_MERGE_TARGET);
      if (target.status === 'withdrawn')
        throw new ParticipantDevelopmentRequestStateError();
      createdLinks.push(
        await this.linkWork(request, {
          type: DEVELOPMENT_REQUEST_WORK_LINK_TYPE,
          id: requiredId(target.id, 'Merge target'),
          canonicalStatus: 'merged',
          metadata: { reason: input.reason },
        }),
      );
      if (request.status !== 'triaged')
        await this.transition(request, 'triaged', input.actorRef, input.reason);
    }

    if (input.decision === 'split') {
      if (!input.split?.length)
        throw new Error('At least one split request is required.');
      const parts = input.split.map((part) => {
        const description = part.description.trim();
        if (!description)
          throw new Error('Split request description is required.');
        const type = part.type ?? request.type;
        if (
          !request.integrationId &&
          (!['bug', 'feature', 'task'].includes(type) ||
            description.length > 8000)
        ) {
          throw new TypeError(
            'Choose a valid participant split type and description.',
          );
        }
        return { description, type };
      });
      const parentId = requiredId(request.id, 'Development Request');
      const origin = `split:${parentId}`;
      const participantOrigins = request.integrationId
        ? []
        : await listParticipantSplitOrigins(this.requests.db, request);
      const unmatchedExisting =
        request.integrationId || participantOrigins.length
          ? await this.requests.list({
              where: {
                tenantId: request.tenantId,
                projectId: request.projectId,
                integrationId: request.integrationId,
                ...(request.integrationId
                  ? { origin }
                  : { id: participantOrigins.map(({ id }) => id) }),
              },
              cache: false,
              orderBy: request.integrationId
                ? 'createdAt ASC'
                : 'createdAt ASC, id ASC',
            })
          : [];
      const occurrences = new Map<string, number>();
      for (const { description, type } of parts) {
        const contentIdentity = JSON.stringify([type, description]);
        const occurrence = occurrences.get(contentIdentity) ?? 0;
        occurrences.set(contentIdentity, occurrence + 1);
        const matches = (candidate: DevelopmentRequest) =>
          candidate.description.trim() === description &&
          candidate.type === type &&
          candidate.requesterId === request.requesterId &&
          candidate.participantId === request.participantId &&
          candidate.visibility === request.visibility &&
          (!!request.integrationId ||
            isParticipantSplitOccurrence(
              request,
              candidate,
              type,
              description,
              occurrence,
            ));
        const canonicalIndex = unmatchedExisting.findIndex(
          (candidate) => candidate.origin === origin && matches(candidate),
        );
        const existingIndex =
          canonicalIndex < 0
            ? unmatchedExisting.findIndex(matches)
            : canonicalIndex;
        if (existingIndex >= 0) {
          splitRequests.push(unmatchedExisting.splice(existingIndex, 1)[0]);
        } else {
          splitRequests.push(
            request.integrationId
              ? await this.requests.createManaged({
                  tenantId: request.tenantId,
                  projectId: request.projectId,
                  integrationId: request.integrationId,
                  requesterId: request.requesterId,
                  participantId: request.participantId || undefined,
                  type,
                  description,
                  evidence: request.getEvidence(),
                  visibility: request.visibility,
                  origin,
                  discussion: input.reason,
                })
              : await (
                  await ParticipantDevelopmentRequestService.create({
                    ...this.requests.options,
                    db: this.requests.db,
                  })
                ).splitFrom(request, {
                  type: type as 'bug' | 'feature' | 'task',
                  description,
                  actorRef: input.actorRef,
                  reason: input.reason,
                  occurrence,
                }),
          );
        }
      }
      if (request.status !== 'triaged')
        await this.transition(request, 'triaged', input.actorRef, input.reason);
    }

    return { request, links: createdLinks, splitRequests };
  }

  private async saveTriageTitle(
    request: DevelopmentRequest,
    title: string | null,
  ): Promise<void> {
    if (title && title !== request.title) {
      request.title = title;
      await request.save();
    }
  }

  private async createLinkedWork(
    request: DevelopmentRequest,
    title: string | null,
  ): Promise<DevelopmentRequestWorkLink> {
    const adapter = this.workAdapter;
    if (!adapter)
      throw new Error('DevelopmentWorkAdapter is required to accept requests.');
    const requestTitle = title ?? request.title;
    const verifiesRequestTitle = adapter.verifiesRequestTitle === true;
    if (requestTitle !== null && !verifiesRequestTitle)
      throw new Error(
        'DevelopmentWorkAdapter cannot verify development request titles.',
      );

    await this.saveTriageTitle(request, title);
    const work = await adapter.createWorkItem({
      request,
      idempotencyKey: `development-request:${request.id}`,
    });
    if (verifiesRequestTitle && work.requestTitle !== requestTitle)
      throw new Error(
        'Development work was created with a different development request title.',
      );
    return this.linkWork(request, work);
  }

  async syncWorkStatus(
    link: DevelopmentRequestWorkLink,
  ): Promise<DevelopmentRequest> {
    const { tenantId, requestId } = link;
    const { request, projectedLink } = await withDevelopmentRequestTransaction(
      this.requests.db,
      tenantId,
      async (tx) => {
        await lockDevelopmentRequests(tx, tenantId, [requestId]);
        const service =
          tx === this.requests.db
            ? this
            : await DevelopmentRequestService.create(
                { ...this.requests.options, db: tx },
                this.workAdapter,
              );
        const request = await service.requests.get(
          { tenantId, id: requestId },
          { cache: false },
        );
        if (!request)
          throw new Error(`Development Request ${requestId} not found.`);
        if (request.status === 'withdrawn')
          return { request, projectedLink: null };
        const current = await service.links.get(
          { tenantId, requestId, id: requiredId(link.id, 'Work link') },
          { cache: false },
        );
        if (!current)
          throw new Error('Development request work link not found.');
        await service.projectWorkStatus(request, current);
        return { request, projectedLink: current };
      },
    );
    if (projectedLink) {
      link.canonicalStatus = projectedLink.canonicalStatus;
      link.metadata = projectedLink.metadata;
      link.lastProjectedAt = projectedLink.lastProjectedAt;
    }
    return request;
  }

  private async projectWorkStatus(
    request: DevelopmentRequest,
    link: DevelopmentRequestWorkLink,
  ): Promise<void> {
    if (!this.workAdapter)
      throw new Error(
        'DevelopmentWorkAdapter is required to project board status.',
      );
    const work = await this.workAdapter.getWorkItem(link);
    link.canonicalStatus = work.canonicalStatus;
    link.metadata = JSON.stringify(work.metadata ?? {});
    link.lastProjectedAt = new Date();
    await link.save();
    const requestLinks = await this.linksFor(request);
    const completed = requestLinks.every((item) =>
      ['done', 'closed', 'completed', 'deployed'].includes(
        item.canonicalStatus.toLowerCase(),
      ),
    );
    const nextStatus = completed ? 'completed' : 'in_progress';
    if (request.status !== nextStatus)
      await this.transition(
        request,
        nextStatus,
        'system',
        `Canonical work status: ${work.canonicalStatus}`,
      );
  }

  private async transition(
    request: DevelopmentRequest,
    status: 'triaged' | 'planned' | 'in_progress' | 'completed' | 'declined',
    actorRef: string,
    reason: string,
  ): Promise<void> {
    const updated = await this.requests.transitionStatus(
      request.tenantId,
      requiredId(request.id, 'Development Request'),
      { status, actorType: 'system', actorId: actorRef, note: reason },
    );
    request.status = updated.status;
  }

  private async linkWork(
    request: DevelopmentRequest,
    work: DevelopmentWorkItem,
  ): Promise<DevelopmentRequestWorkLink> {
    const existing = (
      await withTenant({ tenantId: request.tenantId }, () =>
        this.links.list({
          where: {
            requestId: request.id,
            workItemType: work.type,
            workItemId: work.id,
          },
          limit: 1,
        }),
      )
    )[0];
    if (existing) return existing;
    const link = await withTenant({ tenantId: request.tenantId }, () =>
      this.links.create({
        tenantId: request.tenantId,
        requestId: requiredId(request.id, 'Development Request'),
        workItemType: work.type,
        workItemId: work.id,
        canonicalStatus: work.canonicalStatus,
        providerRef: work.providerRef ?? '',
        metadata: JSON.stringify(work.metadata ?? {}),
        lastProjectedAt: new Date(),
      }),
    );
    await withTenant({ tenantId: request.tenantId }, () => link.save());
    return link;
  }
}

function requiredId(value: string | null | undefined, label: string): string {
  if (!value) throw new Error(`${label} must be saved.`);
  return value;
}
