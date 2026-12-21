// "Waiting on you": through the real host wiring, an item raised by the
// assistant is rooted on its own conversation, on both assistant paths: the
// in-process run and the bound agent-CLI MCP turn. Two conversations never
// list or read each other's items.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WAITING_TOOLS } from '../host/questions.js';
import {
  type AttentionHarness,
  createAttentionHarness,
  OWNER_TOKEN,
  OWNER_TOKEN_2,
} from './support/cookbookAttentionHarness.js';
import { text, tool } from './support/cookbookHostFixtures.js';

const captured = vi.hoisted(() => ({
  cli: undefined as undefined | ((tool: string, context: unknown) => any),
  bind: undefined as undefined | ((turn: unknown) => Promise<any>),
}));

vi.mock('@happyvertical/smrt-chat/engines', async (importOriginal) => {
  const original = await importOriginal<any>();
  return {
    ...original,
    createAgentCliTurnDriver: (options: {
      bind: (turn: unknown) => Promise<unknown>;
    }) => {
      captured.bind = options.bind;
      return {};
    },
    createInferenceAssistantAdapters: (options: {
      cli: typeof captured.cli;
    }) => {
      captured.cli = options.cli;
      return original.createInferenceAssistantAdapters(options);
    },
  };
});

const RAISE = {
  prompt: 'Which supplier should the reorder go to?',
  waiting: {
    brief: 'Two suppliers quote the same flour.',
    recommendation: 'Use the cheaper one.',
    urgency: 'normal',
  },
};

let h: AttentionHarness;
const script: unknown[] = [];
const calls: any[][] = [];
const tokens: string[] = [];

beforeEach(async () => {
  script.length = 0;
  calls.length = 0;
  tokens.length = 0;
  h = await createAttentionHarness({
    issueLocalToken: () => tokens.shift() ?? 'unset',
    hostOptions: {
      assistant: {
        ai: {
          chat: async (messages: any[]) => {
            calls.push(messages);
            return script.shift() ?? text();
          },
        },
      },
    },
  });
});
afterEach(async () => {
  await h.dispose();
});

const rows = async () =>
  (
    await h.db.query(
      'SELECT q.id AS id, w.raised_by_id AS raiser FROM project_questions q JOIN project_waiting_items w ON w.question_id = q.id ORDER BY q.created_at, q.id',
    )
  ).rows as { id: string; raiser: string }[];

describe('assistant raiser root', () => {
  async function thread() {
    const r = await h.chat('threads', { title: 'Roots' });
    return (await r.json()).thread.id as string;
  }
  /** Runs one turn whose model makes one tool call; returns the tool result. */
  async function turn(threadId: string, name: string, args: unknown) {
    script.push(tool(name, args), text());
    const before = calls.length;
    const r = await h.chat(`threads/${threadId}/messages`, {
      content: 'Go.',
      clientRequestId: randomUUID(),
    });
    expect(r.status).toBe(200);
    await r.text();
    const last = calls.slice(before).at(-1) ?? [];
    return String(
      [...last].reverse().find((m: { role?: string }) => m.role === 'tool')
        ?.content ?? '',
    );
  }

  it('the in-process assistant run raises under assistant:<threadId> and cannot cross conversations', async () => {
    const a = await thread();
    const b = await thread();
    await turn(a, 'waiting_raise', { ...RAISE, requestKey: 'ka' });
    await turn(b, 'waiting_raise', { ...RAISE, requestKey: 'kb' });
    const stored = await rows();
    expect(stored.map((r) => r.raiser).sort()).toEqual(
      [`assistant:${a}`, `assistant:${b}`].sort(),
    );
    const idA = stored.find((r) => r.raiser === `assistant:${a}`)!.id;
    const idB = stored.find((r) => r.raiser === `assistant:${b}`)!.id;
    const listed = await turn(b, 'waiting_list', { status: 'all' });
    expect(listed).toContain(idB);
    expect(listed).not.toContain(idA);
    const read = await turn(b, 'waiting_read', { id: idA });
    expect(read).not.toContain('"decided"');
    expect(read).not.toContain('"status":"open"');
    expect(await turn(b, 'waiting_read', { id: idB })).toContain(idB);
  });
});

describe('bound agent-CLI MCP raiser root', () => {
  /** Binds a fake agent turn on `threadId` and returns its MCP credential. */
  async function bound(threadId: string, token: string) {
    tokens.push(token);
    const principal = {
      tenantId: h.tenantId,
      userId: h.people.owner.id,
      permissions: [...h.people.owner.permissions],
    };
    const event = h.event('/api/assistant/threads/x/messages', {
      method: 'POST',
    });
    // Bound the way the host does it: inside the owner's request context.
    await h.through(event, async () => {
      captured.cli!('claude-code', { principal, event });
      const binding = await captured.bind!({
        permissions: undefined,
        tools: [],
        extraTools: WAITING_TOOLS.map((spec) => ({
          slug: 'app.waiting',
          aiTool: { type: 'function', function: { name: spec.name } },
        })),
        thread: { id: threadId },
        signal: new AbortController().signal,
      });
      expect(await binding.deps.credentials.mint({ timeoutMs: 1000 })).toBe(
        token,
      );
      return new Response(null);
    });
  }
  const call = async (name: string, args: unknown, token: string) => {
    const r = await h.mcp('tools/call', { name, arguments: args }, token);
    expect(r.body?.error, r.raw).toBeUndefined();
    return r.body?.result?.structuredContent as Record<string, any>;
  };

  it('a bound turn raises under assistant:<thread.id> and cannot cross conversations', async () => {
    expect(captured.cli, 'the host registered its agent driver').toBeTypeOf(
      'function',
    );
    await bound('thread-bound-a', OWNER_TOKEN);
    await bound('thread-bound-b', OWNER_TOKEN_2);
    const a = await call(
      'waiting_raise',
      { ...RAISE, requestKey: 'ba' },
      OWNER_TOKEN,
    );
    const b = await call(
      'waiting_raise',
      { ...RAISE, requestKey: 'bb' },
      OWNER_TOKEN_2,
    );
    const stored = await rows();
    expect(stored).toEqual(
      expect.arrayContaining([
        { id: a.id, raiser: 'assistant:thread-bound-a' },
        { id: b.id, raiser: 'assistant:thread-bound-b' },
      ]),
    );
    const listedB = await call(
      'waiting_list',
      { status: 'all' },
      OWNER_TOKEN_2,
    );
    expect(listedB.items.map((i: { id: string }) => i.id)).toEqual([b.id]);
    const listedA = await call('waiting_list', { status: 'all' }, OWNER_TOKEN);
    expect(listedA.items.map((i: { id: string }) => i.id)).toEqual([a.id]);
    const crossed = await h.mcp(
      'tools/call',
      { name: 'waiting_read', arguments: { id: a.id } },
      OWNER_TOKEN_2,
    );
    expect(JSON.stringify(crossed.body)).toMatch(
      /not_found|not allowed|forbidden/i,
    );
    expect(JSON.stringify(crossed.body)).not.toContain('"status":"open"');
    expect((await call('waiting_read', { id: a.id }, OWNER_TOKEN)).id).toBe(
      a.id,
    );
  });
});
