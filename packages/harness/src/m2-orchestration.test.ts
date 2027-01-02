import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AIInterface } from '@happyvertical/ai';
import { ExternalCodingAgentRuns } from '@happyvertical/smrt-agents/server';
import { ensureSystemTables } from '@happyvertical/smrt-core';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ArtifactReference,
  type AttemptReport,
  confirmDraftedAnswer,
  createFindingsPublisher,
  createInvestigationJobKind,
  createReportChecker,
  createReviewJobKind,
  FixedWorkerForeman,
  HarnessOrchestrator,
  HarnessRegistry,
  HeadlessForeman,
  type Job,
  type JobAuthority,
  type JobNotice,
  type JobScope,
  type OrchestratorOptions,
  type WorkerInput,
} from './index.js';

describe('Milestone 2: non-code contract, review/investigation jobs, decisions & replanning', () => {
  let db: DatabaseInterface;
  let dir: string;
  let scope: JobScope;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'smrt-m2-harness-'));
    db = await getDatabase({ type: 'sqlite', url: join(dir, 'runs.db') });
    await ensureSystemTables(db, 'sqlite');
    scope = {
      tenantId: randomUUID(),
      actorId: randomUUID(),
      projectId: randomUUID(),
      taskId: randomUUID(),
      claimId: randomUUID(),
      contextId: randomUUID(),
      jobId: randomUUID(),
    };
  });

  afterEach(async () => {
    await db.close?.();
    await rm(dir, { recursive: true, force: true });
  });

  function createHostHarness(aiResponses: unknown[]) {
    const reports = new Map<string, AttemptReport>();
    const payloads = new Map<string, unknown>();
    const notices: JobNotice[] = [];
    const registry = new HarnessRegistry();
    let aiIdx = 0;

    const ai = {
      chat: vi.fn(async () => {
        const next = aiResponses[Math.min(aiIdx++, aiResponses.length - 1)];
        return {
          content: typeof next === 'string' ? next : JSON.stringify(next),
          finishReason: 'stop' as const,
        };
      }),
    } as unknown as AIInterface;

    const authorize: OrchestratorOptions['authorize'] = async (
      j,
    ): Promise<JobAuthority> => ({
      scope: j.scope,
      principal: {
        runAsUserId: j.scope.actorId,
        tenantId: j.scope.tenantId,
        allowedTools: [],
      },
    });

    const artifacts: OrchestratorOptions['artifacts'] = {
      async saveReport(_ctx, report) {
        const ref = `report:${randomUUID()}`;
        reports.set(ref, structuredClone(report));
        return { kind: 'report', ref };
      },
      async authorize(_ctx, artifact) {
        return (
          artifact.ref.startsWith('asset:') ||
          artifact.ref.startsWith('chat:') ||
          artifact.ref.startsWith('check:') ||
          reports.has(artifact.ref) ||
          payloads.has(artifact.ref)
        );
      },
    };

    const transport: OrchestratorOptions['transport'] = {
      async send(notice) {
        notices.push(notice);
      },
    };

    const runs: OrchestratorOptions['runs'] = {
      db,
      supervisorId: 'host',
      usageTracking: true,
      authorize: () => true,
    };

    const reader = new ExternalCodingAgentRuns({
      db,
      tenantId: scope.tenantId,
      actorId: 'host',
      usageTracking: true,
      authorize: () => true,
    });

    return {
      ai,
      registry,
      reports,
      payloads,
      notices,
      authorize,
      artifacts,
      transport,
      runs,
      reader,
    };
  }

  it('executes a custom non-code artifact job kind with per-artifact-type publishers and zero core edits', async () => {
    const h = createHostHarness([
      { worker: 'cad-worker', instruction: 'Export STL mesh and PNG preview' },
    ]);

    const meshArtifact: ArtifactReference = {
      kind: 'mesh_stl',
      ref: 'asset:model-1.stl',
    };
    const previewArtifact: ArtifactReference = {
      kind: 'render_png',
      ref: 'asset:preview-1.png',
    };
    const publishedMesh = { kind: 'published_stl', ref: 'asset:cdn-stl-1' };
    const publishedPreview = { kind: 'published_png', ref: 'asset:cdn-png-1' };

    h.registry.workspaces.register({
      id: 'cad_scene',
      validate: (ws) => ws.inputs.length > 0,
    });
    h.registry.artifactTypes
      .register({
        id: 'mesh_stl',
        description: 'Binary STL mesh artifact',
        validate: (a) => a.ref.endsWith('.stl'),
      })
      .register({
        id: 'render_png',
        description: 'Rendered preview PNG',
        validate: (a) => a.ref.endsWith('.png'),
      });
    h.registry.workers.register({
      id: 'cad-worker',
      run: async () => ({
        status: 'completed',
        artifacts: [meshArtifact, previewArtifact],
      }),
    });
    h.registry.checkers.register({
      id: 'cad-checker',
      check: async (_ctx, arts) => ({
        passed:
          arts.some((a) => a.kind === 'mesh_stl') &&
          arts.some((a) => a.kind === 'render_png'),
        evidence: [{ kind: 'check', ref: 'asset:cad-check' }],
      }),
    });
    const meshPub = vi.fn(async () => ({
      status: 'published' as const,
      artifacts: [publishedMesh],
    }));
    const pngPub = vi.fn(async () => ({
      status: 'published' as const,
      artifacts: [publishedPreview],
    }));
    const fallbackPub = vi.fn(async () => ({
      status: 'published' as const,
      artifacts: [],
    }));
    h.registry.publishers
      .register({ id: 'mesh-publisher', publish: meshPub })
      .register({ id: 'png-publisher', publish: pngPub })
      .register({ id: 'default-publisher', publish: fallbackPub });

    h.registry.kinds.register({
      id: 'cad_export',
      category: 'media',
      workspaceKind: 'cad_scene',
      workers: ['cad-worker'],
      checker: 'cad-checker',
      publisher: 'default-publisher',
      artifactKinds: ['mesh_stl', 'render_png'],
      artifactPublishers: {
        mesh_stl: 'mesh-publisher',
        render_png: 'png-publisher',
      },
      limits: {
        maxSteps: 2,
        maxRetries: 1,
        timeoutMs: 10_000,
        foremanToolSteps: 2,
      },
    });

    const orchestrator = new HarnessOrchestrator({
      registry: h.registry,
      foreman: new HeadlessForeman({ ai: h.ai, db }),
      runs: h.runs,
      artifacts: h.artifacts,
      transport: h.transport,
      authorize: h.authorize,
    });

    const result = await orchestrator.run({
      scope,
      kind: 'cad_export',
      workspace: {
        id: 'scene-42',
        kind: 'cad_scene',
        inputs: [{ kind: 'cad_source', ref: 'asset:part.scad' }],
      },
      instruction: 'Generate mesh and preview',
    });

    expect(result.status).toBe('published');
    expect(result.artifacts).toEqual([publishedMesh, publishedPreview]);
    expect(meshPub).toHaveBeenCalledWith(expect.anything(), [meshArtifact]);
    expect(pngPub).toHaveBeenCalledWith(expect.anything(), [previewArtifact]);
    expect(fallbackPub).not.toHaveBeenCalled();
  });

  it('enforces read-only workspace and writer-cannot-review guard on review & investigation jobs', async () => {
    const h = createHostHarness([
      // 1. Model attempts to assign author worker despite exclusion -> orchestrator/foreman rejects or filters
      // 2. Next run: valid independent reviewer with distinct harness/model
      {
        worker: 'reviewer-b',
        instruction: 'Inspect PR read-only and emit findings',
      },
      { worker: 'reviewer-b', instruction: 'Investigate bug read-only' },
    ]);

    const seenWorkspaces: Array<Job['workspace']> = [];
    const authorWorker = {
      id: 'author-a',
      metadata: {
        profileId: 'profile-a',
        harness: 'codex',
        model: 'gpt-5',
        workspaceModes: ['read-only', 'read-write'] as const,
      },
      run: vi.fn(async () => ({
        status: 'completed' as const,
        artifacts: [{ kind: 'findings', ref: 'asset:bad-self-review' }],
      })),
    };
    const sameHarnessReviewer = {
      id: 'reviewer-same',
      metadata: {
        profileId: 'profile-same',
        harness: 'codex',
        model: 'gpt-5',
        workspaceModes: ['read-only'] as const,
      },
      run: vi.fn(async () => ({
        status: 'completed' as const,
        artifacts: [{ kind: 'findings', ref: 'asset:f-same' }],
      })),
    };
    const distinctReviewer = {
      id: 'reviewer-b',
      metadata: {
        profileId: 'profile-b',
        harness: 'claude-code',
        model: 'sonnet',
        workspaceModes: ['read-only'] as const,
      },
      run: vi.fn(async (input: WorkerInput) => {
        seenWorkspaces.push(input.job.workspace);
        const ref: ArtifactReference = {
          kind: 'findings',
          ref: `asset:findings-${input.attemptId}`,
        };
        h.payloads.set(ref.ref, {
          kind: 'findings',
          summary: 'Verified read-only review findings',
          findings: [
            {
              severity: 'medium',
              title: 'Missing edge guard',
              summary: 'Null check missing on boundary',
              path: 'src/index.ts',
              line: 12,
            },
          ],
          verdict: 'request_changes',
          readOnlyVerified: true,
        });
        return { status: 'completed' as const, artifacts: [ref] };
      }),
    };

    h.registry.workspaces.register({ id: 'worktree', validate: () => true });
    h.registry.workers
      .register(authorWorker)
      .register(sameHarnessReviewer)
      .register(distinctReviewer);
    h.registry.checkers.register(
      createReportChecker({
        id: 'findings-checker',
        verifyCleanWorkspace: () => true,
        loadPayload: (ref) => h.payloads.get(ref.ref),
      }),
    );
    const postedFindings: ArtifactReference[][] = [];
    h.registry.publishers.register(
      createFindingsPublisher({
        id: 'pr-findings-publisher',
        publishFindings: async (ctx, arts) => {
          postedFindings.push([...arts]);
          return [
            { kind: 'pr_comment', ref: `asset:comment-${ctx.attemptId}` },
          ];
        },
      }),
    );

    h.registry.kinds.register(
      createReviewJobKind({
        workers: ['author-a', 'reviewer-same', 'reviewer-b'],
        checker: 'findings-checker',
        publisher: 'pr-findings-publisher',
      }),
    );
    h.registry.kinds.register(
      createInvestigationJobKind({
        workers: ['reviewer-b'],
        checker: 'findings-checker',
        publisher: 'pr-findings-publisher',
      }),
    );

    // 1. FixedWorkerForeman rejects assigning review to the author worker.
    const fixedOrch = new HarnessOrchestrator({
      registry: h.registry,
      foreman: new FixedWorkerForeman('author-a'),
      runs: h.runs,
      artifacts: h.artifacts,
      transport: h.transport,
      authorize: h.authorize,
    });
    const reviewJob: Job = {
      scope,
      kind: 'review',
      workspace: { id: 'wt-1', kind: 'worktree', inputs: [] },
      instruction: 'Review PR #42',
      author: {
        worker: 'author-a',
        profileId: 'profile-a',
        harness: 'codex',
        model: 'gpt-5',
      },
    };
    await expect(fixedOrch.run(reviewJob)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(authorWorker.run).not.toHaveBeenCalled();

    // 2. Read-write workspace on a review job is rejected at admission.
    const foreman = new HeadlessForeman({ ai: h.ai, db });
    const orch = new HarnessOrchestrator({
      registry: h.registry,
      foreman,
      runs: h.runs,
      artifacts: h.artifacts,
      transport: h.transport,
      authorize: h.authorize,
    });
    await expect(
      orch.run({
        ...reviewJob,
        scope: { ...scope, jobId: randomUUID() },
        workspace: {
          id: 'wt-rw',
          kind: 'worktree',
          mode: 'read-write',
          inputs: [],
        },
      }),
    ).rejects.toThrow('forbids read-write workspace');

    // 3. Valid review job excludes author-a, prefers distinct harness/model reviewer-b, enforces read-only, and publishes findings.
    const reviewRes = await orch.run({
      ...reviewJob,
      scope: { ...scope, jobId: randomUUID() },
    });
    expect(reviewRes.status).toBe('published');
    expect(authorWorker.run).not.toHaveBeenCalled();
    expect(seenWorkspaces[0].mode).toBe('read-only');
    expect(postedFindings[0][0].kind).toBe('findings');
    const firstCallMessages = (h.ai.chat as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as Array<{ role: string; content: string }>;
    const foremanPayload = JSON.parse(firstCallMessages[1].content);
    expect(foremanPayload.workers).not.toContain('author-a');
    expect(foremanPayload.preferredReviewers).toEqual([
      'reviewer-b',
      'reviewer-same',
    ]);

    // 4. Investigation job also runs read-only and publishes findings/report.
    const invRes = await orch.run({
      scope: { ...scope, jobId: randomUUID() },
      kind: 'investigation',
      workspace: { id: 'wt-inv', kind: 'worktree', inputs: [] },
      instruction: 'Investigate timezone drift',
    });
    expect(invRes.status).toBe('published');
    expect(seenWorkspaces[1].mode).toBe('read-only');
  });

  it('auto-answers policy-answerable worker questions and records the answer on the run', async () => {
    const h = createHostHarness([
      { worker: 'worker-1', instruction: 'Run build and check target' },
    ]);

    let containerRunning = false;
    let calls = 0;
    h.registry.workspaces.register({ id: 'worktree', validate: () => true });
    h.registry.workers.register({
      id: 'worker-1',
      run: vi.fn(async (input: WorkerInput) => {
        calls++;
        containerRunning = true;
        try {
          if (calls === 1) {
            return {
              status: 'needs-input' as const,
              question: {
                id: 'q-target',
                prompt: 'Which target format should be built?',
                options: ['esm', 'cjs'],
              },
            };
          }
          expect(input.instruction).toContain('esm');
          return {
            status: 'completed' as const,
            artifacts: [{ kind: 'code_change', ref: 'asset:diff-1' }],
          };
        } finally {
          containerRunning = false;
        }
      }),
    });
    h.registry.checkers.register({
      id: 'chk',
      check: async () => ({
        passed: true,
        evidence: [{ kind: 'check', ref: 'asset:ok' }],
      }),
    });
    h.registry.publishers.register({
      id: 'pub',
      publish: async () => ({
        status: 'published',
        artifacts: [{ kind: 'pr', ref: 'asset:pr-1' }],
      }),
    });
    h.registry.kinds.register({
      id: 'coding',
      workspaceKind: 'worktree',
      workers: ['worker-1'],
      checker: 'chk',
      publisher: 'pub',
      limits: {
        maxSteps: 4,
        maxRetries: 2,
        timeoutMs: 10_000,
        foremanToolSteps: 2,
      },
    });

    const foreman = new HeadlessForeman({
      ai: h.ai,
      db,
      questionPolicy: async ({ question }) =>
        question.id === 'q-target'
          ? {
              action: 'answer',
              answer: 'esm',
              source: 'foreman-policy',
              reason: 'Repo standard is ESM',
            }
          : undefined,
    });
    const orch = new HarnessOrchestrator({
      registry: h.registry,
      foreman,
      runs: h.runs,
      artifacts: h.artifacts,
      transport: h.transport,
      authorize: h.authorize,
    });

    const res = await orch.run({
      scope,
      kind: 'coding',
      workspace: { id: 'ws-1', kind: 'worktree', inputs: [] },
      instruction: 'Build package',
    });

    expect(res.status).toBe('published');
    expect(containerRunning).toBe(false);
    expect(calls).toBe(2);
    expect(
      h.notices.some((n) => n.kind === 'answered' && n.message === 'esm'),
    ).toBe(true);
    expect(h.notices.some((n) => n.kind === 'needs-input')).toBe(false);
  });

  it('parks attempt with zero live containers, drafts from chat, consumes answer once, replans on scope-changing Other, and refuses duplicates', async () => {
    const h = createHostHarness([
      // 1. decide initial worker
      { worker: 'worker-1', instruction: 'Implement login flow' },
      // 2. evaluateQuestion -> park for owner
      { action: 'park', reason: 'Requires owner product choice' },
      // 3. draftAnswerFromChat -> draft with chatReference
      {
        answer: 'Use passkeys instead of magic links',
        isOther: true,
        scopeChanged: true,
        summary: 'Owner decided in chat to switch to passkeys',
      },
      // 4. evaluateAnswer -> replan!
      {
        action: 'replan',
        worker: 'worker-1',
        instruction:
          'Replanned: implement WebAuthn passkeys flow instead of magic links',
        taskUpdate:
          'Replanned task to WebAuthn passkeys per owner chat decision',
      },
    ]);

    let liveContainers = 0;
    const stopSpy = vi.fn(async () => {
      liveContainers = 0;
    });
    let workerRuns = 0;
    const seenResumeRefs: Array<string | undefined> = [];
    const seenInstructions: string[] = [];

    h.registry.workspaces.register({ id: 'worktree', validate: () => true });
    h.registry.workers.register({
      id: 'worker-1',
      stop: stopSpy,
      run: vi.fn(async (input: WorkerInput) => {
        workerRuns++;
        seenResumeRefs.push(input.resumeRef);
        seenInstructions.push(input.instruction);
        liveContainers++;
        try {
          if (workerRuns === 1) {
            return {
              status: 'needs-input' as const,
              question: {
                id: 'auth-method',
                prompt: 'Which auth flow should we implement?',
                options: ['magic-link', 'oauth'],
                allowOther: true,
                resumeRef: 'acp-session-123',
              },
            };
          }
          return {
            status: 'completed' as const,
            artifacts: [{ kind: 'code_change', ref: 'asset:diff-passkey' }],
          };
        } finally {
          liveContainers = 0;
        }
      }),
    });
    h.registry.checkers.register({
      id: 'chk',
      check: async () => ({
        passed: true,
        evidence: [{ kind: 'check', ref: 'asset:ok' }],
      }),
    });
    h.registry.publishers.register({
      id: 'pub',
      publish: async () => ({
        status: 'published',
        artifacts: [{ kind: 'pr', ref: 'asset:pr-passkey' }],
      }),
    });
    h.registry.kinds.register({
      id: 'coding',
      workspaceKind: 'worktree',
      workers: ['worker-1'],
      checker: 'chk',
      publisher: 'pub',
      limits: {
        maxSteps: 4,
        maxRetries: 2,
        timeoutMs: 10_000,
        foremanToolSteps: 2,
      },
    });

    const foreman = new HeadlessForeman({ ai: h.ai, db });
    const orch = new HarnessOrchestrator({
      registry: h.registry,
      foreman,
      runs: h.runs,
      artifacts: h.artifacts,
      transport: h.transport,
      authorize: h.authorize,
    });

    const job: Job = {
      scope,
      kind: 'coding',
      workspace: { id: 'ws-1', kind: 'worktree', inputs: [] },
      instruction: 'Implement login flow',
    };

    const parked = await orch.run(job);
    expect(parked.status).toBe('waiting-input');
    expect(parked.pendingQuestion).toBeDefined();
    expect(liveContainers).toBe(0);
    expect(stopSpy).toHaveBeenCalledOnce();
    expect(h.notices.some((n) => n.kind === 'needs-input')).toBe(true);

    const pending = parked.pendingQuestion;
    if (!pending) throw new Error('Expected pendingQuestion');
    const chatRef: ArtifactReference = {
      kind: 'question_chat',
      ref: 'chat:thread-99',
    };
    const draft = await foreman.draftAnswerFromChat({
      job,
      question: pending.question,
      chatReference: chatRef,
      messages: [
        { role: 'user', content: 'Can we use passkeys instead?' },
        { role: 'foreman', content: 'Yes, passkeys are supported.' },
      ],
      principal: { runAsUserId: scope.actorId, tenantId: scope.tenantId },
      limits: h.registry.kinds.get('coding').limits,
      signal: AbortSignal.timeout(5_000),
      deadline: Date.now() + 5_000,
    });
    expect(draft.confirmed).toBe(false);
    expect(draft.scopeChanged).toBe(true);

    const confirmed = confirmDraftedAnswer(
      draft,
      {
        sessionId: parked.sessionId,
        attemptId: pending.attemptId,
        revision: pending.revision,
      },
      { confirmedBy: scope.actorId },
    );
    expect(confirmed.chatReference).toEqual(chatRef);
    expect(confirmed.isOther).toBe(true);

    // Foreign scope cannot answer.
    await expect(
      orch.submitAnswer(confirmed, { ...scope, actorId: randomUUID() }),
    ).rejects.toThrow('Stale or already answered');

    // Legitimate answer consumes once, replans, and completes job.
    const resumed = await orch.submitAnswer(confirmed, scope);
    expect(resumed.status).toBe('published');
    expect(h.notices.some((n) => n.kind === 'replanned')).toBe(true);
    expect(seenResumeRefs).toEqual([undefined, 'acp-session-123']);
    expect(seenInstructions[1]).toContain('WebAuthn passkeys');

    // Duplicate/late answer from another client is refused!
    await expect(orch.submitAnswer(confirmed, scope)).rejects.toThrow(
      'Stale or already answered',
    );
  });

  it('blocks a custom foreman from dispatching a review to the author and supports replan followUpQuestion re-parking', async () => {
    const h = createHostHarness([
      { action: 'park', reason: 'Need initial choice' },
      {
        action: 'replan',
        worker: 'worker-1',
        instruction: 'Replanned step',
        taskUpdate: 'Need clarification on target branch',
        followUpQuestion: {
          id: 'follow-up-q',
          prompt: 'Which release branch?',
          options: ['main', 'next'],
        },
      },
      {
        action: 'resume',
        worker: 'worker-1',
        instruction: 'Finish against main',
      },
    ]);
    let runs = 0;
    const authorWorker = {
      id: 'author-w',
      run: vi.fn(async () => ({
        status: 'completed' as const,
        artifacts: [{ kind: 'findings', ref: 'asset:f1' }],
      })),
    };
    const w1 = {
      id: 'worker-1',
      run: vi.fn(async () => {
        runs++;
        if (runs === 1) {
          return {
            status: 'needs-input' as const,
            question: { id: 'q-init', prompt: 'Need initial choice' },
          };
        }
        return {
          status: 'completed' as const,
          artifacts: [{ kind: 'code_change', ref: 'asset:c1' }],
        };
      }),
    };
    h.registry.workspaces.register({ id: 'worktree', validate: () => true });
    h.registry.workers.register(authorWorker).register(w1);
    h.registry.checkers.register({
      id: 'chk',
      check: async () => ({
        passed: true,
        evidence: [{ kind: 'check', ref: 'asset:ok' }],
      }),
    });
    h.registry.publishers.register({
      id: 'pub',
      publish: async () => ({
        status: 'published',
        artifacts: [{ kind: 'pr', ref: 'asset:pr' }],
      }),
    });
    h.registry.kinds.register(
      createReviewJobKind({
        workers: ['author-w', 'worker-1'],
        checker: 'chk',
        publisher: 'pub',
      }),
    );
    h.registry.kinds.register({
      id: 'coding',
      workspaceKind: 'worktree',
      workers: ['worker-1'],
      checker: 'chk',
      publisher: 'pub',
      limits: {
        maxSteps: 4,
        maxRetries: 2,
        timeoutMs: 10_000,
        foremanToolSteps: 2,
      },
    });

    // Even a rogue custom foreman returning author-w for review is blocked at orchestrator dispatch.
    const rogueOrch = new HarnessOrchestrator({
      registry: h.registry,
      foreman: {
        decide: async () => ({
          worker: 'author-w',
          instruction: 'Self review',
        }),
      },
      runs: h.runs,
      artifacts: h.artifacts,
      transport: h.transport,
      authorize: h.authorize,
    });
    await expect(
      rogueOrch.run({
        scope,
        kind: 'review',
        workspace: { id: 'ws-r', kind: 'worktree', inputs: [] },
        instruction: 'Review',
        author: { worker: 'author-w' },
      }),
    ).resolves.toMatchObject({ status: 'failed' });
    expect(authorWorker.run).not.toHaveBeenCalled();

    // Replan returning followUpQuestion re-parks cleanly and resumes on second answer.
    const foreman = new HeadlessForeman({ ai: h.ai, db });
    const orch = new HarnessOrchestrator({
      registry: h.registry,
      foreman: {
        decide: async () => ({ worker: 'worker-1', instruction: 'Start' }),
        evaluateQuestion: (inp) => foreman.evaluateQuestion(inp),
        evaluateAnswer: (inp) => foreman.evaluateAnswer(inp),
      },
      runs: h.runs,
      artifacts: h.artifacts,
      transport: h.transport,
      authorize: h.authorize,
    });
    const jobScope2 = { ...scope, jobId: randomUUID() };
    const parked1 = await orch.run({
      scope: jobScope2,
      kind: 'coding',
      workspace: { id: 'ws-c', kind: 'worktree', inputs: [] },
      instruction: 'Ship feature',
    });
    expect(parked1.status).toBe('waiting-input');

    if (!parked1.pendingQuestion) throw new Error('Expected pendingQuestion');
    const parked2 = await orch.submitAnswer(
      {
        sessionId: parked1.sessionId,
        attemptId: parked1.pendingQuestion.attemptId,
        revision: parked1.pendingQuestion.revision,
        questionId: 'q-init',
        answer: 'Change target',
        isOther: true,
      },
      jobScope2,
    );
    expect(parked2.status).toBe('waiting-input');
    expect(parked2.pendingQuestion?.question.id).toBe('follow-up-q');

    if (!parked2.pendingQuestion)
      throw new Error('Expected follow-up pendingQuestion');
    const done = await orch.submitAnswer(
      {
        sessionId: parked2.sessionId,
        attemptId: parked2.pendingQuestion.attemptId,
        revision: parked2.pendingQuestion.revision,
        questionId: 'follow-up-q',
        answer: 'main',
      },
      jobScope2,
    );
    expect(done.status).toBe('published');
  });
});
