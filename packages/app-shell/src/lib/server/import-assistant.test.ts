import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import type { AIClientOptions } from '@happyvertical/ai';
import { AssistantTurnUserError } from '@happyvertical/smrt-chat';
import {
  AiRunClaimLostError,
  AiRunStoppedError,
  createTrackedAiClient,
  getAiRun,
  getInferenceResolver,
  getRunTrajectory,
  InferenceUnavailableError,
  setInferenceResolver,
} from '@happyvertical/smrt-core';
import type { ChatGPTPlanConnection } from '@happyvertical/smrt-inference/server';
import { resolvePrompt } from '@happyvertical/smrt-prompts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { businessWorkbook } from '../../../test-support/import-workbook.ts';
import { asSettingsOwner, assistantSettings } from './agent-cli/service.ts';
import { setChatGPTConnection } from './chatgpt.ts';
import {
  createImportAssistant,
  importPlanFailure,
} from './import-assistant.ts';
import { importPlanPrompt } from './import-workflow.ts';
import {
  installShellInference,
  ownerSession,
  shellInferenceController,
} from './inference.ts';
import { createShellMcpServer } from './mcp-server.ts';
import { mcpScopeKey } from './target.ts';
import {
  openShell,
  type ShellHarness,
  TEST_MASTER_KEY,
} from './test-support.ts';

const providerSend = vi.hoisted(() => vi.fn());
const ollamaCapabilities = vi.hoisted(() => ({ forceLegacy: false }));
vi.mock('@happyvertical/ai', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@happyvertical/ai')>();
  return {
    ...sdk,
    async getAI(client: AIClientOptions) {
      if (client.type === 'ollama') {
        const ai = await sdk.getAI(client);
        if (ollamaCapabilities.forceLegacy) {
          const capabilities = await ai.getCapabilities();
          vi.spyOn(ai, 'getCapabilities').mockImplementation(async () => ({
            ...capabilities,
            jsonSchema: false,
          }));
        }
        return ai;
      }
      return {
        async chat(_messages: unknown, options: Record<string, unknown>) {
          await providerSend(client, options);
          return {
            content: JSON.stringify(businessWorkbook().plan),
            finishReason: 'stop',
          };
        },
      };
    },
  };
});
const format = {
  name: 'test_plan',
  schema: {
    type: 'object',
    properties: { version: { const: 1 } },
    required: ['version'],
    additionalProperties: false,
  },
};
const secretMasterKey = vi.fn(async () => TEST_MASTER_KEY);
let h: ShellHarness;
let originalResolver: ReturnType<typeof getInferenceResolver>;
beforeEach(async () => {
  originalResolver = getInferenceResolver();
  ollamaCapabilities.forceLegacy = false;
  secretMasterKey.mockReset();
  providerSend.mockReset();
  h = await openShell({ secretMasterKey });
});
afterEach(async () => {
  setChatGPTConnection(undefined);
  setInferenceResolver(originalResolver);
  vi.unstubAllEnvs();
  await h.close();
});
async function input(budget: { maxCalls?: number } = {}) {
  const tracked = createTrackedAiClient({
    db: h.db,
    tenantId: h.owner.tenantId,
    transcript: false,
  });
  const { context } = await tracked.openRun({
    type: 'workflow',
    definitionKey: 'app-shell.import',
    ownerId: h.owner.id,
    budget,
  });
  return {
    prompt: await resolvePrompt(importPlanPrompt.key, {
      variables: {
        schema: '{}',
        facts: 'Bounded workbook facts',
        findings: '[]',
        repairErrors: '[]',
        repairOutput: '',
      },
    }),
    origin: 'http://127.0.0.1:1',
    parent: { context, stepIndex: 0, name: 'Plan and load' },
    signal: new AbortController().signal,
  };
}
async function usage(parentId: string) {
  const handoff = (await getRunTrajectory(h.db, parentId))?.entries.flatMap(
    ({ event }) => (event?.type === 'handoff' ? [event] : []),
  )[0];
  expect(handoff).toMatchObject({ status: 'done', name: 'Plan and load' });
  const childId = handoff?.childRunId;
  if (!childId) throw new Error('Missing import child run');
  const child = await getAiRun(h.db, childId);
  expect(child).toMatchObject({
    type: 'turn',
    parentRunId: parentId,
    calls: 1,
  });
  expect(
    (await getRunTrajectory(h.db, childId))?.entries.filter(
      ({ event }) => event?.type === 'call',
    ),
  ).toHaveLength(1);
  return (
    await h.db.query(
      'SELECT provider, model, prompt_key, prompt_tokens, completion_tokens, total_tokens FROM _smrt_ai_usage WHERE run_id = ?',
      childId,
    )
  ).rows[0];
}

