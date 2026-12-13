import {
  createTrackedAiClient,
  finishAiRun,
  isDatabaseTransactionActive,
  recordAiEvaluation,
  SmrtClass,
  type TrackedAiClientBinding,
  type TrackedAiClientOptions,
  withAiRunTransaction,
} from '@happyvertical/smrt-core';
import { getTenantId } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { PromptRegistry } from './prompt-registry.js';
import { resolvePrompt, withPromptOverrides } from './prompt-resolver.js';
import {
  PromptFieldNotEditableError,
  type PromptSettingsService,
} from './prompt-settings.js';
import type { PromptOverrideScopeType } from './types.js';
import { promptMessageOptions, trackedPromptCall } from './utils.js';

/** JSON-only application input; each variant receives its own deep copy. */
export type PromptArenaInput =
  | null
  | boolean
  | number
  | string
  | PromptArenaInput[]
  | { [key: string]: PromptArenaInput };
export type PromptArenaSide = 'A' | 'B';
export type PromptArenaDecision = PromptArenaSide | 'tie';
export type PromptArenaOperation =
  | 'list'
  | 'execute'
  | 'read'
  | 'judge'
  | 'results'
  | 'promote';
export interface PromptArenaCaller {
  /** Derived by the host from its authenticated session, never request JSON. */
  actorId: string;
  tenantId: string | null;
}
export interface PromptArenaAccess extends PromptArenaCaller {
  operation: PromptArenaOperation;
  key?: string;
  experimentId?: string;
}
export interface PromptArenaRunner {
  key: string;
  fixtures?: Array<{ id: string; label: string; input: PromptArenaInput }>;
  /** Validate application-specific input. Throw to reject it. */
  validate(input: PromptArenaInput): void | Promise<void>;
  /** Invoke the real application operation, injecting this tracked, fixed-settings client. */
  run(
    input: PromptArenaInput,
    context: {
      client: Awaited<
        ReturnType<ReturnType<typeof createTrackedAiClient>['client']>
      >;
      db: DatabaseInterface;
      tenantId: string | null;
    },
  ): Promise<string>;
}
export interface PromptArenaOptions {
  /** Explicit server-side development-deployment opt-in; default off. */
  enabled?: boolean;
  db: DatabaseInterface;
  /** Server-owned provider configuration, shared by both variants. */
  ai: TrackedAiClientOptions['ai'];
  /** Fallback attribution for identity fields absent from the comparison client. */
  label?: TrackedAiClientOptions['label'];
  authorize?: (request: PromptArenaAccess) => boolean | Promise<boolean>;
  /** The existing independently authorized promotion write path. */
  settings: PromptSettingsService;
}
export interface PromptArenaRunnable {
  key: string;
  template: string;
  fixtures: Array<{ id: string; label: string }>;
}
export interface PromptArenaPairView {
  id: string;
  /** Exact original application input associated with this pair's executions. */
  input: PromptArenaInput;
  status: 'complete' | 'failed';
  outputs: Array<{ side: PromptArenaSide; text?: string; failed: boolean }>;
  decision?: PromptArenaDecision;
  /** Absent until a judgement commits. */
  variants?: Array<{
    side: PromptArenaSide;
    variant: 'current' | 'draft';
    runId: string;
    usageIds: string[];
  }>;
}
export interface PromptArenaExperimentView {
  id: string;
  key: string;
  pairs: PromptArenaPairView[];
}
export interface PromptArenaMetric {
  variant: 'current' | 'draft';
  wins: number;
  judgedPairs: number;
  winRate: number | null;
  tokens: number;
  cost: number;
  uncostedCalls: number;
  latencyMs: number;
}
export class PromptArenaError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'PromptArenaError';
  }
}
const UsageReader = class extends SmrtClass {
  ready() {
    return this.initialize();
  }

  configuredClient() {
    return this._ai;
  }
};

function comparisonBinding(
  ai: TrackedAiClientBinding['ai'],
  label: TrackedAiClientBinding['label'],
): TrackedAiClientBinding {
  if (!label) return { ai };
  const options = ai.options as
    | {
        type?: string;
        provider?: string;
        defaultModel?: string;
        model?: string;
      }
    | undefined;
  const provider = options?.type ?? options?.provider;
  const model = options?.defaultModel ?? options?.model;
  if (provider && (model || label.model === undefined)) return { ai };
  return {
    ai,
    label: {
      provider: provider ?? label.provider,
      ...(model === undefined && label.model !== undefined
        ? { model: label.model }
        : {}),
    },
  };
}

