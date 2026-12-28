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
  clearFactNominationSinks,
  FactCollection,
  registerFactNominationSink,
} from '@happyvertical/smrt-facts';
import {
  createProjectQuestionsAttentionSource,
  PROJECT_SOURCE_TYPES,
  ProjectCollection,
  ProjectGovernanceService,
  ProjectQuestionsService,
  ProjectWorkingContextService,
  PullRequestCollection,
  projectQuestionErrorCode,
  RepositoryCollection,
} from '@happyvertical/smrt-projects';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DailyLogService,
  SmrterDailyLogCollection,
  SmrterWatermarkCollection,
  smrterProjectReadPermission,
} from '../server.js';
import { dailyLogBadgeVariant } from '../svelte/types.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const OBSERVER_ID = '33333333-3333-4333-8333-333333333333';

describe('Slice 1 joint end-to-end acceptance (#6562)', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    clearFactNominationSinks();
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await ensureSystemTables(db);
    enableTenancy();
  });

  afterEach(async () => {
    clearFactNominationSinks();
    disableTenancy();
    await db.close?.();
  });

  it('proves green-window 0-LLM replay, zero duplicate cards, inline ProjectQuestion answer + Attention sync, stale revision rejection, and live source access revocation across working context and Daily Log', async () => {
    const projects = await ProjectCollection.create({ db });
    const repos = await RepositoryCollection.create({ db });
    const pullRequests = await PullRequestCollection.create({ db });
    const governance = await ProjectGovernanceService.create({ db });
    const facts = await FactCollection.create({ db });
    const questionsService = await ProjectQuestionsService.create(
      { db },
      {
        authorize: (req) => {
          if (req.action === 'answer') {
            return req.actor.id === OWNER_ID;
          }
          return true;
        },
      },
    );
    const workingContext = await ProjectWorkingContextService.create({ db });

    const aiMessageSpy = vi.fn(async () => 'should never run on green window');
    const dailyLogs = await DailyLogService.create(
      { db },
      {
        questionsService,
        attentionOrigin: 'https://work.happyvertical.com',
        trackedAi: {
          binding: {
            ai: { message: aiMessageSpy } as never,
            label: { provider: 'openai', model: 'gpt-4o-mini' },
          },
        },
      },
    );

    // 1. Setup project + repository + fact supersession with provenance.
    const { project, repo } = await withTenant(
      { tenantId: TENANT_ID },
      async () => {
        const p = await projects.create({
          tenantId: TENANT_ID,
          title: 'Slice 1 Joint Project',
          description: 'End-to-end validation of compaction and daily logs.',
        });
        await p.save();
        const r = await repos.create({
          tenantId: TENANT_ID,
          owner: 'happyvertical',
          name: 'smrt',
          providerType: 'github',
          tokenConfigKey: 'GITHUB_TOKEN',
        });
        await r.save();
        return { project: p, repo: r };
      },
    );
    const projectId = String(project.id);

    const nominations: string[] = [];
    registerFactNominationSink((event) => {
      nominations.push(event.successorFactId);
    });
    const oldFact = await withTenant({ tenantId: TENANT_ID }, () =>
      facts.create({
        textRefined: 'Cutover branch is release/v0.',
        status: 'active',
        tenantId: TENANT_ID,
        accessScope: `project:${projectId}`,
        _skipAutoEmbeddings: true,
      }),
    );
    const correction = await withTenant({ tenantId: TENANT_ID }, () =>
      facts.supersedeFactWithProvenance({
        previousFactId: String(oldFact.id),
        textRefined: 'Cutover branch is feat/smrter-6559.',
        expectedRevision: 1,
        projectId,
      }),
    );
    expect(nominations).toEqual([String(correction.successor.id)]);

    // 2. Green window introspection pass + replay -> strictly 0 LLM calls and 0 duplicates!
    const runStore = { db, tenantId: TENANT_ID, usageTracking: true };
    const greenDate = new Date('2026-12-26T12:00:00.000Z');
    const greenRun = await openAiRun(
      runStore,
      {
        type: 'turn',
        definitionKey: 'chat.turn',
        tags: { projectId, taskId: 'TASK-A' },
      },
      { now: () => greenDate },
    );
    await finishAiRun(
      db,
      greenRun.id,
      { status: 'done' },
      { now: () => new Date('2026-12-26T12:01:00.000Z') },
    );

    //Task A closed with governing decision + 25 unrelated closed tasks.
    const rawDecision = await governance.createDecision({
      tenantId: TENANT_ID,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      question: 'Compaction storage strategy?',
      options: [{ id: 'scoped-refs', label: 'ScopedReference pointers' }],
      contextReferences: [{ kind: 'other', ref: 'task:TASK-A' }],
      actor: { type: 'user', id: OWNER_ID, canManage: true },
    });
    const governingDecision = await governance.decide({
      tenantId: TENANT_ID,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      decisionId: String(rawDecision.id),
      outcome: 'scoped-refs',
      rationale: 'Prevents cross-principal prose leakage',
      expectedRevision: rawDecision.revision,
      actor: { type: 'user', id: OWNER_ID, canManage: true },
    });

    await workingContext.compactClosedTask({
      tenantId: TENANT_ID,
      projectId,
      taskId: 'TASK-A',
      title: 'Design ScopedReference contract',
      summary: 'Shipped browser-safe ScopedReference resolver.',
      governingOutcome:
        'Always store ScopedReference pointers instead of raw prose.',
      decisionIds: [String(governingDecision.id)],
      sourceRefs: correction.references,
      rawTranscriptOrLog: 'TASK_A_RAW_LOG\n'.repeat(200),
    });
    for (let idx = 1; idx <= 25; idx += 1) {
      await workingContext.compactClosedTask({
        tenantId: TENANT_ID,
        projectId,
        taskId: `CLOSED-NOISE-${idx}`,
        title: `Historical noise task ${idx}`,
        summary: `Archived summary ${idx}`,
        rawTranscriptOrLog: `NOISE_${idx}\n`.repeat(150),
      });
    }

    const greenPass1 = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_ID,
      projectId,
      windowKey: '2026-12-26',
      now: new Date('2026-12-26T18:00:00.000Z'),
      enableAnomalyNarrative: true,
    });
    expect(greenPass1.log.status).toBe('green');
    expect(greenPass1.llmCallsMade).toBe(0);
    expect(aiMessageSpy).toHaveBeenCalledTimes(0);

    const greenPass2 = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_ID,
      projectId,
      windowKey: '2026-12-26',
      now: new Date('2026-12-26T18:30:00.000Z'),
      enableAnomalyNarrative: true,
    });
    expect(greenPass2.created).toBe(false);
    expect(greenPass2.llmCallsMade).toBe(0);
    expect(aiMessageSpy).toHaveBeenCalledTimes(0);
    expect(greenPass2.log.getEvidenceRefs()).toEqual(
      greenPass1.log.getEvidenceRefs(),
    );

    const ownerViewer: ReferenceViewer = {
      tenantId: TENANT_ID,
      principalId: OWNER_ID,
      projectId,
      permissions: [
        smrterProjectReadPermission(projectId),
        'projects.questions.answer',
      ],
    };
    const observerViewer: ReferenceViewer = {
      tenantId: TENANT_ID,
      principalId: OBSERVER_ID,
      projectId,
      permissions: [
        smrterProjectReadPermission(projectId),
        'projects.questions.read',
      ],
    };

    const greenRender1 = await dailyLogs.renderDailyLogForViewer(ownerViewer, {
      tenantId: TENANT_ID,
      projectId,
      windowKey: '2026-12-26',
    });
    const greenRender2 = await dailyLogs.renderDailyLogForViewer(ownerViewer, {
      tenantId: TENANT_ID,
      projectId,
      windowKey: '2026-12-26',
    });
    expect(greenRender1?.evidence).toEqual(greenRender2?.evidence);
    expect(dailyLogBadgeVariant(greenRender1!.status)).toBe('success');

    // 3. Window 2026-12-27: Task B active (depends on Task A), opens PR #6562 via single-call codex CLI turn,
    // raises a pending ProjectQuestion, and gets interrupted!
    const pr = await withTenant({ tenantId: TENANT_ID }, async () => {
      const created = await pullRequests.create({
        tenantId: TENANT_ID,
        projectId,
        repositoryId: String(repo.id),
        number: 6562,
        title: 'feat(smrter): add bespoke project compaction and daily logs',
        state: 'open',
        headRef: 'feat/smrter-6559',
        baseRef: 'main',
      });
      await created.save();
      return created;
    });

    const asked = await questionsService.ask(
      { tenantId: TENANT_ID, actor: { type: 'agent', id: 'codex-worker' } },
      {
        target: { type: PROJECT_SOURCE_TYPES.project, id: projectId },
        prompt: 'Confirm T2 coverage floor for @happyvertical/smrter?',
        options: [
          { id: 't2', label: 'Enforce T2 floor', recommended: true },
          { id: 't3', label: 'Use T3 floor' },
        ],
        owner: { type: 'user', id: OWNER_ID },
        waiting: {
          urgency: 'high',
          brief: 'Confirm T2 coverage floor for @happyvertical/smrter',
          recommendation: 'Enforce T2 floor',
        },
        contextReferences: [{ kind: 'other', ref: 'task:TASK-B' }],
      },
    );

    const activeDate = new Date('2026-12-27T15:00:00.000Z');
    const codexRun = await openAiRun(
      runStore,
      {
        type: 'turn',
        definitionKey: 'harness.codex',
        tags: {
          projectId,
          taskId: 'TASK-B',
          attemptId: 'attempt-expired-99',
          cliProvider: 'codex',
          externalCli: true,
          pullRequestId: String(pr.id),
          questionIds: [asked.question.id],
        },
      },
      { now: () => activeDate },
    );
    await appendAiRunEvent(db, codexRun.id, {
      type: 'approval',
      status: 'requested',
      name: 'coverage-tier-signoff',
    });
    await finishAiRun(
      db,
      codexRun.id,
      { status: 'done' },
      { now: () => new Date('2026-12-27T15:02:00.000Z') },
    );

    await workingContext.compactTaskTransition({
      tenantId: TENANT_ID,
      projectId,
      taskId: 'TASK-B',
      taskState: 'blocked',
      title: 'Scaffold @happyvertical/smrter package',
      summary: 'Opened PR #6562 and waiting on coverage floor confirmation.',
      dependsOnTaskIds: ['TASK-A'],
      questionIds: [asked.question.id],
      deliveryRefs: [
        {
          sourceType: PROJECT_SOURCE_TYPES.pullRequest,
          sourceId: String(pr.id),
          revision: 1,
        },
      ],
      lastRunId: codexRun.id,
      lastAttemptId: 'attempt-expired-99',
    });

    await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_ID,
      projectId,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });
    // Replay same window to verify zero duplicate question cards!
    await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_ID,
      projectId,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:30:00.000Z'),
    });

    // Owner gets inline ProjectQuestionCard; observer gets read-only DurableAttentionItem link-out!
    const ownerLogView = await dailyLogs.renderDailyLogForViewer(ownerViewer, {
      tenantId: TENANT_ID,
      projectId,
      windowKey: '2026-12-27',
    });
    expect(ownerLogView?.status).toBe('attention');
    expect(ownerLogView?.questions).toHaveLength(1);
    expect(ownerLogView?.questions[0]?.mode).toBe('inline-card');

    const observerLogView = await dailyLogs.renderDailyLogForViewer(
      observerViewer,
      {
        tenantId: TENANT_ID,
        projectId,
        windowKey: '2026-12-27',
      },
    );
    expect(observerLogView?.questions).toHaveLength(1);
    expect(observerLogView?.questions[0]?.mode).toBe('attention-link');
    if (observerLogView?.questions[0]?.mode === 'attention-link') {
      expect(observerLogView.questions[0].attentionItem.href).toContain(
        `https://work.happyvertical.com/app/attention/open/${TENANT_ID}/${projectId}/project-question-${asked.question.id}`,
      );
    }

    // 4. Attention feed shows pending question BEFORE inline answer, and empties AFTER inline answer!
    const attentionSource = createProjectQuestionsAttentionSource({
      service: questionsService,
      resolveProject: () => ({
        tenantId: TENANT_ID,
        id: projectId,
        name: project.title,
      }),
    });
    const beforeAnswerFeed = await attentionSource.list({
      tenantId: TENANT_ID,
      subject: OWNER_ID,
      permissions: ['attention.read'],
    });
    expect(beforeAnswerFeed).toHaveLength(1);

    const initialRevision = asked.question.revision;
    const answered = await questionsService.answer(
      { tenantId: TENANT_ID, actor: { type: 'user', id: OWNER_ID } },
      {
        questionId: asked.question.id,
        expectedRevision: initialRevision,
        selectedOptionId: 't2',
        requestKey: 'inline-answer-1',
      },
    );
    expect(answered.question.status).toBe('answered');
    expect(answered.question.revision).toBe(initialRevision + 1);

    const afterAnswerFeed = await attentionSource.list({
      tenantId: TENANT_ID,
      subject: OWNER_ID,
      permissions: ['attention.read'],
    });
    expect(afterAnswerFeed).toHaveLength(0);

    // Stale second submission with old expectedRevision MUST be rejected with 'conflict'!
    let staleError: unknown;
    try {
      await questionsService.answer(
        { tenantId: TENANT_ID, actor: { type: 'user', id: OWNER_ID } },
        {
          questionId: asked.question.id,
          expectedRevision: initialRevision,
          selectedOptionId: 't3',
          requestKey: 'stale-second-submit',
        },
      );
    } catch (error) {
      staleError = error;
    }
    expect(projectQuestionErrorCode(staleError)).toBe('conflict');

    // Expired attemptId reply reconciliation binds safely to task revision!
    const replyTarget = await workingContext.reconcileQuestionReplyTarget({
      tenantId: TENANT_ID,
      projectId,
      questionId: asked.question.id,
      expectedQuestionRevision: answered.question.revision,
      taskId: 'TASK-B',
      attemptId: 'attempt-expired-99',
      runId: codexRun.id,
      expiredAttemptIds: ['attempt-expired-99'],
    });
    expect(replyTarget.action).toBe('attach-to-task-revision');
    expect(replyTarget.deadAttemptRejected).toBe(true);

    // 5. Revoke viewer access to governingDecision and PR #6562 -> omitted from BOTH working context and Daily Log!
    const revokeDecisionAndPr = async (
      _v: ReferenceViewer,
      ref: ScopedReference,
    ) => {
      if (
        ref.sourceId === String(governingDecision.id) ||
        ref.sourceId === String(pr.id)
      ) {
        return {
          reference: ref,
          permitted: false,
          reason: 'unauthorized' as const,
        };
      }
      return {
        reference: ref,
        permitted: true,
        currentRevision: ref.revision,
      };
    };

    const revokedContext = await workingContext.assembleWorkingContext(
      ownerViewer,
      {
        tenantId: TENANT_ID,
        projectId,
        request: 'Continue Task B',
        budget: { maxBytes: 8192, maxTokens: 2048 },
        referenceResolver: revokeDecisionAndPr,
      },
    );
    expect(revokedContext.renderedPrompt).not.toContain(
      'Prevents cross-principal prose leakage',
    );
    expect(revokedContext.renderedPrompt).not.toContain(
      'feat(smrter): add bespoke project compaction and daily logs',
    );

    const revokedLog = await dailyLogs.renderDailyLogForViewer(ownerViewer, {
      tenantId: TENANT_ID,
      projectId,
      windowKey: '2026-12-27',
      referenceResolver: revokeDecisionAndPr,
    });
    expect(revokedLog?.omittedEvidenceCount).toBeGreaterThanOrEqual(2);
    expect(
      revokedLog?.evidence.some(
        (item) =>
          item.reference.sourceId === String(governingDecision.id) ||
          item.reference.sourceId === String(pr.id),
      ),
    ).toBe(false);
  });

  it('supports tenantId: null structural mode watermarks and daily logs without duplicate rows', async () => {
    const dailyLogs = await DailyLogService.create({ db });
    const logsCollection = await SmrterDailyLogCollection.create({ db });
    const watermarks = await SmrterWatermarkCollection.create({ db });

    const pass1 = await dailyLogs.runDailyIntrospectionPass({
      tenantId: null,
      projectId: 'smrt-internals',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });
    expect(pass1.created).toBe(true);
    expect(pass1.log.tenantId).toBeNull();

    const pass2 = await dailyLogs.runDailyIntrospectionPass({
      tenantId: null,
      projectId: 'smrt-internals',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:30:00.000Z'),
    });
    expect(pass2.created).toBe(false);
    expect(pass2.log.id).toBe(pass1.log.id);

    const listed = await logsCollection.listForProject(null, 'smrt-internals');
    expect(listed).toHaveLength(1);

    const cursor = await watermarks.findCursor(
      null,
      'smrt-internals:smrt-internals',
      'runs',
    );
    expect(cursor).not.toBeNull();
    expect(cursor?.revision).toBe(2);
  });
});
