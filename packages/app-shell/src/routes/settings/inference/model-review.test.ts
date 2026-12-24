import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  INSPECT_MODEL_TOOL,
  PROPOSE_MODEL_TOOL,
} from '#lib/assistant/model-review.js';
import {
  asSettingsOwner,
  assistantSettings,
} from '#lib/server/agent-cli/service.js';
import { resolveAssistantOptions } from '#lib/server/assistant/config.js';
import { mountAssistantRoutes } from '#lib/server/assistant/routes.js';
import { ASSISTANT_SCOPE } from '#lib/server/assistant/scope.js';
import { call, say, scripted } from '#lib/server/assistant/test-helpers.js';
import { historyFor, viewMessages } from '#lib/server/assistant/threads.js';
import { dispatchTool, listCatalog } from '#lib/server/catalog.js';
import * as host from '#lib/server/host.js';
import {
  installShellInference,
  shellInferenceController,
} from '#lib/server/inference.js';
import { type Principal, setOwnerCheck } from '#lib/server/owner.js';
import { callTool, toolsFor } from '#lib/server/policy.js';
import { openShell, type ShellHarness } from '#lib/server/test-support.js';
import { actions, load } from './+page.server';

const ORIGIN = 'http://localhost';
const URL_PATH = `${ORIGIN}/settings/inference`;
const SECRET = 'sk-app-shell-review-test-not-real';
const MODEL = 'gpt-review-one';
const NEXT = 'gpt-review-two';
const scope = { ...ASSISTANT_SCOPE, desktopModelTools: true as const };
let shell: ShellHarness;

function event(
  who: Principal | null,
  action?: string,
  field?: unknown,
  {
    id,
    origin = ORIGIN,
    session = 'verified-cookie-session',
    token = false,
  }: {
    id?: string;
    origin?: string;
    session?: string | null;
    token?: boolean;
  } = {},
) {
  const query = new URLSearchParams();
  if (action) query.set(`/${action}`, '');
  if (id) query.set('modelReview', id);
  const url = new URL(`${URL_PATH}?${query}`);
  const form = new FormData();
  const headers = new Headers({ origin });
  if (token) headers.set('authorization', 'Bearer agent-token');
  if (field !== undefined) {
    if (typeof field === 'string') form.set('proposal', field);
    else form.set('payload', JSON.stringify(field));
  }
  return {
    locals: {
      user: who ? { id: who.id } : null,
      tenantId: who?.tenantId,
      permissions: [],
      sessionId: session,
      i18n: { messages: {} },
    },
    request: new Request(
      url,
      action ? { method: 'POST', body: form, headers } : { headers },
    ),
    depends: vi.fn(),
    setHeaders: vi.fn(),
    cookies: { get: () => undefined },
    url,
  };
}

async function post(
  action: string,
  who: Principal | null,
  value: unknown,
  options?: Parameters<typeof event>[3],
) {
  return (actions[action] as (event: unknown) => Promise<unknown>)(
    event(who, action, value, options),
  );
}

async function seed(tier: 'good' | 'great', model: string) {
  expect(
    await post('saveTier', shell.owner, {
      tier,
      scope: 'app',
      target: { provider: 'openai', model },
    }),
  ).toMatchObject({ ok: true });
}

async function propose() {
  const result = await callTool(
    shell.owner,
    PROPOSE_MODEL_TOOL,
    { model: NEXT },
    scope,
  );
  expect(result.modelReviewId).toBeTruthy();
  expect(result.structuredContent).toMatchObject({
    current: {
      tier: 'good',
      provider: 'openai',
      model: MODEL,
      provenance: 'app-tier',
    },
    proposed: {
      tier: 'good',
      provider: 'openai',
      model: NEXT,
      provenance: 'app-tier',
    },
    reviewHref: `/settings/inference?modelReview=${result.modelReviewId}`,
  });
  expect(JSON.stringify(result)).not.toContain(SECRET);
  return result.modelReviewId as string;
}

const expectModel = async (model: string) =>
  expect(await resolveAssistantOptions(shell.owner)).toMatchObject({
    provider: 'openai',
    model,
  });