type Usage = Awaited<ReturnType<SmrtClass['listAiUsage']>>;
interface Execution {
  variant: 'current' | 'draft';
  side: PromptArenaSide;
  runId: string;
  usage: Usage;
  text?: string;
  failed: boolean;
}
interface Pair {
  id: string;
  input: PromptArenaInput;
  executions: Execution[];
  decision?: PromptArenaDecision;
  pending?: Promise<void>;
}
interface Experiment {
  id: string;
  key: string;
  tenantId: string | null;
  templates: [string, string];
  pairs: Pair[];
}

function copyInput(value: unknown): PromptArenaInput {
  const visit = (item: unknown, depth: number): void => {
    if (depth > 30) throw new PromptArenaError('Input is too deeply nested');
    if (item === null || typeof item === 'string' || typeof item === 'boolean')
      return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (Array.isArray(item)) {
      for (const child of item) visit(child, depth + 1);
      return;
    }
    if (
      typeof item === 'object' &&
      item &&
      Object.getPrototypeOf(item) === Object.prototype
    ) {
      for (const child of Object.values(item)) visit(child, depth + 1);
      return;
    }
    throw new PromptArenaError('Input must be finite JSON data');
  };
  visit(value, 0);
  const json = JSON.stringify(value);
  if (json.length > 100_000) throw new PromptArenaError('Input exceeds 100 KB');
  return JSON.parse(json) as PromptArenaInput;
}

/**
 * Development-only, process-local arena. No generated routes or persistence of
 * experiments. Keep one instance per host database, behind authenticated host
 * endpoints. Every method fails closed through the host authorizer and checks
 * the active tenant; registration is trusted server code, never an endpoint.
 */
export class PromptArenaService {
  private readonly runners = new Map<string, PromptArenaRunner>();
  private readonly experiments = new Map<string, Experiment>();
  private readonly options: PromptArenaOptions;

  constructor(options: PromptArenaOptions) {
    if (isDatabaseTransactionActive(options.db))
      throw new PromptArenaError(
        'Arena requires a root database outside a transaction',
      );
    this.options = { ...options };
  }

  register(runner: PromptArenaRunner): void {
    if (!PromptRegistry.get(runner.key) || this.runners.has(runner.key)) {
      throw new PromptArenaError('Runner key must be registered exactly once');
    }
    this.runners.set(runner.key, {
      ...runner,
      fixtures: runner.fixtures?.map((fixture) => ({
        ...fixture,
        input: copyInput(fixture.input),
      })),
    });
  }

  async list(caller: PromptArenaCaller): Promise<PromptArenaRunnable[]> {
    caller = { ...caller };
    await this.require(caller, 'list');
    const entries: PromptArenaRunnable[] = [];
    for (const { key, fixtures } of this.runners.values()) {
      if (!PromptRegistry.get(key)?.editable.template) continue;
      try {
        await this.require(caller, 'list', key);
      } catch {
        continue;
      }
      const prompt = await resolvePrompt(key, {
        db: this.options.db,
        tenantId: caller.tenantId,
      });
      entries.push({
        key,
        template: prompt.template,
        fixtures: (fixtures ?? []).map(({ id, label }) => ({ id, label })),
      });
    }
    return entries;
  }

