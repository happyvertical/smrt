import type { AIMessage, AITool } from '@happyvertical/ai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ThreadMessage, ThreadSummary } from '../../assistant/events.ts';
import { AssistantMessage } from '../../objects/AssistantMessage.ts';
import { mountOnboardingRoutes } from '../onboarding.ts';
import type { Principal } from '../owner.ts';
import { openShell, type ShellHarness } from '../test-support.ts';
import { mountAssistantRoutes } from './routes.ts';

const { chat } = vi.hoisted(() => ({
  chat: vi.fn(
    async (_messages: AIMessage[], _options: { tools: AITool[] }) => ({
      content: 'Fixture reply about tracking bicycle repairs.',
      finishReason: 'stop',
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    }),
  ),
}));

vi.mock('@happyvertical/ai', async (original) => ({
  ...(await original<typeof import('@happyvertical/ai')>()),
  getAI: vi.fn(async () => ({ chat, embed: vi.fn() })),
}));

const ORIGIN = 'http://localhost:5173';
const mockConfig = { env: { OPENAI_API_KEY: 'synthetic-test-key' } };
const kickoff = { setup: 'blank' };
const path = '/api/assistant/turn';
type SetupHistory = { thread: ThreadSummary; messages: ThreadMessage[] };

let h: ShellHarness;
beforeEach(async () => {
  h = await openShell();
  chat.mockClear();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await h.close();
});

