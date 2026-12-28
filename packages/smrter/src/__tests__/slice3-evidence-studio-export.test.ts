import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  AI_TRANSCRIPTS_TABLE,
  type AuditEntry,
  ensureSystemTables,
  getChangesSince,
  getTestDatabase,
  isChangeFeedSensitiveTable,
  type ReferenceViewer,
  recordAiEvaluation,
  recordAiTranscript,
} from '@happyvertical/smrt-core';
import {
  clearFactNominationSinks,
  FACT_SCOPED_SOURCE_TYPE,
  FactCollection,
  supersedeFactWithProvenance,
} from '@happyvertical/smrt-facts';
import {
  AgentPersonaCollection,
  FeedbackCollection,
} from '@happyvertical/smrt-personas';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { PermissionDefinition } from '@happyvertical/smrt-users/permission-registry';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AI_EVALUATION_SOURCE_TYPE,
  AI_TRANSCRIPT_SOURCE_TYPE,
  canonicalDigest,
  canonicalJson,
  clearDirtyDatasetRevisionSinks,
  clearModelGapNominationSinks,
  DailyLogService,
  DatasetRevisionInvalidatedError,
  type DirtyDatasetRevisionsEvent,
  EvidenceEngine,
  EvidenceRevisionConflictError,
  EvidenceValidationError,
  QUICK_CHECK_EVALUATION_METRIC,
  registerDirtyDatasetRevisionSink,
  SMRTER_EVIDENCE_EXPORT_PERMISSION,
  SMRTER_EVIDENCE_REVIEW_PERMISSION,
  SMRTER_TRACKS_MANAGE_PERMISSION,
  SmrterCuratedCaseCollection,
  SmrterPermissionDeniedError,
  SmrterSourceAccessDeniedError,
  StudioValidationError,
  smrterPrincipalFromPermissions,
  smrterProjectReadPermission,
  TrainingStudioExporter,
  TriageService,
  verifyStudioDatasetExport,
} from '../server.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const PROJECT_ID = 'proj-slice3';

function nodeCryptoCanonicalDigest(value: unknown): string {
  const encoded = canonicalJson(value);
  return `sha256:${createHash('sha256').update(encoded, 'utf8').digest('hex')}`;
}

