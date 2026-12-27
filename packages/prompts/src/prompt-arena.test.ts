import { clearCache, setConfig } from '@happyvertical/smrt-config';
import {
  config,
  createTrackedAiClient,
  getTestDatabase,
  isDatabaseTransactionActive,
  listAiEvaluations,
  setInferenceResolver,
  withCallerOwnedDatabaseTransaction,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import {
  resetTenancy,
  setupTestTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPromptCache } from './cache.js';
import {
  type PromptArenaCaller,
  type PromptArenaExperimentView,
  type PromptArenaInput,
  type PromptArenaOperation,
  type PromptArenaOptions,
  PromptArenaService,
} from './prompt-arena.js';
import { definePrompt, PromptRegistry } from './prompt-registry.js';
import { resolvePrompt, withPromptOverrides } from './prompt-resolver.js';
import { PromptSettingsService } from './prompt-settings.js';
import {
  type PromptMessageOptions,
  promptMessageOptions,
  trackedPromptCall,
} from './utils.js';

const getAI = vi.hoisted(() => vi.fn());
vi.mock('../../core/src/host.js', async (importOriginal) => {
  const host = await importOriginal<typeof import('../../core/src/host.js')>();
  return {
    ...host,
    importAI: async () => ({ ...(await host.importAI()), getAI }),
  };
});

const sent: Array<PromptMessageOptions & { text: string }> = [];
const failing = { value: false };
const KEY = 'arena.summarize';
const caller: PromptArenaCaller = {
  actorId: 'developer',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
};
const ai = {
  options: {},
  embed: async () => [],
  async message(): Promise<string> {
    throw new Error('Chat fixture does not implement message');
  },
  async textCompletion(): Promise<string> {
    throw new Error('Chat fixture does not implement text completion');
  },
  chat: async (
    messages: Array<{ content: string }>,
    options: PromptMessageOptions = {},
  ) => {
    const text = messages[0].content;
    sent.push({ text, ...options });
    if (failing.value && text.startsWith('Draft'))
      throw new Error('provider unavailable');
    return {
      content: `Output: ${text}`,
      model: 'gpt-4o',
      usage: { promptTokens: 7, completionTokens: 5, totalTokens: 12 },
    };
  },
};
// The tracked client is typed as the SDK base client. These fixtures exercise
// an injected provider's optional chat method and its usage-bearing response.
async function chatContent(
  client: object,
  text: string,
  options: PromptMessageOptions,
): Promise<string> {
  if (!('chat' in client) || typeof client.chat !== 'function') {
    throw new Error('Expected a chat-capable comparison client');
  }
  const response: unknown = await client.chat(
    [{ role: 'user', content: text }],
    options,
  );
  if (
    !response ||
    typeof response !== 'object' ||
    !('content' in response) ||
    typeof response.content !== 'string'
  ) {
    throw new Error('Expected a text response from chat');
  }
  return response.content;
}

const databases: DatabaseInterface[] = [];
const context = <T>(who: PromptArenaCaller, fn: () => Promise<T>) =>
  who.tenantId === null ? fn() : withTenant({ tenantId: who.tenantId }, fn);
function rows(result: any): any[] {
  return Array.isArray(result) ? result : (result.rows ?? []);
}

beforeEach(() => {
  setupTestTenancy();
  PromptRegistry.clear();
  clearPromptCache();
  clearCache();
  config.reset();
  setConfig({ packages: { prompts: { allowScopedOverrides: true } } });
  definePrompt({
    key: KEY,
    template: 'Current {text}',
    ai: { profile: 'good', model: 'gpt-4o', temperature: 0.2, maxTokens: 50 },
    editable: { template: true },
  });
  getAI.mockReset();
  sent.length = 0;
  failing.value = false;
});
afterEach(async () => {
  setInferenceResolver(undefined);
  for (const db of databases.splice(0)) await db.close?.();
  PromptRegistry.clear();
  clearPromptCache();
  clearCache();
  config.reset();
  resetTenancy();
});

async function setup(
  engine: 'sqlite' | 'duckdb' | 'pglite' = 'sqlite',
  options: {
    enabled?: boolean;
    allow?: boolean;
    promote?: boolean;
    comparison?: {
      ai: PromptArenaOptions['ai'];
      label?: PromptArenaOptions['label'];
      message?: boolean;
    };
  } = {},
) {
  const db = await getTestDatabase({
    classes: ['PromptOverride'],
    type: engine,
  });
  databases.push(db);
  const authorize = vi.fn<(request: any) => boolean | Promise<boolean>>(
    (request: any) =>
      options.allow !== false && request.actorId === 'developer',
  );
  const settings = await PromptSettingsService.create(
    { db },
    { authorize: () => options.promote !== false },
  );
  const service = new PromptArenaService({
    db,
    ai: options.comparison ? options.comparison.ai : ai,
    label: options.comparison
      ? options.comparison.label
      : { provider: 'openai', model: 'gpt-4o' },
    settings,
    enabled: options.enabled !== false,
    authorize,
  });
  const inputs: PromptArenaInput[] = [];
  service.register({
    key: KEY,
    fixtures: [
      { id: 'sample', label: 'Sample article', input: { text: 'article' } },
    ],
    validate(input) {
      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        typeof input.text !== 'string'
      )
        throw new Error('text is required');
    },
    async run(input, { client, tenantId, db: executor }) {
      inputs.push(structuredClone(input));
      const data = input as { text: string };
      const prompt = await resolvePrompt(KEY, {
        db: executor,
        tenantId,
        variables: data,
      });
      data.text = 'mutated locally';
      if (options.comparison?.message) return client.message(prompt.text);
      return chatContent(client, prompt.text, {
        ...promptMessageOptions(prompt.ai),
        temperature: 0.99,
        model: 'not-allowed',
      });
    },
  });
  const execute = (who = caller) =>
    context(who, () =>
      service.execute(who, {
        key: KEY,
        draft: 'Draft {text}',
        inputs: [{ fixtureId: 'sample' }],
      }),
    );
  return { db, settings, service, authorize, execute, inputs };
}