beforeEach(async () => {
  vi.stubEnv('SMRT_DESKTOP_OWNER_LINK_SECRET', 'desktop-test-marker');
  vi.stubEnv('SMRT_APP_SHELL_ASSISTANT_TIER', 'good');
  // Use the configured API path and real tier resolver with a fake credential.
  vi.stubEnv('SMRT_AI_PROVIDER', 'openai');
  vi.stubEnv('OPENAI_API_KEY', SECRET);
  shell = await openShell();
  installShellInference();
  await seed('good', MODEL);
  await seed('great', NEXT);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await shell.close();
});

it('offers redacted inspection and an owner review, then changes the next assistant resolution once', async () => {
  const audit = vi.spyOn(console, 'info').mockImplementation(() => {});
  const result = await callTool(shell.owner, INSPECT_MODEL_TOOL, {}, scope);
  expect(result.structuredContent).toMatchObject({
    tier: 'good',
    provider: 'openai',
    model: MODEL,
    provenance: 'app-tier',
    choices: [NEXT],
  });
  expect(JSON.stringify(result)).not.toContain(SECRET);
  const id = await propose();
  await expectModel(MODEL);
  const page = await (load as (event: unknown) => Promise<unknown>)(
    event(shell.owner, undefined, undefined, { id }),
  );
  expect(page).toMatchObject({
    modelReview: { id, current: { model: MODEL }, proposed: { model: NEXT } },
  });
  expect(JSON.stringify(page)).not.toContain(SECRET);

  const outputs = await Promise.all([
    post('confirmModelReview', shell.owner, id),
    post('confirmModelReview', shell.owner, id),
  ]);
  expect(outputs).toEqual([
    { modelReviewOutcome: 'confirmed' },
    expect.objectContaining({
      status: 409,
      data: { modelReviewOutcome: 'unavailable' },
    }),
  ]);
  await expectModel(NEXT);
  expect(audit.mock.calls).toEqual([
    ['Assistant model review', { id, outcome: 'proposed' }],
    ['Assistant model review', { id, outcome: 'confirmed' }],
  ]);
});

it('refuses unsupported model fields, unknown choices, non-owners, agent tokens and other engines', async () => {
  const names = async (who: Principal | null, context = scope) =>
    (await toolsFor(who, context)).map((tool) => tool.name);
  expect(await names(shell.owner)).toContain(PROPOSE_MODEL_TOOL);
  expect(await names(shell.member)).not.toContain(PROPOSE_MODEL_TOOL);
  expect(await names(null)).not.toContain(PROPOSE_MODEL_TOOL);
  expect(
    (await toolsFor(shell.owner, ASSISTANT_SCOPE)).map((tool) => tool.name),
  ).not.toContain(PROPOSE_MODEL_TOOL);
  const id = await propose();
  for (const body of [
    { model: NEXT, apiKey: SECRET },
    { model: NEXT, baseUrl: 'https://example.test' },
    { model: 'unvetted' },
  ])
    await expect(
      callTool(shell.owner, PROPOSE_MODEL_TOOL, body, scope),
    ).rejects.toThrow();
  await expect(
    post('confirmModelReview', shell.member, id),
  ).rejects.toMatchObject({ status: 403 });
  await expect(post('confirmModelReview', null, id)).rejects.toMatchObject({
    status: 401,
  });
  for (const options of [
    { token: true },
    { session: null },
    { origin: 'http://other.example' },
  ])
    await expect(
      post('confirmModelReview', shell.owner, id, options),
    ).resolves.toMatchObject({ status: 403 });

  const foreign = { id: 'other-owner', tenantId: 'other-tenant' };
  setOwnerCheck(async (p) => p.id === foreign.id || p.id === shell.owner.id);
  await expect(post('confirmModelReview', foreign, id)).resolves.toMatchObject({
    status: 409,
  });
  setOwnerCheck(null);

  const who = { ...shell.owner, kind: 'human' as const, scopes: [] };
  const tool = (await listCatalog(who, scope)).find(
    (entry) => entry.name === PROPOSE_MODEL_TOOL,
  );
  if (!tool) throw new Error('Expected proposal tool');
  await expect(
    dispatchTool(who, tool, { model: NEXT }, ASSISTANT_SCOPE),
  ).rejects.toThrow();
  for (const engine of ['chatgpt', 'claude-code', 'codex'] as const) {
    await asSettingsOwner(shell.owner, () =>
      assistantSettings().write({ engine }),
    );
    expect(await names(shell.owner)).not.toContain(PROPOSE_MODEL_TOOL);
    await expect(
      dispatchTool(who, tool, { model: NEXT }, scope),
    ).rejects.toThrow();
    await expect(
      post('confirmModelReview', shell.owner, id),
    ).resolves.toMatchObject({ status: 409 });
  }
  await expectModel(MODEL);
});