  async execute(
    caller: PromptArenaCaller,
    request: {
      key: string;
      draft: string;
      inputs: Array<{ fixtureId: string } | { input: PromptArenaInput }>;
    },
  ): Promise<PromptArenaExperimentView> {
    const scope = { ...caller };
    request = copyInput(request) as unknown as typeof request;
    await this.require(scope, 'execute', request?.key);
    const runner = this.runners.get(request?.key);
    if (!runner || !PromptRegistry.get(request.key))
      throw new PromptArenaError('Unknown runner');
    if (
      typeof request.draft !== 'string' ||
      !request.draft.trim() ||
      request.draft.length > 100_000
    ) {
      throw new PromptArenaError(
        'A draft template of at most 100 KB is required',
      );
    }
    if (!PromptRegistry.get(request.key)?.editable.template) {
      throw new PromptFieldNotEditableError(request.key, 'template');
    }
    if (
      !Array.isArray(request.inputs) ||
      request.inputs.length < 1 ||
      request.inputs.length > 20
    ) {
      throw new PromptArenaError('Supply between one and twenty inputs');
    }
    const inputs = await Promise.all(
      request.inputs.map(async (selection) => {
        if (!selection || typeof selection !== 'object')
          throw new PromptArenaError('Invalid input selection');
        let value: unknown;
        if ('fixtureId' in selection && !('input' in selection)) {
          const fixture = runner.fixtures?.find(
            ({ id }) => id === selection.fixtureId,
          );
          if (!fixture) throw new PromptArenaError('Unknown fixture');
          value = fixture.input;
        } else if ('input' in selection && !('fixtureId' in selection))
          value = selection.input;
        else throw new PromptArenaError('Choose a fixture or ad hoc input');
        const input = copyInput(value);
        await runner.validate(copyInput(input));
        return input;
      }),
    );
    const baseline = await resolvePrompt(request.key, {
      db: this.options.db,
      tenantId: scope.tenantId,
    });
    const experiment: Experiment = {
      id: crypto.randomUUID(),
      key: request.key,
      tenantId: scope.tenantId,
      templates: [baseline.template, request.draft],
      pairs: [],
    };
    // Capture before awaiting or invoking a runner; callers cannot mutate a request mid-run.
    // Keep the profile inherited: re-supplying a default tier turns it into
    // an explicit selection governed by allowedProfileNames. The injected
    // client below still freezes the actual call settings.
    const fixed = {
      model: baseline.ai.model ?? null,
      effort: baseline.ai.effort ?? null,
      params: structuredClone(baseline.ai.params),
    };
    const fixedOptions = promptMessageOptions(baseline.ai, {
      routeTier: false,
    });
    const { ai, label } = this.options;
    const suppliedClient =
      ai && 'embed' in ai && typeof ai.embed === 'function'
        ? (ai as TrackedAiClientBinding['ai'])
        : undefined;
    // Initialize legacy option objects with the existing configuration and
    // environment rules. The reader's SDK usage sink shares the run database,
    // so SDK events for tracked calls join the run's settlement.
    const reader = new UsageReader({
      db: this.options.db,
      ...(ai && !suppliedClient ? { ai, _className: 'TrackedAiClient' } : {}),
    });
    await reader.ready();
    const comparisonClient =
      suppliedClient ?? (ai && reader.configuredClient());
    if (ai && !comparisonClient) {
      throw new PromptArenaError('Comparison provider is unavailable', 503);
    }
    const tracked = createTrackedAiClient({
      db: this.options.db,
      tenantId: scope.tenantId,
      ...(comparisonClient
        ? { binding: comparisonBinding(comparisonClient, label) }
        : { label }),
    });
    for (const input of inputs) {
      const pair: Pair = {
        id: crypto.randomUUID(),
        input: copyInput(input),
        executions: [],
      };
      const reversed = crypto.getRandomValues(new Uint8Array(1))[0] % 2 === 1;
      for (const index of [0, 1] as const) {
        const side: PromptArenaSide = (index === 0) !== reversed ? 'A' : 'B';
        const execution: Execution = {
          variant: index === 0 ? 'current' : 'draft',
          side,
          runId: '',
          usage: [],
          failed: true,
        };
        pair.executions.push(execution);
        await withPromptOverrides(
          {
            [experiment.key]: {
              ...fixed,
              template: experiment.templates[index],
            },
          },
          async () => {
            const prompt = await resolvePrompt(experiment.key, {
              db: this.options.db,
              tenantId: scope.tenantId,
            });
            const run = await tracked.openRun({
              type: '@happyvertical/smrt-prompts:arena',
              promptKey: experiment.key,
              templateHash: prompt.ai.usageTags.templateHash,
            });
            execution.runId = run.run.id;
            try {
              const inner = await tracked.client(
                {
                  ...trackedPromptCall(prompt),
                  ...(!comparisonClient ? { tier: undefined } : {}),
                },
                { runContext: run.context },
              );
              const settings = {
                ...fixedOptions,
                usageTags: prompt.ai.usageTags,
              };
              // The runner uses the real operation with an injected client; freeze
              // model settings for an equal comparison. Only cancellation is call-owned.
              const client = new Proxy(inner, {
                get(target, property, receiver) {
                  const fn = Reflect.get(target, property, receiver);
                  if (typeof fn !== 'function') return fn;
                  if (
                    !['message', 'chat', 'complete', 'stream'].includes(
                      String(property),
                    )
                  )
                    return fn.bind(target);
                  return (value: unknown, options?: Record<string, unknown>) =>
                    fn.call(target, value, {
                      ...structuredClone(settings),
                      ...(options?.signal ? { signal: options.signal } : {}),
                    });
                },
              });
              const text = await runner.run(copyInput(input), {
                client,
                db: this.options.db,
                tenantId: scope.tenantId,
              });
              if (typeof text !== 'string')
                throw new PromptArenaError('Runner must return text');
              execution.usage = await reader.listAiUsage({
                runId: run.run.id,
                tenantId: scope.tenantId,
              });
              if (!execution.usage.length)
                throw new PromptArenaError('Runner produced no tracked usage');
              execution.text = text;
              await finishAiRun(this.options.db, run.run.id, {
                status: 'done',
              });
              execution.failed = false;
            } catch {
              execution.usage = await reader.listAiUsage({
                runId: run.run.id,
                tenantId: scope.tenantId,
              });
              await finishAiRun(this.options.db, run.run.id, {
                status: 'failed',
              });
            }
          },
        );
      }
      experiment.pairs.push(pair);
    }
    this.experiments.set(experiment.id, experiment);
    return this.view(experiment);
  }