function pairOf(view: PromptArenaExperimentView) {
  expect(view.pairs).toHaveLength(1);
  return view.pairs[0];
}
function draftSide(view: PromptArenaExperimentView) {
  return pairOf(view).outputs.find(({ text }) => text?.includes('Draft'))!.side;
}

it('runs both variants on the configured comparison client when routing throws', async () => {
  const resolve = vi.fn(async () => {
    throw new Error('inference route must not be consulted');
  });
  setInferenceResolver({ resolve });
  const { db, execute } = await setup();
  const view = await context(caller, execute);
  expect(pairOf(view).status).toBe('complete');
  expect(resolve).not.toHaveBeenCalled();
  expect(sent).toHaveLength(2);
  expect(
    rows(
      await db.query(
        'SELECT DISTINCT provider, model, total_tokens FROM _smrt_ai_usage',
      ),
    ),
  ).toEqual([{ provider: 'openai', model: 'gpt-4o', total_tokens: 12 }]);
});

it('keeps the configured comparison provider when a legacy fallback label disagrees', async () => {
  // The provider exposes defaultModel in addition to the base client options.
  const options = { type: 'openai', defaultModel: 'provider-default' };
  const { db, execute } = await setup('sqlite', {
    comparison: {
      ai: { ...ai, options },
      label: { provider: 'anthropic', model: 'stale-model' },
    },
  });
  expect(pairOf(await context(caller, execute)).status).toBe('complete');
  expect(sent).toHaveLength(2);
  expect(
    rows(
      await db.query(
        'SELECT provider, model, total_tokens FROM _smrt_ai_usage',
      ),
    ),
  ).toEqual([
    { provider: 'openai', model: 'gpt-4o', total_tokens: 12 },
    { provider: 'openai', model: 'gpt-4o', total_tokens: 12 },
  ]);
});