it.each([
  'current',
  'legacy',
] as const)('formats only opted-in bound Ollama calls with %s SDK capabilities and preserves limits and fences', async (capabilityMode) => {
  ollamaCapabilities.forceLegacy = capabilityMode === 'legacy';
  const requests: Array<{ path?: string; body: Record<string, unknown> }> = [];
  const model = 'test-local:4b';
  const plan = JSON.stringify(businessWorkbook().plan);
  let status = 200;
  await using server = createServer(async (request, response) => {
    request.setEncoding('utf8');
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push({ path: request.url, body: JSON.parse(body) });
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify(
        status === 200
          ? {
              model,
              message: { role: 'assistant', content: plan },
              done: true,
              done_reason: 'stop',
              prompt_eval_count: 11,
              eval_count: 7,
            }
          : { error: 'Provider refused the request' },
      ),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const sdk =
    await vi.importActual<typeof import('@happyvertical/ai')>(
      '@happyvertical/ai',
    );
  const raw = await sdk.getAI({ type: 'ollama', defaultModel: model, baseUrl });
  const capabilities = await raw.getCapabilities();
  const expectedFormat =
    capabilityMode === 'current' &&
    'jsonSchema' in capabilities &&
    capabilities.jsonSchema === true
      ? format.schema
      : 'json';
  vi.stubEnv('SMRT_AI_PROVIDER', 'ollama');
  vi.stubEnv('SMRT_AI_BASE_URL', baseUrl);
  vi.stubEnv('SMRT_AI_MODEL', model);
  installShellInference();
  await asSettingsOwner(h.owner, async () => {
    await assistantSettings().write({ engine: 'api' });
    await expect(
      shellInferenceController().saveTier(ownerSession(h.owner), {
        tier: 'best',
        scope: 'app',
        target: { provider: 'ollama', model },
      }),
    ).resolves.toMatchObject({ ok: true });
  });
  const assistant = createImportAssistant({ db: h.db, root: h.dir });
  await assistant.ready(h.owner);
  expect(requests).toHaveLength(0);

  const request = await input();
  expect(
    await assistant.plan(h.owner, { ...request, format, maxTokens: 2500 }),
  ).toBe(plan);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    path: '/api/chat',
    body: {
      model,
      format: expectedFormat,
      think: false,
      options: { num_predict: 2500 },
    },
  });
  expect(requests[0]?.body).not.toHaveProperty('tools');
  expect(await usage(request.parent.context.runId)).toMatchObject({
    provider: 'ollama',
    model,
    prompt_tokens: 11,
    completion_tokens: 7,
  });

  expect(await assistant.plan(h.owner, await input())).toBe(plan);
  expect(requests).toHaveLength(2);
  expect(requests[1]?.body).not.toHaveProperty('format');
  expect(requests[1]?.body).toMatchObject({ options: { num_predict: 32_768 } });

  status = 400;
  await expect(
    assistant.plan(h.owner, { ...(await input()), format }),
  ).rejects.toThrow('Provider refused the request');
  expect(requests).toHaveLength(3);
  expect(requests[2]?.body).toMatchObject({
    format: expectedFormat,
    options: { num_predict: 4096 },
  });

  await expect(
    assistant.plan(h.owner, { ...(await input({ maxCalls: 0 })), format }),
  ).rejects.toBeInstanceOf(AiRunStoppedError);
  const cancelled = await input();
  await expect(
    assistant.plan(h.owner, {
      ...cancelled,
      format,
      signal: AbortSignal.abort(),
    }),
  ).rejects.toBeInstanceOf(AiRunStoppedError);
  expect(await getAiRun(h.db, cancelled.parent.context.runId)).toMatchObject({
    status: 'stopped',
    stopReason: 'interrupted',
  });
  const claimed = await input();
  await expect(
    assistant.plan(h.owner, {
      ...claimed,
      format,
      parent: {
        ...claimed.parent,
        context: { ...claimed.parent.context, fence: async () => false },
      },
    }),
  ).rejects.toBeInstanceOf(AiRunClaimLostError);
  expect(requests).toHaveLength(3);
  expect(providerSend).not.toHaveBeenCalled();
});

