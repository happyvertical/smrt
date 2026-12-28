import {
  appendAiRunEvent,
  ensureSystemTables,
  finishAiRun,
  getTestDatabase,
  openAiRun,
  type ReferenceViewer,
  type ScopedReference,
} from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PROJECT_SOURCE_TYPES,
  ProjectCollection,
  ProjectGovernanceService,
  ProjectQuestionsService,
  ProjectWorkingContextService,
  PullRequestCollection,
  projectContextReadPermission,
  projectSourceReadPermission,
  RepositoryCollection,
  utf8ByteLength,
} from '../index.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const PRINCIPAL_ID = '22222222-2222-4222-8222-222222222222';

describe('ProjectWorkingContextService (#6562)', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await ensureSystemTables(db);
    enableTenancy();
  });

  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  const viewer: ReferenceViewer = {
    tenantId: TENANT_ID,
    principalId: PRINCIPAL_ID,
  };

  it('bounds prompt size O(1) across 25 unrelated closed tasks while surfacing Task A governing decision needed by Task B', async () => {
    const projects = await ProjectCollection.create({ db });
    const governance = await ProjectGovernanceService.create({ db });
    const service = await ProjectWorkingContextService.create({ db });

    const project = await withTenant({ tenantId: TENANT_ID }, async () => {
      const created = await projects.create({
        tenantId: TENANT_ID,
        title: 'Apollo Control Plane',
        description: 'Ship deterministic tenant-isolated task orchestration.',
      });
      await created.save();
      return created;
    });
    const projectId = String(project.id);
    const projectViewer: ReferenceViewer = {
      ...viewer,
      projectId,
      permissions: [projectContextReadPermission(projectId)],
    };

    // Task A has a governing decision needed by active Task B.
    const decisionA = await governance.createDecision({
      tenantId: TENANT_ID,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      question: 'Which integer column type backs minor-unit money?',
      options: [
        { id: 'bigint', label: 'PostgreSQL BIGINT with safe-int hydration' },
        { id: 'float', label: 'Floating point' },
      ],
      contextReferences: [
        { kind: 'other', ref: 'task:TASK-A', label: 'Task A' },
      ],
      actor: { type: 'user', id: PRINCIPAL_ID, canManage: true },
    });
    const decidedA = await governance.decide({
      tenantId: TENANT_ID,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      decisionId: String(decisionA.id),
      outcome: 'bigint',
      rationale: 'Exact integer subtraction with zero rounding drift.',
      expectedRevision: decisionA.revision,
      actor: { type: 'user', id: PRINCIPAL_ID, canManage: true },
    });

    const hugeRawTranscriptA = 'RAW_TOOL_LOG_LINE_TASK_A\n'.repeat(400);
    await service.compactClosedTask({
      tenantId: TENANT_ID,
      projectId,
      taskId: 'TASK-A',
      title: 'Establish ledger minor-unit schema',
      summary: 'Finalized BIGINT minor-unit storage.',
      governingOutcome:
        'All downstream billing tasks must store integer minor units.',
      decisionIds: [String(decidedA.id)],
      rawTranscriptOrLog: hugeRawTranscriptA,
    });

    // Active Task B depends on Task A.
    await service.compactTaskTransition({
      tenantId: TENANT_ID,
      projectId,
      taskId: 'TASK-B',
      taskState: 'in_progress',
      title: 'Implement invoice settlement worker',
      summary: 'Building settlement batch writer on top of Task A schema.',
      dependsOnTaskIds: ['TASK-A'],
    });

    const baseline = await service.assembleWorkingContext(projectViewer, {
      tenantId: TENANT_ID,
      projectId,
      request: 'Continue working on active tasks',
      budget: { maxBytes: 8192, maxTokens: 2048 },
    });

    expect(baseline.status).toBe('complete');
    expect(baseline.tiers.tier4.outcomes).toHaveLength(1);
    expect(baseline.tiers.tier4.outcomes[0]?.taskId).toBe('TASK-A');
    expect(
      baseline.tiers.tier4.outcomes[0]?.governingDecisions[0]?.outcome,
    ).toBe('bigint');
    expect(baseline.renderedPrompt).not.toContain('RAW_TOOL_LOG_LINE_TASK_A');

    // Now add 25 unrelated closed tasks with massive raw histories!
    let totalRawHistoryBytes = utf8ByteLength(hugeRawTranscriptA);
    for (let i = 1; i <= 25; i += 1) {
      const unrelatedRaw = `UNRELATED_CLOSED_TRANSCRIPT_${i}\n`.repeat(300);
      totalRawHistoryBytes += utf8ByteLength(unrelatedRaw);
      await service.compactClosedTask({
        tenantId: TENANT_ID,
        projectId,
        taskId: `UNRELATED-${i}`,
        title: `Archived historical task ${i}`,
        summary: `Completed unrelated migration batch ${i}.`,
        governingOutcome: `Unrelated outcome ${i}.`,
        rawTranscriptOrLog: unrelatedRaw,
      });
    }

    const after25Closed = await service.assembleWorkingContext(projectViewer, {
      tenantId: TENANT_ID,
      projectId,
      request: 'Continue working on active tasks',
      budget: { maxBytes: 8192, maxTokens: 2048 },
    });

    expect(after25Closed.status).toBe('complete');
    // Strictly O(1): zero growth from the 25 unrelated closed tasks!
    expect(after25Closed.tiers.tier4.outcomes).toHaveLength(1);
    expect(after25Closed.usage.utf8Bytes).toBe(baseline.usage.utf8Bytes);
    expect(after25Closed.usage.utf8Bytes).toBeLessThan(
      totalRawHistoryBytes / 50,
    );

    // Tier 5 excerpt is readable on demand under viewer permissions and pagination.
    const excerptRef = after25Closed.tiers.tier5.availableExcerpts[0]!;
    expect(excerptRef).toBeDefined();
    const page1 = await service.readTaskExcerpt(projectViewer, {
      tenantId: TENANT_ID,
      projectId,
      ref: excerptRef,
      cursor: 0,
      budget: { maxBytes: 120, maxTokens: 40 },
    });
    expect(page1.permitted).toBe(true);
    expect(page1.excerpt).toContain('RAW_TOOL_LOG_LINE_TASK_A');
    expect(page1.hasMore).toBe(true);
    expect(page1.utf8Bytes).toBeLessThanOrEqual(120);
  });

  it('correlates interrupted PR turns with pending questions/approvals, single-call external CLI turns, and degrades gracefully on fact retrieval failure', async () => {
    const projects = await ProjectCollection.create({ db });
    const repos = await RepositoryCollection.create({ db });
    const pullRequests = await PullRequestCollection.create({ db });
    const questions = await ProjectQuestionsService.create(
      { db },
      { authorize: () => true },
    );
    const service = await ProjectWorkingContextService.create({ db });
    const runStore = { db, tenantId: TENANT_ID, usageTracking: true };

    const { project, pr } = await withTenant(
      { tenantId: TENANT_ID },
      async () => {
        const createdProject = await projects.create({
          tenantId: TENANT_ID,
          title: 'Hermes Delivery',
        });
        await createdProject.save();

        const repo = await repos.create({
          tenantId: TENANT_ID,
          owner: 'happyvertical',
          name: 'hermes',
          providerType: 'github',
          tokenConfigKey: 'GITHUB_TOKEN',
        });
        await repo.save();

        const createdPr = await pullRequests.create({
          tenantId: TENANT_ID,
          projectId: String(createdProject.id),
          repositoryId: String(repo.id),
          number: 108,
          title: 'feat: add settlement worker',
          state: 'open',
          headRef: 'feat/settlement',
          baseRef: 'main',
        });
        await createdPr.save();
        return { project: createdProject, pr: createdPr };
      },
    );
    const projectId = String(project.id);
    const projectViewer: ReferenceViewer = {
      ...viewer,
      projectId,
      permissions: [projectContextReadPermission(projectId)],
    };

    const asked = await questions.ask(
      { tenantId: TENANT_ID, actor: { type: 'agent', id: 'worker-1' } },
      {
        target: { type: PROJECT_SOURCE_TYPES.project, id: projectId },
        prompt: 'Approve production cutover window for PR #108?',
        options: [
          {
            id: 'approve',
            label: 'Approve Thursday cutover',
            recommended: true,
          },
          { id: 'hold', label: 'Hold until Monday' },
        ],
        owner: { type: 'user', id: PRINCIPAL_ID },
        contextReferences: [{ kind: 'other', ref: 'task:TASK-B' }],
      },
    );

    // Single-call external CLI turn (`codex`) that opened PR #108 and ended `done`
    // while an approval event and ProjectQuestion are still pending!
    const cliRun = await openAiRun(runStore, {
      type: 'turn',
      definitionKey: 'harness.codex-worker',
      tags: {
        projectId,
        taskId: 'TASK-B',
        attemptId: 'attempt-1',
        cliProvider: 'codex',
        externalCli: true,
        pullRequestId: String(pr.id),
        questionIds: [asked.question.id],
      },
    });
    await appendAiRunEvent(db, cliRun.id, {
      type: 'approval',
      status: 'requested',
      name: 'merge-gate',
    });
    await finishAiRun(db, cliRun.id, { status: 'done' });

    const context = await service.assembleWorkingContext(projectViewer, {
      tenantId: TENANT_ID,
      projectId,
      request: 'What is blocking Task B?',
      budget: { maxBytes: 8192, maxTokens: 2048 },
      factRetriever: async () => {
        throw new Error('vector index unreachable');
      },
    });

    expect(context.status).toBe('degraded');
    expect(context.retrievalGaps).toHaveLength(1);
    expect(context.retrievalGaps[0]?.code).toBe('FACT_RETRIEVAL_FAILED');
    // Verified PR, unresolved question, approval gate, and single-call CLI link still returned!
    expect(context.tiers.tier2.openDeliveries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'pull-request',
          id: String(pr.id),
        }),
      ]),
    );
    expect(context.tiers.tier2.unresolvedQuestions).toHaveLength(1);
    expect(context.tiers.tier2.unresolvedQuestions[0]?.questionId).toBe(
      asked.question.id,
    );
    expect(context.tiers.tier2.approvalGates).toHaveLength(1);
    expect(context.tiers.tier2.executionLinks[0]).toMatchObject({
      runId: cliRun.id,
      effectiveState: 'waiting-approval',
      singleCallExternalCli: true,
      externalCliProvider: 'codex',
    });

    // Essential budget block: tiny budget returns 'budget-blocked' without silently dropping gates!
    const blocked = await service.assembleWorkingContext(projectViewer, {
      tenantId: TENANT_ID,
      projectId,
      request: 'What is blocking Task B?',
      budget: { maxBytes: 48, maxTokens: 12 },
    });
    expect(blocked.status).toBe('budget-blocked');
    expect(blocked.renderedPrompt).toBe('');
    expect(blocked.tiers.tier2.unresolvedQuestions).toHaveLength(1);
    expect(blocked.tiers.tier2.approvalGates).toHaveLength(1);

    // Reply reconciliation: cliRun ended 'done' and attempt-1 expired -> attach to task revision, never dead attempt!
    await service.compactTaskTransition({
      tenantId: TENANT_ID,
      projectId,
      taskId: 'TASK-B',
      taskState: 'blocked',
      title: 'Implement settlement worker',
      summary: 'Waiting on cutover approval for PR #108',
      lastRunId: cliRun.id,
      lastAttemptId: 'attempt-1',
      questionIds: [asked.question.id],
    });

    const reconciled = await service.reconcileQuestionReplyTarget({
      tenantId: TENANT_ID,
      projectId,
      questionId: asked.question.id,
      expectedQuestionRevision: asked.question.revision,
      taskId: 'TASK-B',
      attemptId: 'attempt-1',
      runId: cliRun.id,
      expiredAttemptIds: ['attempt-1'],
    });
    expect(reconciled).toMatchObject({
      action: 'attach-to-task-revision',
      deadAttemptRejected: true,
      attemptId: null,
      previousAttemptId: 'attempt-1',
      previousAttemptState: 'expired',
      targetTaskId: 'TASK-B',
    });
  });

  it('omits restricted details immediately when viewer access to a source reference is revoked', async () => {
    const projects = await ProjectCollection.create({ db });
    const governance = await ProjectGovernanceService.create({ db });
    const service = await ProjectWorkingContextService.create({ db });

    const project = await withTenant({ tenantId: TENANT_ID }, async () => {
      const created = await projects.create({
        tenantId: TENANT_ID,
        title: 'Vault Ops',
      });
      await created.save();
      return created;
    });
    const projectId = String(project.id);

    const secretDecision = await governance.createDecision({
      tenantId: TENANT_ID,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      question: 'Internal M&A counterparty code?',
      options: [{ id: 'PROJECT-ORION', label: 'PROJECT-ORION' }],
      contextReferences: [{ kind: 'other', ref: 'task:TASK-SEC' }],
      actor: { type: 'user', id: PRINCIPAL_ID, canManage: true },
    });
    await governance.decide({
      tenantId: TENANT_ID,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      decisionId: String(secretDecision.id),
      outcome: 'PROJECT-ORION',
      rationale: 'Confidential board mandate',
      expectedRevision: secretDecision.revision,
      actor: { type: 'user', id: PRINCIPAL_ID, canManage: true },
    });

    await service.compactClosedTask({
      tenantId: TENANT_ID,
      projectId,
      taskId: 'TASK-SEC',
      title: 'Prepare counterparty escrow',
      summary: 'Configured PROJECT-ORION escrow account',
      governingOutcome: 'Route escrow exclusively to PROJECT-ORION',
      decisionIds: [String(secretDecision.id)],
      rawTranscriptOrLog: 'SECRET_TRANSCRIPT_PROJECT_ORION',
    });
    await service.compactTaskTransition({
      tenantId: TENANT_ID,
      projectId,
      taskId: 'TASK-NEXT',
      taskState: 'in_progress',
      title: 'Run settlement check',
      summary: 'Verifying settlement',
      dependsOnTaskIds: ['TASK-SEC'],
    });

    let decisionRevoked = false;
    const resolver = async (_v: ReferenceViewer, ref: ScopedReference) => {
      if (
        decisionRevoked &&
        (ref.sourceId === String(secretDecision.id) ||
          ref.sourceType === PROJECT_SOURCE_TYPES.taskExcerpt)
      ) {
        return {
          reference: ref,
          permitted: false,
          reason: 'unauthorized' as const,
        };
      }
      return { reference: ref, permitted: true, currentRevision: ref.revision };
    };

    const permittedView = await service.assembleWorkingContext(viewer, {
      tenantId: TENANT_ID,
      projectId,
      request: 'Continue settlement check',
      budget: { maxBytes: 4096, maxTokens: 1024 },
      referenceResolver: resolver,
    });
    expect(permittedView.renderedPrompt).toContain('PROJECT-ORION');
    const excerptRef = permittedView.tiers.tier5.availableExcerpts[0]!;

    // Revoke access to the confidential decision and raw excerpt!
    decisionRevoked = true;

    const revokedView = await service.assembleWorkingContext(viewer, {
      tenantId: TENANT_ID,
      projectId,
      request: 'Continue settlement check',
      budget: { maxBytes: 4096, maxTokens: 1024 },
      referenceResolver: resolver,
    });
    expect(revokedView.renderedPrompt).not.toContain('PROJECT-ORION');
    expect(revokedView.renderedPrompt).not.toContain(
      'Confidential board mandate',
    );
    expect(revokedView.tiers.tier5.availableExcerpts).toHaveLength(0);

    const deniedExcerpt = await service.readTaskExcerpt(viewer, {
      tenantId: TENANT_ID,
      projectId,
      ref: excerptRef,
      budget: { maxBytes: 512, maxTokens: 128 },
      referenceResolver: resolver,
    });
    expect(deniedExcerpt.permitted).toBe(false);
    expect(deniedExcerpt.excerpt).toBe('');
  });

  it('fails closed by default for same-tenant viewers lacking explicit project or source permission grants', async () => {
    const projects = await ProjectCollection.create({ db });
    const governance = await ProjectGovernanceService.create({ db });
    const service = await ProjectWorkingContextService.create({ db });

    const project = await withTenant({ tenantId: TENANT_ID }, async () => {
      const created = await projects.create({
        tenantId: TENANT_ID,
        title: 'Confidential Deal Room',
        description: 'Top-secret acquisition workspace.',
      });
      await created.save();
      return created;
    });
    const projectId = String(project.id);

    const decision = await governance.createDecision({
      tenantId: TENANT_ID,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      question: 'Secret target valuation cap?',
      options: [{ id: 'cap-40m', label: '40M cap' }],
      actor: { type: 'user', id: PRINCIPAL_ID, canManage: true },
    });
    await governance.decide({
      tenantId: TENANT_ID,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      decisionId: String(decision.id),
      outcome: 'cap-40m',
      rationale: 'Board ceiling',
      expectedRevision: decision.revision,
      actor: { type: 'user', id: PRINCIPAL_ID, canManage: true },
    });

    const outcome = await service.compactTaskTransition({
      tenantId: TENANT_ID,
      projectId,
      taskId: 'TASK-CONFIDENTIAL',
      taskState: 'in_progress',
      title: 'Draft term sheet',
      summary: 'Term sheet under 40M cap',
      rawTranscriptOrLog: 'CONFIDENTIAL_TERM_SHEET_TRANSCRIPT',
    });
    const excerptRef = outcome
      .getSourceRefs()
      .find((ref) => ref.sourceType === PROJECT_SOURCE_TYPES.taskExcerpt)!;

    // 1. Bare same-tenant viewer (no permissions, no custom referenceResolver) -> DENIED!
    const bareSameTenantViewer: ReferenceViewer = {
      tenantId: TENANT_ID,
      principalId: 'same-tenant-unprivileged',
      projectId,
    };
    const deniedContext = await service.assembleWorkingContext(
      bareSameTenantViewer,
      {
        tenantId: TENANT_ID,
        projectId,
        request: 'Show valuation cap and term sheet',
        budget: { maxBytes: 4096, maxTokens: 1024 },
      },
    );
    expect(deniedContext.tiers.tier1.title).toBe(projectId);
    expect(deniedContext.tiers.tier1.goals).toEqual([]);
    expect(deniedContext.tiers.tier1.governingConstraints).toEqual([]);
    expect(deniedContext.tiers.tier2.activeTasks).toEqual([]);
    expect(deniedContext.tiers.tier5.availableExcerpts).toEqual([]);
    expect(deniedContext.renderedPrompt).not.toContain(
      'Confidential Deal Room',
    );
    expect(deniedContext.renderedPrompt).not.toContain('Top-secret');
    expect(deniedContext.renderedPrompt).not.toContain('cap-40m');
    expect(deniedContext.renderedPrompt).not.toContain('Draft term sheet');

    // Other-project permission in the same tenant ALSO fails closed!
    const wrongProjectViewer: ReferenceViewer = {
      tenantId: TENANT_ID,
      principalId: 'other-project-member',
      projectId: 'other-project-id',
      permissions: [projectContextReadPermission('other-project-id')],
    };
    const wrongProjExcerpt = await service.readTaskExcerpt(wrongProjectViewer, {
      tenantId: TENANT_ID,
      projectId,
      ref: excerptRef,
      budget: { maxBytes: 512, maxTokens: 128 },
    });
    expect(wrongProjExcerpt.permitted).toBe(false);
    expect(wrongProjExcerpt.reason).toBe('unauthorized');
    expect(wrongProjExcerpt.excerpt).toBe('');

    // 2. Explicit source-instance permission grant authorizes ONLY that excerpt!
    const sourceScopedViewer: ReferenceViewer = {
      tenantId: TENANT_ID,
      principalId: 'auditor-1',
      permissions: [
        projectSourceReadPermission(excerptRef.sourceType, excerptRef.sourceId),
      ],
    };
    const allowedExcerpt = await service.readTaskExcerpt(sourceScopedViewer, {
      tenantId: TENANT_ID,
      projectId,
      ref: excerptRef,
      budget: { maxBytes: 512, maxTokens: 128 },
    });
    expect(allowedExcerpt.permitted).toBe(true);
    expect(allowedExcerpt.excerpt).toContain(
      'CONFIDENTIAL_TERM_SHEET_TRANSCRIPT',
    );
  });
});
