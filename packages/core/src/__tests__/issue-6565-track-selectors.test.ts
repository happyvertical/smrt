import { clearRuntimeConfig } from '@happyvertical/smrt-config';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getAIMock } = vi.hoisted(() => ({ getAIMock: vi.fn() }));

vi.mock('@happyvertical/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@happyvertical/ai')>();
  return { ...actual, getAI: getAIMock };
});

import * as browserEntry from '../browser.js';
import { SmrtClass } from '../class.js';
import { config } from '../config.js';
import { field } from '../decorators/index.js';
import * as nodeEntry from '../index.js';
import {
  type DecisionClient,
  getDecisionTrackResolver,
  InferenceBindingError,
  type InferenceRequest,
  InferenceUnavailableError,
  resolveInferenceTarget,
  SmrtObject,
  setDecisionTrackResolver,
  setInferenceResolver,
  smrt,
} from '../index.js';
import { compareAiPromptRuns } from '../system/ai-prompt-compare.js';
import { createTrackedAiClient } from '../tracked-ai-client.js';

@smrt()
class Issue6565Doc extends SmrtObject {
  @field({ type: 'text' })
  title: string = '';
}

interface FakeGenClient {
  embed: () => void;
  message: ReturnType<typeof vi.fn>;
  decide?: ReturnType<typeof vi.fn>;
  getCapabilities?: () => Promise<{ decisions?: boolean }>;
  options: Record<string, unknown>;
}

const BASE_AI = {
  provider: 'openai',
  apiKey: 'sk-base-6565',
  model: 'gpt-base',
};