it('initializes legacy provider options once and settles string-returning SDK calls', async () => {
  const message = vi.fn(
    async (text: string, options: Record<string, unknown>) => {
      const sdk = getAI.mock.calls[0]?.[0];
      await sdk.onUsage({
        provider: 'openai',
        model: options.model,
        operation: 'message',
        usage: { promptTokens: 6, completionTokens: 4, totalTokens: 10 },
        tags: options.usageTags,
      });
      return `Output: ${text}`;
    },
  );
  getAI.mockResolvedValue({ message });
  const resolve = vi.fn(async () => {
    throw new Error('inference route must not be consulted');
  });
  setInferenceResolver({ resolve });
  const { db, execute } = await setup('sqlite', {
    comparison: { ai: { type: 'openai' }, message: true },
  });
  const view = await context(caller, execute);
  expect(pairOf(view).status).toBe('complete');
  expect(resolve).not.toHaveBeenCalled();
  expect(getAI).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: 'openai', onUsage: expect.any(Function) }),
  );
  expect(message.mock.calls).toEqual(
    ['Current article', 'Draft article'].map((text) => [
      text,
      expect.objectContaining({
        model: 'gpt-4o',
        temperature: 0.2,
        maxTokens: 50,
      }),
    ]),
  );
  expect(
    rows(await db.query('SELECT model, total_tokens FROM _smrt_ai_usage')),
  ).toEqual([
    { model: 'gpt-4o', total_tokens: 10 },
    { model: 'gpt-4o', total_tokens: 10 },
  ]);
});

it.each([
  'sqlite',
  'duckdb',
  'pglite',
] as const)('preserves code-default tier provenance with a restrictive allow-list (%s)', async (engine) => {
  setConfig({
    packages: {
      prompts: { allowScopedOverrides: true, allowedProfileNames: ['deep'] },
    },
  });
  const { service, execute, db } = await setup(engine);
  await context(caller, async () => {
    const before = await resolvePrompt(KEY, { db, tenantId: caller.tenantId });
    expect(before.ai.tier).toBe('good');
    expect(await service.list(caller)).toHaveLength(1);
    const view = await execute();
    expect(pairOf(view).status).toBe('complete');
    expect(
      sent.map(({ model, temperature, maxTokens }) => ({
        model,
        temperature,
        maxTokens,
      })),
    ).toEqual([
      { model: 'gpt-4o', temperature: 0.2, maxTokens: 50 },
      { model: 'gpt-4o', temperature: 0.2, maxTokens: 50 },
    ]);
    const after = await resolvePrompt(KEY, { db, tenantId: caller.tenantId });
    expect(after.template).toBe(before.template);
    expect(after.ai.tier).toBe('good');
    expect(
      rows(
        await db.query(
          'SELECT model, tier_requested, tier_resolved FROM _smrt_ai_usage',
        ),
      ),
    ).toEqual([
      { model: 'gpt-4o', tier_requested: null, tier_resolved: null },
      { model: 'gpt-4o', tier_requested: null, tier_resolved: null },
    ]);
  });
});

it.each([
  'config',
  'runtime',
] as const)('still denies an explicitly selected profile excluded by the allow-list (%s)', async (layer) => {
  setConfig({
    packages: {
      prompts: {
        allowScopedOverrides: true,
        allowedProfileNames: ['deep'],
        ...(layer === 'config'
          ? { prompts: { [KEY]: { profile: 'good' } } }
          : {}),
      },
    },
  });
  const { execute } = await setup();
  await context(caller, async () => {
    const run = () =>
      layer === 'runtime'
        ? withPromptOverrides({ [KEY]: { profile: 'good' } }, () => execute())
        : execute();
    await expect(run()).rejects.toThrow('not in the allowed profile list');
    expect(sent).toHaveLength(0);
  });
});

