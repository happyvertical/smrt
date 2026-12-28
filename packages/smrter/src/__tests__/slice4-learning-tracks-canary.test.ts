import {
  type DecisionClient,
  ensureSystemTables,
  field,
  getTestDatabase,
  InferenceBindingError,
  InferenceUnavailableError,
  type ReferenceViewer,
  SmrtObject,
  setDecisionTrackResolver,
  setInferenceResolver,
  smrt,
} from '@happyvertical/smrt-core';
import {
  createTrackInferenceResolver,
  registerTrackInferenceResolver,
} from '@happyvertical/smrt-inference/resolver';
import { ProjectCollection } from '@happyvertical/smrt-projects';
import {
  ProjectGovernanceEventCollection,
  ProjectQuestionCollection,
  ProjectQuestionEffectCollection,
  ProjectQuestionsService,
  ProjectWaitingItemCollection,
} from '@happyvertical/smrt-projects/questions';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ArtifactVerificationError,
  ArtifactVerifier,
  CanaryMonitor,
  clearDirtyDatasetRevisionSinks,
  DailyLogService,
  EvidenceEngine,
  type HeldOutEvaluationReport,
  LearningTrackAmbiguityError,
  LearningTrackCollection,
  LearningTrackConflictError,
  LearningTrackNotFoundError,
  LearningTrackService,
  MAX_STUDIO_ADAPTER_BYTES,
  parseStudioModelCandidate,
  SMRTER_EVIDENCE_EXPORT_PERMISSION,
  SMRTER_EVIDENCE_REVIEW_PERMISSION,
  SMRTER_TRACKS_MANAGE_PERMISSION,
  type StudioModelCandidate,
  smrterPrincipalFromPermissions,
  smrterProjectReadPermission,
  TrainingStudioExporter,
} from '../server.js';
import { sha256BytesHex, sha256Hex } from '../utils/sha256.js';
import { canonicalDigest } from '../utils/studio-contract.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

@smrt({
  tableName: 'smrter_slice4_work_notes',
  api: false,
  mcp: false,
  cli: false,
})
class Slice4WorkNote extends SmrtObject {
  @field({ type: 'text' })
  tenantId: string | null = null;

  @field({ type: 'text' })
  body: string = '';
}

function makeAdapterBytes(seedText: string, size = 64): Uint8Array {
  const out = new Uint8Array(size);
  const encoded = new TextEncoder().encode(seedText);
  for (let i = 0; i < size; i += 1) {
    out[i] = encoded[i % encoded.length]! ^ (i & 0xff);
  }
  return out;
}

function makeStudioCandidate(
  overrides: {
    runId?: string;
    modelId?: string;
    modelRevision?: string;
    baseDigest?: string;
    datasetDigest?: string;
    adapterBytes?: Uint8Array;
    resumedFromStep?: number;
    completedStep?: number;
    steps?: number;
  } = {},
): { candidate: StudioModelCandidate; adapterBytes: Uint8Array } {
  const adapterBytes =
    overrides.adapterBytes ?? makeAdapterBytes('slice4-safetensors-v1', 128);
  const steps = overrides.steps ?? 24;
  const resumedFromStep = overrides.resumedFromStep ?? 12;
  const completedStep = overrides.completedStep ?? steps;

  const candidate: StudioModelCandidate = {
    version: 1,
    status: 'qualified-local-smoke',
    runId: overrides.runId ?? 'run-slice4-qual-001',
    startedAt: '2026-12-27T10:00:00.000Z',
    finishedAt: '2026-12-27T10:05:00.000Z',
    host: { hardware: 'Apple-M3-Max' },
    backend: { name: 'mlx-lm', version: '0.32.2', mlxVersion: '0.32.2' },
    model: {
      id: overrides.modelId ?? 'mlx-community/Qwen2.5-0.5B-Instruct-4bit',
      revision:
        overrides.modelRevision ?? 'a5339a4131f135d0fdc6a5c8b5bbed2753bbe0f3',
      digest:
        overrides.baseDigest ?? `sha256:${sha256Hex('frozen-base-model-v1')}`,
      tokenizerDigest: `sha256:${sha256Hex('frozen-tokenizer-v1')}`,
    },
    dataset: {
      digest:
        overrides.datasetDigest ?? `sha256:${sha256Hex('clean-dataset-v1')}`,
    },
    recipe: {
      digest: `sha256:${sha256Hex('dpo-recipe-v1')}`,
      rank: 8,
      numLayers: 16,
      scale: 16.0,
      dropout: 0.05,
      steps,
      seed: 107,
    },
    qualification: {
      durationMs: 18_400,
      peakMemoryBytes: 512 * 1024 * 1024,
    },
    checkpoint: {
      digest: `sha256:${sha256Hex('checkpoint-step-12')}`,
      resumedFromStep,
      completedStep,
    },
    reload: {
      durationMs: 420,
      outputDigest: `sha256:${sha256Hex('reload-smoke-output')}`,
      generatedTokens: 48,
    },
    adapter: {
      format: 'safetensors',
      digest: `sha256:${sha256BytesHex(adapterBytes)}`,
      byteLength: adapterBytes.byteLength,
    },
  };
  return { candidate, adapterBytes };
}

