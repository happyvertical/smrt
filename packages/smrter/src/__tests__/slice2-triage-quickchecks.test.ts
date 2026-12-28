import { createHash } from 'node:crypto';
import {
  appendAiRunEvent,
  ensureSystemTables,
  finishAiRun,
  getTestDatabase,
  listAiEvaluations,
  openAiRun,
  type ReferenceViewer,
} from '@happyvertical/smrt-core';
import { FactCollection } from '@happyvertical/smrt-facts';
import { SmrtJobCollection } from '@happyvertical/smrt-jobs';
import {
  AgentPersonaCollection,
  DirectiveActivationDeniedError,
  DirectiveApprovalService,
  DirectiveProposalCollection,
  FeedbackCollection,
  principalFromPermissions,
} from '@happyvertical/smrt-personas';
import {
  DevelopmentRequestCollection,
  IssueCollection,
  PROJECT_SOURCE_TYPES,
  ProjectCollection,
} from '@happyvertical/smrt-projects';
import {
  ProjectDecisionCollection,
  ProjectGovernanceEventCollection,
  ProjectGovernanceService,
  ProjectQuestionCollection,
  ProjectQuestionEffectCollection,
  ProjectQuestionsService,
  ProjectWaitingItemCollection,
} from '@happyvertical/smrt-projects/questions';
import {
  definePrompt,
  PromptOverrideCollection,
} from '@happyvertical/smrt-prompts';
import {
  disableTenancy,
  enableTenancy,
  TenantIsolationError,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildStructuralEnvelope,
  clearModelGapNominationSinks,
  computeTriageFingerprint,
  createManagedProjectIssueAdapter,
  createSmrterTriageReflectionPrincipal,
  DailyLogService,
  defaultRungForTriageCategory,
  FORBIDDEN_RUNG2_PERMISSIONS,
  type ModelGapNomination,
  QuickCheckService,
  registerModelGapNominationSink,
  SmrterTriageItem,
  SmrterTriageItemCollection,
  smrterProjectReadPermission,
  TriageService,
} from '../server.js';
import { triageRungBadgeVariant } from '../svelte/types.js';
import { sha256Hex } from '../utils/sha256.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const OWNER_A = '33333333-3333-4333-8333-333333333333';

const FRAMEWORK_REPAIR_PROMPT = definePrompt({
  key: 'smrt.slice2.structuredExtraction',
  template: 'Extract structured tasks for {scope}.',
  ai: { profile: 'fast', temperature: 0.0 },
});