  async read(
    caller: PromptArenaCaller,
    id: string,
  ): Promise<PromptArenaExperimentView> {
    return this.view(await this.owned(caller, id, 'read'));
  }

  async judge(
    caller: PromptArenaCaller,
    id: string,
    pairId: string,
    decision: PromptArenaDecision,
  ): Promise<PromptArenaExperimentView> {
    caller = { ...caller };
    const experiment = await this.owned(caller, id, 'judge');
    if (!['A', 'B', 'tie'].includes(decision))
      throw new PromptArenaError('Unknown decision');
    const pair = experiment.pairs.find((item) => item.id === pairId);
    if (!pair || pair.executions.some((item) => item.failed))
      throw new PromptArenaError('A completed pair is required');
    if (pair.pending) await pair.pending;
    if (pair.decision) {
      if (pair.decision !== decision)
        throw new PromptArenaError('Pair has already been judged', 409);
      return this.view(experiment);
    }
    const pending = (async () => {
      await withAiRunTransaction(this.options.db, async ({ db }) => {
        for (const execution of pair.executions) {
          await recordAiEvaluation(db, {
            runId: execution.runId,
            tenantId: experiment.tenantId,
            metric: 'prompt-arena.preference',
            evaluator: 'human',
            value:
              decision === 'tie' ? 0.5 : decision === execution.side ? 1 : 0,
            label:
              decision === 'tie'
                ? 'tie'
                : decision === execution.side
                  ? 'winner'
                  : 'loser',
            evidence: { experimentId: id, pairId, actorId: caller.actorId },
          });
        }
      });
      pair.decision = decision;
    })();
    pair.pending = pending;
    try {
      await pending;
    } finally {
      if (pair.pending === pending) pair.pending = undefined;
    }
    return this.view(experiment);
  }

  async results(
    caller: PromptArenaCaller,
    id: string,
  ): Promise<PromptArenaMetric[]> {
    const experiment = await this.owned(caller, id, 'results');
    // Per-variant token/cost totals can identify a side by output length.
    // Keep them hidden until every completed pair has been judged.
    if (
      experiment.pairs.some(
        (pair) =>
          !pair.decision &&
          pair.executions.every((execution) => !execution.failed),
      )
    )
      return [];
    return this.metrics(experiment);
  }