function makeHeldOutEvaluation(
  candidate: StudioModelCandidate,
  overrides: Partial<HeldOutEvaluationReport> = {},
): HeldOutEvaluationReport {
  return {
    version: 1,
    completed: true,
    startedAt: '2026-12-27T10:06:00.000Z',
    finishedAt: '2026-12-27T10:08:00.000Z',
    candidateRunId: candidate.runId,
    candidateAdapterDigest: candidate.adapter.digest,
    baseModelId: candidate.model.id,
    baseDigest: candidate.model.digest,
    datasetDigest: candidate.dataset.digest,
    cases: 12,
    netWins: 4,
    pairedRegressions: 0,
    permissionViolations: 0,
    ...overrides,
  };
}

async function insertAiUsageRow(
  db: DatabaseInterface,
  input: {
    id: string;
    tenantId: string | null;
    promptKey: string;
    duration?: number;
    cost?: number;
    runId?: string | null;
    stepInstanceId?: string | null;
    attempt?: number;
    tags: Record<string, unknown>;
    createdAt?: string;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO _smrt_ai_usage
      (id, provider, model, operation, prompt_tokens, completion_tokens,
       total_tokens, estimated_cost, duration, class_name, tenant_id, tags,
       created_at, prompt_key, call_id, entry_call_id, run_id, step_instance_id, attempt)
     VALUES ($1, 'openai', 'mlx-qwen-lora', 'chat', 40, 20, 60, $2, $3, 'Slice4WorkNote', $4, $5,
             $6, $7, $1, $1, $8, $9, $10)`,
    input.id,
    input.cost ?? 0.002,
    input.duration ?? 150,
    input.tenantId,
    JSON.stringify(input.tags),
    input.createdAt ?? '2026-12-27T15:00:00.000Z',
    input.promptKey,
    input.runId ?? 'run-canary-1',
    input.stepInstanceId ?? null,
    input.attempt ?? 1,
  );
}

describe('Slice 4 (#6565): multi-track LearningTrack selectors, ArtifactVerifier, and CanaryMonitor', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    clearDirtyDatasetRevisionSinks();
    setInferenceResolver(undefined);
    setDecisionTrackResolver(undefined);
    enableTenancy();
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await ensureSystemTables(db);
    await LearningTrackCollection.create({ db });
  });

  afterEach(async () => {
    clearDirtyDatasetRevisionSinks();
    setInferenceResolver(undefined);
    setDecisionTrackResolver(undefined);
    disableTenancy();
    await db?.close?.();
  });

  it('routes two simultaneous LearningTracks in one project independently (decision-probe on route:decision + dpo-lora on route:generation) while honoring mode:off, tenant isolation, and pair rules', async () => {
    const trackService = await LearningTrackService.create({ db });
    const managerA = smrterPrincipalFromPermissions(
      [SMRTER_TRACKS_MANAGE_PERMISSION],
      { id: 'track-owner-a', tenantId: TENANT_A },
    );
    const managerB = smrterPrincipalFromPermissions(
      [SMRTER_TRACKS_MANAGE_PERMISSION],
      { id: 'track-owner-b', tenantId: TENANT_B },
    );

    const projectId = 'proj-multi-track';

    // Track 1: decision-probe predicate track on `route: 'decision'`
    await trackService.configureTrack({
      principal: managerA,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'predicate-triage-probe',
      recipe: 'decision-probe',
      selector: {
        personaId: 'persona-triage',
        operation: 'should-escalate',
      },
      baseModelId: 'typesafe/probe-v1',
      baseDigest: `sha256:${sha256Hex('probe-base-v1')}`,
      schemaFingerprint: 'predicate:v1',
    });

    const probeEval: HeldOutEvaluationReport = {
      version: 1,
      completed: true,
      finishedAt: '2026-12-27T11:00:00.000Z',
      baseModelId: 'typesafe/probe-v1',
      baseDigest: `sha256:${sha256Hex('probe-base-v1')}`,
      datasetDigest: `sha256:${sha256Hex('probe-heldout-v1')}`,
      cases: 20,
      netWins: 6,
      pairedRegressions: 0,
      permissionViolations: 0,
    };

    await trackService.promoteTrack({
      principal: managerA,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'predicate-triage-probe',
      target: {
        model: 'probe-escalate-v1',
        threshold: 0.7,
      },
      evaluation: probeEval,
    });

    // Track 2: dpo-lora generation track on `route: 'generation'`
    await trackService.configureTrack({
      principal: managerA,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'summary-dpo-lora',
      recipe: 'dpo-lora',
      selector: {
        personaId: 'persona-writer',
        operation: 'draft-brief',
        promptKey: 'work.brief.draft',
        tier: 'good',
      },
      schemaFingerprint: 'brief:v1',
    });

    const { candidate, adapterBytes } = makeStudioCandidate();
    await trackService.promoteTrack({
      principal: managerA,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'summary-dpo-lora',
      target: {
        model: 'mlx-dpo-brief-v1',
        params: { temperature: 0.15 },
      },
      candidate,
      adapterBytes,
      evaluation: makeHeldOutEvaluation(candidate),
    });

    // Tenant B configures a same-named project track with a different model — must never cross-leak!
    await trackService.configureTrack({
      principal: managerB,
      tenantId: TENANT_B,
      projectId,
      trackKey: 'summary-dpo-lora',
      recipe: 'prompt-only',
      selector: {
        personaId: 'persona-writer',
        operation: 'draft-brief',
        promptKey: 'work.brief.draft',
        tier: 'good',
      },
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest: `sha256:${sha256Hex('gpt-4o-mini')}`,
    });
    await trackService.promoteTrack({
      principal: managerB,
      tenantId: TENANT_B,
      projectId,
      trackKey: 'summary-dpo-lora',
      target: { model: 'tenant-b-secret-model' },
      evaluation: {
        ...probeEval,
        baseModelId: 'openai/gpt-4o-mini',
        baseDigest: `sha256:${sha256Hex('gpt-4o-mini')}`,
      },
    });

    // Equal-specificity sibling collision in the same project is refused!
    await expect(
      trackService.configureTrack({
        principal: managerA,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'duplicate-summary-track',
        recipe: 'prompt-only',
        selector: {
          personaId: 'persona-writer',
          operation: 'draft-brief',
          promptKey: 'work.brief.draft',
          tier: 'good',
        },
      }),
    ).rejects.toBeInstanceOf(LearningTrackAmbiguityError);

    // Wire both resolvers (`modeOff` toggle exercises `mode: 'off'` across both routes).
    let modeOff = false;
    const trackInferenceResolver = createTrackInferenceResolver({
      lookup: trackService.createTrackBindingLookup(),
      fallback: {
        resolve: (_req, ctx) => ctx.resolveFromConfig(_req),
        mode: () => (modeOff ? { mode: 'off', unavailable: 'off' } : undefined),
      },
    });
    registerTrackInferenceResolver(trackInferenceResolver);

    const probeDecide = vi.fn(async () => ({
      model: 'probe-escalate-v1',
      provenance: { provider: 'typesafe', model: 'probe-escalate-v1' },
      usage: { promptTokens: 5, completionTokens: 1, totalTokens: 6 },
      answers: { result: { type: 'predicate' as const, probability: 0.82 } },
    }));
    const probeClient: DecisionClient = {
      getCapabilities: async () => ({ decisions: true }),
      decide: probeDecide,
    };
    setDecisionTrackResolver(
      trackService.createDecisionTrackResolver({
        inferenceResolver: trackInferenceResolver,
        clients: { 'predicate-triage-probe': probeClient },
      }),
    );

    const genMessage = vi.fn(
      async (_prompt: string, _opts?: Record<string, unknown>) =>
        '{"result": false}',
    );
    const note = new Slice4WorkNote({
      db,
      tenantId: TENANT_A,
      body: 'Critical production incident report',
      ai: { embed: vi.fn(), message: genMessage } as never,
      usage: { enabled: true, persist: true },
    });
    await (note as unknown as { initialize(): Promise<void> }).initialize();

    // 1. Decision-probe track answers matching predicate call on `route: 'decision'`.
    const evalDecision = await withTenant({ tenantId: TENANT_A }, () =>
      note.evaluate('requires immediate escalation?', {
        projectId,
        personaId: 'persona-triage',
        operation: 'should-escalate',
        promptKey: 'work.triage.escalate',
      }),
    );
    expect(evalDecision).toMatchObject({
      result: true,
      probability: 0.82,
      route: 'decision',
      provenance: { provider: 'typesafe', model: 'probe-escalate-v1' },
    });
    expect(probeDecide).toHaveBeenCalledTimes(1);
    expect(genMessage).not.toHaveBeenCalled();

    // 2. Generation DPO-LoRA track answers matching generation call on `route: 'generation'`.
    genMessage.mockResolvedValueOnce('Concise executive brief.');
    const brief = await withTenant({ tenantId: TENANT_A }, () =>
      note.do('Draft a 1-sentence brief.', {
        tier: 'good',
        projectId,
        personaId: 'persona-writer',
        operation: 'draft-brief',
        promptKey: 'work.brief.draft',
      }),
    );
    expect(brief).toBe('Concise executive brief.');
    expect(genMessage).toHaveBeenCalledTimes(1);
    expect(genMessage.mock.calls[0]?.[1]).toMatchObject({
      model: 'mlx-dpo-brief-v1',
      temperature: 0.15,
      usageTags: {
        learningTrackKey: 'summary-dpo-lora',
        learningBindingRevision: '1',
        projectId,
        tierRequested: 'good',
        tierResolved: 'good',
      },
    });
    expect(genMessage.mock.calls[0]?.[1]?.model).not.toBe(
      'tenant-b-secret-model',
    );

    // 3. Unmatched call in the same project leaves default model untouched!
    genMessage.mockResolvedValueOnce('Default model answer.');
    await withTenant({ tenantId: TENANT_A }, () =>
      note.do('Unmatched operation', {
        tier: 'good',
        projectId,
        personaId: 'persona-other',
        operation: 'other-op',
      }),
    );
    expect(genMessage.mock.calls[1]?.[1]).not.toHaveProperty('model');

    // 4. `mode: 'off'` blocks BOTH the generation track AND the decision-probe track!
    modeOff = true;
    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        note.do('Blocked generation', {
          tier: 'good',
          projectId,
          personaId: 'persona-writer',
          operation: 'draft-brief',
          promptKey: 'work.brief.draft',
        }),
      ),
    ).rejects.toBeInstanceOf(InferenceUnavailableError);
    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        note.evaluate('Blocked decision', {
          projectId,
          personaId: 'persona-triage',
          operation: 'should-escalate',
        }),
      ),
    ).rejects.toBeInstanceOf(InferenceUnavailableError);
    modeOff = false;

    // 5. Endpoint/key pair rule: a track target naming its own baseUrl without apiKey fails closed.
    await trackService.configureTrack({
      principal: managerA,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'unbound-endpoint-track',
      recipe: 'prompt-only',
      selector: { operation: 'bad-endpoint-op', tier: 'cheap' },
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest: `sha256:${sha256Hex('gpt-4o-mini')}`,
    });
    await trackService.promoteTrack({
      principal: managerA,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'unbound-endpoint-track',
      target: {
        provider: 'openai',
        model: 'local-unbound',
        baseUrl: 'http://127.0.0.1:9123/v1',
      },
      evaluation: {
        ...probeEval,
        baseModelId: 'openai/gpt-4o-mini',
        baseDigest: `sha256:${sha256Hex('gpt-4o-mini')}`,
      },
    });
    const configuredNote = new Slice4WorkNote({
      db,
      tenantId: TENANT_A,
      ai: { provider: 'openai', apiKey: 'sk-app', model: 'gpt-4o-mini' },
    });
    await (
      configuredNote as unknown as { initialize(): Promise<void> }
    ).initialize();
    await expect(
      withTenant({ tenantId: TENANT_A }, () =>
        configuredNote.do('Should fail pair check', {
          tier: 'cheap',
          projectId,
          operation: 'bad-endpoint-op',
        }),
      ),
    ).rejects.toBeInstanceOf(InferenceBindingError);

    trackService.dispose();
  });

  it('enforces ArtifactVerifier promotion gates: held-out eval required, regressions/violations/stacked-LoRA rejected, bare-base eval required on base/schema drift, and tombstoneSource() blocks promotion via needsCleanRebuild', async () => {
    const engine = await EvidenceEngine.create({ db });
    const exporter = await TrainingStudioExporter.create({ db });
    const trackService = await LearningTrackService.create({ db });
    const verifier = new ArtifactVerifier();

    const projectId = 'proj-verifier';
    const reviewer = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_REVIEW_PERMISSION,
        smrterProjectReadPermission(projectId),
      ],
      { id: 'rev-1', tenantId: TENANT_A },
    );
    const exporterActor = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_EXPORT_PERMISSION,
        smrterProjectReadPermission(projectId),
      ],
      { id: 'exp-1', tenantId: TENANT_A },
    );
    const trackManager = smrterPrincipalFromPermissions(
      [SMRTER_TRACKS_MANAGE_PERMISSION],
      { id: 'mgr-1', tenantId: TENANT_A },
    );

    // Publish a reviewed dataset revision with 2 train + 1 dev cases.
    const c1 = (
      await engine.nominateCase({
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        sourceGroup: 'grp-train-1',
        split: 'train',
        prompt:
          'Write a tenant-scoped SmrtCollection finder for project tasks.',
        chosenOutput:
          'Use withTenant({ tenantId }) and filter tenantId explicitly.',
        sourceType: 'test:SourceDoc',
        sourceId: 'src-1',
        verificationKind: 'human',
      })
    ).curatedCase;
    const c2 = (
      await engine.nominateCase({
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        sourceGroup: 'grp-dev-1',
        split: 'development',
        prompt: 'How are numeric schema types chosen on SmrtObject properties?',
        chosenOutput:
          'Integer fields default to 0 and decimal fields default to 0.0.',
        sourceType: 'test:SourceDoc',
        sourceId: 'src-2',
        verificationKind: 'human',
      })
    ).curatedCase;

    for (const row of [c1, c2]) {
      await engine.reviewCase({
        principal: reviewer,
        tenantId: TENANT_A,
        caseId: String(row.id),
        expectedRevision: 1,
        license: 'MIT',
        sourceLabel: `Doc ${row.sourceId}`,
        reviewedAt: '2026-12-27T09:00:00.000Z',
      });
    }

    const published = await exporter.publishDatasetRevision({
      principal: exporterActor,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'code-sft',
      title: 'Slice 4 Clean Qualification Dataset',
      exportMode: 'training-only',
    });

    const track = await trackService.configureTrack({
      principal: trackManager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'code-sft',
      recipe: 'sft-lora',
      selector: { promptKey: 'code.helper' },
      datasetRevisionId: String(published.revision.id),
      minSamples: 2,
      schemaFingerprint: 'schema-v1',
    });

    const { candidate, adapterBytes } = makeStudioCandidate({
      datasetDigest: published.revision.digest,
    });
    const cleanEval = makeHeldOutEvaluation(candidate);

    // 1. Review/export principals CANNOT promote tracks!
    await expect(
      trackService.promoteTrack({
        principal: reviewer,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'sft-v1' },
        candidate,
        adapterBytes,
        evaluation: cleanEval,
      }),
    ).rejects.toThrow(/smrter\.tracks\.manage/);

    // 2. `qualified-local-smoke` alone (without held-out evaluation) NEVER grants promotion!
    await expect(
      trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'sft-v1' },
        candidate,
        evaluation: undefined,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'MISSING_HELD_OUT_EVALUATION',
    );

    // 3. Rejects paired regressions > 0, permission violations > 0, incomplete eval, netWins <= 0.
    await expect(
      trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'sft-v1' },
        candidate,
        evaluation: { ...cleanEval, pairedRegressions: 1 },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'EVALUATION_PAIRED_REGRESSION',
    );

    await expect(
      trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'sft-v1' },
        candidate,
        evaluation: { ...cleanEval, permissionViolations: 1 },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'EVALUATION_PERMISSION_VIOLATION',
    );

    await expect(
      trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'sft-v1' },
        candidate,
        evaluation: { ...cleanEval, completed: false },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'INCOMPLETE_EVALUATION',
    );

    await expect(
      trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'sft-v1' },
        candidate,
        evaluation: { ...cleanEval, netWins: 0 },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'INSUFFICIENT_NET_WINS',
    );

    // 4. Rejects mutable base revision, bad checkpoint resume, oversized/corrupted adapter bytes, duplicate JSON keys, and stacked LoRA.
    expect(() =>
      parseStudioModelCandidate({
        ...candidate,
        model: { ...candidate.model, revision: 'main' },
      }),
    ).toThrow(/immutable/);

    expect(() =>
      parseStudioModelCandidate({
        ...candidate,
        checkpoint: {
          ...candidate.checkpoint,
          resumedFromStep: 23,
          completedStep: 23,
        },
      }),
    ).toThrowError(
      expect.objectContaining({
        rejectionCode: 'INVALID_CHECKPOINT_RESUME',
      }),
    );

    expect(() =>
      parseStudioModelCandidate(candidate, {
        adapterBytes: makeAdapterBytes('tampered-weights', 128),
      }),
    ).toThrow(/digest/);

    expect(() =>
      parseStudioModelCandidate({
        ...candidate,
        adapter: {
          ...candidate.adapter,
          byteLength: MAX_STUDIO_ADAPTER_BYTES + 1,
        },
      }),
    ).toThrow(/bounds/);

    expect(() =>
      parseStudioModelCandidate('{"version":1,"version":1}'),
    ).toThrow(/duplicate/);

    expect(() =>
      parseStudioModelCandidate({
        ...candidate,
        parentAdapterDigest: `sha256:${sha256Hex('prior-lora')}`,
      }),
    ).toThrow(/Stacked-LoRA/);

    // Also verify Studio's raw paired evaluation document shape passes cleanly.
    const studioPairedContents = {
      version: 1,
      finishedAt: '2026-12-27T10:10:00.000Z',
      workerOutcome: 'finished',
      bindings: {
        qualificationRunId: candidate.runId,
        candidateAdapterDigest: candidate.adapter.digest,
        trainingDatasetDigest: candidate.dataset.digest,
        model: candidate.model,
      },
      summary: {
        cases: 6,
        wins: 3,
        losses: 0,
        ties: 3,
        permissionViolations: 0,
        failedAttempts: 0,
      },
    };
    const studioPairedDoc = {
      ...studioPairedContents,
      digest: canonicalDigest(studioPairedContents),
    };
    expect(
      verifier.verifyPromotion({
        principal: trackManager,
        track,
        datasetRevision: published.revision,
        candidate: JSON.stringify(candidate),
        adapterBytes,
        evaluation: JSON.stringify(studioPairedDoc),
      }).evaluation.netWins,
    ).toBe(3);

    // 5. Promote v1 cleanly.
    const promotedV1 = await trackService.promoteTrack({
      principal: trackManager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'code-sft',
      target: { model: 'mlx-sft-v1' },
      candidate,
      adapterBytes,
      evaluation: cleanEval,
    });
    expect(promotedV1.status).toBe('active');
    expect(promotedV1.bindingRevision).toBe(1);

    // Stacked LoRA where prior adapter digest is posed as the new base model is rejected!
    const stackedOnPrior = makeStudioCandidate({
      runId: 'run-stacked-bad',
      baseDigest: candidate.adapter.digest,
      datasetDigest: published.revision.digest,
    });
    await expect(
      trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'mlx-sft-stacked' },
        candidate: stackedOnPrior.candidate,
        evaluation: makeHeldOutEvaluation(stackedOnPrior.candidate),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'STACKED_LORA_FORBIDDEN',
    );

    // 6. Base digest / schemaFingerprint change requires bare-base held-out evaluation + fresh adapter!
    const newBaseDigest = `sha256:${sha256Hex('frozen-base-model-v2')}`;
    const retrainedV2 = makeStudioCandidate({
      runId: 'run-slice4-qual-002',
      baseDigest: newBaseDigest,
      datasetDigest: published.revision.digest,
      adapterBytes: makeAdapterBytes('slice4-safetensors-v2-clean', 128),
    });

    await expect(
      trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'mlx-sft-v2' },
        candidate: retrainedV2.candidate,
        adapterBytes: retrainedV2.adapterBytes,
        evaluation: makeHeldOutEvaluation(retrainedV2.candidate),
        schemaFingerprint: 'schema-v2',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'BARE_BASE_EVALUATION_REQUIRED',
    );

    // Carrying the old adapter digest onto the new baseDigest is rejected (`STALE_BASE_ADAPTER`).
    const staleAdapterOnNewBase: StudioModelCandidate = {
      ...retrainedV2.candidate,
      adapter: candidate.adapter,
    };
    await expect(
      trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'mlx-sft-stale' },
        candidate: staleAdapterOnNewBase,
        evaluation: makeHeldOutEvaluation(staleAdapterOnNewBase),
        bareBaseEvaluation: {
          version: 1,
          completed: true,
          finishedAt: '2026-12-27T10:03:00.000Z',
          baseModelId: staleAdapterOnNewBase.model.id,
          baseDigest: newBaseDigest,
          schemaFingerprint: 'schema-v2',
          datasetDigest: published.revision.digest,
          cases: 12,
          passCount: 5,
          permissionViolations: 0,
        },
        schemaFingerprint: 'schema-v2',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'STALE_BASE_ADAPTER',
    );

    // Supplying valid bareBaseEvaluation + cleanly retrained v2 adapter succeeds!
    const promotedV2 = await trackService.promoteTrack({
      principal: trackManager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'code-sft',
      target: { model: 'mlx-sft-v2' },
      candidate: retrainedV2.candidate,
      adapterBytes: retrainedV2.adapterBytes,
      evaluation: makeHeldOutEvaluation(retrainedV2.candidate),
      bareBaseEvaluation: {
        version: 1,
        completed: true,
        finishedAt: '2026-12-27T10:03:00.000Z',
        baseModelId: retrainedV2.candidate.model.id,
        baseDigest: newBaseDigest,
        schemaFingerprint: 'schema-v2',
        datasetDigest: published.revision.digest,
        cases: 12,
        passCount: 5,
        permissionViolations: 0,
      },
      schemaFingerprint: 'schema-v2',
    });
    expect(promotedV2.bindingRevision).toBe(2);
    expect(promotedV2.baseDigest).toBe(newBaseDigest);
    expect(promotedV2.schemaFingerprint).toBe('schema-v2');

    // 7. Source tombstoning invalidates the dataset revision AND marks the descendant LearningTrack `needs-clean-rebuild`!
    const tombstoned = await engine.tombstoneSource({
      tenantId: TENANT_A,
      sourceType: 'test:SourceDoc',
      sourceId: 'src-1',
      reason: 'GDPR erasure request',
    });
    expect(tombstoned.dirtyRevisionIds).toContain(
      String(published.revision.id),
    );

    const dirtiedTrack = await trackService.getTrack(
      TENANT_A,
      projectId,
      'code-sft',
    );
    expect(dirtiedTrack?.needsCleanRebuild).toBe(true);
    expect(dirtiedTrack?.status).toBe('needs-clean-rebuild');

    // Dirtied track stops routing and blocks any promotion until rebuilt from a clean dataset revision!
    const lookup = trackService.createTrackBindingLookup();
    expect(
      await lookup({
        tenantId: TENANT_A,
        projectId,
        promptKey: 'code.helper',
        tier: 'good',
      }),
    ).toEqual([]);

    await expect(
      trackService.promoteTrack({
        principal: trackManager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        target: { model: 'mlx-sft-v3-blocked' },
        candidate: retrainedV2.candidate,
        evaluation: makeHeldOutEvaluation(retrainedV2.candidate),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ArtifactVerificationError &&
        err.rejectionCode === 'TRACK_NEEDS_CLEAN_REBUILD',
    );

    // Nominate + review a fresh clean train case, publish a clean dataset revision, and resetCleanRebuild!
    const c3 = (
      await engine.nominateCase({
        tenantId: TENANT_A,
        projectId,
        trackKey: 'code-sft',
        sourceGroup: 'grp-train-clean-2',
        split: 'train',
        prompt:
          'How should cross-package object references be declared in smrt?',
        chosenOutput:
          'Use qualified @crossPackageRef across package boundaries.',
        sourceType: 'test:SourceDoc',
        sourceId: 'src-3',
        verificationKind: 'human',
      })
    ).curatedCase;
    await engine.reviewCase({
      principal: reviewer,
      tenantId: TENANT_A,
      caseId: String(c3.id),
      expectedRevision: 1,
      license: 'MIT',
      sourceLabel: 'Doc src-3',
      reviewedAt: '2026-12-27T11:30:00.000Z',
    });
    const cleanPublished = await exporter.publishDatasetRevision({
      principal: exporterActor,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'code-sft',
      title: 'Slice 4 Rebuilt Clean Dataset',
      exportMode: 'training-only',
    });
    const resetTrack = await trackService.resetCleanRebuild({
      principal: trackManager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'code-sft',
      datasetRevisionId: String(cleanPublished.revision.id),
    });
    expect(resetTrack.needsCleanRebuild).toBe(false);
    expect(resetTrack.status).toBe('draft');

    trackService.dispose();
  });

  it('evaluates CanaryMonitor watch-window breaches: autoRollback=false opens ONE urgent ProjectQuestion + Daily Log alert without mutating target, and autoRollback=true atomically reverts ONLY the breaching track while sibling tracks stay active', async () => {
    await ProjectCollection.create({ db });
    await ProjectQuestionCollection.create({ db });
    await ProjectGovernanceEventCollection.create({ db });
    await ProjectQuestionEffectCollection.create({ db });
    await ProjectWaitingItemCollection.create({ db });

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

    const manager = smrterPrincipalFromPermissions(
      [SMRTER_TRACKS_MANAGE_PERMISSION],
      { id: 'canary-owner', tenantId: TENANT_A },
    );
    const projectId = 'proj-canary-loop';
    const baseDigest = `sha256:${sha256Hex('canary-base-v1')}`;
    const baseEval: HeldOutEvaluationReport = {
      version: 1,
      completed: true,
      finishedAt: '2026-12-27T12:00:00.000Z',
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest,
      datasetDigest: `sha256:${sha256Hex('canary-ds')}`,
      cases: 16,
      netWins: 5,
      pairedRegressions: 0,
      permissionViolations: 0,
    };

    // Sibling Track S: active decision-probe track in the SAME project (must stay untouched!).
    await trackService.configureTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'sibling-probe-track',
      recipe: 'decision-probe',
      selector: { operation: 'approve-gate' },
      baseModelId: 'typesafe/probe',
      baseDigest: `sha256:${sha256Hex('probe-base')}`,
    });
    await trackService.promoteTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'sibling-probe-track',
      target: { model: 'sibling-probe-v1', threshold: 0.6 },
      evaluation: {
        ...baseEval,
        baseModelId: 'typesafe/probe',
        baseDigest: `sha256:${sha256Hex('probe-base')}`,
      },
    });

    // Track A (`autoRollback: false`, default): promote v1 baseline, then launch v2 canary.
    await trackService.configureTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'manual-guard-track',
      recipe: 'prompt-only',
      selector: { promptKey: 'canary.manual.prompt' },
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest,
      autoRollback: false,
      watchConfig: {
        minCalls: 3,
        maxRepairRate: 0.2,
        maxFallbackRate: 0.2,
        maxP95Ms: 500,
        maxMeanCost: 0.01,
      },
    });
    await trackService.promoteTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'manual-guard-track',
      target: { model: 'stable-baseline-v1' },
      evaluation: baseEval,
    });
    await trackService.startCanary({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'manual-guard-track',
      target: { model: 'regressing-canary-v2' },
      evaluation: baseEval,
    });

    // Seed 2 canary calls (< minCalls 3) -> insufficient-samples.
    for (let i = 1; i <= 2; i += 1) {
      await insertAiUsageRow(db, {
        id: `manual-c-${i}`,
        tenantId: TENANT_A,
        promptKey: 'canary.manual.prompt',
        duration: 900,
        cost: 0.02,
        stepInstanceId: `step-m-${i}`,
        attempt: 2,
        tags: {
          learningTrackKey: 'manual-guard-track',
          learningBindingRevision: '2',
          projectId,
          substitutions: [{ from: 'canary', to: 'fallback' }],
        },
      });
    }
    const underSampled = await monitor.evaluateCanary({
      tenantId: TENANT_A,
      projectId,
      trackKey: 'manual-guard-track',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:00:00.000Z'),
    });
    expect(underSampled.status).toBe('insufficient-samples');
    expect(underSampled.breached).toBe(false);

    // Seed 3rd breaching call -> triggers default urgent ProjectQuestion + Daily Log alert WITHOUT mutating target!
    await insertAiUsageRow(db, {
      id: 'manual-c-3',
      tenantId: TENANT_A,
      promptKey: 'canary.manual.prompt',
      duration: 950,
      cost: 0.025,
      stepInstanceId: 'step-m-3',
      attempt: 2,
      tags: {
        learningTrackKey: 'manual-guard-track',
        learningBindingRevision: '2',
        projectId,
      },
    });

    const manualBreach1 = await monitor.evaluateCanary({
      tenantId: TENANT_A,
      projectId,
      trackKey: 'manual-guard-track',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:05:00.000Z'),
    });
    expect(manualBreach1.status).toBe('breached-awaiting-approval');
    expect(manualBreach1.action).toBe('question-opened');
    expect(manualBreach1.breaches.map((b) => b.kind)).toEqual([
      'repair-rate',
      'fallback-rate',
      'p95-latency',
      'mean-cost',
    ]);
    expect(manualBreach1.rollbackQuestion?.waiting?.urgency).toBe('urgent');
    // Target binding is NOT mutated!
    expect(manualBreach1.track.status).toBe('canary');
    expect(manualBreach1.track.getTarget().model).toBe('regressing-canary-v2');

    // Re-running evaluateCanary is idempotent: reuses the SAME urgent ProjectQuestion (0 duplicates!).
    const manualBreach2 = await monitor.evaluateCanary({
      tenantId: TENANT_A,
      projectId,
      trackKey: 'manual-guard-track',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:10:00.000Z'),
    });
    expect(manualBreach2.replay).toBe(true);
    expect(manualBreach2.rollbackQuestion?.id).toBe(
      manualBreach1.rollbackQuestion?.id,
    );

    const openQuestions = await withTenant({ tenantId: TENANT_A }, async () => {
      const qColl = await ProjectQuestionCollection.create({ db });
      return qColl.list({ where: { tenantId: TENANT_A, metaId: projectId } });
    });
    expect(openQuestions).toHaveLength(1);

    // Daily Log viewer sees the canary alert, LearningTrack evidence summary, and urgent rollback question!
    const viewer: ReferenceViewer = {
      tenantId: TENANT_A,
      principalId: 'canary-owner',
      projectId,
      permissions: [
        smrterProjectReadPermission(projectId),
        'projects.questions.answer',
      ],
    };
    const renderedAlertLog = await dailyLogs.renderDailyLogForViewer(viewer, {
      tenantId: TENANT_A,
      projectId,
      windowKey: '2026-12-27',
    });
    expect(renderedAlertLog?.status).toBe('attention');
    expect(renderedAlertLog?.questions).toHaveLength(1);
    expect(
      renderedAlertLog?.evidence.some((e) =>
        e.summary.includes('LearningTrack manual-guard-track'),
      ),
    ).toBe(true);

    // Track B (`autoRollback: true`, opt-in): promote v1 baseline, launch v2 canary, breach -> atomic revert!
    await trackService.configureTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'auto-revert-track',
      recipe: 'prompt-only',
      selector: { promptKey: 'canary.auto.prompt' },
      baseModelId: 'openai/gpt-4o-mini',
      baseDigest,
      autoRollback: true,
      watchConfig: {
        minCalls: 2,
        maxP95Ms: 400,
      },
    });
    await trackService.promoteTrack({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'auto-revert-track',
      target: { model: 'trusted-prior-v1' },
      evaluation: baseEval,
    });
    const autoCanary = await trackService.startCanary({
      principal: manager,
      tenantId: TENANT_A,
      projectId,
      trackKey: 'auto-revert-track',
      target: { model: 'slow-canary-v2' },
      evaluation: baseEval,
    });
    expect(autoCanary.bindingRevision).toBe(2);

    // Baseline rev 1 fast calls + Canary rev 2 slow calls (> 400ms).
    await insertAiUsageRow(db, {
      id: 'auto-b-1',
      tenantId: TENANT_A,
      promptKey: 'canary.auto.prompt',
      duration: 110,
      tags: {
        learningTrackKey: 'auto-revert-track',
        learningBindingRevision: '1',
        projectId,
      },
    });
    for (let i = 1; i <= 2; i += 1) {
      await insertAiUsageRow(db, {
        id: `auto-c-${i}`,
        tenantId: TENANT_A,
        promptKey: 'canary.auto.prompt',
        duration: 780,
        tags: {
          learningTrackKey: 'auto-revert-track',
          learningBindingRevision: '2',
          projectId,
        },
      });
    }

    const autoRolled = await monitor.evaluateCanary({
      tenantId: TENANT_A,
      projectId,
      trackKey: 'auto-revert-track',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:15:00.000Z'),
    });
    expect(autoRolled.status).toBe('breached-auto-rolled-back');
    expect(autoRolled.action).toBe('auto-rolled-back');
    expect(autoRolled.track.status).toBe('rolled-back');
    expect(autoRolled.track.getTarget().model).toBe('trusted-prior-v1');
    expect(autoRolled.track.bindingRevision).toBe(3);
    expect(autoRolled.dailyLog?.status).toBe('degraded');

    // Idempotent second evaluation on already rolled-back track:
    const autoReplay = await monitor.evaluateCanary({
      tenantId: TENANT_A,
      projectId,
      trackKey: 'auto-revert-track',
      windowKey: '2026-12-27',
      now: new Date('2026-12-27T18:20:00.000Z'),
    });
    expect(autoReplay.status).toBe('already-rolled-back');
    expect(autoReplay.replay).toBe(true);

    // CAS conflict guard on stale expectedRevision + unknown track guard:
    await expect(
      trackService.rollbackTrack({
        principal: manager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'manual-guard-track',
        expectedRevision: 1,
      }),
    ).rejects.toBeInstanceOf(LearningTrackConflictError);

    await expect(
      trackService.rollbackTrack({
        principal: manager,
        tenantId: TENANT_A,
        projectId,
        trackKey: 'non-existent-track',
      }),
    ).rejects.toBeInstanceOf(LearningTrackNotFoundError);

    // CRITICAL INVARIANT: Sibling track (`sibling-probe-track`) in the same project remains 100% active and untouched!
    const siblingAfter = await trackService.getTrack(
      TENANT_A,
      projectId,
      'sibling-probe-track',
    );
    expect(siblingAfter?.status).toBe('active');
    expect(siblingAfter?.bindingRevision).toBe(1);
    expect(siblingAfter?.getTarget()).toMatchObject({
      model: 'sibling-probe-v1',
      threshold: 0.6,
    });

    trackService.dispose();
  });
});
