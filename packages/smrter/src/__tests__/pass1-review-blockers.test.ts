import {
  createTrackedAiClient,
  ensureSystemTables,
  finishAiRun,
  getTestDatabase,
  openAiRun,
  type ReferenceViewer,
  type ScopedReference,
  setDecisionTrackResolver,
  setInferenceResolver,
} from '@happyvertical/smrt-core';
import {
  createTrackInferenceResolver,
  registerTrackInferenceResolver,
} from '@happyvertical/smrt-inference/resolver';
import { SmrtJobCollection } from '@happyvertical/smrt-jobs';
import {
  AgentPersonaCollection,
  FeedbackCollection,
} from '@happyvertical/smrt-personas';
import {
  PROJECT_SOURCE_TYPES,
  ProjectCollection,
  ProjectGovernanceService,
  ProjectWorkingContextService,
} from '@happyvertical/smrt-projects';
import {
  ProjectGovernanceEventCollection,
  ProjectQuestionCollection,
  ProjectQuestionEffectCollection,
  ProjectQuestionsService,
  ProjectWaitingItemCollection,
} from '@happyvertical/smrt-projects/questions';
import { definePrompt } from '@happyvertical/smrt-prompts';
import {
  disableTenancy,
  enableTenancy,
  TenantIsolationError,
  withSuperAdminBypass,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ArtifactVerificationError,
  CanaryMonitor,
  canonicalDigest,
  clearDirtyDatasetRevisionSinks,
  clearModelGapNominationSinks,
  DailyLogService,
  EVIDENCE_SPLIT_LOCK_SCOPE,
  EvidenceEngine,
  EvidenceValidationError,
  type HeldOutEvaluationReport,
  LearningTrackCollection,
  LearningTrackService,
  QuickCheckService,
  SMRT_JOB_SOURCE_TYPE,
  SMRTER_EVIDENCE_EXPORT_PERMISSION,
  SMRTER_EVIDENCE_REVIEW_PERMISSION,
  SMRTER_LEARNING_TRACK_SOURCE_TYPE,
  SMRTER_TRACKS_MANAGE_PERMISSION,
  SMRTER_TRIAGE_SOURCE_TYPE,
  SmrterCuratedCaseCollection,
  SmrterDailyLogCollection,
  SmrterDatasetRevisionCollection,
  SmrterSourceAccessDeniedError,
  SmrterTriageItemCollection,
  SmrterWatermarkCollection,
  type StudioModelCandidate,
  smrterPrincipalFromPermissions,
  smrterProjectReadPermission,
  smrterSourceReadPermission,
  TrainingStudioExporter,
  TriageService,
  verifyHeldOutEvaluation,
} from '../server.js';
import { sha256BytesHex, sha256Hex } from '../utils/sha256.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ADMIN_TENANT = '99999999-9999-4999-8999-999999999999';

const TRACKED_CANARY_PROMPT = definePrompt({
  key: 'smrter.pass1.canaryTrackedPrompt',
  template: 'Summarize canary watch telemetry for {projectId}.',
  ai: { tier: 'good' },
});