  async promote(
    caller: PromptArenaCaller,
    id: string,
    scopeType: PromptOverrideScopeType,
  ) {
    const experiment = await this.owned(caller, id, 'promote');
    if (scopeType !== 'app' && scopeType !== 'tenant')
      throw new PromptArenaError('Unknown promotion scope');
    const [current, draft] = this.metrics(experiment);
    if (current.wins === draft.wins)
      throw new PromptArenaError('A winning variant is required');
    const template = experiment.templates[draft.wins > current.wins ? 1 : 0];
    if (scopeType === 'tenant' && experiment.tenantId === null)
      throw new PromptArenaError('Tenant promotion requires a tenant');
    return this.options.settings.setPromptOverride({
      key: experiment.key,
      scopeType,
      scopeId:
        scopeType === 'app' ? '__app__' : (experiment.tenantId as string),
      template,
    });
  }

  private async require(
    caller: PromptArenaCaller,
    operation: PromptArenaOperation,
    key?: string,
    experimentId?: string,
  ) {
    if (isDatabaseTransactionActive(this.options.db))
      throw new PromptArenaError(
        'Arena cannot participate in an external transaction',
      );
    if (
      this.options.enabled !== true ||
      typeof caller?.actorId !== 'string' ||
      !caller.actorId.trim() ||
      !(
        caller.tenantId === null ||
        (typeof caller.tenantId === 'string' &&
          caller.tenantId.trim() === caller.tenantId &&
          !!caller.tenantId)
      ) ||
      (getTenantId() ?? null) !== caller.tenantId
    )
      throw new PromptArenaError('Arena access denied', 403);
    let allowed = false;
    try {
      allowed =
        (await this.options.authorize?.({
          ...caller,
          operation,
          key,
          experimentId,
        })) === true;
    } catch {
      /* fail closed */
    }
    if (!allowed) throw new PromptArenaError('Arena access denied', 403);
  }

  private async owned(
    caller: PromptArenaCaller,
    id: string,
    operation: PromptArenaOperation,
  ) {
    const scope = { ...caller };
    const experiment = this.experiments.get(id);
    await this.require(
      scope,
      operation,
      experiment?.tenantId === scope.tenantId ? experiment.key : undefined,
      id,
    );
    if (!experiment || experiment.tenantId !== scope.tenantId)
      throw new PromptArenaError('Experiment not found', 404);
    return experiment;
  }

  private view(experiment: Experiment): PromptArenaExperimentView {
    return {
      id: experiment.id,
      key: experiment.key,
      pairs: experiment.pairs.map((pair) => ({
        id: pair.id,
        input: copyInput(pair.input),
        status: pair.executions.some((item) => item.failed)
          ? 'failed'
          : 'complete',
        outputs: [...pair.executions]
          .sort((a, b) => a.side.localeCompare(b.side))
          .map(({ side, text, failed }) => ({ side, text, failed })),
        ...(pair.decision
          ? {
              decision: pair.decision,
              variants: pair.executions.map(
                ({ side, variant, runId, usage }) => ({
                  side,
                  variant,
                  runId,
                  usageIds: usage.map(({ id }) => id),
                }),
              ),
            }
          : {}),
      })),
    };
  }

  private metrics(experiment: Experiment): PromptArenaMetric[] {
    return (['current', 'draft'] as const).map((variant) => {
      const executions = experiment.pairs.flatMap((pair) =>
        pair.executions
          .filter((execution) => execution.variant === variant)
          .map((execution) => ({ pair, execution })),
      );
      const judgedPairs = executions.filter(
        ({ pair }) => !!pair.decision,
      ).length;
      const wins = executions.filter(
        ({ pair, execution }) => pair.decision === execution.side,
      ).length;
      const usage = executions.flatMap(({ execution }) => execution.usage);
      return {
        variant,
        wins,
        judgedPairs,
        winRate: judgedPairs ? wins / judgedPairs : null,
        tokens: usage.reduce(
          (sum, row) => sum + (row.usage?.totalTokens ?? 0),
          0,
        ),
        cost: usage.reduce((sum, row) => sum + (row.estimatedCost ?? 0), 0),
        uncostedCalls: usage.filter((row) => row.estimatedCost === undefined)
          .length,
        latencyMs: usage.reduce((sum, row) => sum + row.duration, 0),
      };
    });
  }
}