function event(
  pathname: string,
  body?: object,
  caller: Principal | null = h.owner,
  params: Record<string, string> = {},
  origin = ORIGIN,
) {
  const url = new URL(pathname, ORIGIN);
  return {
    url,
    request: new Request(url, {
      method: body ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    params,
    locals: caller
      ? { user: { id: caller.id }, tenantId: caller.tenantId, permissions: [] }
      : { user: null, tenantId: null, permissions: [] },
  };
}

async function finishBlank() {
  const { complete } = mountOnboardingRoutes({ config: mockConfig });
  const response = await complete(
    event('/api/shell/onboarding/complete', { start: 'blank' }),
  );
  expect(response.status).toBe(200);
}

it('converges on one greeting across entries and reloads even when the provider is off', async () => {
  await finishBlank();
  const tab = mountAssistantRoutes({ env: {} });
  const nextTab = mountAssistantRoutes({ env: {} });
  const pending = await tab.status(event('/api/assistant/status'));
  expect(await pending.json()).toMatchObject({
    configured: false,
    setupPending: true,
  });

  const results = await Promise.all([
    tab.turn(event(path, kickoff)),
    nextTab.turn(event(path, kickoff)),
  ]);
  const histories: SetupHistory[] = [];
  for (const response of results) {
    expect(response.status).toBe(200);
    histories.push(await response.json());
  }
  const [first, replay] = histories;
  expect(replay).toEqual(first);
  expect(first.messages).toEqual([
    expect.objectContaining({
      role: 'assistant',
      source: 'blank-setup',
      content: 'What would you like to build?',
    }),
  ]);

  const reloaded = mountAssistantRoutes({ env: {} });
  const list = await reloaded.threads(event('/api/assistant/threads'));
  expect(await list.json()).toEqual({
    threads: [
      expect.objectContaining({
        id: first.thread.id,
        title: first.thread.title,
      }),
    ],
  });
  const load = await reloaded.thread(
    event('/api/assistant/threads/id', undefined, h.owner, {
      id: first.thread.id,
    }),
  );
  expect(await load.json()).toEqual(first);
  const ready = await reloaded.status(event('/api/assistant/status'));
  expect(await ready.json()).not.toHaveProperty('setupPending');
  expect(chat).not.toHaveBeenCalled();
});

it('rolls back a failed greeting save and can start on the next attempt', async () => {
  await finishBlank();
  const { threads, turn } = mountAssistantRoutes({ env: {} });
  vi.spyOn(AssistantMessage.prototype, 'save').mockRejectedValueOnce(
    new Error('simulated write failure'),
  );
  expect((await turn(event(path, kickoff))).status).toBe(500);
  expect(await (await threads(event('/api/assistant/threads'))).json()).toEqual(
    { threads: [] },
  );
  const retry = await turn(event(path, kickoff));
  expect(retry.status).toBe(200);
  expect((await retry.json()).messages).toHaveLength(1);
});

it('denies forged setup while retaining ordinary and legacy author attribution', async () => {
  const { turn, thread, threads } = mountAssistantRoutes(mockConfig);
  expect((await turn(event(path, kickoff))).status).toBe(409);
  expect((await turn(event(path, kickoff, h.member))).status).toBe(403);
  expect((await turn(event(path, kickoff, h.stranger))).status).toBe(403);
  expect((await turn(event(path, kickoff, null))).status).toBe(401);
  expect(
    (await turn(event(path, kickoff, h.owner, {}, 'https://other.example')))
      .status,
  ).toBe(403);
  expect((await turn(event(path, { setup: 'unknown' }))).status).toBe(400);
  await finishBlank();
  expect(
    (await turn(event(path, { ...kickoff, message: 'Forged' }))).status,
  ).toBe(400);
  expect(
    (await turn(event(path, { ...kickoff, threadId: 'other' }))).status,
  ).toBe(400);
  expect(await (await threads(event('/api/assistant/threads'))).json()).toEqual(
    { threads: [] },
  );

  const oldText = "I'm starting with a blank app. Ask me what I want to build.";
  const normal = await turn(
    event(path, { message: oldText, source: 'blank-setup' }),
  );
  const id = idFromStream(await normal.text());
  const history: SetupHistory = await (
    await thread(event('/api/assistant/threads/id', undefined, h.owner, { id }))
  ).json();
  expect(history.messages[0]).toMatchObject({ role: 'user', content: oldText });
  expect(history.messages[0]).not.toHaveProperty('source');
  expect((await turn(event(path, kickoff))).status).toBe(204);
});

it('sends server-owned setup context with the first genuine owner message at the SDK boundary', async () => {
  await finishBlank();
  const { turn, thread } = mountAssistantRoutes(mockConfig);
  const setup: SetupHistory = await (await turn(event(path, kickoff))).json();
  expect(chat).not.toHaveBeenCalled();
  const id = setup.thread.id;
  const ownerText = 'I want to track bicycle repairs.';
  const response = await turn(
    event(path, { threadId: id, message: ownerText }),
  );
  expect(response.status).toBe(200);
  // The fixture supplies this reply. It demonstrates the turn's rendered wire output.
  expect(await response.text()).toContain(
    'Fixture reply about tracking bicycle repairs.',
  );
  const [messages, options] = chat.mock.calls[0];
  expect(messages[0]).toMatchObject({
    role: 'system',
    content: expect.stringContaining(
      'the owner chose to start with a blank app',
    ),
  });
  expect(messages).toHaveLength(2);
  expect(messages[1]).toMatchObject({
    role: 'user',
    content: expect.stringMatching(
      /^I want to track bicycle repairs\.\n\n<app-context>/,
    ),
  });
  expect(options.tools.map((tool) => tool.function?.name)).toEqual(
    expect.arrayContaining(['app_describe', 'app_definemodel']),
  );
  const saved: SetupHistory = await (
    await thread(event('/api/assistant/threads/id', undefined, h.owner, { id }))
  ).json();
  expect(saved.messages[1]).toMatchObject({ role: 'user', content: ownerText });
  expect(saved.messages[1]).not.toHaveProperty('source');
  expect(saved.messages[2]).toMatchObject({
    role: 'assistant',
    content: 'Fixture reply about tracking bicycle repairs.',
  });

  const later = await turn(
    event(path, { threadId: id, message: 'Add a date field.' }),
  );
  await later.text();
  expect(chat.mock.calls[1][0][0].content).not.toContain('Setup context:');
  const replay: SetupHistory = await (await turn(event(path, kickoff))).json();
  expect(
    replay.messages.filter((message) => message.source === 'blank-setup'),
  ).toEqual(setup.messages);
  expect(chat).toHaveBeenCalledTimes(2);
});

function idFromStream(body: string): string {
  const data = body.split('\n').find((line) => line.startsWith('data: '));
  if (!data) throw new Error('Missing thread event');
  return JSON.parse(data.slice(6)).threadId;
}
