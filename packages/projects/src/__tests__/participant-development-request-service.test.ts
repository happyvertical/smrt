import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  TenantIsolationError,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DevelopmentRequestHistoryCollection } from '../collections/DevelopmentRequestHistories.js';
import { DevelopmentRequestCollection } from '../collections/DevelopmentRequests.js';
import { ProjectIntegrationCollection } from '../collections/ProjectIntegrations.js';
import {
  participantRequestIds,
  participantSplitRequestKey,
} from '../development-request-identity.js';
import { DevelopmentRequestWorkLinkCollection } from '../models/delivery-control-plane.js';
import {
  DevelopmentRequestService,
  type DevelopmentWorkAdapter,
} from '../services/development-request-service.js';
import {
  ParticipantDevelopmentRequestConflictError,
  ParticipantDevelopmentRequestService,
  ParticipantDevelopmentRequestStateError,
  ParticipantDevelopmentRequestUnavailableError,
} from '../services/participant-development-request-service.js';

const [tenantA, tenantB, projectA, projectB, userA, userB] = Array.from(
  { length: 6 },
  () => randomUUID(),
);
const input = {
  tenantId: tenantA,
  projectId: projectA,
  requesterId: userA,
  requestKey: 'key-a',
  type: 'feature' as const,
  description: 'Add a useful feature',
};
const accept = {
  decision: 'accept' as const,
  actorRef: 'triager',
  reason: 'Fits scope',
};
const canonicalWork = {
  type: 'Issue',
  id: 'issue-42',
  canonicalStatus: 'planned',
};