it('keeps captured client settings and tier attribution when inherited profiles change between variants', async () => {
  const { execute, db } = await setup();
  const original = ai.chat;
  const spy = vi
    .spyOn(ai, 'chat')
    .mockImplementationOnce(async (messages, options) => {
      setConfig({
        packages: {
          prompts: {
            allowScopedOverrides: true,
            allowedProfileNames: ['deep'],
            profiles: {
              deep: {
                provider: 'openai',
                model: 'changed-profile-model',
                params: { topP: 0.99, temperature: 0.9 },
              },
            },
            prompts: {
              [KEY]: { profile: 'deep', model: 'changed-profile-model' },
            },
          },
        },
      });
      config({
        inference: {
          tiers: {
            good: { provider: 'anthropic', model: 'changed-tier-model' },
          },
        },
      });
      clearPromptCache();
      return original(messages, options);
    });
  try {
    const view = await execute();
    expect(pairOf(view).status).toBe('complete');
    expect(
      sent.map(({ model, temperature, maxTokens }) => ({
        model,
        temperature,
        maxTokens,
      })),
    ).toEqual([
      { model: 'gpt-4o', temperature: 0.2, maxTokens: 50 },
      { model: 'gpt-4o', temperature: 0.2, maxTokens: 50 },
    ]);
    expect(
      sent.every((call) => call.topP === undefined && call.tier === undefined),
    ).toBe(true);
    expect(
      rows(
        await db.query(
          'SELECT model, tier_requested, tier_resolved FROM _smrt_ai_usage',
        ),
      ),
    ).toEqual([
      { model: 'gpt-4o', tier_requested: null, tier_resolved: null },
      { model: 'gpt-4o', tier_requested: null, tier_resolved: null },
    ]);
    const ordinary = await context(caller, () =>
      resolvePrompt(KEY, { db, tenantId: caller.tenantId }),
    );
    expect(ordinary.ai.profile).toBe('deep');
    expect(ordinary.ai.model).toBe('changed-profile-model');
    expect(ordinary.template).toBe('Current {text}');
  } finally {
    spy.mockRestore();
  }
});