async function insertAiUsageRow(
  db: DatabaseInterface,
  input: {
    id: string;
    tenantId: string | null;
    provider?: string;
    model?: string;
    operation?: string;
    className?: string | null;
    promptKey?: string | null;
    templateHash?: string | null;
    tierRequested?: string | null;
    tierResolved?: string | null;
    runId?: string | null;
    attempt?: number;
    duration?: number;
    tags?: Record<string, unknown>;
    createdAt: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO _smrt_ai_usage (
       id, provider, model, operation, prompt_tokens, completion_tokens,
       total_tokens, estimated_cost, duration, class_name, tenant_id, tags,
       created_at, prompt_key, tier_requested, tier_resolved, run_id, call_id,
       entry_call_id, template_hash, attempt
     ) VALUES (
       $1, $2, $3, $4, 120, 80, 200, 0.002, $5, $6, $7, $8,
       $9, $10, $11, $12, $13, $1, $1, $14, $15
     )`,
    input.id,
    input.provider ?? 'openai',
    input.model ?? 'gpt-4o-mini',
    input.operation ?? 'message',
    input.duration ?? 250,
    input.className ??
      '@happyvertical/smrt-projects:ProjectWorkingContextService',
    input.tenantId,
    JSON.stringify(input.tags ?? {}),
    input.createdAt.toISOString(),
    input.promptKey ?? null,
    input.tierRequested ?? 'fast',
    input.tierResolved ?? input.tierRequested ?? 'fast',
    input.runId ?? null,
    input.templateHash ?? 'a1b2c3d4e5f60718',
    input.attempt ?? 1,
  );
}

describe('Slice 2 periodic triage ladder & Quick Checks (#6563)', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    clearModelGapNominationSinks();
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await ensureSystemTables(db);
    enableTenancy();
  });

  afterEach(async () => {
    clearModelGapNominationSinks();
    disableTenancy();
    await db.close?.();
  });

  it('pins pure browser-safe sha256Hex against node:crypto and validates SmrterTriageItem guards', async () => {
    for (const sample of [
      '',
      'abc',
      'The quick brown fox jumps over the lazy dog',
      'Multi-block UTF-8 payload 🚀 Peldaño · Hallazgos de triaje '.repeat(6),
    ]) {
      expect(sha256Hex(sample)).toBe(
        createHash('sha256').update(sample, 'utf8').digest('hex'),
      );
    }

    expect(defaultRungForTriageCategory('bug')).toBe(1);
    expect(defaultRungForTriageCategory('instruction')).toBe(2);
    expect(defaultRungForTriageCategory('tier-drift')).toBe(3);
    expect(defaultRungForTriageCategory('model-gap')).toBe(4);
    expect(triageRungBadgeVariant(1)).toBe('error');
    expect(triageRungBadgeVariant(2)).toBe('warning');
    expect(triageRungBadgeVariant(3)).toBe('info');
    expect(triageRungBadgeVariant(4)).toBe('neutral');

    const collection = await SmrterTriageItemCollection.create({ db });
    const item = await withTenant({ tenantId: TENANT_A }, async () => {
      const created = await collection.create({
        tenantId: TENANT_A,
        scope: 'project:proj-1',
        projectId: 'proj-1',
        category: 'bug',
        packageOrClass: '@happyvertical/smrt-jobs:SmrtJob',
        promptKey: '',
        failureCode: 'JOB_TIMEOUT',
        occurrences: 2,
        windowRate: 0.4,
        baselineRate: 0.1,
      });
      await created.save();
      return created;
    });

    expect(item.fingerprint).toBe(
      computeTriageFingerprint({
        scope: 'project:proj-1',
        category: 'bug',
        packageOrClass: '@happyvertical/smrt-jobs:SmrtJob',
        promptKey: '',
        failureCode: 'JOB_TIMEOUT',
      }),
    );
    expect(item.recordProcessedSignals(['sig-1', 'sig-2', 'sig-1'])).toEqual([
      'sig-1',
      'sig-2',
    ]);
    expect(item.recordProcessedSignals(['sig-2'])).toEqual([]);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        collection.create({
          tenantId: TENANT_A,
          scope: '',
          category: 'bug',
        }),
      ),
    ).rejects.toThrow(/scope/);
  });

  it('rolls up 2-window job timeouts and repair loops (1 issue in Window 1, incremented in Window 2, 0 duplicates) and enforces dismiss/snooze tombstones with 5x rate-spike reopen', async () => {
    const projects = await ProjectCollection.create({ db });
    const issues = await IssueCollection.create({ db });
    const jobs = await SmrtJobCollection.create({ db });
    const triage = await TriageService.create({ db });

    const nominations: ModelGapNomination[] = [];
    registerModelGapNominationSink((nom) => {
      nominations.push(nom);
    });

    const project = await withTenant({ tenantId: TENANT_A }, async () => {
      const created = await projects.create({
        tenantId: TENANT_A,
        title: 'Slice 2 Rollup Project',
        description: 'Validates 2-window dedup and tombstones.',
      });
      await created.save();
      return created;
    });
    const projectId = String(project.id);

    // --- Window 1 (2026-12-26): 1 timed-out job out of 10 jobs (10% baseline) + 2 multi-attempt repair calls ---
    await withTenant({ tenantId: TENANT_A }, async () => {
      for (let idx = 1; idx <= 9; idx += 1) {
        const okJob = await jobs.create({
          tenantId: TENANT_A,
          queue: 'default',
          objectType: '@happyvertical/smrt-projects:WorkItem',
          method: 'sync',
          args: { projectId },
          status: 'completed',
          attempts: 1,
          completedAt: new Date('2026-12-26T10:00:00.000Z'),
        });
        await okJob.save();
      }
      const timedOutJob = await jobs.create({
        tenantId: TENANT_A,
        queue: 'default',
        objectType: '@happyvertical/smrt-projects:WorkItem',
        method: 'sync',
        args: { projectId },
        status: 'failed',
        attempts: 3,
        maxAttempts: 3,
        lastError: 'Job execution timed out after 300000ms',
        completedAt: new Date('2026-12-26T11:00:00.000Z'),
      });
      await timedOutJob.save();
    });

    await insertAiUsageRow(db, {
      id: 'usage-w1-repair-1',
      tenantId: TENANT_A,
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      templateHash: 'deadbeef12345678',
      attempt: 2,
      tags: { projectId },
      createdAt: new Date('2026-12-26T12:00:00.000Z'),
    });
    await insertAiUsageRow(db, {
      id: 'usage-w1-repair-2',
      tenantId: TENANT_A,
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      templateHash: 'deadbeef12345678',
      attempt: 3,
      tags: { projectId },
      createdAt: new Date('2026-12-26T12:05:00.000Z'),
    });

    const w1 = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-26',
      now: new Date('2026-12-26T18:00:00.000Z'),
    });
    expect(w1.issuesFiledCount).toBe(1);
    expect(w1.createdCount).toBe(2); // 1 bug (JOB_TIMEOUT) + 1 model-gap (repair-loop)
    expect(nominations).toHaveLength(1);
    expect(nominations[0]?.failureCode).toBe('repair-loop');

    const w1Issues = await withTenant({ tenantId: TENANT_A }, () =>
      issues.list({ where: { tenantId: TENANT_A } }),
    );
    expect(w1Issues).toHaveLength(1);
    const filedIssueId = String(w1Issues[0]!.id);

    // Replay Window 1 -> strictly idempotent, 0 duplicate issues, 0 double-counting!
    const w1Replay = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-26',
      now: new Date('2026-12-26T18:30:00.000Z'),
    });
    expect(w1Replay.issuesFiledCount).toBe(0);
    expect(w1Replay.updatedCount).toBe(0);

    const bugItemW1 = w1.items.find((i) => i.category === 'bug')!;
    const gapItemW1 = w1.items.find((i) => i.category === 'model-gap')!;
    expect(bugItemW1.occurrences).toBe(1);
    expect(bugItemW1.windowRate).toBeCloseTo(0.1, 5);
    expect(bugItemW1.getDestinationRef()?.sourceId).toBe(filedIssueId);
    expect(gapItemW1.occurrences).toBe(2);

    // --- Window 2 (2026-12-27): 2 more job timeouts + 1 more repair-loop call -> increments occurrences, 0 duplicate issues! ---
    await withTenant({ tenantId: TENANT_A }, async () => {
      for (let idx = 1; idx <= 8; idx += 1) {
        const okJob = await jobs.create({
          tenantId: TENANT_A,
          queue: 'default',
          objectType: '@happyvertical/smrt-projects:WorkItem',
          method: 'sync',
          args: { projectId },
          status: 'completed',
          attempts: 1,
          completedAt: new Date('2026-12-27T09:00:00.000Z'),
        });
        await okJob.save();
      }
      for (let idx = 1; idx <= 2; idx += 1) {
        const failJob = await jobs.create({
          tenantId: TENANT_A,
          queue: 'default',
          objectType: '@happyvertical/smrt-projects:WorkItem',
          method: 'sync',
          args: { projectId },
          status: 'failed',
          attempts: 3,
          maxAttempts: 3,
          lastError: `Timeout waiting for worker response (${idx})`,
          completedAt: new Date(`2026-12-27T10:0${idx}:00.000Z`),
        });
        await failJob.save();
      }
    });
    await insertAiUsageRow(db, {
      id: 'usage-w2-repair-1',
      tenantId: TENANT_A,
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      templateHash: 'deadbeef12345678',
      attempt: 2,
      tags: { projectId },
      createdAt: new Date('2026-12-27T11:00:00.000Z'),
    });

    const w2 = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });
    expect(w2.issuesFiledCount).toBe(0);
    expect(w2.updatedCount).toBe(2);

    const w2Issues = await withTenant({ tenantId: TENANT_A }, () =>
      issues.list({ where: { tenantId: TENANT_A } }),
    );
    expect(w2Issues).toHaveLength(1); // Strictly 0 duplicate issues!

    const bugItemW2 = w2.items.find((i) => i.category === 'bug')!;
    const gapItemW2 = w2.items.find((i) => i.category === 'model-gap')!;
    expect(bugItemW2.occurrences).toBe(3); // 1 (W1) + 2 (W2)
    expect(bugItemW2.getEvidenceRefs()).toHaveLength(3);
    expect(gapItemW2.occurrences).toBe(3); // 2 (W1) + 1 (W2)

    // --- Dismiss tombstone suppression in Window 3 (2026-12-28) when rate stays below 5x baseline (0.10 -> 0.20) ---
    await triage.dismissItem(TENANT_A, bugItemW2.fingerprint);
    await withTenant({ tenantId: TENANT_A }, async () => {
      const closedIssue = await issues.findOne({
        where: { id: filedIssueId, tenantId: TENANT_A },
      });
      closedIssue!.state = 'closed';
      await closedIssue!.save();

      for (let idx = 1; idx <= 4; idx += 1) {
        const okJob = await jobs.create({
          tenantId: TENANT_A,
          objectType: '@happyvertical/smrt-projects:WorkItem',
          method: 'sync',
          args: { projectId },
          status: 'completed',
          attempts: 1,
          completedAt: new Date('2026-12-28T09:00:00.000Z'),
        });
        await okJob.save();
      }
      const lowRateFail = await jobs.create({
        tenantId: TENANT_A,
        objectType: '@happyvertical/smrt-projects:WorkItem',
        method: 'sync',
        args: { projectId },
        status: 'failed',
        attempts: 3,
        lastError: 'Operation timed out',
        completedAt: new Date('2026-12-28T10:00:00.000Z'),
      });
      await lowRateFail.save();
    });

    const w3 = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-28',
      now: new Date('2026-12-28T12:00:00.000Z'),
    });
    expect(w3.suppressedCount).toBe(1);
    expect(w3.reopenedCount).toBe(0);
    expect(w3.items.find((i) => i.category === 'bug')?.status).toBe(
      'dismissed',
    );

    // --- 5x rate-spike reopen in Window 4 (2026-12-29): 6 timeouts out of 8 jobs (0.75 >= 5 * 0.10, samples 8 >= 5) ---
    await withTenant({ tenantId: TENANT_A }, async () => {
      for (let idx = 1; idx <= 2; idx += 1) {
        const okJob = await jobs.create({
          tenantId: TENANT_A,
          objectType: '@happyvertical/smrt-projects:WorkItem',
          method: 'sync',
          args: { projectId },
          status: 'completed',
          attempts: 1,
          completedAt: new Date('2026-12-29T08:00:00.000Z'),
        });
        await okJob.save();
      }
      for (let idx = 1; idx <= 6; idx += 1) {
        const spikeFail = await jobs.create({
          tenantId: TENANT_A,
          objectType: '@happyvertical/smrt-projects:WorkItem',
          method: 'sync',
          args: { projectId },
          status: 'failed',
          attempts: 3,
          lastError: `Spike timeout #${idx}`,
          completedAt: new Date(`2026-12-29T09:0${idx}:00.000Z`),
        });
        await spikeFail.save();
      }
    });

    const w4 = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-29',
      now: new Date('2026-12-29T12:00:00.000Z'),
    });
    expect(w4.reopenedCount).toBe(1);
    const reopenedBug = w4.items.find((i) => i.category === 'bug')!;
    expect(reopenedBug.status).toBe('open');
    expect(reopenedBug.occurrences).toBe(9); // 3 + 6 (suppressed W3 was not added)

    const reopenedIssue = await withTenant({ tenantId: TENANT_A }, () =>
      issues.findOne({ where: { id: filedIssueId, tenantId: TENANT_A } }),
    );
    expect(reopenedIssue?.state).toBe('open');

    // --- Snooze suppression before expiry, natural reopen after expiry ---
    await triage.snoozeItem(
      TENANT_A,
      reopenedBug.fingerprint,
      '2026-12-30T18:00:00.000Z',
    );
    await withTenant({ tenantId: TENANT_A }, async () => {
      const snoozedFail = await jobs.create({
        tenantId: TENANT_A,
        objectType: '@happyvertical/smrt-projects:WorkItem',
        method: 'sync',
        args: { projectId },
        status: 'failed',
        attempts: 3,
        lastError: 'Timed out while snoozed',
        completedAt: new Date('2026-12-30T12:00:00.000Z'),
      });
      await snoozedFail.save();
    });
    const w5Snoozed = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-30',
      now: new Date('2026-12-30T13:00:00.000Z'),
    });
    expect(w5Snoozed.suppressedCount).toBe(1);
    expect(w5Snoozed.items.find((i) => i.category === 'bug')?.status).toBe(
      'snoozed',
    );

    await withTenant({ tenantId: TENANT_A }, async () => {
      const postSnoozeFail = await jobs.create({
        tenantId: TENANT_A,
        objectType: '@happyvertical/smrt-projects:WorkItem',
        method: 'sync',
        args: { projectId },
        status: 'failed',
        attempts: 3,
        lastError: 'Timed out after snooze expired',
        completedAt: new Date('2026-12-31T10:00:00.000Z'),
      });
      await postSnoozeFail.save();
    });
    const w6AfterSnooze = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-31',
      now: new Date('2026-12-31T12:00:00.000Z'),
    });
    expect(w6AfterSnooze.items.find((i) => i.category === 'bug')?.status).toBe(
      'open',
    );
  });

  it('supports ManagedProjectClient DevelopmentRequest filing adapter for Rung 1', async () => {
    const devRequests = await DevelopmentRequestCollection.create({ db });
    const createRequestSpy = vi.fn(
      async (input: {
        type: 'bug' | 'feature';
        title?: string | null;
        description: string;
      }) =>
        withTenant({ tenantId: TENANT_A }, async () => {
          const req = await devRequests.create({
            tenantId: TENANT_A,
            projectId: 'proj-managed-1',
            requesterId: OWNER_A,
            type: input.type,
            title: input.title ?? 'Managed bug',
            description: input.description,
          });
          await req.save();
          return req;
        }),
    );

    const triage = await TriageService.create(
      { db },
      {
        issueFilingAdapter: createManagedProjectIssueAdapter({
          createRequest: createRequestSpy as never,
        }),
      },
    );

    await insertAiUsageRow(db, {
      id: 'managed-blocked-1',
      tenantId: TENANT_A,
      operation: 'blocked',
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      tags: {
        projectId: 'proj-managed-1',
        missingCapability: 'json-schema',
      },
      createdAt: new Date('2026-12-27T10:00:00.000Z'),
    });

    const pass = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId: 'proj-managed-1',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });
    expect(pass.issuesFiledCount).toBe(1);
    expect(createRequestSpy).toHaveBeenCalledTimes(1);
    expect(pass.items[0]?.getDestinationRef()?.sourceType).toBe(
      PROJECT_SOURCE_TYPES.developmentRequest,
    );
  });

  it('enforces zero-PII StructuralEnvelope in smrt-internals mode, stripping tenant IDs, custom prompt keys, source IDs, and exception prose', async () => {
    const jobs = await SmrtJobCollection.create({ db });
    const filedEnvelopes: unknown[] = [];
    const triage = await TriageService.create(
      { db },
      {
        issueFilingAdapter: {
          async fileIssue(req) {
            filedEnvelopes.push(req);
            return {
              destinationRef: {
                sourceType: '@happyvertical/smrter:StructuralIssue',
                sourceId: 'SMRT-STRUCT-1',
                revision: 1,
              },
            };
          },
        },
      },
    );

    // Direct unit check on buildStructuralEnvelope with poisoned inputs:
    const directEnvelope = buildStructuralEnvelope({
      windowKey: '2026-12-27',
      packageOrClass: 'AcmeSecretCustomerBot',
      promptKey: 'acme.customer.secretPromptKey',
      templateHash: 'not-a-valid-hex-hash-with-secret-token',
      failureCode:
        'Customer alice@acme.com token sk-live-9999 failed in tenant-xyz',
      category: 'bug',
      capabilityFlags: ['json-schema', 'secret-tenant-flag'],
      counts: { totalCalls: 4, matchingSignals: 2 },
    });
    expect(directEnvelope.packageOrClass).toBe('external');
    expect(directEnvelope.promptKey).toBe('');
    expect(directEnvelope.templateHash).toBeNull();
    expect(directEnvelope.failureCode).toBe('SMRT_ERROR');
    expect(directEnvelope.capabilityFlags).toEqual(['json-schema']);

    // Seed a tenant-owned row (must be completely ignored by smrt-internals)
    // AND global (tenantId: null) signals carrying sensitive strings in exception prose, custom prompt keys, and source IDs.
    await insertAiUsageRow(db, {
      id: 'tenant-secret-call-id-001',
      tenantId: TENANT_A,
      promptKey: 'acme.tenantA.privatePrompt',
      operation: 'blocked',
      tags: { missingCapability: 'vision' },
      createdAt: new Date('2026-12-27T11:00:00.000Z'),
    });

    await insertAiUsageRow(db, {
      id: 'global-source-call-secret-777',
      tenantId: null,
      className: 'CustomUserAppClass',
      promptKey: 'custom.user.unregisteredPrompt',
      templateHash: 'aabbccdd11223344',
      operation: 'blocked',
      tags: {
        missingCapability: 'tool-calling',
        userId: 'user-secret-pii-555',
        personaId: 'persona-secret-pii-666',
        rawPrompt: 'My SSN is 000-11-2222',
      },
      createdAt: new Date('2026-12-27T11:10:00.000Z'),
    });

    await insertAiUsageRow(db, {
      id: 'global-framework-call-888',
      tenantId: null,
      className: '@happyvertical/smrter:DailyLogService',
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      templateHash: '1122334455667788',
      attempt: 2,
      tags: {
        capabilities: ['structured-output'],
        exceptionMessage: 'Secret customer payload leak attempt',
      },
      createdAt: new Date('2026-12-27T11:15:00.000Z'),
    });

    const globalFailJob = await jobs.create({
      id: '99999999-8888-4777-8666-555555555555',
      tenantId: null,
      objectType: '@happyvertical/smrt-projects:WorkItem',
      method: 'sync',
      status: 'failed',
      attempts: 3,
      lastError:
        'Timeout connecting to customer alice@secretcorp.example with token sk-secret-abc123',
      completedAt: new Date('2026-12-27T11:20:00.000Z'),
    });
    // Ensure tenant_id is explicitly NULL on the global job row.
    await globalFailJob.save();
    await db.query(
      'UPDATE _smrt_jobs SET tenant_id = NULL WHERE id = $1',
      String(globalFailJob.id),
    );

    const internalsPass = await triage.runTriagePass({
      mode: 'smrt-internals',
      tenantId: null,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });

    expect(internalsPass.structuralEnvelopes.length).toBeGreaterThanOrEqual(3);

    const rawDbRows = await db.query(
      'SELECT * FROM smrter_triage_items WHERE tenant_id IS NULL',
    );
    const serializedBoundary = JSON.stringify({
      envelopes: internalsPass.structuralEnvelopes,
      filed: filedEnvelopes,
      nominations: internalsPass.modelGapNominations,
      dbRows: Array.isArray(rawDbRows) ? rawDbRows : rawDbRows.rows,
    });

    // Zero PII / zero custom prompt keys / zero exception prose / zero raw source IDs / zero tenant IDs!
    for (const forbidden of [
      TENANT_A,
      'acme.tenantA.privatePrompt',
      'CustomUserAppClass',
      'custom.user.unregisteredPrompt',
      'user-secret-pii-555',
      'persona-secret-pii-666',
      '000-11-2222',
      'global-source-call-secret-777',
      'global-framework-call-888',
      '99999999-8888-4777-8666-555555555555',
      'alice@secretcorp.example',
      'sk-secret-abc123',
      'Secret customer payload leak attempt',
    ]) {
      expect(serializedBoundary).not.toContain(forbidden);
    }

    // Framework-owned identifiers and structural codes ARE preserved:
    expect(serializedBoundary).toContain(FRAMEWORK_REPAIR_PROMPT.key);
    expect(serializedBoundary).toContain(
      '@happyvertical/smrter:DailyLogService',
    );
    expect(serializedBoundary).toContain('JOB_TIMEOUT');
    expect(serializedBoundary).toContain('missing-capability');
  });

  it('creates pending Rung-2 DirectiveProposals under an unprivileged principal that cannot activate directives, and emits Rung-3 tier-drift recommendations', async () => {
    const personas = await AgentPersonaCollection.create({ db });
    const feedback = await FeedbackCollection.create({ db });
    const proposals = await DirectiveProposalCollection.create({ db });
    const overrides = await PromptOverrideCollection.create({ db });
    const approvalService = new DirectiveApprovalService({ db });

    // Rejects constructing TriageService with an over-privileged Rung-2 principal:
    for (const forbiddenSlug of FORBIDDEN_RUNG2_PERMISSIONS) {
      await expect(
        TriageService.create(
          { db },
          {
            reflectionPrincipal: principalFromPermissions([forbiddenSlug], {
              id: 'bad-principal',
            }),
          },
        ),
      ).rejects.toThrow(/must not hold privileged permission/);
    }

    const triage = await TriageService.create({ db });
    const rung2Principal = triage.getReflectionPrincipal(TENANT_A);
    for (const forbiddenSlug of FORBIDDEN_RUNG2_PERMISSIONS) {
      expect(rung2Principal.can(forbiddenSlug)).toBe(false);
    }
    expect(
      createSmrterTriageReflectionPrincipal(TENANT_A).can(
        'personas.activate-directive',
      ),
    ).toBe(false);

    const persona = await withTenant({ tenantId: TENANT_A }, async () => {
      const p = await personas.create({
        tenantId: TENANT_A,
        name: 'Triage Reviewer Persona',
        agentClass: '@happyvertical/smrt-agents:Agent',
        runAsUserId: OWNER_A,
        instructions: 'Respond concisely with verified references.',
      });
      await p.save();

      const fb1 = await feedback.create({
        tenantId: TENANT_A,
        personaId: String(p.id),
        agentClass: '@happyvertical/smrt-agents:Agent',
        signalType: 'correction',
        source: 'human',
        correlationId: 'call-neg-1',
        correction: 'Always include the exact commit SHA in handoff summaries.',
        created_at: new Date('2026-12-27T13:15:00.000Z'),
        metadata: JSON.stringify({
          projectId: 'proj-rung23',
          promptKey: FRAMEWORK_REPAIR_PROMPT.key,
        }),
      });
      await fb1.save();
      const fb2 = await feedback.create({
        tenantId: TENANT_A,
        personaId: String(p.id),
        agentClass: '@happyvertical/smrt-agents:Agent',
        signalType: 'reject',
        source: 'human',
        correlationId: 'call-neg-2',
        comment: 'Missing commit SHA reference.',
        created_at: new Date('2026-12-27T13:20:00.000Z'),
        metadata: JSON.stringify({
          projectId: 'proj-rung23',
          promptKey: FRAMEWORK_REPAIR_PROMPT.key,
        }),
      });
      await fb2.save();
      return p;
    });

    // Also seed Rung-3 fallback drift (3/6 calls with substitutions = 50% >= 20%)
    // and Rung-3 over-provisioned tier (10/10 clean calls on 'smartest' tier = 100% >= 99.5%).
    for (let idx = 1; idx <= 6; idx += 1) {
      await insertAiUsageRow(db, {
        id: `rung3-fb-${idx}`,
        tenantId: TENANT_A,
        promptKey: 'smrt.rung3.fallbackPrompt',
        tierRequested: 'balanced',
        tags: {
          projectId: 'proj-rung23',
          ...(idx <= 3
            ? { substitutions: [{ from: 'gpt-4o', to: 'gpt-4o-mini' }] }
            : {}),
        },
        createdAt: new Date('2026-12-27T13:00:00.000Z'),
      });
    }
    for (let idx = 1; idx <= 10; idx += 1) {
      await insertAiUsageRow(db, {
        id: `rung3-overprov-${idx}`,
        tenantId: TENANT_A,
        promptKey: 'smrt.rung3.overprovPrompt',
        tierRequested: 'smartest',
        model: 'claude-opus-4-6',
        tags: { projectId: 'proj-rung23' },
        createdAt: new Date('2026-12-27T13:30:00.000Z'),
      });
    }

    const pass = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId: 'proj-rung23',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });

    expect(pass.proposalsCreatedCount).toBe(1);
    const pendingProposals = await withTenant({ tenantId: TENANT_A }, () =>
      proposals.pending({ personaId: String(persona.id) }),
    );
    expect(pendingProposals).toHaveLength(1);
    const proposal = pendingProposals[0]!;
    expect(proposal.status).toBe('pending');
    expect(proposal.activatedOverrideId).toBeNull();

    // Unprivileged Rung-2 principal MUST be denied when attempting to activate the directive!
    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        approvalService.approve(proposal, rung2Principal),
      ),
    ).rejects.toBeInstanceOf(DirectiveActivationDeniedError);

    const activeOverrides = await withTenant({ tenantId: TENANT_A }, () =>
      overrides.list({ where: { tenantId: TENANT_A } }),
    );
    expect(activeOverrides).toHaveLength(0);

    // Verify Rung-3 tier-drift recommendations:
    expect(pass.recommendations).toHaveLength(2);
    expect(pass.recommendations.map((r) => r.failureCode).sort()).toEqual([
      'tier-fallback-drift',
      'tier-overprovisioned',
    ]);
  });

  it('opens 2–3 diverse Quick Checks, links them to SmrterDailyLog, and records human _smrt_ai_evaluations idempotently with zero Fact/ProjectDecision/DirectiveProposal mutation', async () => {
    const projects = await ProjectCollection.create({ db });
    await ProjectQuestionCollection.create({ db });
    await ProjectGovernanceEventCollection.create({ db });
    await ProjectQuestionEffectCollection.create({ db });
    await ProjectWaitingItemCollection.create({ db });
    const facts = await FactCollection.create({ db });
    const decisions = await ProjectDecisionCollection.create({ db });
    const proposals = await DirectiveProposalCollection.create({ db });
    const overrides = await PromptOverrideCollection.create({ db });
    const governance = await ProjectGovernanceService.create({ db });

    const quickChecks = await QuickCheckService.create(
      { db },
      { maxQuickChecks: 3 },
    );
    const questionsService = await ProjectQuestionsService.create(
      { db },
      {
        authorize: () => true,
        onAnswer: quickChecks.createQuestionAnswerEffect(),
      },
    );
    quickChecks.setQuestionsService(questionsService);

    const triage = await TriageService.create({ db });
    const dailyLogs = await DailyLogService.create(
      { db },
      {
        questionsService,
        triageService: triage,
        quickCheckService: quickChecks,
      },
    );

    const project = await withTenant({ tenantId: TENANT_A }, async () => {
      const p = await projects.create({
        tenantId: TENANT_A,
        title: 'Quick Check Project',
        description: 'End-to-end Quick Check idempotency proof.',
      });
      await p.save();
      return p;
    });
    const projectId = String(project.id);

    // Seed baseline Fact and ProjectDecision so we can prove 0 mutations when Quick Checks are answered.
    const baselineFact = await withTenant({ tenantId: TENANT_A }, () =>
      facts.create({
        tenantId: TENANT_A,
        textRefined: 'Baseline immutable project fact.',
        status: 'active',
        accessScope: `project:${projectId}`,
        _skipAutoEmbeddings: true,
      }),
    );
    const baselineDecision = await governance.createDecision({
      tenantId: TENANT_A,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      question: 'Baseline governance decision?',
      options: [{ id: 'keep', label: 'Keep unchanged' }],
      actor: { type: 'user', id: OWNER_A, canManage: true },
    });

    // Seed 5 high-uncertainty calls across 3 distinct uncertainty reasons:
    // 1) multi-attempt-repair (2 calls on same prompt)
    // 2) fusion-degradation (degraded run + call)
    // 3) fallback-substitution (call with substitutions)
    const runStore = { db, tenantId: TENANT_A, usageTracking: true };
    const degradedRun = await openAiRun(
      runStore,
      {
        type: 'fusion',
        definitionKey: 'fusion.council',
        tags: { projectId },
      },
      { now: () => new Date('2026-12-27T14:00:00.000Z') },
    );
    await appendAiRunEvent(db, degradedRun.id, {
      type: 'check',
      status: 'passed',
      name: 'schema-check',
    });
    await finishAiRun(
      db,
      degradedRun.id,
      { status: 'done', degraded: true },
      { now: () => new Date('2026-12-27T14:01:00.000Z') },
    );

    await insertAiUsageRow(db, {
      id: 'qc-call-repair-1',
      tenantId: TENANT_A,
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      attempt: 3,
      tags: { projectId },
      createdAt: new Date('2026-12-27T14:05:00.000Z'),
    });
    await insertAiUsageRow(db, {
      id: 'qc-call-repair-2',
      tenantId: TENANT_A,
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      attempt: 2,
      tags: { projectId },
      createdAt: new Date('2026-12-27T14:06:00.000Z'),
    });
    await insertAiUsageRow(db, {
      id: 'qc-call-degraded-1',
      tenantId: TENANT_A,
      promptKey: 'smrt.qc.fusionPrompt',
      model: 'claude-3-5-sonnet',
      runId: degradedRun.id,
      attempt: 1,
      tags: { projectId },
      createdAt: new Date('2026-12-27T14:07:00.000Z'),
    });
    await insertAiUsageRow(db, {
      id: 'qc-call-fallback-1',
      tenantId: TENANT_A,
      promptKey: 'smrt.qc.fallbackPrompt',
      model: 'gemini-2.5-flash',
      attempt: 1,
      tags: {
        projectId,
        substitutions: [{ from: 'gpt-4o', to: 'gemini-2.5-flash' }],
      },
      createdAt: new Date('2026-12-27T14:08:00.000Z'),
    });

    const dailyPass = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });

    expect(dailyPass.quickCheckResult?.questions).toHaveLength(3);
    const reasons = new Set(
      dailyPass.quickCheckResult?.candidates.map((c) => c.reason),
    );
    expect(reasons).toEqual(
      new Set([
        'multi-attempt-repair',
        'fusion-degradation',
        'fallback-substitution',
      ]),
    );
    expect(dailyPass.log.getQuestionIds()).toEqual(
      expect.arrayContaining(dailyPass.quickCheckResult!.questionIds),
    );

    const viewer: ReferenceViewer = {
      tenantId: TENANT_A,
      principalId: OWNER_A,
      projectId,
      permissions: [
        smrterProjectReadPermission(projectId),
        'projects.questions.answer',
      ],
    };
    const rendered = await dailyLogs.renderDailyLogForViewer(viewer, {
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-27',
    });
    expect(rendered?.questions).toHaveLength(3);
    expect(rendered?.triage?.openCount).toBeGreaterThanOrEqual(1);

    const [q1, q2] = dailyPass.quickCheckResult!.questions;

    // Answer Quick Check 1 ('good') and Quick Check 2 ('wrong'):
    const ans1 = await questionsService.answer(
      { tenantId: TENANT_A, actor: { type: 'user', id: OWNER_A } },
      {
        questionId: q1!.id,
        expectedRevision: q1!.revision,
        selectedOptionId: 'good',
        requestKey: 'qc-answer-1',
      },
    );
    expect(ans1.replay).toBe(false);

    await questionsService.answer(
      { tenantId: TENANT_A, actor: { type: 'user', id: OWNER_A } },
      {
        questionId: q2!.id,
        expectedRevision: q2!.revision,
        selectedOptionId: 'wrong',
        requestKey: 'qc-answer-2',
      },
    );

    // Replay via ProjectQuestionsService requestKey, direct recordQuickCheckAnswer retry,
    // AND a fresh QuickCheckService instance (simulating process restart!):
    const ans1Replay = await questionsService.answer(
      { tenantId: TENANT_A, actor: { type: 'user', id: OWNER_A } },
      {
        questionId: q1!.id,
        expectedRevision: q1!.revision,
        selectedOptionId: 'good',
        requestKey: 'qc-answer-1',
      },
    );
    expect(ans1Replay.replay).toBe(true);

    const directReplay1 = await quickChecks.recordQuickCheckAnswer({
      tenantId: TENANT_A,
      questionId: q1!.id,
      selectedOptionId: 'good',
      actorId: OWNER_A,
    });
    expect(directReplay1.recorded).toBe(false);
    expect(directReplay1.replay).toBe(true);

    const restartedQuickChecks = await QuickCheckService.create({ db });
    const postRestartReplay = await restartedQuickChecks.recordQuickCheckAnswer(
      {
        tenantId: TENANT_A,
        questionId: q2!.id,
        selectedOptionId: 'wrong',
        actorId: 'different-retry-runner',
      },
    );
    expect(postRestartReplay.recorded).toBe(false);
    expect(postRestartReplay.replay).toBe(true);

    // Verify `_smrt_ai_evaluations` has EXACTLY 2 rows total (1 for q1, 1 for q2 — 0 duplicates!):
    const evaluations = await listAiEvaluations(db, { tenantId: TENANT_A });
    expect(evaluations).toHaveLength(2);
    expect(
      evaluations.map((e) => ({
        evaluator: e.evaluator,
        metric: e.metric,
        label: e.label,
        value: e.value,
      })),
    ).toEqual(
      expect.arrayContaining([
        {
          evaluator: 'human',
          metric: 'quick_check',
          label: 'good',
          value: 1,
        },
        {
          evaluator: 'human',
          metric: 'quick_check',
          label: 'wrong',
          value: 0,
        },
      ]),
    );

    // Verify Fact, ProjectDecision, DirectiveProposal, and PromptOverride were 100% untouched!
    const [afterFacts, afterDecisions, afterProposals, afterOverrides] =
      await withTenant({ tenantId: TENANT_A }, () =>
        Promise.all([
          facts.list({ where: { tenantId: TENANT_A } }),
          decisions.list({ where: { tenantId: TENANT_A } }),
          proposals.list({ where: { tenantId: TENANT_A } }),
          overrides.list({ where: { tenantId: TENANT_A } }),
        ]),
      );

    expect(afterFacts).toHaveLength(1);
    expect(afterFacts[0]?.id).toBe(baselineFact.id);
    expect(afterFacts[0]?.textRefined).toBe('Baseline immutable project fact.');
    expect(afterDecisions).toHaveLength(1);
    expect(afterDecisions[0]?.id).toBe(baselineDecision.id);
    expect(afterDecisions[0]?.revision).toBe(baselineDecision.revision);
    expect(afterProposals).toHaveLength(0);
    expect(afterOverrides).toHaveLength(0);
  });

  it('isolates fingerprints, tombstones, and Quick Checks strictly between Tenant A and Tenant B', async () => {
    const triage = await TriageService.create({ db });
    const sharedProjectSlug = 'shared-project-slug';

    await insertAiUsageRow(db, {
      id: 'iso-call-tenant-a',
      tenantId: TENANT_A,
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      operation: 'blocked',
      tags: { projectId: sharedProjectSlug, missingCapability: 'vision' },
      createdAt: new Date('2026-12-27T15:00:00.000Z'),
    });
    await insertAiUsageRow(db, {
      id: 'iso-call-tenant-b',
      tenantId: TENANT_B,
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      operation: 'blocked',
      tags: { projectId: sharedProjectSlug, missingCapability: 'vision' },
      createdAt: new Date('2026-12-27T15:00:00.000Z'),
    });

    const passA = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId: sharedProjectSlug,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });
    const passB = await triage.runTriagePass({
      tenantId: TENANT_B,
      projectId: sharedProjectSlug,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });

    expect(passA.items).toHaveLength(1);
    expect(passB.items).toHaveLength(1);
    expect(passA.items[0]!.fingerprint).toBe(passB.items[0]!.fingerprint);
    expect(passA.items[0]!.id).not.toBe(passB.items[0]!.id);
    expect(passA.items[0]!.tenantId).toBe(TENANT_A);
    expect(passB.items[0]!.tenantId).toBe(TENANT_B);

    // Dismissing the fingerprint in Tenant A MUST NOT dismiss Tenant B's item!
    await triage.dismissItem(TENANT_A, passA.items[0]!.fingerprint);

    const openA = await triage.listItems(TENANT_A, {
      projectId: sharedProjectSlug,
      status: 'open',
    });
    const openB = await triage.listItems(TENANT_B, {
      projectId: sharedProjectSlug,
      status: 'open',
    });
    expect(openA).toHaveLength(0);
    expect(openB).toHaveLength(1);
    expect(openB[0]!.tenantId).toBe(TENANT_B);

    // Cross-tenant read inside Tenant A context attempting to read Tenant B MUST throw TenantIsolationError!
    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        triage.listItems(TENANT_B, { projectId: sharedProjectSlug }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);
  });

  it('forwards injected service clock across DailyLogService, TriageService, and QuickCheckService across UTC midnight rollovers', async () => {
    await ProjectQuestionCollection.create({ db });
    await ProjectGovernanceEventCollection.create({ db });
    await ProjectQuestionEffectCollection.create({ db });
    await ProjectWaitingItemCollection.create({ db });
    const personas = await AgentPersonaCollection.create({ db });
    const feedback = await FeedbackCollection.create({ db });

    const pinnedClock = () => new Date('2026-12-27T16:30:00.000Z');
    const quickChecks = await QuickCheckService.create(
      { db },
      { maxQuickChecks: 2, now: pinnedClock },
    );
    const questionsService = await ProjectQuestionsService.create(
      { db },
      { authorize: () => true },
    );
    quickChecks.setQuestionsService(questionsService);
    const triage = await TriageService.create({ db }, { now: pinnedClock });
    const dailyLogs = await DailyLogService.create(
      { db },
      {
        questionsService,
        triageService: triage,
        quickCheckService: quickChecks,
        now: pinnedClock,
      },
    );

    const projectId = 'proj-utc-midnight-clock';
    await withTenant({ tenantId: TENANT_A }, async () => {
      const persona = await personas.create({
        tenantId: TENANT_A,
        name: 'UTC Midnight Persona',
        agentClass: '@happyvertical/smrt-agents:Agent',
        runAsUserId: OWNER_A,
        instructions: 'Follow deterministic clock bounds.',
      });
      await persona.save();

      for (const [idx, iso] of [
        [1, '2026-12-27T15:10:00.000Z'],
        [2, '2026-12-27T15:20:00.000Z'],
      ] as const) {
        const fb = await feedback.create({
          tenantId: TENANT_A,
          personaId: String(persona.id),
          agentClass: '@happyvertical/smrt-agents:Agent',
          signalType: 'correction',
          source: 'human',
          correlationId: `utc-midnight-fb-${idx}`,
          correction: `Pin clock across UTC rollover #${idx}`,
          created_at: new Date(iso),
          metadata: JSON.stringify({
            projectId,
            promptKey: FRAMEWORK_REPAIR_PROMPT.key,
          }),
        });
        await fb.save();
      }
    });

    await insertAiUsageRow(db, {
      id: 'utc-midnight-qc-1',
      tenantId: TENANT_A,
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      attempt: 2,
      tags: { projectId },
      createdAt: new Date('2026-12-27T15:30:00.000Z'),
    });
    // Future-day row after UTC midnight (2026-12-28T00:41Z) must NOT leak into pinned 2026-12-27 pass!
    await insertAiUsageRow(db, {
      id: 'utc-midnight-nextday-1',
      tenantId: TENANT_A,
      promptKey: FRAMEWORK_REPAIR_PROMPT.key,
      attempt: 2,
      tags: { projectId },
      createdAt: new Date('2026-12-28T00:41:00.000Z'),
    });

    const result = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId,
    });
    expect(result.log.windowKey).toBe('2026-12-27');
    expect(result.log.callCount).toBe(1);
    expect(result.triageResult?.proposalsCreatedCount).toBe(1);
    expect(result.quickCheckResult?.questions).toHaveLength(1);
  });
});