describe('participant development request intake', () => {
  let db: DatabaseInterface;
  beforeEach(async () => {
    db = await getTestDatabase(
      process.env.SMRT_TEST_POSTGRES_URL
        ? { type: 'postgres', url: process.env.SMRT_TEST_POSTGRES_URL }
        : { type: 'sqlite', url: ':memory:' },
    );
  });
  afterEach(async () => {
    disableTenancy();
    await db.query(
      'DELETE FROM development_request_work_links WHERE tenant_id IN (?, ?)',
      tenantA,
      tenantB,
    );
    await db.query(
      'DELETE FROM development_request_histories WHERE request_id IN (SELECT id FROM development_requests WHERE requester_id IN (?, ?))',
      userA,
      userB,
    );
    await db.query(
      'DELETE FROM development_requests WHERE requester_id IN (?, ?)',
      userA,
      userB,
    );
    await db.query(
      'DELETE FROM project_integration_audits WHERE tenant_id = ?',
      tenantA,
    );
    await db.query(
      'DELETE FROM project_integrations WHERE tenant_id = ?',
      tenantA,
    );
    await db.close?.();
  });

  it('stores truthful participant provenance and retries without duplicate history', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const first = await service.submit(input);
    const retry = await service.submit(input);
    expect(retry.id).toBe(first.id);
    expect(first.integrationId).toBeNull();
    expect(first.origin).toBe('participant');
    expect(first.visibility).toBe('requester');
    const history = await (
      await DevelopmentRequestHistoryCollection.create({ db })
    ).listForRequest(input.tenantId, first.id!);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      actorType: 'participant',
      actorId: userA,
      toStatus: 'submitted',
    });
  });

  it('scopes keys to tenant, project and requester and rejects changed payload', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const first = await service.submit(input);
    for (const changed of [
      { tenantId: tenantB },
      { projectId: projectB },
      { requesterId: userB },
    ]) {
      expect((await service.submit({ ...input, ...changed })).id).not.toBe(
        first.id,
      );
    }
    await expect(
      service.submit({ ...input, description: 'Different content' }),
    ).rejects.toMatchObject({
      name: 'ParticipantDevelopmentRequestConflictError',
    });
  });

  it('rejects foreign active tenant and malformed public inputs', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    enableTenancy({ mode: 'required' });
    await expect(
      withTenant({ tenantId: tenantB }, () => service.submit(input)),
    ).rejects.toThrow();
    for (const bad of [
      { requesterId: '' },
      { type: 'unknown' },
      { description: '' },
      { visibility: 'unknown' },
    ]) {
      await expect(
        withTenant({ tenantId: tenantA }, () =>
          service.submit({ ...input, ...bad } as never),
        ),
      ).rejects.toThrow();
    }
  });

  function failHistoryWriteOnce() {
    const original = db.transaction!.bind(db);
    return vi.spyOn(db, 'transaction').mockImplementationOnce((callback) =>
      original(async (tx) =>
        callback(
          new Proxy(tx, {
            get(target, property) {
              if (property === 'query')
                return (sql: string, ...params: unknown[]) => {
                  if (sql.includes('INSERT INTO development_request_histories'))
                    throw new Error('history failed');
                  return target.query(sql, ...params);
                };
              const value = Reflect.get(target, property);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          }),
        ),
      ),
    );
  }

  it('rolls request creation back if history fails on its transaction executor', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const transactionSpy = failHistoryWriteOnce();
    await expect(service.submit(input)).rejects.toThrow('history failed');
    transactionSpy.mockRestore();
    const rows = await db.query(
      'SELECT id FROM development_requests WHERE requester_id = ?',
      userA,
    );
    expect(rows.rows).toHaveLength(0);
    expect((await service.submit(input)).id).toBeTruthy();
  });

  it('rolls withdrawal back if history fails on its transaction executor', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const submitted = await service.submit(input);
    const transactionSpy = failHistoryWriteOnce();
    await expect(
      service.withdraw({ ...input, requestId: submitted.id! }),
    ).rejects.toThrow('history failed');
    transactionSpy.mockRestore();
    expect(await service.submit(input)).toMatchObject({ status: 'submitted' });
    expect(
      await service.withdraw({ ...input, requestId: submitted.id! }),
    ).toMatchObject({ status: 'withdrawn' });
  });

  it('keeps managed creation requiring an integration', async () => {
    const requests = await DevelopmentRequestCollection.create({ db });
    await expect(
      requests.createManaged({ ...input, integrationId: '' }),
    ).rejects.toThrow('require an integration');
  });

  it('edits, clears and withdraws while replay still identifies the original submission', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const initial = { ...input, title: '  Export client data  ' };
    const submitted = await service.submit(initial);
    const identity = { ...input, requestId: submitted.id! };
    expect(submitted.title).toBe('Export client data');
    expect(submitted.toPublicJSON()).not.toHaveProperty('intakeFingerprint');
    await expect(
      service.submit({ ...initial, title: 'Another title' }),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestConflictError);
    const edited = await service.update({
      ...identity,
      title: '  Export all data ',
      type: 'bug',
      description: '  Preserve names in exports  ',
    });
    expect(edited).toMatchObject({
      id: submitted.id,
      requesterId: submitted.requesterId,
      participantId: submitted.participantId,
      origin: submitted.origin,
      integrationId: null,
      title: 'Export all data',
      type: 'bug',
      description: 'Preserve names in exports',
    });

    const edit = {
      ...identity,
      type: 'task' as const,
      description: 'Document exports',
    };
    expect(await service.update(edit)).toMatchObject({ title: null });
    expect(await service.update(edit)).toMatchObject({ title: null });
    expect(await service.submit(initial)).toMatchObject({
      id: submitted.id,
      title: null,
      description: edit.description,
    });
    await expect(service.submit(edit)).rejects.toBeInstanceOf(
      ParticipantDevelopmentRequestConflictError,
    );
    expect(await service.withdraw(identity)).toMatchObject({
      id: submitted.id,
      status: 'withdrawn',
      description: edit.description,
    });
    await expect(service.withdraw(identity)).rejects.toBeInstanceOf(
      ParticipantDevelopmentRequestStateError,
    );
    await expect(service.update(edit)).rejects.toBeInstanceOf(
      ParticipantDevelopmentRequestStateError,
    );
    expect(await service.submit(initial)).toMatchObject({
      id: submitted.id,
      status: 'withdrawn',
    });
    const histories = await DevelopmentRequestHistoryCollection.create({ db });
    const history = await histories.listForRequest(tenantA, submitted.id!);
    expect(history).toHaveLength(4);
    expect(
      history.filter(
        (record) =>
          record.fromStatus === 'submitted' && record.toStatus === 'submitted',
      ),
    ).toHaveLength(2);
    expect(history).toContainEqual(
      expect.objectContaining({
        fromStatus: 'submitted',
        toStatus: 'withdrawn',
        actorType: 'participant',
        actorId: userA,
      }),
    );
  });

  it('keeps pre-upgrade untitled requests readable and replayable after the first edit', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const submitted = await service.submit(input);
    await db.query(
      'UPDATE development_requests SET intake_fingerprint = NULL WHERE id = ?',
      submitted.id,
    );
    expect(await service.submit({ ...input, title: '  ' })).toMatchObject({
      id: submitted.id,
      title: null,
    });
    const triage = await DevelopmentRequestService.create({ db });
    await triage.triage(submitted, {
      ...accept,
      decision: 'decline',
      title: 'Title after migration',
    });
    expect(await service.submit(input)).toMatchObject({
      id: submitted.id,
      title: 'Title after migration',
    });

    const legacyInput = { ...input, requestKey: 'second-legacy' };
    const legacy = await service.submit(legacyInput);
    await db.query(
      'UPDATE development_requests SET intake_fingerprint = NULL WHERE id = ?',
      legacy.id,
    );
    await service.update({
      ...legacyInput,
      requestId: legacy.id!,
      title: 'Edited title',
      description: 'Revised details',
    });
    expect(await service.submit(legacyInput)).toMatchObject({
      id: legacy.id,
      title: 'Edited title',
      description: 'Revised details',
    });
  });

  it('protects ownership, active tenant, project and processed or derived requests', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const submitted = await service.submit(input);
    const identity = { ...input, requestId: submitted.id! };
    enableTenancy({ mode: 'required' });
    for (const changes of [
      { tenantId: tenantB },
      { tenantId: 'invalid' },
      { projectId: projectB },
      { requesterId: userB },
      { requestId: randomUUID() },
      { requestId: 'invalid' },
    ]) {
      await expect(
        withTenant({ tenantId: tenantA }, () =>
          service.update({ ...identity, ...changes }),
        ),
      ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestUnavailableError);
      await expect(
        withTenant({ tenantId: tenantA }, () =>
          service.withdraw({ ...identity, ...changes }),
        ),
      ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestUnavailableError);
    }
    await expect(
      withTenant({ tenantId: tenantB }, () => service.withdraw(identity)),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestUnavailableError);
    await withTenant({ tenantId: tenantA }, async () => {
      for (const malformed of [
        { title: 42 },
        { title: 'a'.repeat(241) },
        { type: 'unknown' },
        { description: '  ' },
      ]) {
        await expect(
          service.update({ ...identity, ...malformed } as never),
        ).rejects.toBeInstanceOf(TypeError);
      }
      expect(
        await service.update({ ...identity, title: 'A'.repeat(240) }),
      ).toMatchObject({ title: 'A'.repeat(240) });
      const triage = await DevelopmentRequestService.create({ db });
      const result = await triage.triage(submitted, {
        ...accept,
        decision: 'split',
        split: [{ description: 'A derived request' }],
      });
      const integrations = await ProjectIntegrationCollection.create({ db });
      const { integration } = await integrations.provision({
        tenantId: tenantA,
        projectId: projectA,
        name: 'Project integration',
        capabilities: ['requests:create'],
      });
      const requests = await DevelopmentRequestCollection.create({ db });
      const managed = await requests.createManaged({
        ...input,
        integrationId: integration.id!,
        origin: 'participant',
      });
      const mergeTarget = await service.submit({
        ...input,
        requestKey: 'merge-target',
      });
      const mergeSource = await service.submit({
        ...input,
        requestKey: 'merge-source',
      });
      const linked = await service.submit({ ...input, requestKey: 'linked' });
      const links = await DevelopmentRequestWorkLinkCollection.create({ db });
      const link = await links.create({
        tenantId: tenantA,
        requestId: linked.id!,
        workItemType: canonicalWork.type,
        workItemId: canonicalWork.id,
      });
      await link.save();
      await triage.triage(mergeSource, {
        ...accept,
        decision: 'merge',
        mergeIntoRequestId: mergeTarget.id!,
      });
      for (const request of [
        result.request,
        result.splitRequests[0],
        managed,
        mergeTarget,
        linked,
      ]) {
        await expect(
          service.update({ ...identity, requestId: request.id! }),
        ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
        await expect(
          service.withdraw({ ...identity, requestId: request.id! }),
        ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
      }
      if (db.engine === 'postgres') {
        await expect(
          service.withdraw({
            ...identity,
            requestId: mergeTarget.id!.toUpperCase(),
          }),
        ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
      }
    });
  });

  it('rejects a stale withdrawn source or target and leaves terminal projection alone', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const withdrawn = await service.submit(input);
    const source = await service.submit({ ...input, requestKey: 'source' });
    await service.withdraw({ ...input, requestId: withdrawn.id! });
    const adapter = {
      createWorkItem: vi.fn(async () => canonicalWork),
      getWorkItem: vi.fn(async () => canonicalWork),
    };
    const triage = await DevelopmentRequestService.create({ db }, adapter);
    await expect(
      triage.triage(withdrawn, { ...accept, title: 'Stale title' }),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
    expect(adapter.createWorkItem).not.toHaveBeenCalled();
    await expect(
      triage.triage(source, {
        ...accept,
        title: 'Rejected title',
        decision: 'merge',
        mergeIntoRequestId: withdrawn.id!,
      }),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
    await expect(
      service.splitFrom(withdrawn, {
        type: 'task',
        description: 'Stale split',
        reason: accept.reason,
        actorRef: accept.actorRef,
        occurrence: 0,
      }),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
    expect(
      await service.submit({ ...input, requestKey: 'source' }),
    ).toMatchObject({ title: null, status: 'submitted' });
    expect(await triage.linksFor(source)).toEqual([]);

    // A legacy or separately inserted link cannot revive an already withdrawn request.
    const links = await DevelopmentRequestWorkLinkCollection.create({ db });
    const link = await withTenant({ tenantId: tenantA }, async () => {
      const created = await links.create({
        tenantId: tenantA,
        requestId: withdrawn.id!,
        workItemType: canonicalWork.type,
        workItemId: canonicalWork.id,
      });
      await created.save();
      return created;
    });
    expect(await triage.syncWorkStatus(link)).toMatchObject({
      status: 'withdrawn',
      title: null,
    });
    expect(adapter.getWorkItem).not.toHaveBeenCalled();
    const requests = await DevelopmentRequestCollection.create({ db });
    await expect(
      requests.transitionStatus(tenantA, withdrawn.id!, {
        status: 'planned',
        actorType: 'system',
      }),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
  });

  it('serializes a racing withdrawal against triage, which consumes the latest saved details', async () => {
    const participant = await ParticipantDevelopmentRequestService.create({
      db,
    });
    const stale = await participant.submit(input);
    const identity = { ...input, requestId: stale.id! };
    await participant.update({
      ...identity,
      title: 'Requester title',
      description: 'New details',
    });
    const started = Promise.withResolvers<void>();
    const proceed = Promise.withResolvers<void>();
    const createWorkItem = vi.fn(async () => {
      started.resolve();
      await proceed.promise;
      return { ...canonicalWork, requestTitle: 'Operator title' };
    });
    const triage = await DevelopmentRequestService.create(
      { db },
      {
        verifiesRequestTitle: true,
        createWorkItem,
        getWorkItem: async () => canonicalWork,
      },
    );

    const accepted = triage.triage(stale, {
      ...accept,
      title: '  Operator title  ',
    });
    await Promise.race([started.promise, accepted]);
    const withdrawal = expect(
      participant.withdraw(identity),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
    proceed.resolve();
    expect(await accepted).toMatchObject({
      request: { title: 'Operator title', status: 'planned' },
    });
    await withdrawal;
    expect(createWorkItem).toHaveBeenCalledWith({
      request: expect.objectContaining({
        title: 'Operator title',
        description: 'New details',
      }),
      idempotencyKey: `development-request:${stale.id}`,
    });
    expect(await triage.triage(stale, accept)).toMatchObject({
      request: { title: 'Operator title' },
    });
    expect(
      await triage.triage(stale, { ...accept, title: 'Conflicting retry' }),
    ).toMatchObject({
      request: { title: 'Operator title' },
    });
    expect(
      await triage.triage(stale, {
        ...accept,
        decision: 'decline',
        title: 'Conflicting decline title',
      }),
    ).toMatchObject({
      request: { title: 'Operator title', status: 'declined' },
    });
    expect(await participant.submit(input)).toMatchObject({
      title: 'Operator title',
    });
    expect(createWorkItem).toHaveBeenCalledTimes(1);
  });

  it('rolls back on adapter failure and joins caller-owned transactions', async () => {
    const participant = await ParticipantDevelopmentRequestService.create({
      db,
    });
    const original = await participant.submit({
      ...input,
      title: 'Initial title',
    });
    const identity = { ...input, requestId: original.id! };
    const createWorkItem = vi
      .fn(async () => ({ ...canonicalWork, requestTitle: 'Operator title' }))
      .mockRejectedValueOnce(new Error('adapter failed'));
    const adapter: DevelopmentWorkAdapter = {
      verifiesRequestTitle: true,
      createWorkItem,
      getWorkItem: async () => canonicalWork,
    };
    const triage = await DevelopmentRequestService.create({ db }, adapter);
    await expect(
      triage.triage(original, { ...accept, title: 'Operator title' }),
    ).rejects.toThrow('adapter failed');
    expect(
      await participant.submit({ ...input, title: 'Initial title' }),
    ).toMatchObject({ title: 'Initial title', status: 'submitted' });
    expect(await triage.linksFor(original)).toEqual([]);

    await expect(
      db.transaction!(async (tx) => {
        const transactionParticipant =
          await ParticipantDevelopmentRequestService.create({ db: tx });
        const transactionTriage = await DevelopmentRequestService.create(
          { db: tx },
          adapter,
        );
        await transactionParticipant.update({
          ...identity,
          title: 'Edited in transaction',
          description: 'Edited inside transaction',
        });
        const result = await transactionTriage.triage(original, {
          ...accept,
          title: 'Operator title',
        });
        expect(result.request).toMatchObject({
          title: 'Operator title',
          description: 'Edited inside transaction',
          status: 'planned',
        });
        throw new Error('caller rolled back');
      }),
    ).rejects.toThrow('caller rolled back');
    expect(
      await participant.submit({ ...input, title: 'Initial title' }),
    ).toMatchObject({
      title: 'Initial title',
      description: input.description,
      status: 'submitted',
    });
    expect(await triage.linksFor(original)).toEqual([]);
    const histories = await DevelopmentRequestHistoryCollection.create({ db });
    expect(await histories.listForRequest(tenantA, original.id!)).toHaveLength(
      1,
    );

    const result = await triage.triage(original, {
      ...accept,
      title: 'Operator title',
    });
    expect(result.request).toMatchObject({
      title: 'Operator title',
      status: 'planned',
    });
    expect(createWorkItem.mock.calls).toHaveLength(3);
    await expect(participant.update(identity)).rejects.toBeInstanceOf(
      ParticipantDevelopmentRequestStateError,
    );
  });

  it('detects the original title on an external replay after local rollback', async () => {
    const participant = await ParticipantDevelopmentRequestService.create({
      db,
    });
    const original = await participant.submit(input);
    const created = new Map<
      string,
      { requestTitle: string | null } & typeof canonicalWork
    >();
    const adapter: DevelopmentWorkAdapter = {
      verifiesRequestTitle: true,
      async createWorkItem({ request, idempotencyKey }) {
        const existing = created.get(idempotencyKey);
        if (existing) return existing;
        const work = { ...canonicalWork, requestTitle: request.title };
        created.set(idempotencyKey, work);
        return work;
      },
      getWorkItem: async () => canonicalWork,
    };
    await expect(
      db.transaction!(async (tx) => {
        const triage = await DevelopmentRequestService.create(
          { db: tx },
          adapter,
        );
        await triage.triage(original, {
          ...accept,
          title: 'Original external title',
        });
        throw new Error('caller rolled back');
      }),
    ).rejects.toThrow('caller rolled back');

    const triage = await DevelopmentRequestService.create({ db }, adapter);
    await expect(
      triage.triage(original, { ...accept, title: 'Conflicting retry' }),
    ).rejects.toThrow('different development request title');
    await expect(triage.triage(original, accept)).rejects.toThrow(
      'different development request title',
    );
    expect(await triage.linksFor(original)).toEqual([]);
    expect(await participant.submit(input)).toMatchObject({
      title: null,
      status: 'submitted',
    });
    await expect(
      triage.triage(original, { ...accept, title: 'Original external title' }),
    ).resolves.toMatchObject({
      request: { title: 'Original external title', status: 'planned' },
      links: [{ workItemId: canonicalWork.id }],
    });
    expect(created.size).toBe(1);
  });

  it('keeps legacy adapters available for untitled requests and refuses unsupported titles before creation', async () => {
    const participant = await ParticipantDevelopmentRequestService.create({
      db,
    });
    const request = await participant.submit(input);
    const createWorkItem = vi.fn(async () => canonicalWork);
    const triage = await DevelopmentRequestService.create(
      { db },
      { createWorkItem, getWorkItem: async () => canonicalWork },
    );
    await expect(
      triage.triage(request, { ...accept, title: 'Unsupported title' }),
    ).rejects.toThrow('cannot verify development request titles');
    expect(createWorkItem).not.toHaveBeenCalled();
    expect(await participant.submit(input)).toMatchObject({
      title: null,
      status: 'submitted',
    });
    await expect(triage.triage(request, accept)).resolves.toMatchObject({
      request: { title: null, status: 'planned' },
    });
    expect(createWorkItem).toHaveBeenCalledTimes(1);

    const untitled = await participant.submit({
      ...input,
      requestKey: 'opted-in-untitled',
    });
    const verifiedCreation = vi
      .fn<DevelopmentWorkAdapter['createWorkItem']>(async () => ({
        ...canonicalWork,
        requestTitle: null,
      }))
      .mockResolvedValueOnce(canonicalWork);
    const verified = await DevelopmentRequestService.create(
      { db },
      {
        verifiesRequestTitle: true,
        createWorkItem: verifiedCreation,
        getWorkItem: async () => canonicalWork,
      },
    );
    await expect(verified.triage(untitled, accept)).rejects.toThrow(
      'different development request title',
    );
    expect(await verified.linksFor(untitled)).toEqual([]);
    await expect(verified.triage(untitled, accept)).resolves.toMatchObject({
      request: { title: null, status: 'planned' },
    });
  });

  it('preserves persisted split provenance and triager history across reordered retries', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const created = await service.submit(input);
    const parentRequests = await DevelopmentRequestCollection.create({ db });
    const request = await withTenant({ tenantId: tenantA }, () =>
      parentRequests.get({ id: created.id! }),
    );
    if (!request) throw new Error('Parent request was not persisted.');
    request.participantId = userB;
    request.setEvidence([
      { url: 'https://example.com/evidence', label: 'Original report' },
    ]);
    await withTenant({ tenantId: tenantA }, () => request.save());
    const triage = await DevelopmentRequestService.create({ db });
    const split = {
      decision: 'split' as const,
      actorRef: 'triager',
      reason: 'Separate scope',
      split: [
        { description: 'First feature', type: 'feature' },
        { description: 'Second bug', type: 'bug' },
      ],
    };
    const result = await triage.triage(request, split);
    expect(result.splitRequests).toHaveLength(2);
    const requests = await DevelopmentRequestCollection.create({ db });
    const histories = await DevelopmentRequestHistoryCollection.create({ db });
    for (const child of result.splitRequests) {
      const reloaded = await withTenant({ tenantId: tenantA }, () =>
        requests.get({ id: child.id! }),
      );
      expect(reloaded).toMatchObject({
        tenantId: tenantA,
        projectId: projectA,
        integrationId: null,
        requesterId: userA,
        participantId: userB,
        origin: `split:${request.id}`,
        discussion: split.reason,
        visibility: request.visibility,
      });
      expect(reloaded?.getEvidence()).toEqual(request.getEvidence());
      const history = await histories.listForRequest(tenantA, child.id!);
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        actorType: 'system',
        actorId: 'triager',
        note: split.reason,
        toStatus: 'submitted',
      });
    }
    const retry = await triage.triage(request, {
      ...split,
      split: [...split.split].reverse(),
    });
    expect(retry.splitRequests.map((part) => part.id)).toEqual(
      result.splitRequests.map((part) => part.id).reverse(),
    );
    const persisted = await withTenant({ tenantId: tenantA }, () =>
      requests.list({ where: { origin: `split:${request.id}` } }),
    );
    expect(persisted).toHaveLength(2);
  });

  it('uses the persisted parent ID for direct split identity and withdrawal eligibility', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const parent = await service.submit(input);
    const parentId = parent.id!;
    const split = {
      type: 'task' as const,
      description: 'Derived request',
      reason: 'Separate scope',
      actorRef: 'triager',
      occurrence: 0,
    };
    // PostgreSQL accepts uppercase spellings of both request and tenant UUIDs.
    if (db.engine === 'postgres') {
      parent.id = parentId.toUpperCase();
      parent.tenantId = tenantA.toUpperCase();
    }
    const first = await withTenant({ tenantId: parent.tenantId }, () =>
      service.splitFrom(parent, split),
    );
    parent.id = parentId;
    parent.tenantId = tenantA;
    expect(first.origin).toBe(`split:${parentId}`);
    await expect(
      service.withdraw({ ...input, requestId: parentId }),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
    expect((await service.splitFrom(parent, split)).id).toBe(first.id);
  });

  it('blocks withdrawal and replays an existing mixed-case split from before the upgrade', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const parent = await service.submit(input);
    const originalId = parent.id!;
    const legacyParentId = originalId.replace(/[a-f]/, (letter) =>
      letter.toUpperCase(),
    );
    const split = {
      type: 'task' as const,
      description: 'Historic derived request',
      reason: 'Separate scope',
      actorRef: 'historic-triager',
      occurrence: 0,
    };
    // Use the old key and persisted origin directly, independently of new split behavior.
    const origin = `split:${legacyParentId}`;
    const { id, historyId } = participantRequestIds({
      ...input,
      origin,
      requestKey: participantSplitRequestKey(
        legacyParentId,
        split.type,
        split.description,
        split.occurrence,
      ),
    });
    await db.query(
      `INSERT INTO development_requests
       (id, slug, context, tenant_id, project_id, requester_id, participant_id,
        type, description, visibility, origin, discussion, status)
       VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, 'requester', ?, ?, 'submitted')`,
      id,
      `participant-${id}`,
      tenantA,
      projectA,
      userA,
      userA,
      split.type,
      split.description,
      origin,
      split.reason,
    );
    await db.query(
      `INSERT INTO development_request_histories
       (id, slug, context, tenant_id, request_id, from_status, to_status, actor_type,
        actor_id, note)
       VALUES (?, ?, '', ?, ?, '', 'submitted', 'system', ?, ?)`,
      historyId,
      `participant-${historyId}`,
      tenantA,
      id,
      split.actorRef,
      split.reason,
    );

    await expect(
      service.withdraw({ ...input, requestId: originalId }),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
    expect(await service.splitFrom(parent, split)).toMatchObject({
      id,
      origin,
    });
    const triage = await DevelopmentRequestService.create({ db });
    const result = await triage.triage(parent, {
      decision: 'split',
      actorRef: 'second-triager',
      reason: 'Retried with updated notes',
      split: [{ type: split.type, description: split.description }],
    });
    expect(result.splitRequests).toMatchObject([{ id, origin }]);
    const children = await db.query(
      `SELECT id, origin FROM development_requests
       WHERE tenant_id = ? AND project_id = ? AND lower(origin) = ?`,
      tenantA,
      projectA,
      `split:${originalId}`,
    );
    expect(children.rows).toEqual([{ id, origin }]);
    const histories = await DevelopmentRequestHistoryCollection.create({ db });
    const history = await histories.listForRequest(tenantA, id);
    expect(history).toMatchObject([
      { id: historyId, actorId: split.actorRef, note: split.reason },
    ]);
  });

  it('ignores split-like origins outside the exact participant lineage', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const parent = await service.submit(input);
    const parentId = parent.id!;
    const origin = `split:${parentId.toUpperCase()}`;
    const base = {
      tenantId: tenantA,
      projectId: projectA,
      requesterId: userA,
      participantId: userA,
      origin,
    };
    for (const row of [
      { ...base, origin: `SPLIT:${parentId.toUpperCase()}` },
      { ...base, tenantId: tenantB },
      { ...base, projectId: projectB },
      { ...base, requesterId: userB },
      { ...base, participantId: userB },
    ]) {
      const id = randomUUID();
      await db.query(
        `INSERT INTO development_requests
         (id, slug, context, tenant_id, project_id, requester_id, participant_id, origin)
         VALUES (?, ?, '', ?, ?, ?, ?, ?)`,
        id,
        `participant-${id}`,
        row.tenantId,
        row.projectId,
        row.requesterId,
        row.participantId,
        row.origin,
      );
    }
    await expect(
      service.withdraw({ ...input, requestId: parentId }),
    ).resolves.toMatchObject({ status: 'withdrawn' });
  });

  it('requires reconciliation when a historical split hashed a mixed-case tenant UUID', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const tenantId = `a${tenantA.slice(1)}`;
    const historicalTenantId = `A${tenantId.slice(1)}`;
    const parent = await service.submit({ ...input, tenantId });
    const origin = `split:${parent.id}`;
    const split = {
      type: 'task' as const,
      description: 'Historical work needing review',
      reason: 'Separate scope',
      actorRef: 'historic-triager',
      occurrence: Number.MAX_SAFE_INTEGER - 1,
    };
    const { id, historyId } = participantRequestIds({
      ...input,
      tenantId: historicalTenantId,
      origin,
      requestKey: participantSplitRequestKey(
        parent.id!,
        split.type,
        split.description,
        split.occurrence,
      ),
    });
    await db.query(
      `INSERT INTO development_requests
       (id, slug, context, tenant_id, project_id, requester_id, participant_id,
        type, description, visibility, origin, discussion, status)
       VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, 'requester', ?, ?, 'submitted')`,
      id,
      `participant-${id}`,
      db.engine === 'postgres' ? historicalTenantId : tenantId,
      projectA,
      userA,
      userA,
      split.type,
      split.description,
      origin,
      split.reason,
    );
    await db.query(
      `INSERT INTO development_request_histories
       (id, slug, context, tenant_id, request_id, from_status, to_status, actor_type,
        actor_id, note)
       VALUES (?, ?, '', ?, ?, '', 'submitted', 'system', ?, ?)`,
      historyId,
      `participant-${historyId}`,
      tenantId,
      id,
      split.actorRef,
      split.reason,
    );
    await expect(service.splitFrom(parent, split)).rejects.toThrow(
      /requires reconciliation/,
    );
    const triage = await DevelopmentRequestService.create({ db });
    await expect(
      triage.triage(parent, {
        decision: 'split',
        actorRef: 'triager',
        reason: 'Retry',
        split: [{ type: split.type, description: split.description }],
      }),
    ).rejects.toBeInstanceOf(ParticipantDevelopmentRequestStateError);
    if (db.engine === 'postgres') {
      parent.tenantId = historicalTenantId;
      await expect(
        withTenant({ tenantId: tenantB }, () =>
          service.splitFrom(parent, split),
        ),
      ).rejects.toBeInstanceOf(TenantIsolationError);
      await expect(
        withTenant({ tenantId }, () => service.splitFrom(parent, split)),
      ).resolves.toMatchObject({ id, origin, tenantId });
      await expect(
        withTenant({ tenantId: historicalTenantId }, () =>
          service.splitFrom(parent, split),
        ),
      ).resolves.toMatchObject({ id, origin, tenantId });
      parent.tenantId = tenantId;
    }
    const children = await db.query(
      `SELECT id, tenant_id FROM development_requests WHERE tenant_id = ? AND origin = ?`,
      tenantId,
      origin,
    );
    expect(children.rows).toEqual([{ id, tenant_id: tenantId }]);
    const histories = await db.query(
      `SELECT h.id FROM development_request_histories h
       JOIN development_requests r ON r.id = h.request_id
       WHERE r.tenant_id = ? AND r.origin = ?`,
      tenantId,
      origin,
    );
    expect(histories.rows).toEqual([{ id: historyId }]);
    expect(await service.submit({ ...input, tenantId })).toMatchObject({
      status: 'submitted',
    });
    await expect(
      service.splitFrom(parent, {
        ...split,
        description: 'Separate unambiguous work',
      }),
    ).resolves.toMatchObject({ origin });
  });

  it.skipIf(!process.env.SMRT_TEST_POSTGRES_URL)(
    'prefers the exact historical tenant spelling when canonical and historical splits coexist',
    async () => {
      const service = await ParticipantDevelopmentRequestService.create({ db });
      const tenantId = `a${tenantA.slice(1)}`;
      const historicalTenantId = `A${tenantId.slice(1)}`;
      const parent = await service.submit({ ...input, tenantId });
      const split = {
        type: 'task' as const,
        description: 'Work with two historical split identities',
        reason: 'Canonical reason',
        actorRef: 'triager',
        occurrence: 0,
      };
      const canonical = await service.splitFrom(parent, split);
      const origin = `split:${parent.id}`;
      const reason = 'Original mixed-case reason';
      const { id, historyId } = participantRequestIds({
        ...input,
        tenantId: historicalTenantId,
        origin,
        requestKey: participantSplitRequestKey(
          parent.id!,
          split.type,
          split.description,
          split.occurrence,
        ),
      });
      await db.query(
        `INSERT INTO development_requests
         (id, slug, context, tenant_id, project_id, requester_id, participant_id,
          type, description, evidence, visibility, origin, discussion, status)
         SELECT ?, ?, context, ?, project_id, requester_id, participant_id,
                type, description, evidence, visibility, origin, ?, status
         FROM development_requests WHERE tenant_id = ? AND id = ?`,
        id,
        `participant-${id}`,
        historicalTenantId,
        reason,
        tenantId,
        canonical.id,
      );
      await db.query(
        `INSERT INTO development_request_histories
         (id, slug, context, tenant_id, request_id, from_status, to_status, actor_type,
          actor_id, note)
         VALUES (?, ?, '', ?, ?, '', 'submitted', 'system', ?, ?)`,
        historyId,
        `participant-${historyId}`,
        tenantId,
        id,
        split.actorRef,
        reason,
      );

      parent.tenantId = historicalTenantId;
      await expect(
        withTenant({ tenantId: historicalTenantId }, () =>
          service.splitFrom(parent, { ...split, reason }),
        ),
      ).resolves.toMatchObject({ id, discussion: reason, tenantId });
      parent.tenantId = tenantId;
      await expect(service.splitFrom(parent, split)).resolves.toMatchObject({
        id: canonical.id,
        discussion: split.reason,
      });

      const children = await db.query(
        'SELECT id, discussion FROM development_requests WHERE tenant_id = ? AND origin = ?',
        tenantId,
        origin,
      );
      expect(children.rows).toHaveLength(2);
      expect(children.rows).toEqual(
        expect.arrayContaining([
          { id, discussion: reason },
          { id: canonical.id, discussion: split.reason },
        ]),
      );
      const history = await db.query(
        `SELECT h.request_id, h.note FROM development_request_histories h
         JOIN development_requests r ON r.id = h.request_id
         WHERE r.tenant_id = ? AND r.origin = ?`,
        tenantId,
        origin,
      );
      expect(history.rows).toHaveLength(2);
      expect(history.rows).toEqual(
        expect.arrayContaining([
          { request_id: id, note: reason },
          { request_id: canonical.id, note: split.reason },
        ]),
      );
    },
  );

  it('replays a verified high occurrence and can insert an adjacent known occurrence', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const parent = await service.submit(input);
    const split = {
      type: 'task' as const,
      description: 'Sparse split',
      reason: 'Separate scope',
      actorRef: 'triager',
      occurrence: Number.MAX_SAFE_INTEGER - 1,
    };
    const first = await service.splitFrom(parent, split);
    expect((await service.splitFrom(parent, split)).id).toBe(first.id);
    const adjacent = await service.splitFrom(parent, {
      ...split,
      occurrence: Number.MAX_SAFE_INTEGER,
    });
    expect(adjacent.id).not.toBe(first.id);
    expect((await service.splitFrom(parent, split)).id).toBe(first.id);
  });

  it('validates every participant split type before inserting any child', async () => {
    const service = await ParticipantDevelopmentRequestService.create({ db });
    const request = await service.submit(input);
    const triage = await DevelopmentRequestService.create({ db });
    await expect(
      triage.triage(request, {
        decision: 'split',
        actorRef: 'triager',
        reason: 'Separate scope',
        split: [
          { description: 'Valid first part', type: 'feature' },
          { description: 'Invalid second part', type: 'unknown' },
        ],
      }),
    ).rejects.toThrow('valid participant split');
    const requests = await DevelopmentRequestCollection.create({ db });
    const children = await withTenant({ tenantId: tenantA }, () =>
      requests.list({ where: { origin: `split:${request.id}` } }),
    );
    expect(children).toHaveLength(0);
    const reloaded = await withTenant({ tenantId: tenantA }, () =>
      requests.get({ id: request.id! }),
    );
    expect(reloaded?.status).toBe('submitted');
    expect(
      await (
        await DevelopmentRequestHistoryCollection.create({ db })
      ).listForRequest(tenantA, request.id!),
    ).toHaveLength(1);
  });

  it('keeps identical duplicate parts separate and stable on retry', async () => {
    const request = await (
      await ParticipantDevelopmentRequestService.create({ db })
    ).submit(input);
    const triage = await DevelopmentRequestService.create({ db });
    const split = {
      decision: 'split' as const,
      actorRef: 'triager',
      reason: 'Two occurrences',
      split: [
        { description: 'Same content', type: 'feature' },
        { description: 'Same content', type: 'feature' },
      ],
    };
    const first = await triage.triage(request, split);
    expect(new Set(first.splitRequests.map((child) => child.id)).size).toBe(2);
    const retry = await triage.triage(request, split);
    expect(retry.splitRequests.map((child) => child.id)).toEqual(
      first.splitRequests.map((child) => child.id),
    );
  });
});