function rowsOf(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  const rows = (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}

describe('Pass-1 review blocker regressions (#6562-#6565)', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    clearDirtyDatasetRevisionSinks();
    clearModelGapNominationSinks();
    setInferenceResolver(undefined);
    setDecisionTrackResolver(undefined);
    enableTenancy();
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await ensureSystemTables(db);
  });

  afterEach(async () => {
    clearDirtyDatasetRevisionSinks();
    clearModelGapNominationSinks();
    setInferenceResolver(undefined);
    setDecisionTrackResolver(undefined);
    vi.unstubAllGlobals();
    disableTenancy();
    await db?.close?.();
  });

  it('Blocker 1: refuses tenantId: null under non-bypass withTenant (zero autoPopulate), filters tenant_id IS NULL in SQL across >25 tenant rows, and blocks tenantId: null under tenant principals in track/decision resolvers', async () => {
    const watermarks = await SmrterWatermarkCollection.create({ db });
    const dailyLogs = await SmrterDailyLogCollection.create({ db });
    const triageItems = await SmrterTriageItemCollection.create({ db });
    const curatedCases = await SmrterCuratedCaseCollection.create({ db });
    const datasetRevisions = await SmrterDatasetRevisionCollection.create({
      db,
    });
    const learningTracks = await LearningTrackCollection.create({ db });

    const dailyLogService = await DailyLogService.create({ db });
    const triageService = await TriageService.create({ db });
    const evidenceEngine = await EvidenceEngine.create({ db });
    const trackService = await LearningTrackService.create({ db });

    // 1. Direct model create/save and collection/service calls with tenantId: null under active non-bypass withTenant MUST throw TenantIsolationError!
    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        watermarks.advanceCursor({
          tenantId: null,
          scopeKey: 'global:scope',
          sourceName: 'runs',
          cursorTimestamp: '2026-12-27T10:00:00.000Z',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        watermarks.create({
          tenantId: null,
          scopeKey: 'global:direct',
          sourceName: 'runs',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        dailyLogs.create({
          tenantId: null,
          projectId: 'smrt-internals',
          windowKey: '2026-12-27',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        triageItems.create({
          tenantId: null,
          scope: 'smrt-internals',
          category: 'bug',
          failureCode: 'JOB_TIMEOUT',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        curatedCases.create({
          tenantId: null,
          projectId: 'proj-global',
          sourceGroup: 'grp-1',
          prompt: 'Safe prompt text',
          chosenOutput: 'Safe output text',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        datasetRevisions.create({
          tenantId: null,
          projectId: 'proj-global',
          title: 'Global Dataset',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        learningTracks.create({
          tenantId: null,
          projectId: 'proj-global',
          trackKey: 'global-track',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        dailyLogService.runDailyIntrospectionPass({
          tenantId: null,
          projectId: 'smrt-internals',
          windowKey: '2026-12-27',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        triageService.runTriagePass({
          tenantId: null,
          windowKey: '2026-12-27',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        evidenceEngine.nominateCase({
          tenantId: null,
          projectId: 'proj-global',
          sourceGroup: 'grp-global',
          prompt: 'Global prompt example',
          chosenOutput: 'Global output example',
          sourceType: 'test:Doc',
          sourceId: 'doc-1',
          verificationKind: 'human',
        }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationError);

    // Verify ZERO rows were silently autoPopulated into TENANT_A!
    expect(
      rowsOf(await db.query('SELECT id, tenant_id FROM smrter_watermarks')),
    ).toEqual([]);

    // 2. Super-admin bypass under withTenant CAN write & read global tenantId: null rows without overwriting tenant_id!
    const bypassWatermark = await withTenant({ tenantId: ADMIN_TENANT }, () =>
      withSuperAdminBypass(() =>
        watermarks.advanceCursor({
          tenantId: null,
          scopeKey: 'shared-scope',
          sourceName: 'runs',
          cursorTimestamp: '2026-12-27T08:00:00.000Z',
        }),
      ),
    );
    expect(bypassWatermark.tenantId).toBeNull();

    // 3. Seed 30 distinct tenant rows (> limit: 20) for the SAME (scopeKey, sourceName) and (projectId, windowKey),
    //    plus 1 global tenantId: null row, and prove SQL `tenant_id IS NULL` finds the global row!
    await dailyLogService.runDailyIntrospectionPass({
      tenantId: null,
      projectId: 'shared-proj',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T12:00:00.000Z'),
    });

    for (let i = 1; i <= 30; i += 1) {
      const tid = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      await watermarks.advanceCursor({
        tenantId: tid,
        scopeKey: 'shared-scope',
        sourceName: 'runs',
        cursorTimestamp: '2026-12-27T09:00:00.000Z',
      });
      await dailyLogs.findByWindow(tid, 'shared-proj', '2026-12-27');
      await withTenant({ tenantId: tid }, async () => {
        const row = await dailyLogs.create({
          tenantId: tid,
          projectId: 'shared-proj',
          windowKey: '2026-12-27',
        });
        await row.save();
      });
    }

    const foundGlobalWatermark = await watermarks.findCursor(
      null,
      'shared-scope',
      'runs',
    );
    expect(foundGlobalWatermark).not.toBeNull();
    expect(foundGlobalWatermark?.id).toBe(bypassWatermark.id);
    expect(foundGlobalWatermark?.tenantId).toBeNull();

    const foundGlobalLog = await dailyLogs.findByWindow(
      null,
      'shared-proj',
      '2026-12-27',
    );
    expect(foundGlobalLog).not.toBeNull();
    expect(foundGlobalLog?.tenantId).toBeNull();

    // 4. Configure + promote global (tenantId: null) generation and decision tracks, then verify
    //    tenant principal without allowCrossTenant is refused when passing request.tenantId === null!
    const globalAdmin = smrterPrincipalFromPermissions(
      [SMRTER_TRACKS_MANAGE_PERMISSION],
      { id: 'global-admin', tenantId: null },
    );
    const baseDigest = `sha256:${sha256Hex('global-base-v1')}`;
    const evalReport: HeldOutEvaluationReport = {
      version: 1,
      completed: true,
      finishedAt: '2026-12-27T11:00:00.000Z',
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest,
      datasetDigest: `sha256:${sha256Hex('global-ds')}`,
      cases: 10,
      netWins: 3,
      pairedRegressions: 0,
      permissionViolations: 0,
    };

    await trackService.configureTrack({
      principal: globalAdmin,
      tenantId: null,
      projectId: 'proj-global-tracks',
      trackKey: 'global-gen-track',
      recipe: 'prompt-only',
      selector: { promptKey: 'global.gen.prompt' },
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest,
    });
    await trackService.promoteTrack({
      principal: globalAdmin,
      tenantId: null,
      projectId: 'proj-global-tracks',
      trackKey: 'global-gen-track',
      target: { model: 'global-tuned-gen' },
      evaluation: evalReport,
    });

    await trackService.configureTrack({
      principal: globalAdmin,
      tenantId: null,
      projectId: 'proj-global-tracks',
      trackKey: 'global-decision-track',
      recipe: 'decision-probe',
      selector: { operation: 'global-gate' },
      baseModelId: 'typesafe/probe-v1',
      baseDigest,
    });
    await trackService.promoteTrack({
      principal: globalAdmin,
      tenantId: null,
      projectId: 'proj-global-tracks',
      trackKey: 'global-decision-track',
      target: { model: 'global-tuned-probe', threshold: 0.75 },
      evaluation: { ...evalReport, baseModelId: 'typesafe/probe-v1' },
    });

    const lookupStrict = trackService.createTrackBindingLookup();
    const decisionStrict = trackService.createDecisionTrackResolver();
    const inferenceStrict = createTrackInferenceResolver({
      lookup: lookupStrict,
    });

    // Under active tenant context (TENANT_A), request.tenantId: null is refused!
    await withTenant({ tenantId: TENANT_A }, async () => {
      expect(
        await lookupStrict({
          tenantId: null,
          projectId: 'proj-global-tracks',
          promptKey: 'global.gen.prompt',
          tier: 'good',
        }),
      ).toEqual([]);

      expect(
        await decisionStrict.resolve({
          tenantId: null,
          projectId: 'proj-global-tracks',
          operation: 'global-gate',
        }),
      ).toBeUndefined();

      const infRes = await inferenceStrict.resolve(
        {
          tier: 'good',
          tenantId: null,
          projectId: 'proj-global-tracks',
          promptKey: 'global.gen.prompt',
        },
        {
          config: undefined,
          resolveFromConfig: () => ({
            tierResolved: 'good',
            target: {},
            via: 'default',
          }),
        },
      );
      expect(infRes?.target.model).toBeUndefined();
    });

    // Outside any tenant context (or with allowCrossTenant: true), global tracks resolve cleanly!
    const globalCandidates = await lookupStrict({
      tenantId: null,
      projectId: 'proj-global-tracks',
      promptKey: 'global.gen.prompt',
      tier: 'good',
    });
    expect(globalCandidates).toHaveLength(1);
    expect(globalCandidates[0]?.trackKey).toBe('global-gen-track');

    const decisionCrossAllowed = trackService.createDecisionTrackResolver({
      allowCrossTenant: true,
    });
    await withTenant({ tenantId: TENANT_A }, async () => {
      const allowedDecision = await decisionCrossAllowed.resolve({
        tenantId: null,
        projectId: 'proj-global-tracks',
        operation: 'global-gate',
      });
      expect(allowedDecision?.trackKey).toBe('global-decision-track');
    });

    trackService.dispose();
  });

  it('Blockers 2 & 3: fails closed on bare same-tenant viewers in ProjectWorkingContextService, EvidenceEngine, TrainingStudioExporter, and DailyLogService, and omits denied ProjectQuestions & SmrterTriageItems', async () => {
    const projects = await ProjectCollection.create({ db });
    await ProjectQuestionCollection.create({ db });
    await ProjectGovernanceEventCollection.create({ db });
    await ProjectQuestionEffectCollection.create({ db });
    await ProjectWaitingItemCollection.create({ db });
    const jobs = await SmrtJobCollection.create({ db });

    const project = await withTenant({ tenantId: TENANT_A }, async () => {
      const p = await projects.create({
        tenantId: TENANT_A,
        title: 'Restricted R&D Project',
        description: 'Confidential roadmap.',
      });
      await p.save();
      return p;
    });
    const projectId = String(project.id);

    // 1. EvidenceEngine & TrainingStudioExporter fail closed when reviewer/exporter lacks explicit source/project read permission!
    const engine = await EvidenceEngine.create({ db });
    const exporter = await TrainingStudioExporter.create({ db });

    const trainCase = (
      await engine.nominateCase({
        tenantId: TENANT_A,
        projectId,
        sourceGroup: 'auth-grp-train',
        split: 'train',
        prompt: 'Explain fail-closed source authorization on curated cases.',
        chosenOutput:
          'Require explicit live source or project read permissions.',
        sourceType: 'confidential:Doc',
        sourceId: 'secret-doc-1',
        verificationKind: 'human',
      })
    ).curatedCase;

    const bareReviewer = smrterPrincipalFromPermissions(
      [SMRTER_EVIDENCE_REVIEW_PERMISSION],
      { id: 'bare-reviewer', tenantId: TENANT_A },
    );
    await expect(
      engine.reviewCase({
        principal: bareReviewer,
        tenantId: TENANT_A,
        caseId: String(trainCase.id),
        expectedRevision: 1,
        license: 'MIT',
        sourceLabel: 'Secret Doc 1',
      }),
    ).rejects.toBeInstanceOf(SmrterSourceAccessDeniedError);

    // Reviewer with explicit source read grant succeeds!
    const authorizedReviewer = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_REVIEW_PERMISSION,
        smrterSourceReadPermission('confidential:Doc', 'secret-doc-1'),
      ],
      { id: 'authorized-reviewer', tenantId: TENANT_A },
    );
    await engine.reviewCase({
      principal: authorizedReviewer,
      tenantId: TENANT_A,
      caseId: String(trainCase.id),
      expectedRevision: 1,
      license: 'MIT',
      sourceLabel: 'Secret Doc 1',
      reviewedAt: '2026-12-27T11:00:00.000Z',
    });

    // Exporter with ONLY `smrter.evidence.export` (or wrong-project read grant) fails closed!
    const bareExporter = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_EXPORT_PERMISSION,
        smrterProjectReadPermission('different-project'),
      ],
      { id: 'bare-exporter', tenantId: TENANT_A },
    );
    await expect(
      exporter.publishDatasetRevision({
        principal: bareExporter,
        tenantId: TENANT_A,
        projectId,
        title: 'Should Be Denied',
        exportMode: 'full',
      }),
    ).rejects.toBeInstanceOf(SmrterSourceAccessDeniedError);

    const authorizedExporter = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_EXPORT_PERMISSION,
        smrterProjectReadPermission(projectId),
      ],
      { id: 'authorized-exporter', tenantId: TENANT_A },
    );
    const published = await exporter.publishDatasetRevision({
      principal: authorizedExporter,
      tenantId: TENANT_A,
      projectId,
      title: 'Authorized Bundle',
      exportMode: 'full',
      publishedAt: '2026-12-27T11:05:00.000Z',
    });
    await expect(
      exporter.exportDatasetRevision({
        principal: bareExporter,
        tenantId: TENANT_A,
        revisionId: String(published.revision.id),
      }),
    ).rejects.toBeInstanceOf(SmrterSourceAccessDeniedError);

    // 2. WorkingContext also fails closed on bare same-tenant viewer:
    const governance = await ProjectGovernanceService.create({ db });
    const workingContext = await ProjectWorkingContextService.create({ db });
    const secretDec = await governance.createDecision({
      tenantId: TENANT_A,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      question: 'Confidential launch partner?',
      options: [{ id: 'partner-x', label: 'Partner X' }],
      actor: { type: 'user', id: 'owner-1', canManage: true },
    });
    await governance.decide({
      tenantId: TENANT_A,
      projectType: PROJECT_SOURCE_TYPES.project,
      projectId,
      decisionId: String(secretDec.id),
      outcome: 'partner-x',
      rationale: 'NDA bound',
      expectedRevision: secretDec.revision,
      actor: { type: 'user', id: 'owner-1', canManage: true },
    });

    const unprivSameTenantViewer: ReferenceViewer = {
      tenantId: TENANT_A,
      principalId: 'same-tenant-guest',
      projectId,
    };
    const wcView = await workingContext.assembleWorkingContext(
      unprivSameTenantViewer,
      {
        tenantId: TENANT_A,
        projectId,
        request: 'Check launch partner',
        budget: { maxBytes: 4096, maxTokens: 1024 },
      },
    );
    expect(wcView.tiers.tier1.governingConstraints).toEqual([]);
    expect(wcView.renderedPrompt).not.toContain('partner-x');

    // 3. Blocker 3: DailyLogService.renderDailyLogForViewer omits denied ProjectQuestions,
    //    disables inline answering when viewer.permissions is omitted, and omits SmrterTriageItem rows
    //    whose own ref OR backing evidenceRefs are denied!
    const getQuestionSpy = vi.fn();
    const realQuestionsService = await ProjectQuestionsService.create(
      { db },
      { authorize: () => true },
    );
    const wrappedQuestionsService = new Proxy(realQuestionsService, {
      get(target, prop, receiver) {
        if (prop === 'get') {
          return async (
            ...args: Parameters<ProjectQuestionsService['get']>
          ) => {
            getQuestionSpy(args[1]);
            return target.get(...args);
          };
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });

    const askedAllowed = await realQuestionsService.ask(
      { tenantId: TENANT_A, actor: { type: 'agent', id: 'worker-a' } },
      {
        target: { type: PROJECT_SOURCE_TYPES.project, id: projectId },
        prompt: 'Allowed public question prompt?',
        options: [{ id: 'yes', label: 'Yes' }],
      },
    );
    const askedDenied = await realQuestionsService.ask(
      { tenantId: TENANT_A, actor: { type: 'agent', id: 'worker-a' } },
      {
        target: { type: PROJECT_SOURCE_TYPES.project, id: projectId },
        prompt: 'TOP SECRET DENIED QUESTION PROMPT?',
        options: [{ id: 'secret', label: 'Secret option' }],
      },
    );

    // Seed two failed jobs producing two distinct Rung-1 triage items with backing job evidenceRefs:
    const jobAllowed = await withTenant({ tenantId: TENANT_A }, async () => {
      const j = await jobs.create({
        tenantId: TENANT_A,
        objectType: '@happyvertical/smrt-projects:WorkItem',
        method: 'syncAllowed',
        args: { projectId, errorCode: 'ALLOWED_SYNC_ERR' },
        status: 'failed',
        attempts: 2,
        lastError: 'Allowed job failure',
        completedAt: new Date('2026-12-27T10:00:00.000Z'),
      });
      await j.save();
      return j;
    });
    const jobDeniedBacking = await withTenant(
      { tenantId: TENANT_A },
      async () => {
        const j = await jobs.create({
          tenantId: TENANT_A,
          objectType: '@happyvertical/smrt-projects:PullRequest',
          method: 'syncRestricted',
          args: { projectId, errorCode: 'RESTRICTED_BACKING_ERR' },
          status: 'failed',
          attempts: 2,
          lastError: 'Restricted backing job failure',
          completedAt: new Date('2026-12-27T10:05:00.000Z'),
        });
        await j.save();
        return j;
      },
    );

    const triage = await TriageService.create({ db });
    const dailyLogs = await DailyLogService.create(
      { db },
      {
        questionsService: wrappedQuestionsService,
        triageService: triage,
      },
    );

    await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T12:00:00.000Z'),
    });

    // 3a. Bare same-tenant viewer (no permissions, no custom referenceResolver) sees 0 evidence, 0 questions, 0 triage items,
    //     and `questionsService.get` is NEVER even called!
    getQuestionSpy.mockClear();
    const bareDailyView = await dailyLogs.renderDailyLogForViewer(
      unprivSameTenantViewer,
      {
        tenantId: TENANT_A,
        projectId,
        windowKey: '2026-12-27',
      },
    );
    expect(bareDailyView?.evidence).toEqual([]);
    expect(bareDailyView?.questions).toEqual([]);
    expect(bareDailyView?.openQuestionCount).toBe(0);
    expect(bareDailyView?.triage?.items).toEqual([]);
    expect(bareDailyView?.triage?.openCount).toBe(0);
    expect(getQuestionSpy).not.toHaveBeenCalled();

    // 3b. Viewer with omitted `permissions` (`undefined`) using a custom `referenceResolver` that denies:
    //     - `askedDenied.question.id`, AND
    //     - backing job `String(jobDeniedBacking.id)`
    //     MUST:
    //     - completely omit `askedDenied` (never calling `questionsService.get(askedDenied)`!),
    //     - render `askedAllowed` ONLY as read-only `'attention-link'` (NEVER `'inline-card'` without explicit answer permission!),
    //     - omit the triage item backed by `jobDeniedBacking`, keeping ONLY the triage item backed by `jobAllowed`!
    getQuestionSpy.mockClear();
    const selectiveResolver = async (
      _v: ReferenceViewer,
      ref: ScopedReference,
    ) => {
      if (
        (ref.sourceType === PROJECT_SOURCE_TYPES.question &&
          ref.sourceId === askedDenied.question.id) ||
        (ref.sourceType === SMRT_JOB_SOURCE_TYPE &&
          ref.sourceId === String(jobDeniedBacking.id))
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

    const selectiveView = await dailyLogs.renderDailyLogForViewer(
      {
        tenantId: TENANT_A,
        principalId: 'viewer-no-answer-perm',
        // permissions intentionally omitted (undefined)!
      },
      {
        tenantId: TENANT_A,
        projectId,
        windowKey: '2026-12-27',
        referenceResolver: selectiveResolver,
      },
    );
    expect(getQuestionSpy).toHaveBeenCalledTimes(1);
    expect(getQuestionSpy).toHaveBeenCalledWith(askedAllowed.question.id);
    expect(selectiveView?.questions).toHaveLength(1);
    expect(selectiveView?.questions[0]?.questionId).toBe(
      askedAllowed.question.id,
    );
    expect(selectiveView?.questions[0]?.mode).toBe('attention-link');
    expect(JSON.stringify(selectiveView)).not.toContain('TOP SECRET DENIED');

    expect(selectiveView?.triage?.items).toHaveLength(1);
    expect(selectiveView?.triage?.openCount).toBe(1);
    expect(selectiveView?.triage?.items[0]?.failureCode).toBe(
      'ALLOWED_SYNC_ERR',
    );
    expect(
      selectiveView?.evidence.some(
        (e) => e.reference.sourceId === String(jobAllowed.id),
      ) ||
        selectiveView?.triage?.items.every(
          (i) => i.failureCode !== 'RESTRICTED_BACKING_ERR',
        ),
    ).toBe(true);

    // 3c. Also verify denying `SMRTER_TRIAGE_SOURCE_TYPE` directly omits that triage item even when backing refs are permitted!
    const allowedTriageId = selectiveView!.triage!.items[0]!.id;
    const denyTriageSelfView = await dailyLogs.renderDailyLogForViewer(
      {
        tenantId: TENANT_A,
        principalId: 'viewer-with-answer-perm',
        projectId,
        permissions: ['projects.questions.answer'],
      },
      {
        tenantId: TENANT_A,
        projectId,
        windowKey: '2026-12-27',
        referenceResolver: async (_v, ref) => {
          if (
            ref.sourceType === SMRTER_TRIAGE_SOURCE_TYPE &&
            ref.sourceId === allowedTriageId
          ) {
            return {
              reference: ref,
              permitted: false,
              reason: 'unauthorized',
            };
          }
          return selectiveResolver(_v, ref);
        },
      },
    );
    expect(denyTriageSelfView?.triage?.items).toEqual([]);
    expect(denyTriageSelfView?.triage?.openCount).toBe(0);
    // With explicit 'projects.questions.answer', the permitted question renders as 'inline-card':
    expect(denyTriageSelfView?.questions[0]?.mode).toBe('inline-card');
  });

  it('Blocker 4: multi-page tombstoneSource() exhaustively scrubs cases and marks dataset revisions & LearningTracks needsCleanRebuild past page 1', async () => {
    const engine = await EvidenceEngine.create(
      { db },
      { tombstonePageSize: 2, maxClusterCases: 20 },
    );
    const exporter = await TrainingStudioExporter.create({ db });
    const trackService = await LearningTrackService.create({ db });

    const projectId = 'proj-multipage';
    const reviewer = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_REVIEW_PERMISSION,
        smrterProjectReadPermission(projectId),
      ],
      { id: 'rev-mp', tenantId: TENANT_A },
    );
    const exporterPrincipal = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_EXPORT_PERMISSION,
        smrterProjectReadPermission(projectId),
      ],
      { id: 'exp-mp', tenantId: TENANT_A },
    );
    const trackManager = smrterPrincipalFromPermissions(
      [SMRTER_TRACKS_MANAGE_PERMISSION],
      { id: 'mgr-mp', tenantId: TENANT_A },
    );

    // Create 7 curated cases citing the erasable source (4 pages at pageSize=2) + 1 clean control case:
    const erasableCaseIds: string[] = [];
    const wordBanks = [
      'alpha bravo charlie delta echo foxtrot',
      'golf hotel india juliet kilo lima',
      'mike november oscar papa quebec romeo',
      'sierra tango uniform victor whiskey xray',
      'yankee zulu amber bronze cobalt crimson',
      'emerald garnet indigo jasper quartz topaz',
      'mercury venus saturn jupiter neptune pluto',
    ];
    for (let i = 0; i < 7; i += 1) {
      const nominated = await engine.nominateCase({
        tenantId: TENANT_A,
        projectId,
        sourceGroup: `mp-erasable-group-${i}`,
        split: i % 2 === 0 ? 'train' : 'development',
        prompt: `Distinct multi-page erasable prompt ${i}: ${wordBanks[i]!}.`,
        chosenOutput: `Sensitive customer payload ${i} to scrub completely.`,
        sourceType: 'customer:Record',
        sourceId: 'cust-record-777',
        verificationKind: 'human',
      });
      await engine.reviewCase({
        principal: reviewer,
        tenantId: TENANT_A,
        caseId: String(nominated.curatedCase.id),
        expectedRevision: 1,
        license: 'MIT',
        sourceLabel: `Customer Record ${i}`,
        reviewedAt: '2026-12-27T10:00:00.000Z',
      });
      erasableCaseIds.push(String(nominated.curatedCase.id));
    }

    const cleanControl = (
      await engine.nominateCase({
        tenantId: TENANT_A,
        projectId,
        sourceGroup: 'mp-clean-control',
        split: 'train',
        prompt: 'Clean control prompt about mercury obsidian titanium zircon.',
        chosenOutput: 'Clean control output remains untouched.',
        sourceType: 'public:Guide',
        sourceId: 'guide-clean-1',
        verificationKind: 'human',
      })
    ).curatedCase;
    await engine.reviewCase({
      principal: reviewer,
      tenantId: TENANT_A,
      caseId: String(cleanControl.id),
      expectedRevision: 1,
      license: 'MIT',
      sourceLabel: 'Public Guide',
      reviewedAt: '2026-12-27T10:00:00.000Z',
    });

    // Publish 5 dataset revisions (3 pages at pageSize=2) + configure & promote 5 LearningTracks (3 pages at pageSize=2):
    const revisionIds: string[] = [];
    const baseDigest = `sha256:${sha256Hex('mp-base-v1')}`;
    for (let r = 0; r < 5; r += 1) {
      const pub = await exporter.publishDatasetRevision({
        principal: exporterPrincipal,
        tenantId: TENANT_A,
        projectId,
        trackKey: `mp-track-${r}`,
        title: `Multi-page Revision ${r}`,
        exportMode: 'full',
        caseIds: [erasableCaseIds[r]!, String(cleanControl.id)],
        publishedAt: `2026-12-27T10:1${r}:00.000Z`,
      });
      revisionIds.push(String(pub.revision.id));

      await trackService.configureTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: `mp-track-${r}`,
        recipe: 'prompt-only',
        selector: { promptKey: `mp.prompt.${r}` },
        datasetRevisionId: String(pub.revision.id),
        baseModelId: 'openai/gpt-4o-mini',
        baseDigest,
      });
      await trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: `mp-track-${r}`,
        target: { model: `mp-tuned-v1-${r}` },
        evaluation: {
          version: 1,
          completed: true,
          finishedAt: '2026-12-27T10:30:00.000Z',
          baseModelId: 'openai/gpt-4o-mini',
          baseDigest,
          datasetDigest: pub.revision.digest,
          cases: 8,
          netWins: 2,
          pairedRegressions: 0,
          permissionViolations: 0,
        },
      });
    }

    // Execute tombstoneSource with pageSize: 2 (forces 4 case pages, 3 revision pages, 3 track pages!):
    const erased = await engine.tombstoneSource({
      tenantId: TENANT_A,
      sourceType: 'customer:Record',
      sourceId: 'cust-record-777',
      pageSize: 2,
      reason: 'Multi-page erasure audit',
    });

    expect(erased.tombstonedCaseIds.sort()).toEqual(
      [...erasableCaseIds].sort(),
    );
    expect(erased.dirtyRevisionIds.sort()).toEqual([...revisionIds].sort());
    expect(erased.dirtyTrackIds).toHaveLength(5);

    const casesCol = await SmrterCuratedCaseCollection.create({ db });
    for (const id of erasableCaseIds) {
      const row = await casesCol.findByIdInTenant(TENANT_A, id);
      expect(row?.status).toBe('tombstoned');
      expect(row?.prompt).toBe('');
      expect(row?.chosenOutput).toBe('');
    }
    const controlAfter = await casesCol.findByIdInTenant(
      TENANT_A,
      String(cleanControl.id),
    );
    expect(controlAfter?.status).toBe('reviewed');
    expect(controlAfter?.chosenOutput).toContain('untouched');

    const revCol = await SmrterDatasetRevisionCollection.create({ db });
    for (const revId of revisionIds) {
      const rev = await revCol.findByIdInTenant(TENANT_A, revId);
      expect(rev?.needsCleanRebuild).toBe(true);
    }

    for (let r = 0; r < 5; r += 1) {
      const trk = await trackService.getTrack(
        TENANT_A,
        projectId,
        `mp-track-${r}`,
      );
      expect(trk?.needsCleanRebuild).toBe(true);
      expect(trk?.status).toBe('needs-clean-rebuild');
    }

    trackService.dispose();
  });

  it('Blocker 5: concurrent nominateCase() calls on an unseen sourceGroup atomically lock one canonical split and reject/align concurrent callers', async () => {
    // Use TWO separate EvidenceEngine instances against the same db to exercise cross-instance concurrency too!
    const engineA = await EvidenceEngine.create({ db });
    const engineB = await EvidenceEngine.create({ db });
    const projectId = 'proj-concurrent-splits';

    // 1. Conflicting concurrent explicit splits ('train' vs isRegressionHoldout 'test') on unseen 'race-group-conflict':
    const outcomes = await Promise.allSettled([
      engineA.nominateCase({
        tenantId: TENANT_A,
        projectId,
        sourceGroup: 'race-group-conflict',
        split: 'train',
        prompt: 'Concurrent nomination alpha one two three four five.',
        chosenOutput: 'Alpha output.',
        sourceType: 'race:Doc',
        sourceId: 'race-1',
        verificationKind: 'human',
      }),
      engineB.nominateCase({
        tenantId: TENANT_A,
        projectId,
        sourceGroup: 'race-group-conflict',
        isRegressionHoldout: true, // requests 'test'
        prompt: 'Concurrent nomination beta six seven eight nine ten.',
        chosenOutput: 'Beta output.',
        sourceType: 'race:Doc',
        sourceId: 'race-2',
        verificationKind: 'human',
      }),
    ]);

    const fulfilled = outcomes.filter(
      (
        o,
      ): o is PromiseFulfilledResult<
        Awaited<ReturnType<EvidenceEngine['nominateCase']>>
      > => o.status === 'fulfilled',
    );
    const rejected = outcomes.filter(
      (o): o is PromiseRejectedResult => o.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(EvidenceValidationError);
    expect((rejected[0]!.reason as EvidenceValidationError).rejectionCode).toBe(
      'SPLIT_LOCK_CONFLICT',
    );

    const casesCol = await SmrterCuratedCaseCollection.create({ db });
    const conflictGroupRows = await casesCol.listBySourceGroup(
      TENANT_A,
      projectId,
      'race-group-conflict',
    );
    expect(conflictGroupRows).toHaveLength(1);
    const canonicalSplit = conflictGroupRows[0]!.split;

    // Durable watermark split-lock matches the single persisted split!
    const watermarks = await SmrterWatermarkCollection.create({ db });
    const lockRows = await watermarks.list({
      where: { tenantId: TENANT_A, scopeKey: EVIDENCE_SPLIT_LOCK_SCOPE },
    });
    expect(lockRows).toHaveLength(1);
    expect(lockRows[0]?.cursorId).toBe(canonicalSplit);

    // 2. Concurrent alignable calls (isRegressionHoldout: true started first + unspecified split) align cleanly to 'test' with 0 split drift:
    const [holdoutRes, alignedRes] = await Promise.all([
      engineA.nominateCase({
        tenantId: TENANT_A,
        projectId,
        sourceGroup: 'race-group-align',
        isRegressionHoldout: true,
        prompt: 'Holdout leader mercury venus earth mars jupiter.',
        chosenOutput: 'Holdout leader output.',
        sourceType: 'race:Doc',
        sourceId: 'align-1',
        verificationKind: 'human',
      }),
      engineB.nominateCase({
        tenantId: TENANT_A,
        projectId,
        sourceGroup: 'race-group-align',
        // split omitted -> aligns to canonical 'test' split locked by holdout leader!
        prompt: 'Aligned follower saturn uranus neptune pluto comet.',
        chosenOutput: 'Aligned follower output.',
        sourceType: 'race:Doc',
        sourceId: 'align-2',
        verificationKind: 'human',
      }),
    ]);
    expect(holdoutRes.curatedCase.split).toBe('test');
    expect(alignedRes.curatedCase.split).toBe('test');
  });

  it('Blockers 6 & 8: createTrackedAiClient() stamps resolved target.usageTags into _smrt_ai_usage so CanaryMonitor observes breaches, and re-running DailyLogService preserves canaryAlerts, LearningTrack refs, rollback questionIds, and degraded/attention status', async () => {
    await ProjectCollection.create({ db });
    await ProjectQuestionCollection.create({ db });
    await ProjectGovernanceEventCollection.create({ db });
    await ProjectQuestionEffectCollection.create({ db });
    await ProjectWaitingItemCollection.create({ db });

    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const body = (await request.json()) as { model?: string };
        const model = body.model ?? 'gpt-4o-mini';
        const isExpensiveCanary = model === 'gpt-4o';
        return Response.json({
          id: `cmpl-${model}`,
          object: 'chat.completion',
          created: 1798365600,
          model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: 'tracked-canary-response',
              },
              finish_reason: 'stop',
            },
          ],
          usage: isExpensiveCanary
            ? {
                prompt_tokens: 10000,
                completion_tokens: 5000,
                total_tokens: 15000,
              }
            : {
                prompt_tokens: 100,
                completion_tokens: 50,
                total_tokens: 150,
              },
        });
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    const questionsService = await ProjectQuestionsService.create(
      { db },
      { authorize: () => true },
    );
    const trackService = await LearningTrackService.create({ db });
    const monitor = await CanaryMonitor.create(
      { db },
      { trackService, questionsService },
    );
    const dailyLogs = await DailyLogService.create(
      { db },
      { questionsService },
    );

    const trackResolver = createTrackInferenceResolver({
      lookup: trackService.createTrackBindingLookup(),
    });
    registerTrackInferenceResolver(trackResolver);

    const projectId = 'proj-tracked-canary';
    const manager = smrterPrincipalFromPermissions(
      [SMRTER_TRACKS_MANAGE_PERMISSION],
      { id: 'mgr-canary', tenantId: TENANT_A },
    );
    const baseDigest = `sha256:${sha256Hex('tracked-base-v1')}`;
    const evalReport: HeldOutEvaluationReport = {
      version: 1,
      completed: true,
      finishedAt: '2026-12-27T11:00:00.000Z',
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest,
      datasetDigest: `sha256:${sha256Hex('tracked-ds')}`,
      cases: 12,
      netWins: 4,
      pairedRegressions: 0,
      permissionViolations: 0,
    };

    // --- Part A: Alert-only track (`autoRollback: false`) exercised exclusively via createTrackedAiClient()! ---
    await trackService.configureTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'tracked-alert-track',
      recipe: 'prompt-only',
      selector: {
        projectId,
        promptKey: TRACKED_CANARY_PROMPT.key,
        tier: 'good',
      },
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest,
      autoRollback: false,
      watchConfig: { minCalls: 2, maxMeanCost: 0.01 },
    });
    await trackService.promoteTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'tracked-alert-track',
      target: { provider: 'openai', model: 'gpt-4o-mini' },
      evaluation: evalReport,
    });

    const tracked = createTrackedAiClient({
      db,
      tenantId: TENANT_A,
      ai: { type: 'openai', apiKey: 'sk-test', model: 'gpt-4o-mini' },
      usage: { enabled: true, persist: true },
    });

    // Send 2 inexpensive baseline calls (bindingRevision 1) via createTrackedAiClient:
    const baselineClient = await withTenant({ tenantId: TENANT_A }, () =>
      tracked.client({
        promptKey: TRACKED_CANARY_PROMPT.key,
        tier: 'good',
        projectId,
      }),
    );
    await baselineClient.message('baseline call 1');
    await baselineClient.message('baseline call 2');

    // Start canary (bindingRevision 2, expensive gpt-4o > $0.01/call) via createTrackedAiClient:
    await trackService.startCanary({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'tracked-alert-track',
      target: { provider: 'openai', model: 'gpt-4o' },
      evaluation: evalReport,
    });
    const canaryClient = await withTenant({ tenantId: TENANT_A }, () =>
      tracked.client({
        promptKey: TRACKED_CANARY_PROMPT.key,
        tier: 'good',
        projectId,
      }),
    );
    await canaryClient.message('canary call 1');
    await canaryClient.message('canary call 2');

    const persistedUsageRows = rowsOf(
      await db.query(
        'SELECT model, tags FROM _smrt_ai_usage WHERE tenant_id = $1 ORDER BY rowid ASC',
        TENANT_A,
      ),
    );
    expect(persistedUsageRows).toHaveLength(4);
    expect(JSON.parse(String(persistedUsageRows[2]!.tags))).toMatchObject({
      learningTrackKey: 'tracked-alert-track',
      learningBindingRevision: '2',
      projectId,
      promptKey: TRACKED_CANARY_PROMPT.key,
    });

    // CanaryMonitor MUST observe the cohorts written by createTrackedAiClient in _smrt_ai_usage.tags!
    const alertEval = await monitor.evaluateCanary({
      tenantId: TENANT_A,
      projectId,
      trackKey: 'tracked-alert-track',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T14:00:00.000Z'),
    });
    expect(alertEval.status).toBe('breached-awaiting-approval');
    expect(alertEval.comparison?.a.calls).toBe(2);
    expect(alertEval.comparison?.b.calls).toBe(2);
    expect(alertEval.rollbackQuestion).toBeDefined();
    const rollbackQId = alertEval.rollbackQuestion!.id;

    // Blocker 8A: Re-running DailyLogService.runDailyIntrospectionPass on '2026-12-27' MUST preserve
    // metrics.canaryAlerts, SMRTER_LEARNING_TRACK_SOURCE_TYPE evidence ref, rollbackQuestion.id, and 'attention' status!
    const rerunAfterAlert = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T14:30:00.000Z'),
    });
    expect(rerunAfterAlert.log.status).toBe('attention');
    expect(rerunAfterAlert.log.getMetrics().canaryAlerts).toHaveLength(1);
    expect(rerunAfterAlert.log.getMetrics().canaryAlerts?.[0]).toMatchObject({
      trackKey: 'tracked-alert-track',
      bindingRevision: 2,
      mode: 'alert-only',
      questionId: rollbackQId,
    });
    expect(rerunAfterAlert.log.getQuestionIds()).toContain(rollbackQId);
    expect(
      rerunAfterAlert.log
        .getEvidenceRefs()
        .some((ref) => ref.sourceType === SMRTER_LEARNING_TRACK_SOURCE_TYPE),
    ).toBe(true);

    // --- Part B: Auto-rollback track (`autoRollback: true`) sets 'degraded', and re-running DailyLogService preserves 'degraded'! ---
    await trackService.configureTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'tracked-auto-rollback-track',
      recipe: 'prompt-only',
      selector: {
        projectId,
        promptKey: TRACKED_CANARY_PROMPT.key,
        operation: 'auto-rb-op',
        tier: 'good',
      },
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest,
      autoRollback: true,
      watchConfig: { minCalls: 2, maxMeanCost: 0.01 },
    });
    await trackService.promoteTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'tracked-auto-rollback-track',
      target: { provider: 'openai', model: 'gpt-4o-mini' },
      evaluation: evalReport,
    });
    await trackService.startCanary({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'tracked-auto-rollback-track',
      target: { provider: 'openai', model: 'gpt-4o' },
      evaluation: evalReport,
    });

    const autoCanaryClient = await withTenant({ tenantId: TENANT_A }, () =>
      tracked.client({
        promptKey: TRACKED_CANARY_PROMPT.key,
        operation: 'auto-rb-op',
        tier: 'good',
        projectId,
      }),
    );
    await autoCanaryClient.message('auto canary 1');
    await autoCanaryClient.message('auto canary 2');

    const autoEval = await monitor.evaluateCanary({
      tenantId: TENANT_A,
      projectId,
      trackKey: 'tracked-auto-rollback-track',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T15:00:00.000Z'),
    });
    expect(autoEval.status).toBe('breached-auto-rolled-back');
    expect(autoEval.dailyLog?.status).toBe('degraded');

    // Blocker 8B: Re-running DailyLogService.runDailyIntrospectionPass MUST keep status === 'degraded',
    // both canaryAlerts, both SMRTER_LEARNING_TRACK_SOURCE_TYPE refs, and rollbackQId!
    const rerunAfterAutoRollback = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T15:30:00.000Z'),
    });
    expect(rerunAfterAutoRollback.log.status).toBe('degraded');
    expect(rerunAfterAutoRollback.log.getMetrics().canaryAlerts).toHaveLength(
      2,
    );
    expect(
      rerunAfterAutoRollback.log
        .getEvidenceRefs()
        .filter((ref) => ref.sourceType === SMRTER_LEARNING_TRACK_SOURCE_TYPE),
    ).toHaveLength(2);
    expect(rerunAfterAutoRollback.log.getQuestionIds()).toContain(rollbackQId);

    trackService.dispose();
  });

  it('Blocker 7: mid-day incremental runTriagePass and runDailyIntrospectionPass with empty sources clamp cursors <= now and pick up events emitted later that same UTC day', async () => {
    const jobs = await SmrtJobCollection.create({ db });
    const personas = await AgentPersonaCollection.create({ db });
    const feedback = await FeedbackCollection.create({ db });
    const watermarks = await SmrterWatermarkCollection.create({ db });
    const triage = await TriageService.create({ db });
    const dailyLogs = await DailyLogService.create(
      { db },
      { triageService: triage },
    );

    const projectId = 'proj-midday-cursors';
    const morningNow = new Date('2026-12-27T10:00:00.000Z');

    // 1. Morning 10:00 UTC passes when ALL 4 sources are completely empty:
    const morningTriage = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId,
      now: morningNow,
    });
    expect(morningTriage.items).toHaveLength(0);

    const morningDaily = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId,
      now: morningNow,
    });
    expect(morningDaily.log.runCount).toBe(0);

    // Every single watermark cursor MUST be clamped <= 2026-12-27T10:00:00.000Z (NEVER 23:59:59.999Z)!
    const allMorningCursors = await withTenant({ tenantId: TENANT_A }, () =>
      watermarks.list({ where: { tenantId: TENANT_A } }),
    );
    expect(allMorningCursors.length).toBeGreaterThanOrEqual(4);
    for (const wm of allMorningCursors) {
      expect(new Date(wm.cursorTimestamp).getTime()).toBeLessThanOrEqual(
        morningNow.getTime(),
      );
      expect(wm.cursorTimestamp).not.toContain('23:59:59.999Z');
    }

    // 2. Afternoon 14:00 UTC (same UTC day!): emit a failed AI run, a repair-loop usage row, a failed job, and 2 negative feedback items:
    const runStore = { db, tenantId: TENANT_A, usageTracking: true };
    const afternoonRun = await openAiRun(
      runStore,
      {
        type: 'turn',
        definitionKey: 'chat.turn',
        tags: { projectId },
      },
      { now: () => new Date('2026-12-27T14:00:00.000Z') },
    );
    await finishAiRun(
      db,
      afternoonRun.id,
      { status: 'failed' },
      { now: () => new Date('2026-12-27T14:01:00.000Z') },
    );

    await db.query(
      `INSERT INTO _smrt_ai_usage (
         id, provider, model, operation, prompt_tokens, completion_tokens,
         total_tokens, estimated_cost, duration, class_name, tenant_id, tags,
         created_at, prompt_key, call_id, entry_call_id, attempt
       ) VALUES (
         'midday-usage-1', 'openai', 'gpt-4o-mini', 'message', 50, 25,
         75, 0.001, 180, 'DailyLogService', $1, $2,
         '2026-12-27T14:05:00.000Z', $3, 'midday-usage-1', 'midday-usage-1', 2
       )`,
      TENANT_A,
      JSON.stringify({ projectId }),
      TRACKED_CANARY_PROMPT.key,
    );

    await withTenant({ tenantId: TENANT_A }, async () => {
      const failJob = await jobs.create({
        tenantId: TENANT_A,
        objectType: '@happyvertical/smrt-projects:WorkItem',
        method: 'syncAfternoon',
        args: { projectId },
        status: 'failed',
        attempts: 3,
        lastError: 'Afternoon timeout at 14:10 UTC',
        completedAt: new Date('2026-12-27T14:10:00.000Z'),
      });
      await failJob.save();

      const persona = await personas.create({
        tenantId: TENANT_A,
        name: 'Afternoon Helper',
        agentClass: '@happyvertical/smrt-agents:Agent',
        runAsUserId: '33333333-3333-4333-8333-333333333333',
      });
      await persona.save();

      for (const idx of [1, 2]) {
        const fb = await feedback.create({
          tenantId: TENANT_A,
          personaId: String(persona.id),
          agentClass: '@happyvertical/smrt-agents:Agent',
          signalType: 'correction',
          source: 'human',
          correlationId: `afternoon-fb-${idx}`,
          correction: `Include citation #${idx}`,
          created_at: new Date(`2026-12-27T14:1${idx}:00.000Z`),
          metadata: JSON.stringify({
            projectId,
            promptKey: TRACKED_CANARY_PROMPT.key,
          }),
        });
        await fb.save();
      }
    });

    // 3. Incremental afternoon 15:00 UTC pass (no explicit windowKey or since — relies strictly on stored SmrterWatermarks!):
    const afternoonNow = new Date('2026-12-27T15:00:00.000Z');
    const afternoonTriage = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId,
      now: afternoonNow,
    });

    const categoriesFound = new Set(
      afternoonTriage.items.map((item) => item.category),
    );
    expect(categoriesFound.has('bug')).toBe(true); // picked up afternoon failed run & job!
    expect(categoriesFound.has('model-gap')).toBe(true); // picked up afternoon repair-loop usage!
    expect(categoriesFound.has('instruction')).toBe(true); // picked up afternoon feedback!

    const afternoonDaily = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId,
      now: afternoonNow,
    });
    expect(afternoonDaily.log.runCount).toBe(1);
    expect(afternoonDaily.log.failedRunCount).toBe(1);
    expect(afternoonDaily.log.callCount).toBe(1);
    expect(afternoonDaily.log.status).toBe('degraded');

    // Afternoon cursors are STILL clamped <= 15:00:00.000Z!
    const allAfternoonCursors = await withTenant({ tenantId: TENANT_A }, () =>
      watermarks.list({ where: { tenantId: TENANT_A } }),
    );
    for (const wm of allAfternoonCursors) {
      expect(new Date(wm.cursorTimestamp).getTime()).toBeLessThanOrEqual(
        afternoonNow.getTime(),
      );
      expect(wm.cursorTimestamp).not.toContain('23:59:59.999Z');
    }
  });

  it('PR #6570 Thread 1: rejects adapter candidate promotion and canary rollout when evaluation report omits candidateAdapterDigest linkage', async () => {
    const trackService = await LearningTrackService.create({ db });
    const manager = smrterPrincipalFromPermissions(
      [SMRTER_TRACKS_MANAGE_PERMISSION],
      { id: 'mgr-adapter-eval', tenantId: TENANT_A },
    );
    const projectId = 'proj-adapter-eval-linkage';

    await trackService.configureTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'adapter-sft-track',
      recipe: 'sft-lora',
      selector: { projectId, promptKey: TRACKED_CANARY_PROMPT.key },
      schemaFingerprint: 'adapter-eval:v1',
    });

    const adapterBytes = new TextEncoder().encode(
      'safetensors-weights-candidate-a-0001'.repeat(4),
    );
    const baseDigest = `sha256:${sha256Hex('frozen-qwen-base-v1')}`;
    const datasetDigest = `sha256:${sha256Hex('clean-sft-dataset-v1')}`;
    const candidate: StudioModelCandidate = {
      version: 1,
      status: 'qualified-local-smoke',
      runId: 'run-qual-adapter-a',
      startedAt: '2026-12-27T10:00:00.000Z',
      finishedAt: '2026-12-27T10:05:00.000Z',
      host: { hardware: 'Apple-M3-Max' },
      backend: { name: 'mlx-lm', version: '0.32.2', mlxVersion: '0.32.2' },
      model: {
        id: 'mlx-community/Qwen2.5-0.5B-Instruct-4bit',
        revision: 'a5339a4131f135d0fdc6a5c8b5bbed2753bbe0f3',
        digest: baseDigest,
        tokenizerDigest: `sha256:${sha256Hex('frozen-qwen-tok-v1')}`,
      },
      dataset: { digest: datasetDigest },
      recipe: {
        digest: `sha256:${sha256Hex('sft-recipe-v1')}`,
        rank: 8,
        numLayers: 16,
        scale: 16.0,
        dropout: 0.05,
        steps: 24,
        seed: 42,
      },
      qualification: {
        durationMs: 12_000,
        peakMemoryBytes: 256 * 1024 * 1024,
      },
      checkpoint: {
        digest: `sha256:${sha256Hex('ckpt-12')}`,
        resumedFromStep: 12,
        completedStep: 24,
      },
      reload: {
        durationMs: 300,
        outputDigest: `sha256:${sha256Hex('reload-smoke')}`,
        generatedTokens: 32,
      },
      adapter: {
        format: 'safetensors',
        digest: `sha256:${sha256BytesHex(adapterBytes)}`,
        byteLength: adapterBytes.byteLength,
      },
    };

    // 1. Evaluation report omitting BOTH candidateRunId and candidateAdapterDigest MUST fail!
    const unlinkedEval: HeldOutEvaluationReport = {
      version: 1,
      completed: true,
      finishedAt: '2026-12-27T10:10:00.000Z',
      baseModelId: candidate.model.id,
      baseDigest,
      datasetDigest,
      cases: 16,
      netWins: 5,
      pairedRegressions: 0,
      permissionViolations: 0,
    };

    expect(() =>
      verifyHeldOutEvaluation(unlinkedEval, { candidate }),
    ).toThrowError(
      expect.objectContaining({
        rejectionCode: 'EVALUATION_BINDING_MISMATCH',
      }),
    );

    await expect(
      trackService.promoteTrack({
        principal: manager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'adapter-sft-track',
        target: { model: 'mlx-adapter-a-v1' },
        candidate,
        adapterBytes,
        evaluation: unlinkedEval,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'EVALUATION_BINDING_MISMATCH',
    );

    await expect(
      trackService.startCanary({
        principal: manager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'adapter-sft-track',
        target: { model: 'mlx-adapter-a-v1' },
        candidate,
        adapterBytes,
        evaluation: unlinkedEval,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'EVALUATION_BINDING_MISMATCH',
    );

    // 2. Evaluation report with matching candidateRunId ONLY (missing candidateAdapterDigest) or Studio paired report missing candidateAdapterDigest MUST also fail!
    await expect(
      trackService.promoteTrack({
        principal: manager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'adapter-sft-track',
        target: { model: 'mlx-adapter-a-v1' },
        candidate,
        adapterBytes,
        evaluation: {
          ...unlinkedEval,
          candidateRunId: candidate.runId,
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'EVALUATION_BINDING_MISMATCH',
    );

    const pairedMissingAdapterDigestBody = {
      version: 1,
      finishedAt: '2026-12-27T10:12:00.000Z',
      workerOutcome: 'finished',
      bindings: {
        qualificationRunId: candidate.runId,
        trainingDatasetDigest: datasetDigest,
        model: candidate.model,
      },
      summary: {
        cases: 10,
        wins: 4,
        losses: 0,
        ties: 6,
        permissionViolations: 0,
        failedAttempts: 0,
      },
    };
    expect(() =>
      verifyHeldOutEvaluation(
        {
          ...pairedMissingAdapterDigestBody,
          digest: canonicalDigest(pairedMissingAdapterDigestBody),
        },
        { candidate },
      ),
    ).toThrowError(
      expect.objectContaining({
        rejectionCode: 'EVALUATION_BINDING_MISMATCH',
      }),
    );

    // 3. Matching candidateAdapterDigest + mismatched candidateRunId MUST fail!
    expect(() =>
      verifyHeldOutEvaluation(
        {
          ...unlinkedEval,
          candidateAdapterDigest: candidate.adapter.digest,
          candidateRunId: 'run-qual-different-adapter',
        },
        { candidate },
      ),
    ).toThrowError(
      expect.objectContaining({
        rejectionCode: 'EVALUATION_BINDING_MISMATCH',
      }),
    );

    // 4. Positive control: matching candidateAdapterDigest (+ matching candidateRunId) promotes cleanly!
    const promoted = await trackService.promoteTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'adapter-sft-track',
      target: { model: 'mlx-adapter-a-v1' },
      candidate,
      adapterBytes,
      evaluation: {
        ...unlinkedEval,
        candidateRunId: candidate.runId,
        candidateAdapterDigest: candidate.adapter.digest,
      },
    });
    expect(promoted.status).toBe('active');
    expect(promoted.getEvaluationEvidence()?.candidateAdapterDigest).toBe(
      candidate.adapter.digest,
    );

    trackService.dispose();
  });

  it('PR #6570 Thread 2: exhaustively drains multi-page descending runs, usage, jobs, and feedback windows (signalPageSize: 3 across 8 signals, including same-millisecond ties) before advancing watermarks', async () => {
    await ProjectQuestionCollection.create({ db });
    await ProjectGovernanceEventCollection.create({ db });
    await ProjectQuestionEffectCollection.create({ db });
    await ProjectWaitingItemCollection.create({ db });
    const jobs = await SmrtJobCollection.create({ db });
    const personas = await AgentPersonaCollection.create({ db });
    const feedback = await FeedbackCollection.create({ db });

    const quickChecks = await QuickCheckService.create(
      { db },
      { maxQuickChecks: 3, signalPageSize: 3 },
    );
    const questionsService = await ProjectQuestionsService.create(
      { db },
      { authorize: () => true },
    );
    quickChecks.setQuestionsService(questionsService);

    const triage = await TriageService.create({ db }, { signalPageSize: 3 });
    const dailyLogs = await DailyLogService.create(
      { db },
      {
        questionsService,
        triageService: triage,
        quickCheckService: quickChecks,
        signalPageSize: 3,
      },
    );

    const projectId = 'proj-multipage-drain';
    const runStore = { db, tenantId: TENANT_A, usageTracking: true };
    const persona = await withTenant({ tenantId: TENANT_A }, async () => {
      const p = await personas.create({
        tenantId: TENANT_A,
        name: 'Paged Drain Persona',
        agentClass: '@happyvertical/smrt-agents:Agent',
        runAsUserId: '44444444-4444-4444-8444-444444444444',
      });
      await p.save();
      return p;
    });

    // Seed 8 signals per source across 3 pages (signalPageSize: 3):
    // - Indices 3..6 share the EXACT SAME timestamp `10:05:00.000Z` (> pageSize = 3!) to prove tie-breaker pagination!
    // - Index 1 (`10:01:00.000Z`, oldest row on page 3!) carries a unique Quick Check reason (`fallback-substitution`)
    //   while indices 2..8 are `multi-attempt-repair`, proving QuickCheckService also drains all the way to page 3!
    const createdRunIds: string[] = [];
    for (let idx = 1; idx <= 8; idx += 1) {
      const tsIso =
        idx >= 3 && idx <= 6
          ? '2026-12-27T10:05:00.000Z'
          : `2026-12-27T10:0${idx}:00.000Z`;
      const tsDate = new Date(tsIso);

      const run = await openAiRun(
        runStore,
        {
          id: `paged-run-0${idx}`,
          type: 'turn',
          definitionKey: 'paged.turn',
          promptKey: TRACKED_CANARY_PROMPT.key,
          tags: { projectId },
        },
        { now: () => tsDate },
      );
      await finishAiRun(
        db,
        run.id,
        { status: 'failed' },
        { now: () => tsDate },
      );
      createdRunIds.push(run.id);

      const isOldestFallbackOnly = idx === 1;
      await db.query(
        `INSERT INTO _smrt_ai_usage (
           id, provider, model, operation, prompt_tokens, completion_tokens,
           total_tokens, estimated_cost, duration, class_name, tenant_id, tags,
           created_at, prompt_key, template_hash, call_id, entry_call_id, attempt
         ) VALUES (
           $1, 'openai', 'gpt-4o-mini', 'message', 10, 5,
           15, 0.001, 120, '@happyvertical/smrter:DailyLogService', $2, $3,
           $4, $5, 'abcdef0123456789', $1, $1, $6
         )`,
        `paged-usage-0${idx}`,
        TENANT_A,
        JSON.stringify(
          isOldestFallbackOnly
            ? {
                projectId,
                substitutions: [{ from: 'gpt-4o', to: 'gpt-4o-mini' }],
              }
            : { projectId },
        ),
        tsIso,
        TRACKED_CANARY_PROMPT.key,
        isOldestFallbackOnly ? 1 : 2,
      );

      await withTenant({ tenantId: TENANT_A }, async () => {
        const job = await jobs.create({
          tenantId: TENANT_A,
          objectType: '@happyvertical/smrt-projects:WorkItem',
          method: 'syncPaged',
          args: { projectId },
          status: 'failed',
          attempts: 3,
          lastError: `Paged job timeout #${idx}`,
          completedAt: tsDate,
        });
        await job.save();

        const fb = await feedback.create({
          tenantId: TENANT_A,
          personaId: String(persona.id),
          agentClass: '@happyvertical/smrt-agents:Agent',
          signalType: 'correction',
          source: 'human',
          correlationId: `paged-fb-0${idx}`,
          correction: `Paged feedback correction #${idx}`,
          created_at: tsDate,
          metadata: JSON.stringify({
            projectId,
            promptKey: TRACKED_CANARY_PROMPT.key,
          }),
        });
        await fb.save();
      });
    }

    const pass = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId,
      now: new Date('2026-12-27T11:00:00.000Z'),
    });

    // DailyLogService drained all 8 runs and all 8 usage calls across 3 pages!
    expect(pass.log.runCount).toBe(8);
    expect(pass.log.failedRunCount).toBe(8);
    expect(pass.log.callCount).toBe(8);
    expect(pass.log.totalTokens).toBe(8 * 15);
    expect(pass.log.getMetrics().substitutions).toBe(1);

    // TriageService drained all 8 failed runs, all 8 failed jobs, all 8 feedback items, and all 7 repair-loop calls!
    const items = pass.triageResult?.items ?? [];
    const jobBug = items.find(
      (i) => i.category === 'bug' && i.failureCode === 'JOB_TIMEOUT',
    );
    const runBug = items.find(
      (i) => i.category === 'bug' && i.failureCode === 'RUN_FAILED',
    );
    const instructionItem = items.find((i) => i.category === 'instruction');
    const repairGap = items.find((i) => i.category === 'model-gap');

    expect(jobBug?.occurrences).toBe(8);
    expect(runBug?.occurrences).toBe(8);
    expect(runBug?.getProcessedSignalIds()).toContain(
      `run:${createdRunIds[0]}`,
    ); // oldest run on page 3!
    expect(instructionItem?.occurrences).toBe(8);
    expect(repairGap?.occurrences).toBe(7); // indices 2..8 (including index 2 on page 3!)
    expect(repairGap?.getProcessedSignalIds()).toContain(
      'repair:paged-usage-02',
    );

    // QuickCheckService drained to page 3 and selected the unique `fallback-substitution` on `paged-usage-01`!
    const qcReasons = new Set(
      pass.quickCheckResult?.candidates.map((c) => c.reason),
    );
    expect(qcReasons.has('fallback-substitution')).toBe(true);
    expect(
      pass.quickCheckResult?.candidates.some(
        (c) => c.callId === 'paged-usage-01',
      ),
    ).toBe(true);
  });

  it('PR #6570 Thread 3: scopes SmrterDailyLog usage accounting, Quick Checks, and Rung-3 tier-drift strictly to projectId while keeping empty projectId tenant-wide', async () => {
    await ProjectQuestionCollection.create({ db });
    await ProjectGovernanceEventCollection.create({ db });
    await ProjectQuestionEffectCollection.create({ db });
    await ProjectWaitingItemCollection.create({ db });

    const quickChecks = await QuickCheckService.create({ db });
    const questionsService = await ProjectQuestionsService.create(
      { db },
      { authorize: () => true },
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

    const projectA = 'proj-active-alpha';
    const projectB = 'proj-idle-beta';
    const runStore = { db, tenantId: TENANT_A, usageTracking: true };

    // 1. Seed a parent turn run attributed to projectA + a child fusion run inheriting attribution via parentRunId:
    const parentRunA = await openAiRun(
      runStore,
      {
        id: 'proj-a-parent-run',
        type: 'turn',
        definitionKey: 'alpha.turn',
        tags: { projectId: projectA },
      },
      { now: () => new Date('2026-12-27T12:00:00.000Z') },
    );
    const childRunA = await openAiRun(
      runStore,
      {
        id: 'proj-a-child-fusion-run',
        parentRunId: parentRunA.id,
        type: 'fusion',
        definitionKey: 'alpha.fusion',
      },
      { now: () => new Date('2026-12-27T12:01:00.000Z') },
    );
    await finishAiRun(
      db,
      childRunA.id,
      { status: 'done' },
      { now: () => new Date('2026-12-27T12:01:30.000Z') },
    );
    await finishAiRun(
      db,
      parentRunA.id,
      { status: 'done' },
      { now: () => new Date('2026-12-27T12:02:00.000Z') },
    );

    // 2. Seed 6 direct projectA usage calls with fallback substitutions (triggers Rung-3 tier-fallback-drift for projectA):
    for (let idx = 1; idx <= 6; idx += 1) {
      await db.query(
        `INSERT INTO _smrt_ai_usage (
           id, provider, model, operation, prompt_tokens, completion_tokens,
           total_tokens, estimated_cost, duration, class_name, tenant_id, tags,
           created_at, prompt_key, tier_requested, tier_resolved, call_id, entry_call_id, attempt
         ) VALUES (
           $1, 'openai', 'gpt-4o-mini', 'message', 60, 40,
           100, 0.01, 150, '@happyvertical/smrt-projects:WorkItem', $2, $3,
           $4, 'alpha.prompt.direct', 'balanced', 'fast', $1, $1, 1
         )`,
        `alpha-direct-${idx}`,
        TENANT_A,
        JSON.stringify({
          projectId: projectA,
          substitutions: [{ from: 'gpt-4o', to: 'gpt-4o-mini' }],
        }),
        `2026-12-27T12:1${idx}:00.000Z`,
      );
    }

    // 3. Seed 2 usage calls without tags.projectId that belong to parentRunA and childRunA via runId,
    //    plus 1 blocked call for projectA:
    for (const [idx, runId] of [
      [1, parentRunA.id],
      [2, childRunA.id],
    ] as const) {
      await db.query(
        `INSERT INTO _smrt_ai_usage (
           id, provider, model, operation, prompt_tokens, completion_tokens,
           total_tokens, estimated_cost, duration, class_name, tenant_id, tags,
           created_at, prompt_key, run_id, call_id, entry_call_id, attempt
         ) VALUES (
           $1, 'anthropic', 'claude-3-5-haiku', 'chat', 70, 30,
           100, 0.01, 90, '@happyvertical/smrt-projects:WorkItem', $2, '{}',
           $3, 'alpha.prompt.viaRun', $4, $1, $1, 1
         )`,
        `alpha-run-linked-${idx}`,
        TENANT_A,
        `2026-12-27T12:2${idx}:00.000Z`,
        runId,
      );
    }
    await db.query(
      `INSERT INTO _smrt_ai_usage (
         id, provider, model, operation, prompt_tokens, completion_tokens,
         total_tokens, estimated_cost, duration, class_name, tenant_id, tags,
         created_at, prompt_key, call_id, entry_call_id, attempt
       ) VALUES (
         'alpha-blocked-1', 'openai', 'gpt-4o', 'blocked', 0, 0,
         0, 0, 0, '@happyvertical/smrt-projects:WorkItem', $1, $2,
         '2026-12-27T12:25:00.000Z', 'alpha.prompt.direct', 'alpha-blocked-1', 'alpha-blocked-1', 1
       )`,
      TENANT_A,
      JSON.stringify({ projectId: projectA }),
    );

    // 4. Seed 5 unattributed tenant-wide background calls (no tags.projectId and no project runId):
    for (let idx = 1; idx <= 5; idx += 1) {
      await db.query(
        `INSERT INTO _smrt_ai_usage (
           id, provider, model, operation, prompt_tokens, completion_tokens,
           total_tokens, estimated_cost, duration, class_name, tenant_id, tags,
           created_at, prompt_key, tier_requested, tier_resolved, call_id, entry_call_id, attempt
         ) VALUES (
           $1, 'openai', 'gpt-4o', 'message', 200, 100,
           300, 0.05, 200, 'TenantBackgroundWorker', $2, $3,
           $4, 'tenant.bg.prompt', 'balanced', 'fast', $1, $1, 1
         )`,
        `tenant-bg-${idx}`,
        TENANT_A,
        JSON.stringify({
          substitutions: [{ from: 'gpt-4o', to: 'gpt-4o-mini' }],
        }),
        `2026-12-27T12:3${idx}:00.000Z`,
      );
    }

    // --- Idle projectB MUST report 0 runs, 0 calls, 0 tokens, $0 cost, empty buckets, 0 Quick Checks, and 0 Rung-3 drift! ---
    const passB = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId: projectB,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T13:00:00.000Z'),
    });
    expect(passB.log.status).toBe('green');
    expect(passB.log.runCount).toBe(0);
    expect(passB.log.callCount).toBe(0);
    expect(passB.log.totalTokens).toBe(0);
    expect(passB.log.estimatedCostUsd).toBe(0);
    expect(passB.log.getMetrics().promptBuckets).toEqual({});
    expect(passB.log.getMetrics().modelBuckets).toEqual({});
    expect(passB.log.getMetrics().substitutions).toBe(0);
    expect(passB.log.getMetrics().blockedCalls).toBe(0);
    expect(passB.quickCheckResult?.questions ?? []).toHaveLength(0);
    expect(passB.triageResult?.items ?? []).toHaveLength(0);
    expect(passB.triageResult?.recommendations ?? []).toHaveLength(0);

    // --- Active projectA reports ONLY projectA's 2 runs and 8 non-blocked calls (+ 1 blocked call)! ---
    const passA = await dailyLogs.runDailyIntrospectionPass({
      tenantId: TENANT_A,
      projectId: projectA,
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T13:00:00.000Z'),
    });
    expect(passA.log.runCount).toBe(2);
    expect(passA.log.callCount).toBe(8);
    expect(passA.log.totalTokens).toBe(800);
    expect(passA.log.estimatedCostUsd).toBeCloseTo(0.08, 6);
    expect(passA.log.getMetrics().substitutions).toBe(6);
    expect(passA.log.getMetrics().blockedCalls).toBe(1);
    expect(passA.log.getMetrics().promptBuckets).toEqual({
      'alpha.prompt.direct': 6,
      'alpha.prompt.viaRun': 2,
    });
    expect(passA.log.getMetrics().modelBuckets).toEqual({
      'openai:gpt-4o-mini': 6,
      'anthropic:claude-3-5-haiku': 2,
    });
    expect(
      passA.triageResult?.recommendations.some(
        (rec) =>
          rec.failureCode === 'tier-fallback-drift' &&
          rec.promptKey === 'alpha.prompt.direct',
      ),
    ).toBe(true);
    expect(
      passA.triageResult?.recommendations.some(
        (rec) => rec.promptKey === 'tenant.bg.prompt',
      ),
    ).toBe(false);

    // --- Explicit `projectId: ''` preserves tenant-wide triage & log listing behavior! ---
    const tenantWideTriage = await triage.runTriagePass({
      tenantId: TENANT_A,
      projectId: '',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T13:00:00.000Z'),
    });
    expect(tenantWideTriage.scope).toBe(`tenant:${TENANT_A}`);
    expect(
      tenantWideTriage.recommendations.map((rec) => rec.promptKey).sort(),
    ).toEqual(['alpha.prompt.direct', 'tenant.bg.prompt']);

    const tenantWideLogs = await dailyLogs.listLogs(TENANT_A, '');
    expect(tenantWideLogs.map((l) => l.projectId).sort()).toEqual([
      projectA,
      projectB,
    ]);
  });
});