it('expires, cancels, and refuses a proposal superseded by a competing Settings write', async () => {
  const cancel = await propose();
  expect(await post('cancelModelReview', shell.owner, cancel)).toMatchObject({
    modelReviewOutcome: 'cancelled',
  });
  expect(await post('confirmModelReview', shell.owner, cancel)).toMatchObject({
    status: 409,
  });
  const expired = await propose();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
  expect(await post('confirmModelReview', shell.owner, expired)).toMatchObject({
    status: 409,
  });
  clock.mockRestore();

  const stale = await propose();
  const controller = shellInferenceController();
  const original = controller.saveTier.bind(controller);
  const write = vi.spyOn(controller, 'saveTier');
  // Wait until the normal Settings edit starts holding the same desktop gate.
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  write.mockImplementationOnce(async (...args) => {
    markStarted();
    return original(...args);
  });
  const setting = seed('good', 'gpt-owner-edited');
  await started;
  expect(await post('confirmModelReview', shell.owner, stale)).toMatchObject({
    status: 409,
    data: { modelReviewOutcome: 'stale' },
  });
  await setting;
  await expectModel('gpt-owner-edited');
});

it('allows retry after a refused settings write and excludes failure messages from the audit and response', async () => {
  const id = await propose();
  const audit = vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(shellInferenceController(), 'saveTier').mockResolvedValueOnce({
    ok: false,
    status: 400,
    error: SECRET,
  });
  const failed = await post('confirmModelReview', shell.owner, id);
  expect(failed).toMatchObject({
    status: 503,
    data: { modelReviewOutcome: 'failed' },
  });
  expect(JSON.stringify([failed, audit.mock.calls])).not.toContain(SECRET);
  await expectModel(MODEL);
  expect(await post('confirmModelReview', shell.owner, id)).toMatchObject({
    modelReviewOutcome: 'confirmed',
  });
  await expectModel(NEXT);
});

it('shows that the owner key wins without offering a weaker tier write', async () => {
  expect(
    await post('saveKey', shell.owner, { provider: 'openai', key: SECRET }),
  ).toMatchObject({ ok: true });
  const result = await callTool(shell.owner, INSPECT_MODEL_TOOL, {}, scope);
  expect(result.structuredContent).toMatchObject({
    provenance: 'owner-key',
    choices: [],
    settingsHref: '/settings/inference',
  });
  expect(JSON.stringify(result)).not.toContain(SECRET);
  await expect(
    callTool(shell.owner, PROPOSE_MODEL_TOOL, { model: NEXT }, scope),
  ).rejects.toThrow();
});

it('denies tools in cloud and when the local shell is outside the desktop wrapper', async () => {
  const id = await propose();
  const profile = vi.spyOn(host, 'shellProfile').mockResolvedValue('cloud');
  const names = async () =>
    (await toolsFor(shell.owner, scope)).map((tool) => tool.name);
  expect(await names()).not.toContain(INSPECT_MODEL_TOOL);
  expect(await names()).not.toContain(PROPOSE_MODEL_TOOL);
  expect(await post('confirmModelReview', shell.owner, id)).toMatchObject({
    status: 409,
  });
  profile.mockRestore();
  vi.stubEnv('SMRT_DESKTOP_OWNER_LINK_SECRET', '');
  expect(await names()).not.toContain(INSPECT_MODEL_TOOL);
  expect(await post('confirmModelReview', shell.owner, id)).toMatchObject({
    status: 409,
  });
});