describe('Issue #6565: track selectors, DecisionTrackResolver, and tag cohort comparison', () => {
  beforeEach(() => {
    config.reset();
    clearRuntimeConfig();
    setInferenceResolver(undefined);
    setDecisionTrackResolver(undefined);
    getAIMock.mockReset();
    getAIMock.mockImplementation(
      async (options: Record<string, unknown>): Promise<FakeGenClient> => ({
        embed: () => {},
        message: vi.fn(async () => '{"result": true}'),
        getCapabilities: async () => ({
          decisions: options.type === 'typesafe',
        }),
        decide: vi.fn(async () => ({
          model: String(options.defaultModel ?? 'probe-v1'),
          provenance: {
            provider: 'typesafe',
            model: String(options.defaultModel ?? 'probe-v1'),
          },
          usage: { promptTokens: 4, completionTokens: 1, totalTokens: 5 },
          answers: { result: { type: 'predicate', probability: 0.85 } },
        })),
        options,
      }),
    );
  });

  afterEach(() => {
    config.reset();
    clearRuntimeConfig();
    setInferenceResolver(undefined);
    setDecisionTrackResolver(undefined);
  });

  it('exports setDecisionTrackResolver and getDecisionTrackResolver identically on node and browser entries', () => {
    expect(nodeEntry.setDecisionTrackResolver).toBe(
      browserEntry.setDecisionTrackResolver,
    );
    expect(nodeEntry.getDecisionTrackResolver).toBe(
      browserEntry.getDecisionTrackResolver,
    );
    expect(() => setDecisionTrackResolver({} as never)).toThrow(/resolve\(\)/);
  });

  it('strips projectId, personaId, and operation before provider calls on untiered and tiered paths', async () => {
    const doc = new Issue6565Doc({ ai: BASE_AI } as never);
    doc.title = 'Parity Check';

    // Untiered calls: resolver is never consulted, and track selectors are stripped
    // so provider calls receive byte-identical options.
    await doc.do('Summarize title', {
      temperature: 0.3,
      projectId: 'proj-alpha',
      personaId: 'persona-writer',
      operation: 'draft-summary',
    });
    await doc.is('valid title', {
      projectId: 'proj-alpha',
      personaId: 'persona-reviewer',
      operation: 'check-title',
    });
    await doc.describe({
      maxTokens: 64,
      projectId: 'proj-alpha',
      personaId: 'persona-writer',
      operation: 'describe-doc',
    });
    await doc.evaluate('valid title', {
      projectId: 'proj-alpha',
      personaId: 'persona-reviewer',
      operation: 'eval-title',
    });

    const baseClient = await (getAIMock.mock.results[0]!
      .value as Promise<FakeGenClient>);
    expect(baseClient.message).toHaveBeenCalledTimes(4);
    for (const [, callOpts] of baseClient.message.mock.calls) {
      expect(callOpts).not.toHaveProperty('projectId');
      expect(callOpts).not.toHaveProperty('personaId');
      expect(callOpts).not.toHaveProperty('operation');
    }
    expect(baseClient.message.mock.calls[0]?.[1]).toEqual({
      temperature: 0.3,
      tools: undefined,
    });

    // Tiered call + resolveInferenceTarget + createTrackedAiClient: selectors reach InferenceResolver.
    const seenRequests: InferenceRequest[] = [];
    setInferenceResolver({
      resolve(request) {
        seenRequests.push(request);
        return {
          tierResolved: request.tier === 'auto' ? 'good' : request.tier,
          target: {
            model: 'lora-summary-v2',
            ...(request.operation === 'override-op'
              ? { source: 'byo' as const }
              : {}),
            usageTags: {
              learningTrackKey: 'summary-lora',
              learningBindingRevision: '2',
              ...(request.operation === 'override-op'
                ? { projectId: 'A' }
                : request.projectId
                  ? { projectId: request.projectId }
                  : {}),
            },
          },
          via: 'resolver',
        };
      },
    });

    await doc.do('Summarize tiered', {
      tier: 'good',
      promptKey: 'docs.summarize',
      projectId: 'proj-alpha',
      personaId: 'persona-writer',
      operation: 'draft-summary',
    });
    expect(seenRequests[0]).toMatchObject({
      tier: 'good',
      className: 'Issue6565Doc',
      promptKey: 'docs.summarize',
      projectId: 'proj-alpha',
      personaId: 'persona-writer',
      operation: 'draft-summary',
    });

    const tierClient = await (getAIMock.mock.results[1]!
      .value as Promise<FakeGenClient>);
    const tieredOpts = tierClient.message.mock.calls[0]?.[1];
    expect(tieredOpts).not.toHaveProperty('projectId');
    expect(tieredOpts).not.toHaveProperty('personaId');
    expect(tieredOpts).not.toHaveProperty('operation');
    expect(tieredOpts).toMatchObject({
      model: 'lora-summary-v2',
      usageTags: {
        learningTrackKey: 'summary-lora',
        learningBindingRevision: '2',
        projectId: 'proj-alpha',
        tierRequested: 'good',
        tierResolved: 'good',
      },
    });

    const rawResolved = await resolveInferenceTarget({
      tier: 'good',
      base: BASE_AI,
      projectId: 'proj-alpha',
      personaId: 'persona-raw',
      operation: 'raw-op',
      promptKey: 'raw.prompt',
    });
    expect(rawResolved.usageTags).toMatchObject({
      learningTrackKey: 'summary-lora',
      learningBindingRevision: '2',
      projectId: 'proj-alpha',
    });
    expect(seenRequests[1]).toMatchObject({
      projectId: 'proj-alpha',
      personaId: 'persona-raw',
      operation: 'raw-op',
      promptKey: 'raw.prompt',
    });

    const host = new SmrtClass({ db: ':memory:' });
    await (host as unknown as { initialize(): Promise<void> }).initialize();
    try {
      const tracked = createTrackedAiClient({
        db: host.db,
        tenantId: 't-1',
        ai: BASE_AI,
        usage: { enabled: true, persist: true },
      });
      const promptClient = await tracked.client({
        promptKey: 'tracked.prompt',
        tier: 'good',
        projectId: 'proj-tracked',
        personaId: 'persona-tracked',
        operation: 'tracked-op',
      });
      await promptClient.message('hello');
      expect(seenRequests[2]).toMatchObject({
        tenantId: 't-1',
        projectId: 'proj-tracked',
        personaId: 'persona-tracked',
        operation: 'tracked-op',
        promptKey: 'tracked.prompt',
      });

      const trackedTierClient = await (getAIMock.mock.results[3]!
        .value as Promise<FakeGenClient>);
      expect(trackedTierClient.message.mock.calls[0]?.[1]).toMatchObject({
        usageTags: {
          learningTrackKey: 'summary-lora',
          learningBindingRevision: '2',
          projectId: 'proj-tracked',
          tierRequested: 'good',
          tierResolved: 'good',
          promptKey: 'tracked.prompt',
        },
      });

      // Also verify run-tracked calls via openRun() persist resolved target.usageTags into _smrt_ai_usage.tags!
      const openedRun = await tracked.openRun({
        type: 'turn',
        promptKey: 'tracked.prompt',
      });
      const runBoundClient = await tracked.client(
        {
          promptKey: 'tracked.prompt',
          templateHash: 'tmpl-v2',
          tier: 'good',
          projectId: 'proj-tracked',
          personaId: 'persona-tracked',
          operation: 'tracked-op',
        },
        { runContext: openedRun.context },
      );
      await runBoundClient.message('hello in run');
      const rawUsage = await host.db.query(
        `SELECT tags FROM _smrt_ai_usage WHERE prompt_key = 'tracked.prompt' AND run_id = $1`,
        openedRun.run.id,
      );
      const usageRowList = Array.isArray(rawUsage)
        ? (rawUsage as Array<{ tags: unknown }>)
        : ((rawUsage as unknown as { rows?: Array<{ tags: unknown }> }).rows ??
          []);
      expect(usageRowList).toHaveLength(1);
      const persistedTags =
        typeof usageRowList[0]!.tags === 'string'
          ? JSON.parse(usageRowList[0]!.tags)
          : usageRowList[0]!.tags;
      expect(persistedTags).toMatchObject({
        learningTrackKey: 'summary-lora',
        learningBindingRevision: '2',
        projectId: 'proj-tracked',
        tierRequested: 'good',
        tierResolved: 'good',
        promptKey: 'tracked.prompt',
        templateHash: 'tmpl-v2',
        runId: openedRun.run.id,
      });

      // Verify target.usageTags sit UNDER prompt and per-call usageTags (so explicit caller
      // `{ projectId: 'B' }` wins over `target.usageTags` `{ projectId: 'A' }` while keeping
      // `learningTrackKey` / `learningBindingRevision`), AND reserved identity tags
      // (`promptKey`, `templateHash`, `tierRequested`, `tierResolved`, `source`, `runId`)
      // cannot be spoofed by caller usageTags.
      const overrideClient = await tracked.client({
        promptKey: 'tracked.override',
        templateHash: 'tmpl-override-v1',
        tier: 'auto',
        projectId: 'A',
        operation: 'override-op',
        usageTags: {
          projectId: 'B-prompt',
          promptKey: 'spoof.prompt',
          templateHash: 'spoof-prompt-hash',
          tierRequested: 'fast',
          tierResolved: 'fast',
          source: 'hosted',
          runId: 'spoof-prompt-run',
        },
      });
      await overrideClient.message('prompt-level override');
      const promptOverrideCallOpts = trackedTierClient.message.mock.calls.at(
        -1,
      )?.[1] as { usageTags?: Record<string, string> } | undefined;
      expect(promptOverrideCallOpts?.usageTags).toEqual({
        learningTrackKey: 'summary-lora',
        learningBindingRevision: '2',
        projectId: 'B-prompt',
        promptKey: 'tracked.override',
        templateHash: 'tmpl-override-v1',
        tierRequested: 'auto',
        tierResolved: 'good',
        source: 'byo',
      });

      await overrideClient.message('per-call override', {
        runContext: openedRun.context,
        usageTags: {
          projectId: 'B',
          customCallerTag: 'kept',
          promptKey: 'spoof.call',
          templateHash: 'spoof-call-hash',
          tierRequested: 'best',
          tierResolved: 'best',
          source: 'local',
          runId: 'spoof-call-run',
        },
      } as never);
      const rawOverrideUsage = await host.db.query(
        `SELECT tags FROM _smrt_ai_usage WHERE prompt_key = 'tracked.override' AND run_id = $1`,
        openedRun.run.id,
      );
      const overrideRows = Array.isArray(rawOverrideUsage)
        ? (rawOverrideUsage as Array<{ tags: unknown }>)
        : ((
            rawOverrideUsage as unknown as {
              rows?: Array<{ tags: unknown }>;
            }
          ).rows ?? []);
      expect(overrideRows).toHaveLength(1);
      const overridePersistedTags =
        typeof overrideRows[0]?.tags === 'string'
          ? JSON.parse(overrideRows[0].tags)
          : overrideRows[0]?.tags;
      expect(overridePersistedTags).toMatchObject({
        learningTrackKey: 'summary-lora',
        learningBindingRevision: '2',
        projectId: 'B',
        customCallerTag: 'kept',
        promptKey: 'tracked.override',
        templateHash: 'tmpl-override-v1',
        tierRequested: 'auto',
        tierResolved: 'good',
        source: 'byo',
        runId: openedRun.run.id,
      });
    } finally {
      host.destroy();
    }
  });

  it('routes evaluate() and is() through DecisionTrackResolver, caches clients by credential, and never falls back to generative on decision errors', async () => {
    const host = new SmrtClass({ db: ':memory:' });
    await (host as unknown as { initialize(): Promise<void> }).initialize();
    const db = host.db as DatabaseInterface;

    try {
      const doc = new Issue6565Doc({
        db,
        ai: BASE_AI,
        usage: { enabled: true, persist: true },
      } as never);
      await (doc as unknown as { initialize(): Promise<void> }).initialize();
      doc.title = 'Decision Probe Target';

      let activeApiKey = 'probe-key-1';
      let failProbe = false;
      let blockOff = false;

      const failingClient: DecisionClient = {
        getCapabilities: async () => ({ decisions: true }),
        decide: async () => {
          throw new Error('probe transport failure');
        },
      };

      setDecisionTrackResolver({
        resolve(req) {
          if (req.projectId !== 'proj-probe') return undefined;
          if (blockOff) {
            return { unavailable: 'off', mode: 'off' };
          }
          if (failProbe) {
            return {
              trackKey: 'gate-probe',
              bindingRevision: 1,
              client: failingClient,
            };
          }
          if (req.operation === 'bad-pair') {
            return {
              trackKey: 'bad-pair-probe',
              bindingRevision: 1,
              config: {
                type: 'typesafe',
                baseUrl: 'http://127.0.0.1:9090/v1',
                // Missing apiKey -> must trigger InferenceBindingError!
              },
            };
          }
          return {
            trackKey: 'gate-probe',
            bindingRevision: 3,
            threshold: 0.8,
            config: {
              type: 'typesafe',
              baseUrl: 'http://127.0.0.1:9090/v1',
              apiKey: activeApiKey,
              defaultModel: 'decision-probe-3',
            },
            usageTags: { projectId: 'proj-probe' },
          };
        },
      });

      expect(getDecisionTrackResolver()).toBeDefined();

      // 1. Unmatched call falls through cleanly to generative route.
      const unmatched = await doc.evaluate('is ready?', {
        projectId: 'other-project',
      });
      expect(unmatched.route).toBe('generative');

      // 2. Matched call builds & caches typesafe decision client and stamps usage tags.
      const matched1 = await doc.evaluate('is ready?', {
        projectId: 'proj-probe',
        personaId: 'reviewer',
        operation: 'gate-check',
        promptKey: 'gate.predicate',
      });
      expect(matched1).toMatchObject({
        result: true,
        probability: 0.85,
        route: 'decision',
        provenance: { provider: 'typesafe', model: 'decision-probe-3' },
      });

      const isVerdict = await doc.is('is ready?', {
        projectId: 'proj-probe',
        operation: 'gate-check',
      });
      expect(isVerdict).toBe(true);
      // 1 base generation client + 1 cached decision track client = 2 getAI builds.
      expect(getAIMock).toHaveBeenCalledTimes(2);

      // Changing credential builds a separate cached decision client.
      activeApiKey = 'probe-key-2';
      await doc.evaluate('is ready?', {
        projectId: 'proj-probe',
        operation: 'gate-check',
      });
      expect(getAIMock).toHaveBeenCalledTimes(3);

      // Endpoint without apiKey fails closed with InferenceBindingError.
      await expect(
        doc.evaluate('is ready?', {
          projectId: 'proj-probe',
          operation: 'bad-pair',
        }),
      ).rejects.toBeInstanceOf(InferenceBindingError);

      // Configured/resolved decision failure propagates and NEVER silently runs generation.
      const baseGen = await (getAIMock.mock.results[0]!
        .value as Promise<FakeGenClient>);
      baseGen.message.mockClear();
      failProbe = true;
      await expect(
        doc.evaluate('is ready?', {
          projectId: 'proj-probe',
          uncertaintyFallback: { band: 0.5 },
        }),
      ).rejects.toThrow('probe transport failure');
      expect(baseGen.message).not.toHaveBeenCalled();

      // Mode `off` throws InferenceUnavailableError('off').
      failProbe = false;
      blockOff = true;
      await expect(
        doc.is('is ready?', { projectId: 'proj-probe' }),
      ).rejects.toBeInstanceOf(InferenceUnavailableError);

      // Verify persisted usage tags carry learningTrackKey & learningBindingRevision.
      const usageRows = await doc.listAiUsage({ operation: 'decision' });
      expect(usageRows[0]?.tags).toMatchObject({
        learningTrackKey: 'gate-probe',
        learningBindingRevision: '3',
        projectId: 'proj-probe',
      });
    } finally {
      host.destroy();
    }
  });

  it('compares tag and multi-tag cohorts in compareAiPromptRuns (#6565)', async () => {
    const host = new SmrtClass({ db: ':memory:' });
    await (host as unknown as { initialize(): Promise<void> }).initialize();
    const db = host.db as DatabaseInterface;

    try {
      const insertRow = async (input: {
        id: string;
        duration: number;
        cost: number;
        tags: Record<string, unknown>;
        stepInstanceId?: string;
        attempt?: number;
      }) => {
        await db.query(
          `INSERT INTO _smrt_ai_usage
            (id, provider, model, operation, prompt_tokens, completion_tokens,
             total_tokens, estimated_cost, duration, class_name, tenant_id, tags,
             created_at, prompt_key, call_id, entry_call_id, run_id, step_instance_id, attempt)
           VALUES ($1, 'openai', 'gpt-4o-mini', 'chat', 20, 10, 30, $2, $3, 'Doc', 't1', $4,
                   '2026-12-27T12:00:00.000Z', 'project.summary', $1, $1, 'run-1', $5, $6)`,
          input.id,
          input.cost,
          input.duration,
          JSON.stringify(input.tags),
          input.stepInstanceId ?? null,
          input.attempt ?? 1,
        );
      };

      // Baseline cohort: track=summary-lora, rev=1, projectId=p1
      await insertRow({
        id: 'b-1',
        duration: 120,
        cost: 0.002,
        stepInstanceId: 'step-b1',
        attempt: 1,
        tags: {
          learningTrackKey: 'summary-lora',
          learningBindingRevision: '1',
          projectId: 'p1',
        },
      });
      await insertRow({
        id: 'b-2',
        duration: 140,
        cost: 0.002,
        stepInstanceId: 'step-b2',
        attempt: 1,
        tags: {
          learningTrackKey: 'summary-lora',
          learningBindingRevision: '1',
          projectId: 'p1',
        },
      });

      // Canary cohort: track=summary-lora, rev=2, projectId=p1 (with repair + fallback + higher latency)
      await insertRow({
        id: 'c-1',
        duration: 850,
        cost: 0.009,
        stepInstanceId: 'step-c1',
        attempt: 2,
        tags: {
          learningTrackKey: 'summary-lora',
          learningBindingRevision: '2',
          projectId: 'p1',
          substitutions: [{ from: 'lora', to: 'base', reason: 'transient' }],
        },
      });

      // Sibling project or sibling track sharing the same promptKey (must land in unmatched, never polluting cohorts!)
      await insertRow({
        id: 'other-1',
        duration: 9999,
        cost: 0.5,
        tags: {
          learningTrackKey: 'other-track',
          learningBindingRevision: '2',
          projectId: 'p1',
        },
      });

      const comparison = await compareAiPromptRuns(db, {
        tenantId: 't1',
        promptKey: 'project.summary',
        a: {
          tags: {
            learningTrackKey: 'summary-lora',
            learningBindingRevision: '1',
            projectId: 'p1',
          },
        },
        b: {
          tags: {
            learningTrackKey: 'summary-lora',
            learningBindingRevision: '2',
            projectId: 'p1',
          },
        },
      });

      expect(comparison.rows).toBe(4);
      expect(comparison.unmatched).toBe(1);
      expect(comparison.inBoth).toBe(0);
      expect(comparison.a.calls).toBe(2);
      expect(comparison.a.repairRate).toBe(0);
      expect(comparison.a.fallbackRate).toBe(0);
      expect(comparison.b.calls).toBe(1);
      expect(comparison.b.repairRate).toBe(1);
      expect(comparison.b.fallbackRate).toBe(1);
      expect(comparison.b.latencyMs.p95).toBe(850);
      expect(comparison.b.meanCost).toBeCloseTo(0.009, 6);

      // Single-tag selector `{ tag: { key, value } }` also works cleanly.
      const singleTag = await compareAiPromptRuns(db, {
        tenantId: 't1',
        promptKey: 'project.summary',
        a: { tag: { key: 'learningTrackKey', value: 'summary-lora' } },
        b: { tag: { key: 'learningTrackKey', value: 'other-track' } },
      });
      expect(singleTag.a.calls).toBe(3);
      expect(singleTag.b.calls).toBe(1);

      await expect(
        compareAiPromptRuns(db, {
          tenantId: 't1',
          promptKey: 'project.summary',
          a: { tags: {} },
          b: { tier: 'good' },
        }),
      ).rejects.toThrow(/at least one tag/);
    } finally {
      host.destroy();
    }
  });
});