it.each([
  'claude-code',
  'codex',
] as const)('binds the saved %s engine to the shared CLI driver with no app tools', async (engine) => {
  await asSettingsOwner(h.owner, () => assistantSettings().write({ engine }));
  const bin = join(h.dir, 'fake-bin');
  mkdirSync(bin);
  const executable = join(bin, engine === 'codex' ? 'codex' : 'claude');
  const plan = JSON.stringify(businessWorkbook().plan);
  // Same stream shapes as inference's stub CLI; this fake never opens a socket.
  writeFileSync(
    executable,
    `#!/usr/bin/env node
import {readFileSync} from 'node:fs';
const a=process.argv.slice(2), codex=a[0]==='exec';
readFileSync(0,'utf8');
if(a.includes('--output-schema') || a.includes('--json-schema')) process.exit(2);
const url=codex ? JSON.parse(a.find(x=>x.startsWith('mcp_servers.smrt.url=')).slice('mcp_servers.smrt.url='.length)) : JSON.parse(readFileSync(a[a.indexOf('--mcp-config')+1],'utf8')).mcpServers.smrt.url;
if(new URL(url).searchParams.get('scope')!=='import-plan') process.exit(2);
const out=x=>process.stdout.write(JSON.stringify(x)+'\\n'), text=${JSON.stringify(plan)};
if(codex){out({type:'thread.started',thread_id:'fake-thread'});out({type:'item.completed',item:{id:'answer',type:'agent_message',text}});out({type:'turn.completed',usage:{}});}
else{out({type:'system',subtype:'init',session_id:'fake-session',tools:[]});out({type:'result',subtype:'success',is_error:false,result:text,usage:{input_tokens:11,output_tokens:7}});}
`,
    { mode: 0o700 },
  );
  let revoked = 0;
  const assistant = createImportAssistant({
    db: h.db,
    root: h.dir,
    agent: {
      locate: async () => ({
        path: executable,
        extraPath: [dirname(process.execPath)],
      }),
      credentials: {
        mint: async () => 'fake-planning-credential',
        revoke: async () => {
          revoked++;
        },
      },
      stateDir: async () => join(h.dir, 'agent-state'),
      baseEnv: { PATH: process.env.PATH, HOME: h.dir },
    },
  });
  const request = await input();
  expect(
    JSON.parse(await assistant.plan(h.owner, { ...request, format })),
  ).toEqual(businessWorkbook().plan);
  expect(await usage(request.parent.context.runId)).toMatchObject({
    provider: engine,
    prompt_key: importPlanPrompt.key,
    prompt_tokens: engine === 'codex' ? null : 11,
    completion_tokens: engine === 'codex' ? null : 7,
  });
  expect(revoked).toBe(1);
});

function fakeConnection(signedIn = true): ChatGPTPlanConnection {
  return {
    start: async () => ({ authorizationUrl: 'https://auth.openai.com/test' }),
    cancel: async () => {},
    signOut: async () => ({ remoteRevocationConfirmed: true }),
    status: async () => ({ signedIn, signingIn: false }),
    models: async () => [{ id: 'gpt-6-astra', label: 'Best' }],
    defaultModel: async () => 'gpt-6-astra',
    clientOptions: async ({ model } = {}) => ({ type: 'chatgpt-plan', model }),
  };
}

async function useChatGPT(chatgptModel?: string) {
  setChatGPTConnection(fakeConnection());
  installShellInference();
  await asSettingsOwner(h.owner, () =>
    assistantSettings().write({ engine: 'chatgpt', chatgptModel }),
  );
  return createImportAssistant({ db: h.db, root: h.dir });
}