it.each([
  'gemini',
  'anthropic',
] as const)('applies the answer boundary to %s continuation data and model review arguments', async (provider) => {
  const metadata =
    provider === 'gemini'
      ? { thoughtSignature: 'cHJvdmlkZXItb3BhcXVlLXNpZ25hdHVyZQ==' }
      : {
          thinkingBlocks: [
            {
              type: 'thinking' as const,
              thinking: '',
              signature: 'provider-opaque-block-signature',
            },
            {
              type: 'redacted_thinking' as const,
              data: 'provider-opaque-redacted-block',
            },
          ],
        };
  const inspect = call(INSPECT_MODEL_TOOL);
  const invalid = call(PROPOSE_MODEL_TOOL, { model: NEXT, key: SECRET });
  const valid = call(PROPOSE_MODEL_TOOL, { model: NEXT });
  const modelReply = (toolCall: typeof inspect) => {
    const raw = {
      id: toolCall.id,
      type: 'function' as const,
      function: {
        name: toolCall.name,
        arguments: toolCall.arguments,
        extra: SECRET,
      },
      ...metadata,
      ...(metadata.thinkingBlocks
        ? {
            thinkingBlocks: metadata.thinkingBlocks.map((block) => ({
              ...block,
              extra: SECRET,
            })),
          }
        : {}),
      extra: SECRET,
    };
    return { ...say('', toolCall), raw: [raw] };
  };
  const scriptedModel = scripted([
    () => modelReply(inspect),
    () => modelReply(invalid),
    () => modelReply(valid),
    () => say('Review the proposed model in Settings.'),
  ]);
  const routes = mountAssistantRoutes({
    modelFactory: async () => scriptedModel.model,
  });
  const turnUrl = new URL(`${ORIGIN}/api/assistant/turn`);
  const turn = await routes.turn({
    ...event(shell.owner),
    url: turnUrl,
    params: {},
    request: new Request(turnUrl, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Please switch models' }),
    }),
  });
  expect(turn.status).toBe(200);
  const stream = await turn.text();
  expect(stream).toContain('"modelReviewId"');
  expect(stream).toContain('"stop":"complete"');
  expect(stream).not.toContain(SECRET);
  expect(stream).not.toMatch(/provider-opaque|cHJvdmlkZXIt/);
  expect(
    scriptedModel.requests[0].tools.map((tool) => tool.function.name),
  ).toContain(INSPECT_MODEL_TOOL);

  const replay = [inspect, invalid, valid].map((toolCall) => ({
    id: toolCall.id,
    type: 'function',
    function: { name: toolCall.name, arguments: '{}' },
    ...(metadata.thoughtSignature
      ? { thoughtSignature: metadata.thoughtSignature }
      : {}),
  }));
  const replayedCalls = (step: number) =>
    scriptedModel.requests[step].messages.flatMap(
      (message) => message.tool_calls ?? [],
    );
  expect(replayedCalls(1)).toEqual(replay.slice(0, 1));
  expect(replayedCalls(2)).toEqual(replay.slice(0, 2));
  expect(replayedCalls(3)).toEqual([
    ...replay.slice(0, 2),
    {
      ...replay[2],
      function: { name: valid.name, arguments: valid.arguments },
    },
  ]);

  const threadId = /"threadId":"([^"]+)"/.exec(stream)?.[1];
  if (!threadId) throw new Error('Expected the thread ID');
  const persisted = await historyFor(threadId);
  expect(persisted.flatMap((message) => message.tool_calls ?? [])).toEqual(
    replay,
  );
  expect(JSON.stringify(persisted)).not.toContain(SECRET);
  expect(JSON.stringify(await viewMessages(threadId))).not.toMatch(
    /provider-opaque|cHJvdmlkZXIt|sk-app-shell-review/,
  );
  await expectModel(MODEL);
});
