/** The selected connection keeps its authority while the call follows the run pipeline (#6230). */
import { type AIClient, type AIInterface, getAI } from '@happyvertical/ai';
import { clearRuntimeConfig } from '@happyvertical/smrt-config';
import { type DatabaseInterface, getDatabase } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachAiUsageRecorder,
  createAiUsageRecorder,
} from '../adapters/ai-usage-recorder.js';
import { withAiTranscripts } from '../ai-transcripts.js';
import { config } from '../config.js';
import { setInferenceResolver } from '../inference.js';
import { requireInferenceGate, setInferenceGate } from '../inference-gate.js';
import { getAiRun } from '../system/browser.js';
import { createTrackedAiClient } from '../tracked-ai-client.js';
import { rowsOf } from './fixtures/ai-run-test-db.js';

const prompt = {
  promptKey: 'binding.probe',
  templateHash: 'v1',
  tier: 'best',
} as const;
const usage = { promptTokens: 3, completionTokens: 2, totalTokens: 5 };
const messages = [{ role: 'user', content: 'hello' }] as const;
const chat = (client: AIClient) =>
  (client as unknown as AIInterface).chat([...messages]);

describe('explicit tracked AI binding', () => {
  let db: DatabaseInterface;
  const frozen = {
    type: 'openai',
    model: 'chosen',
    apiKey: 'fixture-bound-key',
  };

  beforeEach(async () => {
    config.reset();
    clearRuntimeConfig();
    setInferenceResolver(undefined);
    db = await getDatabase({ type: 'sqlite', url: ':memory:' });
  });

  afterEach(async () => {
    config.reset();
    clearRuntimeConfig();
    setInferenceResolver(undefined);
    setInferenceGate(undefined);
    requireInferenceGate(false);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await (db as { close?: () => Promise<void> }).close?.();
  });

  function interceptOpenAI() {
    const fetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const body = (await request.json()) as { model: string };
        expect(new URL(request.url).origin).toBe('https://api.openai.com');
        expect(
          request.headers.get('authorization') === 'Bearer fixture-bound-key',
        ).toBe(true);
        expect(body.model).toBe('gpt-4o');
        return Response.json({
          id: 'cmpl-1',
          object: 'chat.completion',
          created: 0,
          model: 'reported-2026',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'ok' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
        });
      },
    );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  it.each([
    'throws',
    'rebinds',
  ] as const)('keeps an injected client when the generic resolver %s, with one reserved and settled call', async (behavior) => {
    const resolve = vi.fn(async () => {
      if (behavior === 'throws') throw new Error('unavailable resolver');
      return {
        tierResolved: 'best',
        via: 'resolver',
        target: { provider: 'anthropic', model: 'other' },
      } as const;
    });
    const mode = vi.fn(async () => ({
      mode: 'off' as const,
      unavailable: 'off' as const,
    }));
    setInferenceResolver({ resolve, mode });
    config({
      ai:
        behavior === 'throws'
          ? { provider: 'openai', apiKey: 'fixture-default-key' }
          : { provider: 'invalid-global-default' },
    });
    const unexpectedTransport = vi.fn();
    vi.stubGlobal('fetch', unexpectedTransport);
    let runId = '';
    const original = {
      chat: vi.fn(async function (this: { chat: unknown }, _messages, options) {
        expect(this).toBe(original);
        expect(await getAiRun(db, runId)).toMatchObject({
          calls: 0,
          reservedCalls: 1,
        });
        expect(options).not.toHaveProperty('runContext');
        expect(options.usageTags).toMatchObject({
          runId,
          promptKey: prompt.promptKey,
          templateHash: 'v1',
          source: 'byo',
        });
        return { content: 'ok', model: 'actual-model', usage };
      }),
    };
    const label = { provider: 'chatgpt', model: 'requested-model' };
    const binding = {
      ai: original as unknown as AIClient,
      label,
      source: 'byo' as const,
    };
    const tracked = createTrackedAiClient({
      db,
      tenantId: 'tenant-a',
      binding,
    });
    label.provider = 'wrong-provider';
    const { run, context } = await tracked.openRun({ type: 'turn' });
    runId = run.id;
    const client = await tracked.client(prompt, { runContext: context });
    expect(await chat(client)).toMatchObject({ model: 'actual-model' });
    expect(resolve).not.toHaveBeenCalled();
    expect(mode).not.toHaveBeenCalled();
    expect(unexpectedTransport).not.toHaveBeenCalled();
    expect(original.chat).toHaveBeenCalledTimes(1);
    expect(await getAiRun(db, runId)).toMatchObject({
      calls: 1,
      reservedCalls: 0,
      tokens: 5,
      tenantId: 'tenant-a',
    });
    expect(
      rowsOf(
        await db.query(
          'SELECT tenant_id, provider, model, prompt_key, total_tokens FROM _smrt_ai_usage',
        ),
      ),
    ).toEqual([
      {
        tenant_id: 'tenant-a',
        provider: 'chatgpt',
        model: 'actual-model',
        prompt_key: prompt.promptKey,
        total_tokens: 5,
      },
    ]);
  });

  it.each([
    false,
    true,
  ])('settles the prebuilt SDK connection once with an SDK usage recorder present: %s', async (recordUsage) => {
    const fetch = interceptOpenAI();
    const notified = vi.fn(async () => {});
    config({ usage: { handlers: [{ handle: notified }] } });
    const options = {
      type: 'openai' as const,
      apiKey: frozen.apiKey,
      baseUrl: 'https://api.openai.com/v1',
      defaultModel: 'gpt-4o',
    };
    const ai = await getAI(
      recordUsage
        ? attachAiUsageRecorder(
            options,
            createAiUsageRecorder({ db, tenantId: null }),
          )
        : options,
    );
    const tracked = createTrackedAiClient({
      db,
      binding: { ai: ai as unknown as AIClient, source: 'app' },
    });
    const { context } = await tracked.openRun({ type: 'turn' });
    await chat(await tracked.client(prompt, { runContext: context }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(notified).toHaveBeenCalledTimes(1);
    expect(
      rowsOf(
        await db.query(
          'SELECT provider, model, total_tokens FROM _smrt_ai_usage',
        ),
      ),
    ).toEqual([
      { provider: 'openai', model: 'reported-2026', total_tokens: 5 },
    ]);
  });

  it('keeps bound transcripts and reservations in the owner scope and scrubs client credentials', async () => {
    config({ inference: { transcripts: { enabled: true, sample: 1 } } });
    const raw = {
      options: frozen,
      async message() {
        return `hello ${frozen.apiKey}`;
      },
    };
    const ai = withAiTranscripts(raw, { db, tenantId: () => 'other-tenant' });
    const tracked = createTrackedAiClient({
      db,
      tenantId: 'tenant-a',
      binding: { ai: ai as unknown as AIClient },
    });
    const { run, context } = await tracked.openRun({ type: 'turn' });
    const client = await tracked.client(prompt, { runContext: context });
    await client.message(`please echo ${frozen.apiKey}`);
    expect(await getAiRun(db, run.id)).toMatchObject({ calls: 1 });
    const rows = rowsOf(await db.query('SELECT * FROM _smrt_ai_transcripts'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tenant_id: 'tenant-a' });
    expect(JSON.stringify(rows)).not.toContain(frozen.apiKey);
  });

  it.each([
    { binding: null },
    { binding: {} },
    { binding: { ai: { apiKey: 'fixture-key' } } },
    { binding: { ai: frozen } },
    {
      binding: {
        ai: { chat() {}, options: { ...frozen, provider: 'anthropic' } },
      },
    },
    {
      binding: {
        ai: { chat() {}, options: { ...frozen, defaultModel: 'other' } },
      },
    },
    {
      binding: {
        ai: { chat() {}, options: frozen },
        label: { provider: 'wrong-provider' },
      },
    },
    {
      binding: {
        ai: { chat() {}, options: frozen },
        label: { provider: 'openai', model: 'wrong-model' },
      },
    },
    { binding: { ai: { chat() {} }, source: 'unknown' } },
    { binding: { ai: { chat() {} } }, ai: frozen },
    { binding: { ai: { chat() {} } }, label: { provider: 'openai' } },
    { binding: { ai: { chat() {} } }, inference: {} },
  ])('refuses malformed or contradictory binding input %# before use', (input) => {
    expect(() => createTrackedAiClient({ db, ...input } as never)).toThrow(
      TypeError,
    );
  });

  it('does not retry a failed bound send with a configured default or another resolver provider', async () => {
    const resolve = vi.fn();
    const fetch = vi.fn();
    setInferenceResolver({ resolve });
    vi.stubGlobal('fetch', fetch);
    config({ ai: { provider: 'openai', apiKey: 'fixture-default-key' } });
    const refused = new Error('selected provider rejected the request');
    const provider = {
      chat: vi.fn(async () => {
        throw refused;
      }),
    };
    const tracked = createTrackedAiClient({
      db,
      binding: { ai: provider as unknown as AIClient },
    });
    const { run, context } = await tracked.openRun({ type: 'turn' });
    await expect(
      chat(await tracked.client(prompt, { runContext: context })),
    ).rejects.toBe(refused);
    expect(provider.chat).toHaveBeenCalledTimes(1);
    expect(resolve).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(await getAiRun(db, run.id)).toMatchObject({
      calls: 0,
      reservedCalls: 0,
    });
    expect(rowsOf(await db.query('SELECT id FROM _smrt_ai_usage'))).toEqual([]);
  });

  it('keeps tenant, database, fence, and parent budget admission on the selected client', async () => {
    const provider = { chat: vi.fn(async () => ({ content: 'ok', usage })) };
    const binding = { ai: provider as unknown as AIClient };
    const tracked = createTrackedAiClient({
      db,
      binding,
      tenantId: 'tenant-a',
    });
    const other = createTrackedAiClient({ db, binding, tenantId: 'tenant-b' });
    const foreignDb = await getDatabase({ type: 'sqlite', url: ':memory:' });
    try {
      const foreign = createTrackedAiClient({
        db: foreignDb,
        binding,
        tenantId: 'tenant-a',
      });
      const tenantRun = await other.openRun({ type: 'turn' });
      const dbRun = await foreign.openRun({ type: 'turn' });
      for (const context of [tenantRun.context, dbRun.context]) {
        await expect(
          tracked.client(prompt, { runContext: context }),
        ).rejects.toThrow('another tenant or database');
      }

      const parent = await tracked.openRun({
        type: 'workflow',
        durable: true,
        budget: { maxCalls: 1 },
      });
      const child = await tracked.openRun({
        type: 'turn',
        parentRunId: parent.run.id,
      });
      const lost = vi.fn(async () => false);
      const stale = await tracked.client(prompt, {
        runContext: { ...child.context, fence: lost },
      });
      await expect(chat(stale)).rejects.toMatchObject({
        code: 'AI_RUN_CLAIM_LOST',
      });
      expect(lost).toHaveBeenCalledWith(expect.anything(), parent.run.id);
      expect(provider.chat).not.toHaveBeenCalled();
      const live = await tracked.client(prompt, {
        runContext: { ...child.context, fence: async () => true },
      });
      await chat(live);
      await expect(chat(live)).rejects.toMatchObject({
        code: 'AI_RUN_STOPPED',
      });
      expect(provider.chat).toHaveBeenCalledTimes(1);
      expect(await getAiRun(db, parent.run.id)).toMatchObject({
        inclusiveCalls: 1,
      });
    } finally {
      await (foreignDb as { close?: () => Promise<void> }).close?.();
    }
  });

  it('checks a bound hosted client at each send and writes one scoped block for each denial', async () => {
    const provider = {
      chat: vi.fn(async () => ({
        content: 'ok',
        model: 'hosted-model',
        usage,
      })),
      async *stream() {
        yield 'network';
      },
      textCompletion: vi.fn(),
    };
    const stream = vi.spyOn(provider, 'stream');
    let entitled = true;
    const check = vi.fn(async () =>
      entitled
        ? { action: 'allow' as const }
        : {
            action: 'block' as const,
            details: { policy: 'disabled', disabledBy: 'tenant' as const },
          },
    );
    setInferenceGate({ check });
    const tracked = createTrackedAiClient({
      db,
      tenantId: 'tenant-a',
      className: 'BoundSite',
      binding: {
        ai: provider as unknown as AIClient,
        label: { provider: 'bifrost', model: 'hosted-model' },
        source: 'hosted',
      },
    });
    const { run, context } = await tracked.openRun({ type: 'turn' });
    const client = await tracked.client(prompt, { runContext: context });
    expect(check).not.toHaveBeenCalled();
    await chat(client);
    const streaming = (client as unknown as AIInterface).stream([...messages]);
    expect(check).toHaveBeenCalledTimes(1);
    entitled = false;
    await expect(chat(client)).rejects.toMatchObject({
      code: 'AI_UNAVAILABLE',
    });
    await expect(
      streaming[Symbol.asyncIterator]().next(),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    await expect(client.textCompletion('hello')).rejects.toMatchObject({
      code: 'AI_UNAVAILABLE',
    });
    const noRun = await tracked.client(prompt);
    await expect(chat(noRun)).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(provider.chat).toHaveBeenCalledTimes(1);
    expect(provider.textCompletion).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledTimes(5);
    expect(check).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        className: 'BoundSite',
        promptKey: prompt.promptKey,
        target: {
          provider: 'bifrost',
          model: 'hosted-model',
          source: 'hosted',
        },
      }),
    );
    expect(await getAiRun(db, run.id)).toMatchObject({
      calls: 1,
      reservedCalls: 0,
    });
    expect(
      rowsOf(
        await db.query(
          "SELECT tenant_id, provider, model, total_tokens FROM _smrt_ai_usage WHERE operation = 'blocked'",
        ),
      ),
    ).toEqual(
      Array.from({ length: 4 }, () => ({
        tenant_id: 'tenant-a',
        provider: 'bifrost',
        model: 'hosted-model',
        total_tokens: 0,
      })),
    );
  });

  it('still consults automatic tier and mode resolvers for legacy configuration', async () => {
    const resolve = vi.fn(async () => {
      throw new Error('resolver unavailable');
    });
    const mode = vi.fn(async () => ({
      mode: 'off' as const,
      unavailable: 'off' as const,
    }));
    setInferenceResolver({ resolve, mode });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const tracked = createTrackedAiClient({ db, ai: frozen });
    await expect(tracked.client(prompt)).rejects.toThrow(
      'resolver unavailable',
    );
    expect(resolve).toHaveBeenCalledTimes(1);
    await expect(
      tracked.client({ promptKey: prompt.promptKey }),
    ).rejects.toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(mode).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});