it('reserves and sends on the selected ChatGPT plan when the API key vault is unavailable', async () => {
  vi.stubEnv('SMRT_SECRET_MASTER_KEY', undefined);
  secretMasterKey.mockRejectedValueOnce(new Error('Test vault unavailable'));
  const model = 'gpt-5.1';
  const assistant = await useChatGPT(model);
  await assistant.ready(h.owner);
  const request = await input();
  const parentId = request.parent.context.runId;
  providerSend.mockImplementation(async () => {
    const parent = await getRunTrajectory(h.db, parentId);
    const handoff = parent?.entries.find(
      ({ event }) => event?.type === 'handoff',
    );
    const childId = handoff?.event?.childRunId;
    if (!childId) throw new Error('Expected a planning child run before send');
    const child = await getRunTrajectory(h.db, childId);
    expect(child?.entries.map(({ event }) => event)).toContainEqual(
      expect.objectContaining({ type: 'call', reservation: 'reserved' }),
    );
  });
  expect(
    JSON.parse(await assistant.plan(h.owner, { ...request, format })),
  ).toEqual(businessWorkbook().plan);
  expect(await usage(parentId)).toMatchObject({
    provider: 'chatgpt',
    model,
    prompt_key: importPlanPrompt.key,
    total_tokens: null,
  });
  expect(secretMasterKey).not.toHaveBeenCalled();
  expect(providerSend).toHaveBeenCalledExactlyOnceWith(
    { type: 'chatgpt-plan', model },
    expect.objectContaining({ tools: [] }),
  );
  expect(providerSend.mock.calls[0]?.[1]).not.toHaveProperty('responseFormat');
  expect((await getAiRun(h.db, parentId))?.inclusiveUncostedCalls).toBe(1);
});

it('blocks the bound ChatGPT client when the parent has no call budget', async () => {
  const assistant = await useChatGPT();
  const request = await input({ maxCalls: 0 });
  await expect(assistant.plan(h.owner, request)).rejects.toBeInstanceOf(
    AiRunStoppedError,
  );
  expect(providerSend).not.toHaveBeenCalled();
  expect(await getAiRun(h.db, request.parent.context.runId)).toMatchObject({
    status: 'stopped',
    stopReason: 'max_calls',
  });
});

it('blocks the bound ChatGPT client when the parent job loses its claim', async () => {
  const assistant = await useChatGPT();
  const request = await input();
  await expect(
    assistant.plan(h.owner, {
      ...request,
      parent: {
        ...request.parent,
        context: { ...request.parent.context, fence: async () => false },
      },
    }),
  ).rejects.toBeInstanceOf(AiRunClaimLostError);
  expect(providerSend).not.toHaveBeenCalled();
});

it('exposes an empty planning MCP catalog and rejects structural and record calls before dispatch', async () => {
  const server = createShellMcpServer(undefined, { tools: 'none' });
  const principal = { ...h.owner, kind: 'human', scopes: ['assistant.use'] };
  expect(mcpScopeKey(new URLSearchParams('scope=import-plan'))).toBe(
    'import-plan',
  );
  expect(await server.listTools({ principal })).toEqual([]);
  for (const name of ['app_definemodel', 'order_create', 'app_publishdraft'])
    await expect(
      server.callTool({ principal, name, arguments: {} }),
    ).rejects.toMatchObject({ status: 403 });
});

it('refuses a disconnected chosen engine with plain connection instructions', async () => {
  setChatGPTConnection(fakeConnection(false));
  installShellInference();
  await asSettingsOwner(h.owner, () =>
    assistantSettings().write({ engine: 'chatgpt' }),
  );
  const assistant = createImportAssistant({ db: h.db, root: h.dir });
  await expect(assistant.ready(h.owner)).rejects.toThrow(
    /Sign in with ChatGPT/,
  );
  await expect(assistant.plan(h.owner, await input())).rejects.toThrow(
    /Sign in with ChatGPT/,
  );
  expect(providerSend).not.toHaveBeenCalled();
});

it('keeps a typed timeout and revoked AI session distinct from ambiguous failures', () => {
  const timeout = Object.assign(new Error('Private upstream details'), {
    code: 'ETIMEDOUT',
  });
  expect(importPlanFailure(timeout, 'api')).toBe('engine_timeout');
  expect(
    importPlanFailure(
      new AssistantTurnUserError(
        'Private upstream details',
        'chatgpt_session_revoked',
      ),
      'chatgpt',
    ),
  ).toBe('engine_auth');
  expect(
    importPlanFailure(
      new InferenceUnavailableError({ reason: 'unconfigured' }),
      'chatgpt',
    ),
  ).toBe('engine_setup');
  const exhausted = Object.assign(
    new Error('Private upstream details', { cause: timeout }),
    { code: 'INFERENCE_EXHAUSTED' },
  );
  expect(importPlanFailure(exhausted, 'api')).toBe('engine_unknown');
  expect(
    importPlanFailure(
      new AssistantTurnUserError(
        'Private upstream details',
        'chatgpt_unavailable',
      ),
      'chatgpt',
    ),
  ).toBe('engine_unknown');
});
