import { describe, expect, it } from 'vitest';
import {
  createScopedCheckpointState,
  deduplicateScopedReferences,
  isScopedCheckpointState,
  type ReferenceViewer,
  resolveScopedReferencesForViewer,
  type ScopedReference,
  type ScopedReferenceResolver,
} from '../scoped-reference.js';
import {
  openAiRun,
  readAiRunCheckpoint,
  saveAiRunCheckpoint,
} from '../system/ai-run-lifecycle.js';
import { ensureSystemTables } from '../system/bootstrap.js';
import { getTestDatabase } from '../testing/database.js';
import { fieldLabelMessageKey, modelLabelMessageKey } from '../ui-metadata.js';

describe('ScopedReference and viewer resolution (#6562)', () => {
  const viewer: ReferenceViewer = {
    tenantId: 'tenant-alpha',
    principalId: 'user-1',
    projectId: 'proj-1',
    permissions: ['decisions.read'],
  };

  it('deduplicates references by (sourceType, sourceId) keeping latest revision', () => {
    const refs = deduplicateScopedReferences([
      { sourceType: 'decision', sourceId: 'dec-1', revision: 1, label: 'v1' },
      { sourceType: 'pr', sourceId: 'pr-9', revision: 'r1' },
      { sourceType: 'decision', sourceId: 'dec-1', revision: 2, label: 'v2' },
    ]);

    expect(refs).toEqual([
      { sourceType: 'pr', sourceId: 'pr-9', revision: 'r1' },
      { sourceType: 'decision', sourceId: 'dec-1', revision: 2, label: 'v2' },
    ]);
  });

  it('resolves permitted references, marks stale revisions, and strips payloads on denied/revoked sources', async () => {
    const refs: ScopedReference[] = [
      { sourceType: 'decision', sourceId: 'dec-allowed', revision: 1 },
      { sourceType: 'decision', sourceId: 'dec-revoked', revision: 3 },
      { sourceType: 'secret', sourceId: 'sec-1', revision: 1 },
    ];

    const decisionResolver: ScopedReferenceResolver<{ body: string }> = async (
      v,
      reference,
    ) => {
      if (reference.sourceId === 'dec-revoked') {
        return {
          reference,
          permitted: false,
          reason: 'unauthorized',
          // Even if a buggy resolver included summary/value on a denied verdict,
          // resolveScopedReferencesForViewer must strip them!
          summary: 'RESTRICTED_SECRET_DECISION',
          value: { body: 'TOP_SECRET' },
        };
      }
      expect(v.principalId).toBe('user-1');
      return {
        reference,
        permitted: true,
        currentRevision: 2,
        summary: 'Use PostgreSQL BIGINT minor units',
        value: { body: 'Use PostgreSQL BIGINT minor units' },
      };
    };

    const resolved = await resolveScopedReferencesForViewer(viewer, refs, {
      decision: decisionResolver,
    });

    expect(resolved).toHaveLength(3);
    expect(resolved[0]).toEqual({
      reference: {
        sourceType: 'decision',
        sourceId: 'dec-allowed',
        revision: 1,
      },
      permitted: true,
      stale: true,
      currentRevision: 2,
      summary: 'Use PostgreSQL BIGINT minor units',
      value: { body: 'Use PostgreSQL BIGINT minor units' },
    });

    expect(resolved[1]).toEqual({
      reference: {
        sourceType: 'decision',
        sourceId: 'dec-revoked',
        revision: 3,
      },
      permitted: false,
      reason: 'unauthorized',
    });
    expect(resolved[1]?.summary).toBeUndefined();
    expect(resolved[1]?.value).toBeUndefined();

    expect(resolved[2]).toEqual({
      reference: {
        sourceType: 'secret',
        sourceId: 'sec-1',
        revision: 1,
      },
      permitted: false,
      reason: 'unresolvable',
    });
  });

  it('fails closed when viewer identity is missing or resolver throws', async () => {
    const refs: ScopedReference[] = [
      { sourceType: 'doc', sourceId: 'doc-1', revision: 1 },
    ];
    const invalidViewer = {
      tenantId: 'tenant-alpha',
      principalId: '   ',
    } as ReferenceViewer;

    const denied = await resolveScopedReferencesForViewer(
      invalidViewer,
      refs,
      async () => ({
        reference: refs[0]!,
        permitted: true,
        summary: 'should not leak',
      }),
    );
    expect(denied[0]?.permitted).toBe(false);
    expect(denied[0]?.summary).toBeUndefined();

    const thrown = await resolveScopedReferencesForViewer(
      viewer,
      refs,
      async () => {
        throw new Error('upstream acl failure');
      },
    );
    expect(thrown[0]).toEqual({
      reference: refs[0],
      permitted: false,
      reason: 'unauthorized',
    });
  });

  it('composes ScopedCheckpointState cleanly inside existing AiRunCheckpoint.state', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    try {
      await ensureSystemTables(db);
      const scopedState = createScopedCheckpointState(
        { step: 'awaiting-review', prNumber: 42 },
        [
          {
            sourceType: '@happyvertical/smrt-projects:PullRequest',
            sourceId: 'pr-42',
            revision: 'rev-1',
          },
        ],
      );
      const run = await openAiRun(
        { db, tenantId: 'tenant-alpha', usageTracking: true },
        {
          type: 'workflow',
          durable: true,
          definitionKey: 'projects.task-attempt',
          checkpoint: { state: { step: 'starting', prNumber: 0 } },
        },
      );

      await saveAiRunCheckpoint(db, run.id, {
        expectedRevision: 0,
        state: scopedState,
      });

      const loaded = await readAiRunCheckpoint(db, run.id, {
        tenantId: 'tenant-alpha',
      });
      expect(loaded).not.toBeNull();
      expect(isScopedCheckpointState(loaded?.state)).toBe(true);
      if (
        isScopedCheckpointState<{ step: string; prNumber: number }>(
          loaded?.state,
        )
      ) {
        expect(loaded.state.version).toBe(1);
        expect(loaded.state.state).toEqual({
          step: 'awaiting-review',
          prNumber: 42,
        });
        expect(loaded.state.references).toEqual([
          {
            sourceType: '@happyvertical/smrt-projects:PullRequest',
            sourceId: 'pr-42',
            revision: 'rev-1',
          },
        ]);
      }
    } finally {
      await db.close?.();
    }
  });

  it('derives UI localization message keys for both @happyvertical/smrt-* and @happyvertical/smrter', () => {
    expect(
      fieldLabelMessageKey('@happyvertical/smrter:SmrterDailyLog', 'windowKey'),
    ).toBe('smrter.fields.SmrterDailyLog.windowKey.label');
    expect(modelLabelMessageKey('@happyvertical/smrter:SmrterDailyLog')).toBe(
      'smrter.models.SmrterDailyLog.label',
    );
  });
});
