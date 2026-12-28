import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CONTEXT_SUPERSEDED_EVENT_TYPE,
  clearFactNominationSinks,
  FACT_SCOPED_SOURCE_TYPE,
  FactCollection,
  FactSupersessionConflictError,
  type FactSupersessionEvent,
  getFactRevision,
  registerFactNominationSink,
} from '../index.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';

describe('FactCollection#supersedeFactWithProvenance (#6562)', () => {
  let db: DatabaseInterface;
  let facts: FactCollection;

  beforeEach(async () => {
    clearFactNominationSinks();
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
    facts = await FactCollection.create({ db });
  });

  afterEach(async () => {
    clearFactNominationSinks();
    disableTenancy();
    await db.close?.();
  });

  it('creates a correction successor, marks predecessor superseded, preserves tenant/accessScope, and emits ScopedReferences', async () => {
    const events: FactSupersessionEvent[] = [];
    const dispose = registerFactNominationSink((event) => {
      events.push(event);
    });

    const original = await withTenant({ tenantId: TENANT_A }, () =>
      facts.create({
        textRefined: 'Deployment window runs on Tuesdays.',
        type: 'assertion',
        domain: 'release-ops',
        status: 'active',
        confidence: 0.75,
        accessScope: 'project:apollo',
        tenantId: TENANT_A,
        _skipAutoEmbeddings: true,
      }),
    );

    const receipt = await withTenant({ tenantId: TENANT_A }, () =>
      facts.supersedeFactWithProvenance({
        previousFactId: String(original.id),
        textRefined: 'Deployment window runs on Thursdays at 09:00 UTC.',
        expectedRevision: 1,
        idempotencyKey: 'corr-1',
        actorId: 'user-lead',
        projectId: 'proj-apollo',
        sources: [
          {
            sourceType: '@happyvertical/smrt-projects:ProjectDecision',
            sourceId: 'dec-42',
            revision: 3,
          },
        ],
      }),
    );

    dispose();

    expect(receipt.replay).toBe(false);
    expect(receipt.nominationErrors).toEqual([]);
    expect(receipt.successor.previousFactId).toBe(original.id);
    expect(receipt.successor.evolutionType).toBe('correction');
    expect(receipt.successor.status).toBe('active');
    expect(receipt.successor.tenantId).toBe(TENANT_A);
    expect(receipt.successor.accessScope).toBe('project:apollo');
    expect(getFactRevision(receipt.successor)).toBe(2);

    const reloadedPredecessor = await withTenant({ tenantId: TENANT_A }, () =>
      facts.get({ id: String(original.id) }),
    );
    expect(reloadedPredecessor?.status).toBe('superseded');

    expect(receipt.references).toEqual([
      {
        sourceType: FACT_SCOPED_SOURCE_TYPE,
        sourceId: String(original.id),
        revision: 1,
        label: 'Deployment window runs on Tuesdays.',
      },
      {
        sourceType: FACT_SCOPED_SOURCE_TYPE,
        sourceId: String(receipt.successor.id),
        revision: 2,
        label: 'Deployment window runs on Thursdays at 09:00 UTC.',
      },
      {
        sourceType: '@happyvertical/smrt-projects:ProjectDecision',
        sourceId: 'dec-42',
        revision: 3,
      },
    ]);

    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe(CONTEXT_SUPERSEDED_EVENT_TYPE);
    expect(events[0]?.successorFactId).toBe(String(receipt.successor.id));
  });

  it('replays idempotently on matching idempotencyKey and rejects stale revisions or conflicting corrections', async () => {
    const original = await withTenant({ tenantId: TENANT_A }, () =>
      facts.create({
        textRefined: 'API rate limit is 60 rpm.',
        status: 'active',
        tenantId: TENANT_A,
        _skipAutoEmbeddings: true,
      }),
    );

    let sinkCalls = 0;
    registerFactNominationSink(() => {
      sinkCalls += 1;
    });

    const first = await withTenant({ tenantId: TENANT_A }, () =>
      facts.supersedeFactWithProvenance({
        previousFactId: String(original.id),
        textRefined: 'API rate limit is 120 rpm.',
        expectedRevision: 1,
        idempotencyKey: 'rate-limit-fix',
      }),
    );
    expect(first.replay).toBe(false);
    expect(sinkCalls).toBe(1);

    const replay = await withTenant({ tenantId: TENANT_A }, () =>
      facts.supersedeFactWithProvenance({
        previousFactId: String(original.id),
        textRefined: 'API rate limit is 120 rpm.',
        expectedRevision: 1,
        idempotencyKey: 'rate-limit-fix',
      }),
    );
    expect(replay.replay).toBe(true);
    expect(replay.successor.id).toBe(first.successor.id);
    expect(sinkCalls).toBe(1);

    // Conflicting text with the same idempotencyKey must fail closed.
    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        facts.supersedeFactWithProvenance({
          previousFactId: String(original.id),
          textRefined: 'API rate limit is 999 rpm.',
          idempotencyKey: 'rate-limit-fix',
        }),
      ),
    ).rejects.toBeInstanceOf(FactSupersessionConflictError);

    // Second distinct supersession against already-superseded original must fail closed.
    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        facts.supersedeFactWithProvenance({
          previousFactId: String(original.id),
          textRefined: 'API rate limit is 240 rpm.',
          expectedRevision: 1,
        }),
      ),
    ).rejects.toBeInstanceOf(FactSupersessionConflictError);
  });

  it('never rolls back a confirmed correction when a post-commit nomination sink throws', async () => {
    registerFactNominationSink(() => {
      throw new Error('downstream nomination queue unavailable');
    });

    const original = await withTenant({ tenantId: TENANT_A }, () =>
      facts.create({
        textRefined: 'Primary region is us-west-1.',
        status: 'active',
        tenantId: TENANT_A,
        _skipAutoEmbeddings: true,
      }),
    );

    const receipt = await withTenant({ tenantId: TENANT_A }, () =>
      facts.supersedeFactWithProvenance({
        previousFactId: String(original.id),
        textRefined: 'Primary region is us-east-2.',
        expectedRevision: 1,
      }),
    );

    expect(receipt.nominationErrors).toEqual([
      'downstream nomination queue unavailable',
    ]);

    const reloadedPredecessor = await withTenant({ tenantId: TENANT_A }, () =>
      facts.get({ id: String(original.id) }),
    );
    const reloadedSuccessor = await withTenant({ tenantId: TENANT_A }, () =>
      facts.get({ id: String(receipt.successor.id) }),
    );
    expect(reloadedPredecessor?.status).toBe('superseded');
    expect(reloadedSuccessor?.status).toBe('active');
    expect(reloadedSuccessor?.textRefined).toBe('Primary region is us-east-2.');
  });
});