// Real SQLite/DuckDB/PostgreSQL semantics (PGlite), no network services.
describe.each([
  'sqlite',
  'duckdb',
  'pglite',
] as const)('arena host E2E (%s)', (engine) => {
  it('registers, runs fixtures, judges blind, reports exact usage and promotes the winning template', async () => {
    const { service, execute, db, inputs } = await setup(engine);
    await context(caller, async () => {
      expect(await service.list(caller)).toEqual([
        {
          key: KEY,
          template: 'Current {text}',
          fixtures: [{ id: 'sample', label: 'Sample article' }],
        },
      ]);
      const view = await execute();
      const pair = pairOf(view);
      expect(pair.status).toBe('complete');
      expect(pair.input).toEqual({ text: 'article' });
      expect(pair.variants).toBeUndefined();
      expect(JSON.stringify(view)).not.toMatch(
        /runId|usageIds|templateHash|variant|Current \{\{/,
      );
      expect(inputs).toEqual([{ text: 'article' }, { text: 'article' }]);
      expect(
        sent.map(({ model, temperature, maxTokens }) => ({
          model,
          temperature,
          maxTokens,
        })),
      ).toEqual([
        { model: 'gpt-4o', temperature: 0.2, maxTokens: 50 },
        { model: 'gpt-4o', temperature: 0.2, maxTokens: 50 },
      ]);
      expect(
        (await resolvePrompt(KEY, { db, tenantId: caller.tenantId })).template,
      ).toBe('Current {text}');
      expect(await service.results(caller, view.id)).toEqual([]);
      const judged = await service.judge(
        caller,
        view.id,
        pair.id,
        draftSide(view),
      );
      const revealed = pairOf(judged).variants!;
      expect(revealed).toHaveLength(2);
      expect(new Set(revealed.map(({ runId }) => runId)).size).toBe(2);
      expect(revealed.every(({ usageIds }) => usageIds.length === 1)).toBe(
        true,
      );
      const evaluations = await listAiEvaluations(db, {
        tenantId: caller.tenantId,
      });
      expect(evaluations).toHaveLength(2);
      expect(
        evaluations.every(({ runId }) =>
          revealed.some((item) => item.runId === runId),
        ),
      ).toBe(true);
      const metrics = await service.results(caller, view.id);
      expect(metrics).toMatchObject([
        { variant: 'current', wins: 0, judgedPairs: 1, winRate: 0, tokens: 12 },
        { variant: 'draft', wins: 1, judgedPairs: 1, winRate: 1, tokens: 12 },
      ]);
      expect(
        metrics.every(
          ({ cost, uncostedCalls, latencyMs }) =>
            cost > 0 && uncostedCalls === 0 && latencyMs >= 0,
        ),
      ).toBe(true);
      await service.promote(caller, view.id, 'tenant');
      expect(
        (await resolvePrompt(KEY, { db, tenantId: caller.tenantId })).template,
      ).toBe('Draft {text}');
      expect(
        (
          await resolvePrompt(KEY, {
            db,
            tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          })
        ).template,
      ).toBe('Current {text}');
      await service.promote(caller, view.id, 'app');
      expect(
        (
          await resolvePrompt(KEY, {
            db,
            tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          })
        ).template,
      ).toBe('Draft {text}');
    });
  });

  it('commits both outcome writes on one executor, rolls back partial writes, and permits a retry', async () => {
    const { db, execute, service } = await setup(engine);
    const view = await execute();
    const pair = pairOf(view);
    const side = draftSide(view);
    // Inject a real failure on the second evaluation insert on the transaction
    // handle. The first insert must roll back with it, on every supported dialect.
    if (!db.transaction)
      throw new Error('Test adapter must support transactions');
    const transaction = db.transaction.bind(db);
    const executors = new Set<DatabaseInterface>();
    let writes = 0;
    const spy = vi.spyOn(db, 'transaction').mockImplementation((callback) =>
      transaction(async (tx) => {
        const query = tx.query.bind(tx);
        const querySpy = vi
          .spyOn(tx, 'query')
          .mockImplementation(async (sql: string, ...params: any[]) => {
            if (/INSERT INTO _smrt_ai_evaluations/i.test(sql)) {
              executors.add(tx);
              if (++writes % 2 === 0)
                throw new TypeError('injected second evaluation failure');
            }
            return query(sql, ...params);
          });
        try {
          return await callback(tx);
        } finally {
          querySpy.mockRestore();
        }
      }),
    );
    await context(caller, () =>
      expect(service.judge(caller, view.id, pair.id, side)).rejects.toThrow(
        'injected',
      ),
    );
    spy.mockRestore();
    expect(executors.size).toBe(1);
    expect(
      await listAiEvaluations(db, { tenantId: caller.tenantId }),
    ).toHaveLength(0);
    expect(
      pairOf(await context(caller, () => service.read(caller, view.id)))
        .decision,
    ).toBeUndefined();
    await context(caller, () => service.judge(caller, view.id, pair.id, side));
    expect(
      await listAiEvaluations(db, { tenantId: caller.tenantId }),
    ).toHaveLength(2);
  });

  it('rejects external transaction participation without altering arena state', async () => {
    const { db, service, execute, settings } = await setup(engine);
    const view = await execute();
    await withEmbeddedWriteTransaction(db, true, async (tx) => {
      expect(isDatabaseTransactionActive(tx)).toBe(true);
      expect(() => new PromptArenaService({ db: tx, ai, settings })).toThrow(
        'root database',
      );
      // On embedded adapters the root may share the same transaction. The
      // registered bound handle is always refused for service construction.
    });
    await withCallerOwnedDatabaseTransaction(db, async () => {
      expect(isDatabaseTransactionActive(db)).toBe(true);
      await context(caller, () =>
        expect(
          service.judge(caller, view.id, pairOf(view).id, 'A'),
        ).rejects.toThrow('external transaction'),
      );
    });
    expect(isDatabaseTransactionActive(db)).toBe(false);
    expect(
      await listAiEvaluations(db, { tenantId: caller.tenantId }),
    ).toHaveLength(0);
  });

  it('refuses a raw SDK transaction handle as an arena database', async () => {
    const { db, settings } = await setup(engine);
    if (!db.transaction)
      throw new Error('Test adapter must support transactions');
    await db.transaction(async (tx) => {
      expect(() => new PromptArenaService({ db: tx, ai, settings })).toThrow(
        'root database',
      );
    });
  });
});

it('isolates concurrent scoped executions from ordinary traffic and another experiment sharing hashes', async () => {
  const { execute, service, db } = await setup();
  const ordinary = async () => {
    const resolved = await resolvePrompt(KEY, {
      db,
      tenantId: caller.tenantId,
      variables: { text: 'ordinary' },
    });
    const tracked = createTrackedAiClient({
      db,
      tenantId: caller.tenantId,
      ai,
    });
    const run = await tracked.openRun({ type: 'turn', promptKey: KEY });
    const client = await tracked.client(
      { ...trackedPromptCall(resolved), tier: undefined },
      { runContext: run.context },
    );
    return chatContent(
      client,
      resolved.text,
      promptMessageOptions(resolved.ai, { routeTier: false }),
    );
  };
  const [first, second, normal] = await Promise.all([
    execute(),
    execute(),
    context(caller, ordinary),
  ]);
  expect(normal).toBe('Output: Current ordinary');
  expect(first.id).not.toBe(second.id);
  for (const view of [first, second]) {
    expect(
      pairOf(view)
        .outputs.map(({ text }) => text)
        .sort(),
    ).toEqual(['Output: Current article', 'Output: Draft article']);
    await context(caller, () =>
      service.judge(caller, view.id, pairOf(view).id, draftSide(view)),
    );
    expect(
      await context(caller, () => service.results(caller, view.id)),
    ).toMatchObject([{ tokens: 12 }, { tokens: 12 }]);
  }
  const firstIds = pairOf(
    await context(caller, () => service.read(caller, first.id)),
  ).variants!.flatMap(({ usageIds }) => usageIds);
  const secondIds = pairOf(
    await context(caller, () => service.read(caller, second.id)),
  ).variants!.flatMap(({ usageIds }) => usageIds);
  expect(firstIds.some((id) => secondIds.includes(id))).toBe(false);
  expect(rows(await db.query('SELECT id FROM _smrt_ai_usage'))).toHaveLength(5);
});

it.each([
  'sqlite',
  'duckdb',
  'pglite',
] as const)('makes duplicate and concurrent votes idempotent and refuses changed decisions (%s)', async (engine) => {
  const { execute, service, db } = await setup(engine);
  const view = await execute();
  const pair = pairOf(view);
  await context(caller, async () => {
    await Promise.all(
      Array.from({ length: 5 }, () =>
        service.judge(caller, view.id, pair.id, 'tie'),
      ),
    );
    await service.judge(caller, view.id, pair.id, 'tie');
    expect(
      await listAiEvaluations(db, { tenantId: caller.tenantId }),
    ).toHaveLength(2);
    await expect(
      service.judge(caller, view.id, pair.id, 'A'),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.judge(caller, view.id, pair.id, 'invalid' as never),
    ).rejects.toThrow('Unknown decision');
    await expect(service.promote(caller, view.id, 'tenant')).rejects.toThrow(
      'winning variant',
    );
  });
});

it('makes provider failures visible and refuses voting on an incomplete pair', async () => {
  const { execute, service, db } = await setup();
  failing.value = true;
  const view = await execute();
  expect(pairOf(view)).toMatchObject({ status: 'failed' });
  expect(pairOf(view).outputs.some(({ failed }) => failed)).toBe(true);
  await context(caller, () =>
    expect(
      service.judge(caller, view.id, pairOf(view).id, 'A'),
    ).rejects.toThrow('completed pair'),
  );
  expect(
    await listAiEvaluations(db, { tenantId: caller.tenantId }),
  ).toHaveLength(0);
});

it('rejects locked templates, malformed runner input, unknown fixtures and missing inputs', async () => {
  const { service } = await setup();
  const requests = [
    { key: 'unknown', draft: 'Draft', inputs: [{ input: { text: 'x' } }] },
    { key: KEY, draft: '', inputs: [{ input: { text: 'x' } }] },
    { key: KEY, draft: 'Draft', inputs: [] },
    { key: KEY, draft: 'Draft', inputs: [{ fixtureId: 'unknown' }] },
    { key: KEY, draft: 'Draft', inputs: [{ input: {} }] },
    { key: KEY, draft: 'Draft', inputs: [{ input: { text: Infinity } }] },
    {
      key: KEY,
      draft: 'Draft',
      inputs: [{ input: { text: 'x' }, fixtureId: 'sample' }],
    },
  ];
  for (const request of requests)
    await context(caller, () =>
      expect(service.execute(caller, request as never)).rejects.toThrow(),
    );
  PromptRegistry.clear();
  definePrompt({ key: KEY, template: 'locked', editable: { template: false } });
  await context(caller, () =>
    expect(
      service.execute(caller, {
        key: KEY,
        draft: 'Draft',
        inputs: [{ fixtureId: 'sample' }],
      }),
    ).rejects.toThrow('does not allow template'),
  );
});

it('delegates promotion authorization and rechecks editable flags at write time', async () => {
  const { service, execute, db } = await setup('sqlite', { promote: false });
  const view = await execute();
  await context(caller, async () => {
    await service.judge(caller, view.id, pairOf(view).id, draftSide(view));
    for (const scope of ['app', 'tenant'] as const)
      await expect(
        service.promote(caller, view.id, scope),
      ).rejects.toMatchObject({ status: 403 });
    expect(
      (await resolvePrompt(KEY, { db, tenantId: caller.tenantId })).template,
    ).toBe('Current {text}');
    PromptRegistry.clear();
    definePrompt({
      key: KEY,
      template: 'locked',
      editable: { template: false },
    });
    await expect(service.promote(caller, view.id, 'tenant')).rejects.toThrow(
      'does not allow template',
    );
    await expect(
      service.promote(caller, view.id, 'unknown' as never),
    ).rejects.toThrow('Unknown promotion scope');
  });
});

it('fails closed while disabled or the authorizer is missing, false or throwing', async () => {
  const { db, settings } = await setup();
  for (const options of [
    {},
    { enabled: true },
    { enabled: true, authorize: () => false },
    {
      enabled: true,
      authorize: () => {
        throw new Error('no');
      },
    },
  ]) {
    const service = new PromptArenaService({ db, settings, ai, ...options });
    await context(caller, () =>
      expect(service.list(caller)).rejects.toMatchObject({ status: 403 }),
    );
  }
});

it('enforces actor × resource tenant × active context on every endpoint', async () => {
  const { service, execute, authorize } = await setup();
  const tenants = [
    null,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  ];
  const resources = new Map<string | null, PromptArenaExperimentView>();
  for (const tenantId of tenants)
    resources.set(tenantId, await execute({ ...caller, tenantId }));
  for (const actorId of ['developer', 'ordinary']) {
    for (const resourceTenant of tenants) {
      const view = resources.get(resourceTenant)!;
      for (const requestedTenant of tenants) {
        for (const activeTenant of tenants) {
          const who = { actorId, tenantId: requestedTenant };
          const active = { actorId, tenantId: activeTenant };
          const methods: Array<[PromptArenaOperation, () => Promise<unknown>]> =
            [
              ['list', () => service.list(who)],
              [
                'execute',
                () =>
                  service.execute(who, {
                    key: KEY,
                    draft: 'Draft {text}',
                    inputs: [{ input: { text: 'ad hoc' } }],
                  }),
              ],
              ['read', () => service.read(who, view.id)],
              [
                'judge',
                () => service.judge(who, view.id, pairOf(view).id, 'tie'),
              ],
              ['results', () => service.results(who, view.id)],
              ['promote', () => service.promote(who, view.id, 'app')],
            ];
          for (const [operation, invoke] of methods) {
            const allowed =
              actorId === 'developer' &&
              requestedTenant === activeTenant &&
              (operation === 'list' ||
                operation === 'execute' ||
                resourceTenant === requestedTenant);
            const promise = context(active, invoke);
            if (!allowed)
              await expect(promise).rejects.toMatchObject({
                status:
                  actorId !== 'developer' || requestedTenant !== activeTenant
                    ? 403
                    : 404,
              });
            else if (operation === 'promote')
              await expect(promise).rejects.toThrow('winning variant');
            else await expect(promise).resolves.toBeDefined();
          }
        }
      }
    }
  }
  expect(
    new Set(authorize.mock.calls.map(([request]) => request.operation)),
  ).toEqual(
    new Set(['list', 'execute', 'read', 'judge', 'results', 'promote']),
  );
});

it('enforces scoped opt-in, registered keys, missing usage and async input validation', async () => {
  const { service, execute } = await setup();
  expect(() =>
    service.register({ key: 'missing', validate() {}, run: async () => '' }),
  ).toThrow('registered exactly once');
  expect(() =>
    service.register({ key: KEY, validate() {}, run: async () => '' }),
  ).toThrow('registered exactly once');
  clearCache();
  setConfig({ packages: { prompts: { allowScopedOverrides: false } } });
  await expect(execute()).rejects.toThrow();
  expect(sent).toHaveLength(0);
  clearCache();
  setConfig({ packages: { prompts: { allowScopedOverrides: true } } });
  definePrompt({
    key: 'arena.untracked',
    template: 'Current',
    editable: { template: true },
  });
  service.register({
    key: 'arena.untracked',
    validate: async (input) => {
      await Promise.resolve();
      if (input === null) throw new Error('invalid async input');
    },
    run: async () => 'Untracked text',
  });
  await context(caller, async () => {
    await expect(
      service.execute(caller, {
        key: 'arena.untracked',
        draft: 'Draft',
        inputs: [{ input: null }],
      }),
    ).rejects.toThrow('invalid async input');
    const view = await service.execute(caller, {
      key: 'arena.untracked',
      draft: 'Draft',
      inputs: [{ input: 'valid' }],
    });
    expect(pairOf(view).status).toBe('failed');
    await expect(
      service.judge(caller, view.id, pairOf(view).id, 'A'),
    ).rejects.toThrow('completed pair');
  });
});

it('keeps outer tenant resolution and nested arena scopes isolated', async () => {
  const { service, db } = await setup();
  await withTenant({ tenantId: caller.tenantId! }, async () => {
    const nested = {
      ...caller,
      tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    };
    await withTenant({ tenantId: nested.tenantId }, async () => {
      await expect(service.list(caller)).rejects.toMatchObject({ status: 403 });
      await expect(service.list(nested)).resolves.toHaveLength(1);
    });
    await expect(service.list(caller)).resolves.toHaveLength(1);
    expect((await resolvePrompt(KEY, { db })).template).toBe('Current {text}');
  });
});

it('keeps per-variant metrics hidden until every completed pair is judged', async () => {
  const { service } = await setup();
  await context(caller, async () => {
    const view = await service.execute(caller, {
      key: KEY,
      draft: 'Draft {text}',
      inputs: [{ fixtureId: 'sample' }, { input: { text: 'another article' } }],
    });
    expect(await service.results(caller, view.id)).toEqual([]);
    await service.judge(caller, view.id, view.pairs[0].id, 'A');
    expect(await service.results(caller, view.id)).toEqual([]);
    await service.judge(caller, view.id, view.pairs[1].id, 'B');
    expect(await service.results(caller, view.id)).toMatchObject([
      { judgedPairs: 2, tokens: 24 },
      { judgedPairs: 2, tokens: 24 },
    ]);
  });
});

it.each([
  0, 1,
])('orders the blind payload by opaque side, independent of variant order (%s)', async (bit) => {
  const { execute, service } = await setup();
  const random = vi
    .spyOn(crypto, 'getRandomValues')
    .mockImplementationOnce((array) => {
      (array as unknown as Uint8Array)[0] = bit;
      return array;
    });
  try {
    const view = await execute();
    expect(pairOf(view).outputs.map(({ side }) => side)).toEqual(['A', 'B']);
    expect(pairOf(view).variants).toBeUndefined();
    const judged = await context(caller, () =>
      service.judge(caller, view.id, pairOf(view).id, 'A'),
    );
    expect(
      pairOf(judged).variants?.find(({ side }) => side === 'A')?.variant,
    ).toBe(bit ? 'draft' : 'current');
  } finally {
    random.mockRestore();
  }
});

it('snapshots request parameters before awaiting host authorization', async () => {
  const { service, authorize } = await setup();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  authorize.mockImplementationOnce(async () => {
    await gate;
    return true;
  });
  const request = {
    key: KEY,
    draft: 'Draft {text}',
    inputs: [{ fixtureId: 'sample' }],
  };
  const pending = context(caller, () => service.execute(caller, request));
  request.key = 'unknown';
  request.draft = 'tampered';
  request.inputs[0].fixtureId = 'unknown';
  release();
  const view = await pending;
  expect(view.key).toBe(KEY);
  expect(
    pairOf(view)
      .outputs.map(({ text }) => text)
      .sort(),
  ).toEqual(['Output: Current article', 'Output: Draft article']);
});