async function insertUsageRow(
  db: DatabaseInterface,
  input: {
    id: string;
    tenantId: string | null;
    entryCallId: string;
    runId?: string | null;
    promptKey?: string | null;
    model?: string;
    tierRequested?: string | null;
    tierResolved?: string | null;
    attempt?: number;
    tags?: Record<string, unknown>;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO _smrt_ai_usage (
       id, provider, model, operation, duration, class_name, tenant_id,
       prompt_key, tier_requested, tier_resolved, run_id, call_id, entry_call_id,
       attempt, tags, created_at
     ) VALUES (
       $1, 'openai', $2, 'chat', 42, '@happyvertical/smrt-projects:WorkItem', $3,
       $4, $5, $6, $7, $8, $9,
       $10, $11, '2026-12-27T12:00:00.000Z'
     )`,
    input.id,
    input.model ?? 'gpt-4o-mini',
    input.tenantId,
    input.promptKey ?? 'smrt.slice3.prompt',
    input.tierRequested ?? 'fast',
    input.tierResolved ?? 'fast',
    input.runId ?? null,
    input.entryCallId,
    input.entryCallId,
    input.attempt ?? 1,
    JSON.stringify(input.tags ?? { projectId: PROJECT_ID }),
  );
}

describe('Slice 3 (#6564): Curated EvidenceEngine & TrainingStudioExporter', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    enableTenancy();
    clearFactNominationSinks();
    clearModelGapNominationSinks();
    clearDirtyDatasetRevisionSinks();
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    await ensureSystemTables(db);
  });

  afterEach(async () => {
    clearFactNominationSinks();
    clearModelGapNominationSinks();
    clearDirtyDatasetRevisionSinks();
    disableTenancy();
    await db?.close?.();
  });

  it('registers distinct review, export, and track-management permissions and never treats review as export authority', async () => {
    const registeredSlugs = new Set<string>();
    const runtimeMap = (
      globalThis as unknown as {
        __smrtUsersPermissionRegistrations?: Map<
          number,
          PermissionDefinition[]
        >;
      }
    ).__smrtUsersPermissionRegistrations;
    for (const defs of runtimeMap?.values() ?? []) {
      for (const def of defs) registeredSlugs.add(def.slug);
    }
    expect(registeredSlugs.has(SMRTER_EVIDENCE_REVIEW_PERMISSION)).toBe(true);
    expect(registeredSlugs.has(SMRTER_EVIDENCE_EXPORT_PERMISSION)).toBe(true);
    expect(registeredSlugs.has(SMRTER_TRACKS_MANAGE_PERMISSION)).toBe(true);

    const engine = await EvidenceEngine.create({ db });
    const exporter = await TrainingStudioExporter.create({ db });

    const { curatedCase } = await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      sourceGroup: 'perm-group-train',
      split: 'train',
      prompt: 'Summarize governed permission separation rules in one sentence.',
      chosenOutput:
        'Evidence review and dataset export require separate explicit permission grants.',
      sourceType: '@happyvertical/smrt-projects:ProjectDecision',
      sourceId: 'dec-perm-1',
      verificationKind: 'human',
      verifier: 'user-reviewer-1',
    });

    const reviewerOnly = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_REVIEW_PERMISSION,
        smrterProjectReadPermission(PROJECT_ID),
      ],
      { id: 'reviewer-alice', tenantId: TENANT_A },
    );
    const exporterOnly = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_EXPORT_PERMISSION,
        smrterProjectReadPermission(PROJECT_ID),
      ],
      { id: 'exporter-bob', tenantId: TENANT_A },
    );
    const wrongTenantReviewer = smrterPrincipalFromPermissions(
      [SMRTER_EVIDENCE_REVIEW_PERMISSION],
      { id: 'reviewer-mallory', tenantId: TENANT_B },
    );

    // Exporter without review grant cannot review cases:
    await expect(
      engine.reviewCase({
        principal: exporterOnly,
        tenantId: TENANT_A,
        caseId: String(curatedCase.id),
        expectedRevision: 1,
        license: 'CC-BY-4.0',
        sourceLabel: 'ProjectDecision dec-perm-1',
      }),
    ).rejects.toThrow(SmrterPermissionDeniedError);

    // Reviewer from another tenant cannot review cases:
    await expect(
      engine.reviewCase({
        principal: wrongTenantReviewer,
        tenantId: TENANT_A,
        caseId: String(curatedCase.id),
        expectedRevision: 1,
        license: 'CC-BY-4.0',
        sourceLabel: 'ProjectDecision dec-perm-1',
      }),
    ).rejects.toThrow(SmrterPermissionDeniedError);

    // Authorized reviewer approves case:
    const reviewed = await engine.reviewCase({
      principal: reviewerOnly,
      tenantId: TENANT_A,
      caseId: String(curatedCase.id),
      expectedRevision: 1,
      license: 'CC-BY-4.0',
      sourceLabel: 'ProjectDecision dec-perm-1',
      reviewedAt: '2026-12-27T14:00:00.000Z',
    });
    expect(reviewed.status).toBe('reviewed');
    expect(reviewed.revision).toBe(2);

    // Stale CAS revision is rejected:
    await expect(
      engine.reviewCase({
        principal: reviewerOnly,
        tenantId: TENANT_A,
        caseId: String(curatedCase.id),
        expectedRevision: 1,
        license: 'CC-BY-4.0',
        sourceLabel: 'ProjectDecision dec-perm-1',
      }),
    ).rejects.toThrow(EvidenceRevisionConflictError);

    // Reviewer WITHOUT `smrter.evidence.export` is strictly denied export:
    await expect(
      exporter.publishDatasetRevision({
        principal: reviewerOnly,
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        title: 'Unauthorized Reviewer Export Attempt',
        exportMode: 'full',
      }),
    ).rejects.toThrow(SmrterPermissionDeniedError);

    // Exporter WITH `smrter.evidence.export` succeeds:
    const published = await exporter.publishDatasetRevision({
      principal: exporterOnly,
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      title: 'Authorized Exporter Dataset',
      exportMode: 'full',
      publishedAt: '2026-12-27T14:05:00.000Z',
    });
    expect(published.bundle.dataset.manifest.cases).toHaveLength(1);
  });

  it('harvests verified cases from fact corrections, Quick Checks, human Feedback, and check-verified teacher fallbacks via audited listAiTranscripts while keeping _smrt_changes payload-free', async () => {
    const auditEvents: AuditEntry[] = [];
    const engine = await EvidenceEngine.create(
      { db },
      {
        defaultAuditActor: 'slice3-harvester',
        audit: async (entry) => {
          auditEvents.push(entry);
        },
      },
    );

    const disposeSinks = engine.attachNominationSinks({
      defaultProjectId: PROJECT_ID,
      trackKey: 'track-core',
    });

    try {
      // 1. Confirmed fact correction with audited call transcript:
      const callFact = 'call-fact-1';
      await recordAiTranscript(db, {
        callId: callFact,
        tenantId: TENANT_A,
        promptKey: 'facts.extract',
        templateHash: 'sha256:' + 'a'.repeat(64),
        provider: 'openai',
        model: 'gpt-4o-mini',
        operation: 'chat',
        className: 'FactExtractor',
        request: JSON.stringify({
          messages: [
            { role: 'system', content: 'Extract deployment constraints.' },
            {
              role: 'user',
              content:
                'Which database types use native UUID primary keys in the framework?',
            },
          ],
        }),
        response: JSON.stringify({
          messages: [
            {
              role: 'assistant',
              content:
                'PostgreSQL, DuckDB, and SQLite all use native UUID columns.',
            },
          ],
        }),
        toolEvents: null,
        truncated: false,
        bytes: 220,
      });

      const facts = await FactCollection.create({ db });
      const initialFact = await withTenant({ tenantId: TENANT_A }, async () => {
        const created = await facts.create({
          tenantId: TENANT_A,
          textRefined:
            'PostgreSQL, DuckDB, and SQLite all use native UUID columns.',
          type: 'assertion',
          domain: 'architecture',
          status: 'active',
          _skipAutoEmbeddings: true,
        });
        await created.save();
        return created;
      });

      const receipt = await supersedeFactWithProvenance(facts, {
        previousFactId: String(initialFact.id),
        textRefined:
          'PostgreSQL and DuckDB use native UUID columns, while SQLite stores UUIDs as text.',
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        callId: callFact,
        actorId: 'architect-will',
      });
      expect(receipt.nominationErrors).toEqual([]);

      // 2. Answered Quick Check (`metric: 'quick_check'`, `label: 'good'`):
      const callQc = 'call-qc-1';
      await insertUsageRow(db, {
        id: 'usage-qc-1',
        tenantId: TENANT_A,
        entryCallId: callQc,
        promptKey: 'projects.summarize',
      });
      await recordAiTranscript(db, {
        callId: callQc,
        tenantId: TENANT_A,
        promptKey: 'projects.summarize',
        templateHash: 'sha256:' + 'b'.repeat(64),
        provider: 'openai',
        model: 'gpt-4o-mini',
        operation: 'message',
        className: 'ProjectWorkingContextService',
        request: JSON.stringify({
          prompt:
            'How should closed task outcomes be loaded during context assembly?',
        }),
        response: JSON.stringify({
          text: 'Load closed task outcomes only when depended on by active work, matched by request, or reopened.',
        }),
        toolEvents: null,
        truncated: false,
        bytes: 190,
      });
      await recordAiEvaluation(db, {
        callId: 'usage-qc-1',
        tenantId: TENANT_A,
        metric: QUICK_CHECK_EVALUATION_METRIC,
        value: 1,
        label: 'good',
        evaluator: 'human',
      });

      // 3. Human Feedback (`correction`) correlated to an AI call transcript:
      const callFb = 'call-fb-1';
      await insertUsageRow(db, {
        id: 'usage-fb-1',
        tenantId: TENANT_A,
        entryCallId: callFb,
        promptKey: 'personas.reply',
      });
      await recordAiTranscript(db, {
        callId: callFb,
        tenantId: TENANT_A,
        promptKey: 'personas.reply',
        templateHash: 'sha256:' + 'c'.repeat(64),
        provider: 'openai',
        model: 'gpt-4o-mini',
        operation: 'chat',
        className: 'PersonaAgent',
        request: JSON.stringify({
          messages: [
            {
              role: 'user',
              content:
                'What serializer hook extends JSON output on SmrtObject subclasses?',
            },
          ],
        }),
        response: JSON.stringify({
          messages: [
            {
              role: 'assistant',
              content: 'Override toJSON() directly on the subclass.',
            },
          ],
        }),
        toolEvents: null,
        truncated: false,
        bytes: 165,
      });

      const personas = await AgentPersonaCollection.create({ db });
      const feedbacks = await FeedbackCollection.create({ db });
      await withTenant({ tenantId: TENANT_A }, async () => {
        const persona = await personas.create({
          tenantId: TENANT_A,
          agentClass: 'PersonaAgent',
          name: 'Engineering Helper',
          runAsUserId: '33333333-3333-4333-8333-333333333333',
        });
        await persona.save();
        const fb = await feedbacks.create({
          tenantId: TENANT_A,
          personaId: String(persona.id),
          agentClass: 'PersonaAgent',
          signalType: 'correction',
          source: 'human',
          correlationId: callFb,
          correlationType: 'ai_call',
          correction:
            'Extend serialization via transformJSON(), never override toJSON().',
          actorId: 'reviewer-dana',
          created_at: new Date('2026-12-27T12:05:00.000Z'),
        });
        await fb.save();
      });

      // 4. Check-verified higher-tier teacher-rescued fallback:
      const callStudent = 'call-student-failed-1';
      const callTeacher = 'call-teacher-rescue-1';
      await recordAiTranscript(db, {
        callId: callStudent,
        tenantId: TENANT_A,
        promptKey: 'smrt.schema.plan',
        templateHash: 'sha256:' + 'd'.repeat(64),
        provider: 'ollama',
        model: 'qwen-small',
        operation: 'chat',
        className: 'SchemaPlanner',
        request: JSON.stringify({
          prompt:
            'Represent monetary amounts and confidence scores in SmrtObject fields.',
        }),
        response: JSON.stringify({
          text: 'Use floating point numbers for both money and confidence scores.',
        }),
        toolEvents: null,
        truncated: false,
        bytes: 150,
      });
      await insertUsageRow(db, {
        id: 'usage-teacher-1',
        tenantId: TENANT_A,
        entryCallId: callTeacher,
        promptKey: 'smrt.schema.plan',
        model: 'gpt-4.1',
        tierRequested: 'fast',
        tierResolved: 'smartest',
      });
      await recordAiTranscript(db, {
        callId: callTeacher,
        tenantId: TENANT_A,
        promptKey: 'smrt.schema.plan',
        templateHash: 'sha256:' + 'd'.repeat(64),
        provider: 'openai',
        model: 'gpt-4.1',
        operation: 'chat',
        className: 'SchemaPlanner',
        request: JSON.stringify({
          prompt:
            'Represent monetary amounts and confidence scores in SmrtObject fields.',
        }),
        response: JSON.stringify({
          text: 'Store money as integer minor units (= 0) and rates or confidence as decimals (= 0.0).',
        }),
        toolEvents: null,
        truncated: false,
        bytes: 210,
      });
      await recordAiEvaluation(db, {
        callId: 'usage-teacher-1',
        tenantId: TENANT_A,
        metric: 'schema_contract_check',
        value: 1,
        label: 'passed',
        evaluator: 'grader:schema-validator@1',
      });

      // Batch harvest Quick Check + Feedback + teacher fallback ( plus paired student rejectedOutput explicitly):
      await engine.nominateFromTeacherFallback({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        trackKey: 'track-core',
        callId: callTeacher,
        rejectedCallId: callStudent,
      });

      const harvest = await engine.harvestVerifiedEvidence({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        trackKey: 'track-core',
      });
      expect(harvest.transcriptsInspected).toBe(5);
      expect(harvest.nominated).toHaveLength(2); // Quick Check + Feedback (teacher fallback replayed idempotently!)
      expect(harvest.replayedCount).toBe(1);

      const allCases = await engine.listCases(TENANT_A, PROJECT_ID, {
        status: 'all',
      });
      expect(allCases).toHaveLength(4);

      const factCase = allCases.find(
        (c) => c.sourceType === FACT_SCOPED_SOURCE_TYPE,
      )!;
      expect(factCase.chosenOutput).toContain('SQLite stores UUIDs as text');
      expect(factCase.rejectedOutput).toContain('all use native UUID columns');

      const qcCase = allCases.find(
        (c) => c.sourceType === AI_EVALUATION_SOURCE_TYPE,
      )!;
      expect(qcCase.chosenOutput).toContain('depended on by active work');
      expect(qcCase.rejectedOutput).toBe('');

      const fbCase = allCases.find((c) => c.sourceType.endsWith(':Feedback'))!;
      expect(fbCase.chosenOutput).toContain('transformJSON()');
      expect(fbCase.rejectedOutput).toContain('Override toJSON()');

      const teacherCase = allCases.find(
        (c) => c.sourceType === AI_TRANSCRIPT_SOURCE_TYPE,
      )!;
      expect(teacherCase.verificationKind).toBe('independent-check');
      expect(teacherCase.chosenOutput).toContain('integer minor units');
      expect(teacherCase.rejectedOutput).toContain('floating point numbers');

      // Audit proof: every transcript read went through `listAiTranscripts`!
      expect(auditEvents.length).toBeGreaterThanOrEqual(4);
      for (const ev of auditEvents) {
        expect(ev.action).toBe('read');
        expect(ev.resourceType).toBe(AI_TRANSCRIPTS_TABLE);
        expect(ev.actorId).toBe('slice3-harvester');
        expect(ev.tenantId).toBe(TENANT_A);
      }

      // Change-feed & public JSON sensitivity proof:
      expect(isChangeFeedSensitiveTable('smrter_curated_cases')).toBe(true);
      const feed = await getChangesSince(db, {
        since: 0,
        tenantId: TENANT_A,
      });
      expect(
        feed.changes.some((entry) => entry.table === 'smrter_curated_cases'),
      ).toBe(false);

      const publicJson = factCase.toPublicJSON();
      expect('prompt' in publicJson).toBe(false);
      expect('chosenOutput' in publicJson).toBe(false);
      expect('rejectedOutput' in publicJson).toBe(false);

      const casesCollection = await SmrterCuratedCaseCollection.create({ db });
      await expect(
        withTenant({ tenantId: TENANT_A }, () =>
          casesCollection.list({ where: { prompt: factCase.prompt } }),
        ),
      ).rejects.toThrow(/sensitive/i);
    } finally {
      disposeSinks();
    }
  });

  it('strictly rejects selfDecision: true, unverified outputs, missing provenance, raw PII/secrets/local-paths, and undeclared redaction markers', async () => {
    const engine = await EvidenceEngine.create({ db });

    // 1. selfDecision: true rejected
    await expect(
      engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        sourceGroup: 'rej-self',
        prompt: 'Decide whether output looks acceptable.',
        chosenOutput: 'Looks acceptable.',
        sourceType: 'test:Source',
        sourceId: 'src-self',
        verificationKind: 'independent-check',
        selfDecision: true,
      }),
    ).rejects.toMatchObject({
      name: 'EvidenceValidationError',
      rejectionCode: 'SELF_DECISION_FORBIDDEN',
    });

    // 2. Self/model verifier rejected
    await expect(
      engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        sourceGroup: 'rej-self-verifier',
        prompt: 'Check model self grade.',
        chosenOutput: 'Self graded output.',
        sourceType: 'test:Source',
        sourceId: 'src-self-v',
        verificationKind: 'independent-check',
        verifier: 'autonomous',
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'UNVERIFIED_OUTPUT',
    });

    // 3. Autonomous Feedback rejected
    await expect(
      engine.nominateFromFeedback({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        source: 'autonomous',
        sourceId: 'fb-auto-1',
        prompt: 'Run autonomous check.',
        chosenOutput: 'Completed.',
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'SELF_DECISION_FORBIDDEN',
    });

    // 4. Unverified teacher fallback (no independent evaluation or check) rejected
    await insertUsageRow(db, {
      id: 'usage-unverified-teacher',
      tenantId: TENANT_A,
      entryCallId: 'call-unverified-teacher',
      tierRequested: 'fast',
      tierResolved: 'smartest',
    });
    await recordAiTranscript(db, {
      callId: 'call-unverified-teacher',
      tenantId: TENANT_A,
      provider: 'openai',
      model: 'gpt-4.1',
      operation: 'chat',
      request: JSON.stringify({ prompt: 'Generate migration plan for int8.' }),
      response: JSON.stringify({ text: 'Run db:migrate-int8 in maintenance.' }),
      toolEvents: null,
      truncated: false,
      bytes: 120,
    });
    await expect(
      engine.nominateFromTeacherFallback({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        callId: 'call-unverified-teacher',
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'UNVERIFIED_OUTPUT',
    });

    // 5. Missing provenance rejected
    await expect(
      engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        sourceGroup: 'rej-no-prov',
        prompt: 'Explain tenant isolation.',
        chosenOutput: 'Relationship loads preserve tenant isolation.',
        sourceType: '',
        sourceId: '',
        verificationKind: 'human',
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'MISSING_PROVENANCE',
    });

    // 6. Sensitive / unredacted PII & secret leaks rejected (including zero-width obfuscation):
    const sensitiveLeaks = [
      'Contact operator at ops\u200B@happyvertical.com for credentials.',
      'Key material: -----BEGIN OPENSSH PRIVATE KEY-----',
      'Use token sk-proj-abcdefghijklmnopqrstuvwxyz123456 in header.',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc12345678',
      'Configure api_key = "super_secret_prod_value_99" before running.',
      'Connect via postgres://admin:hunter2@db.internal:5432/app',
      'Read file from /Users/alice/secrets/config.json on workstation.',
    ];
    for (const leak of sensitiveLeaks) {
      await expect(
        engine.nominateCase({
          tenantId: TENANT_A,
          projectId: PROJECT_ID,
          sourceGroup: 'rej-leak',
          prompt: leak,
          chosenOutput: 'Safe output response.',
          sourceType: 'test:Source',
          sourceId: 'src-leak',
          verificationKind: 'human',
        }),
      ).rejects.toMatchObject({
        rejectionCode: 'SENSITIVE_DISCLOSURE',
      });
    }

    // 7. Undeclared `[REDACTED:email]` rejected; declared `redactions: ['email', 'local-path']` accepted!
    await expect(
      engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        sourceGroup: 'redaction-check',
        prompt:
          'Send audit report to [REDACTED:email] from [REDACTED:local-path].',
        chosenOutput: 'Audit report queued for [REDACTED:email].',
        sourceType: 'test:Source',
        sourceId: 'src-redacted-missing',
        verificationKind: 'human',
        redactions: ['email'], // missing 'local-path'!
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'SENSITIVE_DISCLOSURE',
    });

    const acceptedRedacted = await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      sourceGroup: 'redaction-check',
      prompt:
        'Send audit report to [REDACTED:email] from [REDACTED:local-path].',
      chosenOutput: 'Audit report queued for [REDACTED:email].',
      sourceType: 'test:Source',
      sourceId: 'src-redacted-ok',
      verificationKind: 'human',
      redactions: ['local-path', 'email'],
    });
    expect(acceptedRedacted.curatedCase.getRedactions()).toEqual([
      'email',
      'local-path',
    ]);
  });

  it('enforces permanent sourceGroup split locking, held-out regression test locking, cross-split duplicate/1-edit/Dice>=0.8 isolation, and same-split cluster caps', async () => {
    const engine = await EvidenceEngine.create(
      { db },
      { maxClusterCases: 2, allowCorrectedClusterOverride: true },
    );

    // 1. Held-out regression on a new sourceGroup permanently locks it to 'test':
    const reg = await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      sourceGroup: 'Regression-Group-Alpha',
      isRegressionHoldout: true,
      prompt:
        'Verify STI discriminator format across scoped application packages.',
      chosenOutput: 'STI discriminators use @scope/pkg:Class.',
      sourceType: 'test:Source',
      sourceId: 'src-reg-1',
      verificationKind: 'human',
    });
    expect(reg.curatedCase.sourceGroup).toBe('regression-group-alpha');
    expect(reg.curatedCase.split).toBe('test');
    expect(reg.curatedCase.splitLocked).toBe(true);

    // Attempting to put a later case in the same sourceGroup into 'train' fails:
    await expect(
      engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        trackKey: 'another-track',
        sourceGroup: 'regression-group-alpha',
        split: 'train',
        prompt:
          'Completely distinct prompt about SmrtHierarchical tree queries.',
        chosenOutput: 'Use SmrtHierarchical for parentId trees.',
        sourceType: 'test:Source',
        sourceId: 'src-reg-conflict',
        verificationKind: 'human',
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'SPLIT_LOCK_CONFLICT',
    });

    // 2. Seed a 'train' case to test all 3 cross-split isolation rules:
    await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      sourceGroup: 'train-group-1',
      split: 'train',
      prompt: 'Validate database schema parity before deployment',
      chosenOutput: 'Run smrt doctor --db and db:status --parity.',
      promptKey: 'ops.parity',
      sourceType: 'test:Source',
      sourceId: 'src-train-1',
      verificationKind: 'human',
    });

    // 2a. Exact normalized prompt duplicate in 'development' split -> rejected:
    await expect(
      engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        sourceGroup: 'dev-group-exact',
        split: 'development',
        prompt: '  VALIDATE   database-schema parity, before deployment!! ',
        chosenOutput: 'Check parity with db:status --parity.',
        sourceType: 'test:Source',
        sourceId: 'src-dev-exact',
        verificationKind: 'human',
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'CROSS_SPLIT_EXACT_DUPLICATE',
    });

    // 2b. Short prompt (8..40 chars) differing by <= 1 edit across splits -> rejected:
    await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      sourceGroup: 'train-short',
      split: 'train',
      prompt: 'check tenant scope mode', // length 23 (in 8..40)
      chosenOutput: 'Verify @TenantScoped mode.',
      sourceType: 'test:Source',
      sourceId: 'src-train-short',
      verificationKind: 'human',
    });
    await expect(
      engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        sourceGroup: 'test-short',
        split: 'test',
        prompt: 'check tenant scope modes', // 1 char insertion (length 24)
        chosenOutput: 'Verify @TenantScoped modes.',
        sourceType: 'test:Source',
        sourceId: 'src-test-short',
        verificationKind: 'human',
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'CROSS_SPLIT_SHORT_EDIT_DUPLICATE',
    });

    // 2c. >= 4-word prompt with token-multiset Dice >= 0.8 across splits -> rejected:
    // Base has 6 words: "validate database schema parity before deployment"
    // Candidate shares 5 of 6 words -> 2*5 / (6 + 5) = 10/11 = 0.909 >= 0.8!
    await expect(
      engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        sourceGroup: 'dev-dice',
        split: 'development',
        prompt: 'Validate database schema parity before',
        chosenOutput: 'Run parity verification.',
        sourceType: 'test:Source',
        sourceId: 'src-dev-dice',
        verificationKind: 'human',
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'CROSS_SPLIT_NEAR_DUPLICATE',
    });

    // 3. Same-split happy-path cluster cap (`maxClusterCases: 2`):
    // `src-train-1` already took slot 1 for `promptKey: 'ops.parity'` in 'train'.
    await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      sourceGroup: 'train-group-1',
      prompt: 'Second distinct happy-path example under ops.parity cluster.',
      chosenOutput: 'Parity checks int4 and int8 equivalence.',
      promptKey: 'ops.parity',
      sourceType: 'test:Source',
      sourceId: 'src-train-2',
      verificationKind: 'human',
    });

    // 3rd happy-path repeat in same split & cluster -> rejected!
    await expect(
      engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        sourceGroup: 'train-group-1',
        prompt: 'Third happy-path example exceeding maxClusterCases cap.',
        chosenOutput: 'Should be capped.',
        promptKey: 'ops.parity',
        sourceType: 'test:Source',
        sourceId: 'src-train-3-happy',
        verificationKind: 'human',
      }),
    ).rejects.toMatchObject({
      rejectionCode: 'CLUSTER_CAP_EXCEEDED',
    });

    // Human-corrected contrast pair (`rejectedOutput` non-empty) overrides happy-path cap!
    const overrideRes = await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      sourceGroup: 'train-group-1',
      prompt: 'Human-corrected contrast example for ops.parity edge case.',
      chosenOutput: 'Never create application tables dynamically at runtime.',
      rejectedOutput: 'Call ensureTable() dynamically during request handling.',
      promptKey: 'ops.parity',
      sourceType: 'test:Source',
      sourceId: 'src-train-3-contrast',
      verificationKind: 'human',
    });
    expect(overrideRes.created).toBe(true);
  });

  it('produces byte-for-byte compatible Studio v1 full and training-only exports (with zero test cases in training-only) and enforces live viewer source access', async () => {
    const engine = await EvidenceEngine.create({ db });
    const exporter = await TrainingStudioExporter.create({ db });

    const reviewer = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_REVIEW_PERMISSION,
        smrterProjectReadPermission(PROJECT_ID),
      ],
      { id: 'reviewer-1', tenantId: TENANT_A },
    );
    const exportOperator = smrterPrincipalFromPermissions(
      [
        SMRTER_EVIDENCE_EXPORT_PERMISSION,
        smrterProjectReadPermission(PROJECT_ID),
      ],
      { id: 'exporter-1', tenantId: TENANT_A },
    );

    // Create 1 train, 1 development, and 1 held-out test case (including non-ASCII UTF-8 + declared redaction):
    const trainNom = await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      trackKey: 'track-studio',
      sourceGroup: 'grp-train',
      split: 'train',
      prompt:
        'Explain peldaño triage routing for [REDACTED:email] without leaking PII.',
      chosenOutput:
        'Route peldaño findings through ScopedReference pointers with [REDACTED:email].',
      redactions: ['email'],
      sourceType: 'project:Doc',
      sourceId: 'doc-train-1',
      verificationKind: 'human',
    });
    const devNom = await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      trackKey: 'track-studio',
      sourceGroup: 'grp-dev',
      split: 'development',
      prompt:
        'How does QuickCheckService prevent duplicate evaluations on retries?',
      chosenOutput:
        'It guards recordAiEvaluation with a durable (tenantId, questionId) receipt.',
      sourceType: 'project:Doc',
      sourceId: 'doc-dev-1',
      verificationKind: 'human',
    });
    const testNom = await engine.nominateCase({
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      trackKey: 'track-studio',
      sourceGroup: 'grp-test-holdout',
      isRegressionHoldout: true,
      prompt:
        'Why must Rung-2 reflection principals never hold personas.activate-directive?',
      chosenOutput:
        'Autonomous Rung-2 triage may only propose inert pending directives for human review.',
      sourceType: 'project:Doc',
      sourceId: 'doc-test-1',
      verificationKind: 'human',
    });

    for (const item of [
      trainNom.curatedCase,
      devNom.curatedCase,
      testNom.curatedCase,
    ]) {
      await engine.reviewCase({
        principal: reviewer,
        tenantId: TENANT_A,
        caseId: String(item.id),
        expectedRevision: 1,
        license: 'MIT',
        sourceLabel: `Reviewed ${item.sourceId}`,
        reviewedAt: '2026-12-27T15:00:00.000Z',
      });
    }

    // 1. Full export (includes train + development + test = 3 cases):
    const fullExport = await exporter.publishDatasetRevision({
      principal: exportOperator,
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      trackKey: 'track-studio',
      title: 'SMRT Governed Tuning Full Suite',
      exportMode: 'full',
      revisionId: 'rev-full-001',
      publishedAt: '2026-12-27T15:10:00.000Z',
    });

    expect(fullExport.revision.caseCount).toBe(3);
    expect(fullExport.revision.trainCount).toBe(1);
    expect(fullExport.revision.developmentCount).toBe(1);
    expect(fullExport.revision.testCount).toBe(1);

    // Verify exact Studio v1 object shape (zero extra keys anywhere!) and node:crypto SHA-256 parity:
    const parsedFull = JSON.parse(fullExport.json) as Record<string, unknown>;
    expect(Object.keys(parsedFull)).toEqual(['dataset', 'digest', 'version']);
    const datasetObj = parsedFull.dataset as Record<string, unknown>;
    expect(Object.keys(datasetObj)).toEqual([
      'createdAt',
      'digest',
      'id',
      'manifest',
    ]);
    const manifestObj = datasetObj.manifest as {
      title: string;
      cases: Array<Record<string, unknown>>;
    };
    expect(Object.keys(manifestObj)).toEqual(['cases', 'title']);
    for (const exportedCase of manifestObj.cases) {
      expect(Object.keys(exportedCase)).toEqual([
        'expected',
        'fixtureId',
        'fixtureVersion',
        'id',
        'prompt',
        'review',
        'sourceGroup',
        'split',
      ]);
      expect(
        Object.keys(exportedCase.review as Record<string, unknown>),
      ).toEqual([
        'license',
        'redactions',
        'reviewedAt',
        'reviewer',
        'source',
        'sourceDigest',
      ]);
    }

    expect(datasetObj.digest).toBe(nodeCryptoCanonicalDigest(manifestObj));
    expect(parsedFull.digest).toBe(
      nodeCryptoCanonicalDigest({ version: 1, dataset: datasetObj }),
    );
    expect(
      verifyStudioDatasetExport(fullExport.json, { mode: 'full' }),
    ).toEqual(fullExport.bundle);

    // `verifyStudioDatasetExport` in `training-only` mode MUST reject the `full` bundle because it contains a `test` case!
    expect(() =>
      verifyStudioDatasetExport(fullExport.json, { mode: 'training-only' }),
    ).toThrow(StudioValidationError);

    // 2. `training-only` export automatically excludes `test` holdouts (0 test cases!) and verifies both train & dev present:
    const trainingOnlyExport = await exporter.publishDatasetRevision({
      principal: exportOperator,
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      trackKey: 'track-studio',
      title: 'SMRT Qualification Training Subset',
      exportMode: 'training-only',
      revisionId: 'rev-train-only-001',
      publishedAt: '2026-12-27T15:15:00.000Z',
    });

    expect(trainingOnlyExport.revision.caseCount).toBe(2);
    expect(trainingOnlyExport.revision.trainCount).toBe(1);
    expect(trainingOnlyExport.revision.developmentCount).toBe(1);
    expect(trainingOnlyExport.revision.testCount).toBe(0);
    expect(
      trainingOnlyExport.bundle.dataset.manifest.cases.every(
        (c) => c.split === 'train' || c.split === 'development',
      ),
    ).toBe(true);
    expect(
      verifyStudioDatasetExport(trainingOnlyExport.json, {
        mode: 'training-only',
      }),
    ).toEqual(trainingOnlyExport.bundle);

    // Cross-language Python 3 (`training/dataset.py`) canonical JSON + SHA-256 verification:
    const pyCheck = execFileSync(
      'python3',
      [
        '-c',
        [
          'import hashlib, json, sys',
          'def canonical(v): return json.dumps(v, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)',
          'def digest(v): return "sha256:" + hashlib.sha256(canonical(v).encode("utf-8")).hexdigest()',
          'raw = sys.stdin.read()',
          'env = json.loads(raw)',
          'assert canonical(env) == raw, "canonical UTF-8 JSON mismatch"',
          'assert env["dataset"]["digest"] == digest(env["dataset"]["manifest"]), "inner digest mismatch"',
          'assert env["digest"] == digest({"version": 1, "dataset": env["dataset"]}), "outer digest mismatch"',
          'assert all(c["split"] in ("train", "development") for c in env["dataset"]["manifest"]["cases"])',
          'print("PY_OK")',
        ].join('\n'),
      ],
      { input: trainingOnlyExport.json, encoding: 'utf8' },
    ).trim();
    expect(pyCheck).toBe('PY_OK');

    // Explicitly passing a `test` case ID to `training-only` publish is rejected:
    await expect(
      exporter.publishDatasetRevision({
        principal: exportOperator,
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        title: 'Invalid Test Leak Attempt',
        exportMode: 'training-only',
        caseIds: [
          String(trainNom.curatedCase.id),
          String(testNom.curatedCase.id),
        ],
      }),
    ).rejects.toThrow(/train and development cases only/);

    // Live viewer source revocation blocks export even when principal holds `smrter.evidence.export`:
    const restrictedViewer: ReferenceViewer = {
      tenantId: TENANT_A,
      principalId: 'exporter-1',
      projectId: PROJECT_ID,
    };
    await expect(
      exporter.exportDatasetRevision({
        principal: exportOperator,
        viewer: restrictedViewer,
        tenantId: TENANT_A,
        revisionId: String(trainingOnlyExport.revision.id),
        referenceResolver: async (_viewer, ref) => ({
          reference: ref,
          permitted: ref.sourceId !== 'doc-dev-1',
        }),
      }),
    ).rejects.toThrow(SmrterSourceAccessDeniedError);

    // Re-export with permitted live source access reproduces the exact canonical JSON byte-for-byte:
    const reExported = await exporter.exportDatasetRevision({
      principal: exportOperator,
      tenantId: TENANT_A,
      revisionId: String(trainingOnlyExport.revision.id),
    });
    expect(reExported.json).toBe(trainingOnlyExport.json);
    expect(reExported.bundle.digest).toBe(
      canonicalDigest({ version: 1, dataset: reExported.bundle.dataset }),
    );
  });

  it('tombstoneSource() scrubs payloads, blocks recapture, preserves sourceGroup split locks, invalidates dataset revisions, notifies sinks, and surfaces in DailyLogService', async () => {
    const dirtyEvents: DirtyDatasetRevisionsEvent[] = [];
    const unregisterDirty = registerDirtyDatasetRevisionSink((event) => {
      dirtyEvents.push(event);
    });

    try {
      const engine = await EvidenceEngine.create({ db });
      const exporter = await TrainingStudioExporter.create({ db });
      const reviewer = smrterPrincipalFromPermissions(
        [
          SMRTER_EVIDENCE_REVIEW_PERMISSION,
          smrterProjectReadPermission(PROJECT_ID),
        ],
        { id: 'rev-1', tenantId: TENANT_A },
      );
      const exportOp = smrterPrincipalFromPermissions(
        [
          SMRTER_EVIDENCE_EXPORT_PERMISSION,
          smrterProjectReadPermission(PROJECT_ID),
        ],
        { id: 'exp-1', tenantId: TENANT_A },
      );

      const caseA = (
        await engine.nominateCase({
          tenantId: TENANT_A,
          projectId: PROJECT_ID,
          sourceGroup: 'erasable-group-dev',
          split: 'development',
          prompt: 'Sensitive customer workflow step requiring erasure support.',
          chosenOutput:
            'Erase customer source cleanly across dataset revisions.',
          rejectedOutput: 'Retain customer text forever in training snapshots.',
          sourceType: 'customer:Ticket',
          sourceId: 'ticket-erase-42',
          verificationKind: 'human',
        })
      ).curatedCase;

      const caseB = (
        await engine.nominateCase({
          tenantId: TENANT_A,
          projectId: PROJECT_ID,
          sourceGroup: 'clean-group-train',
          split: 'train',
          prompt: 'How do migrations manage schema updates in production?',
          chosenOutput:
            'Use explicit database migrations and smrt doctor --db.',
          sourceType: 'project:Guide',
          sourceId: 'guide-keep-1',
          verificationKind: 'human',
        })
      ).curatedCase;

      for (const c of [caseA, caseB]) {
        await engine.reviewCase({
          principal: reviewer,
          tenantId: TENANT_A,
          caseId: String(c.id),
          expectedRevision: 1,
          license: 'Proprietary',
          sourceLabel: `Source ${c.sourceId}`,
          reviewedAt: '2026-12-27T16:00:00.000Z',
        });
      }

      const published = await exporter.publishDatasetRevision({
        principal: exportOp,
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        title: 'Pre-Erasure Dataset',
        exportMode: 'training-only',
        publishedAt: '2026-12-27T16:05:00.000Z',
      });
      expect(published.revision.needsCleanRebuild).toBe(false);

      // Erase `customer:Ticket` `ticket-erase-42`:
      const erasure = await engine.tombstoneSource({
        tenantId: TENANT_A,
        sourceType: 'customer:Ticket',
        sourceId: 'ticket-erase-42',
        requestKey: 'gdpr-erasure-req-42',
        reason: 'Customer erasure request #42',
      });

      expect(erasure.tombstonedCaseIds).toEqual([String(caseA.id)]);
      expect(erasure.dirtyRevisionIds).toEqual([String(published.revision.id)]);
      expect(dirtyEvents).toHaveLength(1);
      expect(dirtyEvents[0]!.dirtyRevisionIds).toEqual([
        String(published.revision.id),
      ]);

      // Verify raw database row has empty prompt, chosenOutput, and rejectedOutput:
      const casesCol = await SmrterCuratedCaseCollection.create({ db });
      const reloadedA = await casesCol.findByIdInTenant(
        TENANT_A,
        String(caseA.id),
      );
      expect(reloadedA).not.toBeNull();
      expect(reloadedA!.status).toBe('tombstoned');
      expect(reloadedA!.prompt).toBe('');
      expect(reloadedA!.chosenOutput).toBe('');
      expect(reloadedA!.rejectedOutput).toBe('');
      expect(reloadedA!.sourceLabel).toBe('');
      // Preserves `sourceGroup` and `split` lock!
      expect(reloadedA!.sourceGroup).toBe('erasable-group-dev');
      expect(reloadedA!.split).toBe('development');

      // 1. Recapture of `customer:Ticket:ticket-erase-42` is permanently blocked!
      await expect(
        engine.nominateCase({
          tenantId: TENANT_A,
          projectId: PROJECT_ID,
          sourceGroup: 'brand-new-group',
          prompt: 'Attempt to recapture deleted ticket-erase-42.',
          chosenOutput: 'Should fail immediately.',
          sourceType: 'customer:Ticket',
          sourceId: 'ticket-erase-42',
          verificationKind: 'human',
        }),
      ).rejects.toMatchObject({
        rejectionCode: 'SOURCE_TOMBSTONED',
      });

      // 2. A DIFFERENT valid source in `erasable-group-dev` STILL inherits the locked `'development'` split (and rejects `'train'`)!
      await expect(
        engine.nominateCase({
          tenantId: TENANT_A,
          projectId: PROJECT_ID,
          sourceGroup: 'erasable-group-dev',
          split: 'train',
          prompt:
            'Attempt to shift erasable-group-dev to train after tombstone.',
          chosenOutput: 'Must be blocked by permanent split lock.',
          sourceType: 'customer:Ticket',
          sourceId: 'ticket-valid-99',
          verificationKind: 'human',
        }),
      ).rejects.toMatchObject({
        rejectionCode: 'SPLIT_LOCK_CONFLICT',
      });

      const inheritedAfterTombstone = await engine.nominateCase({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        sourceGroup: 'erasable-group-dev',
        prompt:
          'New valid case in erasable-group-dev inherits development split.',
        chosenOutput: 'Inherits development split cleanly.',
        sourceType: 'customer:Ticket',
        sourceId: 'ticket-valid-99',
        verificationKind: 'human',
      });
      expect(inheritedAfterTombstone.curatedCase.split).toBe('development');

      // 3. Exporting the invalidated dataset revision is refused!
      await expect(
        exporter.exportDatasetRevision({
          principal: exportOp,
          tenantId: TENANT_A,
          revisionId: String(published.revision.id),
        }),
      ).rejects.toThrow(DatasetRevisionInvalidatedError);

      // 4. DailyLogService surfaces curated evidence & dirty revision counts:
      const dailyLogs = await DailyLogService.create({ db });
      const pass = await dailyLogs.runDailyIntrospectionPass({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        windowKey: '2026-12-27',
        now: new Date('2026-12-27T18:00:00.000Z'),
      });
      expect(pass.llmCallsMade).toBe(0);
      expect(pass.log.status).toBe('attention');
      expect(pass.log.getMetrics().evidenceCounts).toEqual({
        nominated: 1,
        reviewed: 1,
        heldOut: 0,
        revisionsNeedingRebuild: 1,
      });
    } finally {
      unregisterDirty();
    }
  });

  it('wires Rung-4 model-gap triage nominations while ignoring tenantId:null zero-PII smrt-internals nominations', async () => {
    const engine = await EvidenceEngine.create({ db });
    const dispose = engine.attachNominationSinks({
      defaultProjectId: PROJECT_ID,
    });

    try {
      // Global zero-PII structural triage run (`tenantId: null`) never leaks or harvests transcripts:
      await insertUsageRow(db, {
        id: 'usage-global-gap-1',
        tenantId: null,
        entryCallId: 'call-global-gap-1',
        promptKey: 'smrt.global.extract',
        tierRequested: 'fast',
        tierResolved: 'smartest',
        attempt: 2,
      });
      const triage = await TriageService.create(
        { db },
        { minModelGapOccurrences: 1 },
      );
      await triage.runTriagePass({
        tenantId: null,
        windowKey: '2026-12-27',
        now: new Date('2026-12-27T18:00:00.000Z'),
      });
      const globalCases = await engine.listCases(null, PROJECT_ID, {
        status: 'all',
      });
      expect(globalCases).toHaveLength(0);
    } finally {
      dispose();
    }
  });
});
