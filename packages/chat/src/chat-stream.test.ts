/**
 * Token-streaming conversation endpoint (#1936).
 *
 * The plain/unbound path and the Fetch handler are exercised with a mock AI
 * boundary (only the AI is mocked). The persona-bound path runs the real
 * `runPersonaConversationTurn` against real in-memory SQLite, streaming the
 * model's deltas through the tool loop and asserting the persisted reply is
 * emitted as the final `done` frame.
 */

import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AIInterface, AIMessage, ChatOptions } from '@happyvertical/ai';
import type { PrincipalTool } from '@happyvertical/smrt-agents';
import {
  MembershipCollection,
  RoleCollection,
  TenantCollection,
  UserCollection,
} from '@happyvertical/smrt-users';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHAT_STREAM_TIMEOUT_ERROR,
  type ChatStreamContext,
  ChatStreamError,
  type ChatStreamEvent,
  type ChatStreamMessage,
  ChatStreamUnauthorizedError,
  createChatStreamHandler,
  encodeChatStreamEvent,
  MAX_CHAT_STREAM_MESSAGES,
  runChatConversationStream,
} from './chat-stream.js';
import {
  bindPersonaToSession,
  type ConversationPersona,
} from './persona-conversation.js';
import { ChatService } from './services/index.js';
import {
  DEFAULT_EMPTY_ANSWER_FALLBACK,
  FALLBACK_HISTORY_PLACEHOLDER,
} from './tool-loop.js';

// ---------------------------------------------------------------------------
// Mock AI boundary
// ---------------------------------------------------------------------------

/**
 * A mock AI that streams `chunks`: `stream()` yields them (plain path) and
 * `chat()` forwards them through `onProgress` (persona path), resolving the
 * joined content.
 */
function makeStreamAI(chunks: string[]): AIInterface {
  return {
    async *stream() {
      for (const chunk of chunks) yield chunk;
    },
    async chat(_messages: AIMessage[], options?: ChatOptions) {
      for (const chunk of chunks) options?.onProgress?.(chunk);
      return { content: chunks.join(''), finishReason: 'stop' };
    },
  } as unknown as AIInterface;
}

/**
 * A mock AI that calls one tool on its first *tools-offered* round, then streams
 * `finalChunks` as the assistant reply. Persona-path token deltas arrive through
 * `chat({ stream: true, onProgress })`, so the text round forwards each chunk to
 * `onProgress` exactly like {@link makeStreamAI}. It records the tool function
 * names offered on each round into `offeredEachRound`, so a test can assert the
 * offer gate directly at the wire (was the custom tool ever handed to the model).
 * Crucially it only calls the tool WHEN OFFERED — so the same mock executes the
 * tool with an allow-listing persona and stays silent with one that omits it,
 * isolating the offer gate.
 */
function makeToolThenTextAI(config: {
  toolFunctionName: string;
  toolArgs: Record<string, unknown>;
  finalChunks: string[];
  /** Populated with the tool function names offered on each `chat` round. */
  offeredEachRound?: string[][];
}): AIInterface {
  const { toolFunctionName, toolArgs, finalChunks, offeredEachRound } = config;
  let call = 0;
  return {
    async *stream() {
      for (const chunk of finalChunks) yield chunk;
    },
    async chat(_messages: AIMessage[], options?: ChatOptions) {
      const offered = Array.isArray(options?.tools)
        ? options.tools.map(
            (t) => (t as { function: { name: string } }).function.name,
          )
        : [];
      offeredEachRound?.push(offered);
      const toolsOffered = offered.length > 0 && options?.toolChoice !== 'none';
      if (toolsOffered && call === 0) {
        call += 1;
        return {
          content: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'tc_1',
              type: 'function',
              function: {
                name: toolFunctionName,
                arguments: JSON.stringify(toolArgs),
              },
            },
          ],
        };
      }
      call += 1;
      for (const chunk of finalChunks) options?.onProgress?.(chunk);
      return { content: finalChunks.join(''), finishReason: 'stop' };
    },
  } as unknown as AIInterface;
}

async function collect(
  events: AsyncGenerator<ChatStreamEvent>,
): Promise<ChatStreamEvent[]> {
  const out: ChatStreamEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

/** Parse an SSE `text/event-stream` body into its decoded events. */
function parseSse(text: string): ChatStreamEvent[] {
  return text
    .split('\n\n')
    .map((frame) => frame.trim())
    .filter((frame) => frame.startsWith('data: '))
    .map(
      (frame) => JSON.parse(frame.slice('data: '.length)) as ChatStreamEvent,
    );
}

// ---------------------------------------------------------------------------
// Plain / unbound path
// ---------------------------------------------------------------------------

describe('runChatConversationStream — plain path', () => {
  it('streams token deltas then a synthesized done message', async () => {
    const context: ChatStreamContext = { ai: makeStreamAI(['Hel', 'lo!']) };
    const events = await collect(
      runChatConversationStream({
        context,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );

    const tokens = events.filter((e) => e.type === 'token');
    expect(tokens.map((t) => (t as { text: string }).text)).toEqual([
      'Hel',
      'lo!',
    ]);
    const done = events.at(-1);
    expect(done?.type).toBe('done');
    expect(
      done && (done as { message: { content: string } }).message.content,
    ).toBe('Hello!');
    expect(done && (done as { message: { role: string } }).message.role).toBe(
      'assistant',
    );
  });

  it('emits an error event when no user message is present', async () => {
    const context: ChatStreamContext = { ai: makeStreamAI(['unused']) };
    const events = await collect(
      runChatConversationStream({
        context,
        messages: [{ role: 'assistant', content: 'earlier reply' }],
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('error');
  });

  it('surfaces a mid-stream provider failure as an error event', async () => {
    const ai = {
      // biome-ignore lint/correctness/useYield: the stub throws before yielding.
      async *stream() {
        throw new Error('provider exploded');
      },
    } as unknown as AIInterface;
    const events = await collect(
      runChatConversationStream({
        context: { ai },
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(events.at(-1)).toEqual({
      type: 'error',
      error: 'Internal server error',
      requestId: expect.any(String),
    });
  });

  function scriptedStreamAI(
    attempts: Array<{ chunks: string[]; finish?: 'stop' }>,
  ): AIInterface & { options: ChatOptions[] } {
    const options: ChatOptions[] = [];
    return {
      options,
      async *stream(_messages: AIMessage[], o: ChatOptions) {
        const attempt = attempts[Math.min(options.length, attempts.length - 1)];
        options.push(o);
        for (const chunk of attempt?.chunks ?? []) yield chunk;
        if (attempt?.finish) o.onFinishReason?.(attempt.finish);
      },
    } as unknown as AIInterface & { options: ChatOptions[] };
  }

  const doneContent = (events: ChatStreamEvent[]) => {
    const done = events.at(-1) as {
      type: string;
      message?: { content: string };
    };
    expect(done.type).toBe('done');
    return done.message?.content;
  };

  it('retries a blank stream once and then answers with the fallback, never empty (#4379)', async () => {
    const ai = scriptedStreamAI([{ chunks: [], finish: 'stop' }]);
    const events = await collect(
      runChatConversationStream({
        context: { ai, requestTimeoutMs: 9_000 },
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(ai.options).toHaveLength(2);
    expect(ai.options.map((o) => o.timeout)).toEqual([9_000, 9_000]);
    expect(doneContent(events)).toBe(DEFAULT_EMPTY_ANSWER_FALLBACK);

    const configured = await collect(
      runChatConversationStream({
        context: {
          ai: scriptedStreamAI([{ chunks: [' '], finish: 'stop' }]),
          emptyAnswerFallback: 'Nothing came back.',
        },
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(doneContent(configured)).toBe('Nothing came back.');
  });

  it('recovers when the retry answers', async () => {
    const events = await collect(
      runChatConversationStream({
        context: {
          ai: scriptedStreamAI([
            { chunks: [] },
            { chunks: ['Hi there'], finish: 'stop' },
          ]),
        },
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(doneContent(events)).toBe('Hi there');
  });

  it('reports two quiet stream ends as a timeout only for an SDK that reports finish reasons (#4379)', async () => {
    // This boundary finished a reply before, so it populates finish reasons.
    const ai = scriptedStreamAI([
      { chunks: ['Earlier.'], finish: 'stop' },
      { chunks: [] },
    ]);
    await collect(
      runChatConversationStream({
        context: { ai },
        messages: [{ role: 'user', content: 'first' }],
      }),
    );
    const events = await collect(
      runChatConversationStream({
        context: { ai },
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(events.at(-1)).toEqual({
      type: 'error',
      error: CHAT_STREAM_TIMEOUT_ERROR,
    });
  });

  it('reports a thrown AI_TIMEOUT (ai >= 0.111 mid-stream timeout) as the timeout text', async () => {
    const ai = {
      async *stream() {
        yield 'Partial';
        throw Object.assign(new Error('Request timed out after 30000ms'), {
          code: 'AI_TIMEOUT',
        });
      },
    } as unknown as AIInterface;
    const events = await collect(
      runChatConversationStream({
        context: { ai },
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(events).toEqual([
      { type: 'token', text: 'Partial' },
      { type: 'error', error: CHAT_STREAM_TIMEOUT_ERROR },
    ]);
  });

  it('needs both attempts quiet: quiet then a finished blank gets the fallback (#4379)', async () => {
    const ai = scriptedStreamAI([
      { chunks: ['Earlier.'], finish: 'stop' },
      { chunks: [] },
      { chunks: [], finish: 'stop' },
    ]);
    await collect(
      runChatConversationStream({
        context: { ai },
        messages: [{ role: 'user', content: 'first' }],
      }),
    );
    const events = await collect(
      runChatConversationStream({
        context: { ai },
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(doneContent(events)).toBe(DEFAULT_EMPTY_ANSWER_FALLBACK);
  });

  it('drops a stored fallback reply from the history the browser sends (#4379)', async () => {
    const seen: AIMessage[][] = [];
    const ai = {
      async *stream(messages: AIMessage[], o: ChatOptions) {
        seen.push(messages);
        yield 'ok';
        o.onFinishReason?.('stop');
      },
    } as unknown as AIInterface;
    await collect(
      runChatConversationStream({
        context: { ai, emptyAnswerFallback: 'No luck.' },
        messages: [
          { role: 'user', content: 'q1' },
          { role: 'assistant', content: DEFAULT_EMPTY_ANSWER_FALLBACK },
          { role: 'user', content: 'q2' },
          { role: 'assistant', content: 'No luck.' },
          { role: 'user', content: 'q3' },
          { role: 'assistant', content: 'A real answer.' },
          { role: 'user', content: 'q4' },
        ],
      }),
    );
    expect(seen[0]?.map((m) => [m.role, m.content])).toEqual([
      ['user', 'q1'],
      ['assistant', FALLBACK_HISTORY_PLACEHOLDER],
      ['user', 'q2'],
      ['assistant', FALLBACK_HISTORY_PLACEHOLDER],
      ['user', 'q3'],
      ['assistant', 'A real answer.'],
      ['user', 'q4'],
    ]);
  });

  it('caps history by kept messages, not echoed tool rows, within a bounded scan (#4458)', async () => {
    const seen: AIMessage[][] = [];
    const ai = {
      async *stream(messages: AIMessage[], o: ChatOptions) {
        seen.push(messages);
        yield 'ok';
        o.onFinishReason?.('stop');
      },
    } as unknown as AIInterface;
    const run = (messages: ChatStreamMessage[]) =>
      collect(runChatConversationStream({ context: { ai }, messages }));
    // A client that echoes stored tool rows between each turn.
    const tool = {
      role: 'tool',
      content: 'ran',
    } as unknown as ChatStreamMessage;
    const turns: ChatStreamMessage[] = [];
    for (let i = 0; i < 40; i += 1) {
      turns.push({ role: 'user', content: `q${i}` }, tool, tool, tool, {
        role: 'assistant',
        content: `a${i}`,
      });
    }
    await run([...turns, { role: 'user', content: 'last' }]);
    const sent = seen[0] ?? [];
    expect(sent).toHaveLength(MAX_CHAT_STREAM_MESSAGES);
    expect(sent.at(-1)).toEqual({ role: 'user', content: 'last' });
    expect(sent.at(-2)).toEqual({ role: 'assistant', content: 'a39' });
    // Roles still alternate.
    for (let i = 1; i < sent.length; i += 1) {
      expect(sent[i].role).not.toBe(sent[i - 1].role);
    }
    // The scan stops after 10x the cap: tool padding beyond it hides older
    // turns rather than being walked without bound.
    const padding = Array.from(
      { length: MAX_CHAT_STREAM_MESSAGES * 10 },
      () => tool,
    );
    await run([
      { role: 'user', content: 'old' },
      { role: 'assistant', content: 'old answer' },
      ...padding,
      { role: 'user', content: 'now' },
    ]);
    expect(seen[1]?.map((m) => m.content)).toEqual(['now']);
    // Without tool rows the newest messages are kept exactly as before.
    const plain: ChatStreamMessage[] = Array.from({ length: 61 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `m${i}`,
    }));
    await run(plain);
    expect(seen[2]?.map((m) => m.content)).toEqual(
      plain.slice(-MAX_CHAT_STREAM_MESSAGES).map((m) => m.content),
    );
  });

  it('gives a blank, reason-less stream the fallback when the SDK never reports finish reasons', async () => {
    const events = await collect(
      runChatConversationStream({
        context: { ai: scriptedStreamAI([{ chunks: [] }]) },
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(doneContent(events)).toBe(DEFAULT_EMPTY_ANSWER_FALLBACK);
  });

  it('threads prior turns as history and answers the latest user message', async () => {
    const seen: AIMessage[][] = [];
    const ai = {
      async *stream(messages: AIMessage[]) {
        seen.push(messages);
        yield 'ok';
      },
    } as unknown as AIInterface;

    await collect(
      runChatConversationStream({
        context: { ai, systemPrompt: 'Be terse.' },
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'reply' },
          { role: 'user', content: 'second' },
        ],
      }),
    );

    const sent = seen[0];
    expect(sent[0]).toEqual({ role: 'system', content: 'Be terse.' });
    expect(sent.at(-1)).toEqual({ role: 'user', content: 'second' });
    // The prior user+assistant turns are carried as history.
    expect(
      sent.some((m) => m.role === 'assistant' && m.content === 'reply'),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// SSE frame encoding
// ---------------------------------------------------------------------------

describe('encodeChatStreamEvent', () => {
  it('serializes an event as a single SSE data frame', () => {
    expect(encodeChatStreamEvent({ type: 'token', text: 'hi' })).toBe(
      'data: {"type":"token","text":"hi"}\n\n',
    );
  });
});

// ---------------------------------------------------------------------------
// Fetch handler
// ---------------------------------------------------------------------------

describe('createChatStreamHandler', () => {
  const okAuthorize = () => ({ ai: makeStreamAI(['hi ', 'there']) });

  it('streams an end-to-end SSE response for the plain path', async () => {
    const handler = createChatStreamHandler({ authorize: okAuthorize });
    const res = await handler(
      new Request('http://local/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'yo' }] }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');

    const events = parseSse(await res.text());
    expect(events.filter((e) => e.type === 'token')).toHaveLength(2);
    const done = events.at(-1);
    expect(done?.type).toBe('done');
    expect((done as { message: { content: string } }).message.content).toBe(
      'hi there',
    );
  });

  it('emits SSE keep-alive heartbeats while a turn is quiet', async () => {
    // Gate the AI stream so the turn goes quiet after the first token; the
    // heartbeat must keep bytes flowing so an idle proxy can't drop the stream.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ai = {
      async *stream() {
        yield 'a';
        await gate;
        yield 'b';
      },
    } as unknown as AIInterface;
    const handler = createChatStreamHandler({
      authorize: () => ({ ai }),
      heartbeatMs: 10,
    });
    const res = await handler(
      new Request('http://local/api/chat/stream', {
        method: 'POST',
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      }),
    );
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && !text.includes(': heartbeat')) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) text += decoder.decode(value);
    }
    expect(text).toContain(': heartbeat');
    release();
    await reader.cancel();
  });

  it('returns 405 for a non-POST method', async () => {
    const handler = createChatStreamHandler({ authorize: okAuthorize });
    const res = await handler(
      new Request('http://local/api/chat/stream', { method: 'GET' }),
    );
    expect(res.status).toBe(405);
  });

  it('returns 400 for a non-JSON body', async () => {
    const handler = createChatStreamHandler({ authorize: okAuthorize });
    const res = await handler(
      new Request('http://local/api/chat/stream', {
        method: 'POST',
        body: 'not json{',
      }),
    );
    expect(res.status).toBe(400);
  });

  it('maps an authorize rejection to its status before streaming', async () => {
    const handler = createChatStreamHandler({
      authorize: () => {
        throw new ChatStreamUnauthorizedError('nope');
      },
    });
    const res = await handler(
      new Request('http://local/api/chat/stream', {
        method: 'POST',
        body: JSON.stringify({ messages: [{ role: 'user', content: 'x' }] }),
      }),
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string; code: string };
    expect(body.error).toBe('nope');
    expect(body.code).toBe('chat_stream_unauthorized');
  });

  describe('unexpected errors', () => {
    const post = () =>
      new Request('http://local/api/chat/stream', {
        method: 'POST',
        body: JSON.stringify({ messages: [{ role: 'user', content: 'x' }] }),
      });
    const secret = 'relation "chat_messages" does not exist';

    afterEach(() => {
      vi.restoreAllMocks();
    });

    function captureConsole() {
      const lines: string[] = [];
      vi.spyOn(console, 'error').mockImplementation((...args) => {
        lines.push(JSON.stringify(args));
      });
      return lines;
    }

    function failingStream(error: Error) {
      return {
        // biome-ignore lint/correctness/useYield: the stub throws before yielding.
        async *stream() {
          throw error;
        },
      } as unknown as AIInterface;
    }

    it('hides an authorize failure from the JSON response and logs it', async () => {
      const logged = captureConsole();
      const handler = createChatStreamHandler({
        authorize: () => {
          throw new Error(secret);
        },
      });

      const res = await handler(post());
      const text = await res.text();

      expect(res.status).toBe(500);
      expect(text).not.toContain('chat_messages');
      expect(JSON.parse(text)).toEqual({
        error: 'Internal server error',
        code: 'chat_stream_error',
        requestId: expect.any(String),
      });
      expect(logged.join('\n')).toContain('does not exist');
      expect(logged.join('\n')).toContain(JSON.parse(text).requestId);
    });

    it('hides a mid-stream failure from the SSE event and logs it', async () => {
      const logged = captureConsole();
      const handler = createChatStreamHandler({
        authorize: () => ({ ai: failingStream(new Error(secret)) }),
      });

      const text = await (await handler(post())).text();

      expect(text).not.toContain('chat_messages');
      expect(parseSse(text).at(-1)).toMatchObject({
        type: 'error',
        error: 'Internal server error',
      });
      expect(logged.join('\n')).toContain('does not exist');
    });

    it('hides a failure raised after tokens have been streamed', async () => {
      const logged = captureConsole();
      const ai = {
        async *stream() {
          yield 'partial';
          throw new Error(secret);
        },
      } as unknown as AIInterface;
      const handler = createChatStreamHandler({ authorize: () => ({ ai }) });

      const text = await (await handler(post())).text();

      expect(text).toContain('partial');
      expect(text).not.toContain('chat_messages');
      expect(parseSse(text).at(-1)).toMatchObject({
        type: 'error',
        error: 'Internal server error',
      });
      expect(logged.join('\n')).toContain('does not exist');
    });

    it('hides a failure that escapes the turn and ends the body read', async () => {
      captureConsole();
      const handler = createChatStreamHandler({
        authorize: () => ({
          ai: failingStream(new Error('unused')),
          get systemPrompt(): string {
            throw new Error(secret);
          },
        }),
      });

      const text = await (await handler(post())).text();

      expect(text).not.toContain('chat_messages');
      expect(parseSse(text)).toEqual([
        {
          type: 'error',
          error: 'Internal server error',
          requestId: expect.any(String),
        },
      ]);
    });

    it('keeps a deliberate ChatStreamError message in the SSE event', async () => {
      const handler = createChatStreamHandler({
        authorize: () => ({
          ai: failingStream(new ChatStreamError('Room is closed', 409, 'x')),
        }),
      });

      const text = await (await handler(post())).text();

      expect(parseSse(text).at(-1)).toEqual({
        type: 'error',
        error: 'Room is closed',
      });
    });
  });

  describe('cross-origin CORS (#1861 posture)', () => {
    const corsHandler = () =>
      createChatStreamHandler({
        authorize: okAuthorize,
        allowedOrigins: ['https://widget.example'],
        allowCredentials: true,
      });

    it('answers a credentialed preflight for an allow-listed origin', async () => {
      const res = await corsHandler()(
        new Request('http://local/api/chat/stream', {
          method: 'OPTIONS',
          headers: { origin: 'https://widget.example' },
        }),
      );
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBe(
        'https://widget.example',
      );
      expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    });

    it('rejects a preflight from a non-allow-listed origin', async () => {
      const res = await corsHandler()(
        new Request('http://local/api/chat/stream', {
          method: 'OPTIONS',
          headers: { origin: 'https://evil.example' },
        }),
      );
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    });

    it('echoes credentials on the streamed response for an allow-listed origin', async () => {
      const res = await corsHandler()(
        new Request('http://local/api/chat/stream', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            origin: 'https://widget.example',
          },
          body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
        }),
      );
      expect(res.headers.get('access-control-allow-origin')).toBe(
        'https://widget.example',
      );
      expect(res.headers.get('access-control-allow-credentials')).toBe('true');
      await res.text();
    });
  });
});

// ---------------------------------------------------------------------------
// Persona-bound path (real harness, mock AI)
// ---------------------------------------------------------------------------

/** A lead/ticket the custom tool "filed" — the observable side effect. */
interface FiledLead {
  note: string;
}

/**
 * A custom {@link PrincipalTool} standing in for the avatar-starter's
 * assistance-request / lead-ticket tool (a `@smrt({ api:false, mcp:false })`
 * service write that can only reach the loop as `extraTools`). Its `execute`
 * re-asserts its own fail-closed gate, then records the filed lead so a test can
 * observe whether it actually ran.
 */
function makeAssistanceRequestTool(filed: FiledLead[]): PrincipalTool {
  return {
    slug: 'assistance.request',
    aiTool: {
      type: 'function',
      function: {
        name: 'assistance-request',
        description: 'File an assistance request / lead ticket for the user.',
        parameters: {
          type: 'object',
          required: ['note'],
          properties: {
            note: {
              type: 'string',
              description: 'What the user needs help with.',
            },
          },
        },
      },
    },
    async execute({ run, args }) {
      // Execution gate (defense-in-depth behind the offer gate).
      run.assertToolAllowed('assistance.request');
      const note = typeof args.note === 'string' ? args.note : '';
      filed.push({ note });
      return { filed: true, note };
    },
  };
}

describe('runChatConversationStream — persona-bound path', () => {
  let dbPath: string;
  // A file-backed sqlite CONFIG object (not an instance), so the principal
  // context's re-resolved handle points at the same db — and so the file needs
  // no direct `@happyvertical/sql` import (unavailable in agent worktrees).
  let db: { type: 'sqlite'; url: string };
  let tenantId: string;
  let userId: string;
  let persona: ConversationPersona;

  beforeEach(async () => {
    dbPath = join(
      tmpdir(),
      `smrt-chat-stream-${Date.now()}-${Math.random()}.db`,
    );
    db = { type: 'sqlite', url: dbPath };
    const options = { db };

    const users = await UserCollection.create(options);
    const tenants = await TenantCollection.create(options);
    const roles = await RoleCollection.create(options);
    const memberships = await MembershipCollection.create(options);

    const user = await users.create({ email: 'stream@example.com' });
    await user.save();
    const tenant = await tenants.create({ name: 'Stream Org' });
    await tenant.save();
    const role = await roles.create({ name: 'Stream Persona' });
    await role.save();
    await (
      await memberships.create({
        userId: user.id,
        tenantId: tenant.id,
        roleId: role.id,
      })
    ).save();

    userId = user.id as string;
    tenantId = tenant.id as string;
    persona = {
      id: 'persona-stream-1',
      tenantId,
      agentClass: '@happyvertical/smrt-agents:Praeco',
      runAsUserId: userId,
      // Empty allow-list keeps the turn a single completion (no tool rows).
      allowedTools: [],
      instructions: 'Answer briefly.',
      memoryScope: `stream:${tenantId}`,
    };
  });

  afterEach(() => {
    if (existsSync(dbPath)) {
      try {
        rmSync(dbPath, { force: true });
      } catch {
        // best-effort
      }
    }
  });

  it('streams the turn tokens then the persisted assistant message as done', async () => {
    const chatService = await ChatService.create({ tenantId, db });
    await chatService.initialize();
    const { session } = await chatService.createAgentSession({
      tenantId,
      agentId: 'stream-agent',
      actorProfileId: 'human-profile',
    });
    const bound = await bindPersonaToSession({
      chatService,
      session,
      actorProfileId: 'human-profile',
      tenantId,
      persona,
    });

    const context: ChatStreamContext = {
      ai: makeStreamAI(['Sure', ', done.']),
      binding: {
        chatService,
        db,
        persona,
        session: bound,
        tenantId,
        recall: false,
      },
    };

    const events = await collect(
      runChatConversationStream({
        context,
        messages: [{ role: 'user', content: 'help me' }],
      }),
    );

    // Tokens streamed live through the tool loop's onToken sink.
    expect(
      events
        .filter((e) => e.type === 'token')
        .map((e) => (e as { text: string }).text)
        .join(''),
    ).toBe('Sure, done.');

    // The final done frame carries the PERSISTED assistant message.
    const done = events.at(-1) as {
      type: 'done';
      message: { id?: string; content: string };
    };
    expect(done.type).toBe('done');
    expect(done.message.content).toBe('Sure, done.');
    expect(done.message.id).toBeTruthy();

    // It was actually authored into the bound room.
    const roomMessages = await chatService.getRoomMessages({
      roomId: bound.chatRoomId as string,
      actorProfileId: 'human-profile',
      tenantId,
      limit: 50,
    });
    expect(
      roomMessages.some(
        (m) => m.role === 'assistant' && m.content === 'Sure, done.',
      ),
    ).toBe(true);
  });

  it('hides an unexpected error raised partway through a persona turn', async () => {
    const chatService = await ChatService.create({ tenantId, db });
    await chatService.initialize();
    const { session } = await chatService.createAgentSession({
      tenantId,
      agentId: 'stream-agent',
      actorProfileId: 'human-profile',
    });
    const bound = await bindPersonaToSession({
      chatService,
      session,
      actorProfileId: 'human-profile',
      tenantId,
      persona,
    });
    const logged: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => {
      logged.push(JSON.stringify(args));
    });
    const ai = {
      async chat(_messages: AIMessage[], options?: ChatOptions) {
        options?.onProgress?.('partial');
        throw new Error('relation "chat_messages" does not exist');
      },
    } as unknown as AIInterface;

    const events = await collect(
      runChatConversationStream({
        context: {
          ai,
          binding: {
            chatService,
            db,
            persona,
            session: bound,
            tenantId,
            recall: false,
          },
        },
        messages: [{ role: 'user', content: 'help me' }],
      }),
    );
    spy.mockRestore();

    expect(events).toContainEqual({ type: 'token', text: 'partial' });
    expect(JSON.stringify(events)).not.toContain('chat_messages');
    expect(events.at(-1)).toEqual({
      type: 'error',
      error: 'Internal server error',
      requestId: expect.any(String),
    });
    expect(logged.join('\n')).toContain('does not exist');
  });

  // -------------------------------------------------------------------------
  // Custom tools threaded through the stream via binding.extraTools.
  //
  // The streamed persona path previously offered ONLY manifest CRUD tools (those
  // named by allowedTools); a custom PrincipalTool — the persona messaging tool
  // or an assistance-request/lead-ticket tool backed by a `@smrt({ api:false,
  // mcp:false })` service — could not reach the loop, so a streamed persona chat
  // could talk but not act. `binding.extraTools` closes that gap, gated by the
  // persona's allowedTools exactly like the non-streaming path.
  // -------------------------------------------------------------------------

  it('offers a custom PrincipalTool through the streaming loop and executes it when the persona allow-lists it', async () => {
    const filed: FiledLead[] = [];
    const offeredEachRound: string[][] = [];
    const allowedPersona: ConversationPersona = {
      ...persona,
      allowedTools: ['assistance.request'],
    };

    const chatService = await ChatService.create({ tenantId, db });
    await chatService.initialize();
    const { session } = await chatService.createAgentSession({
      tenantId,
      agentId: 'stream-agent',
      actorProfileId: 'human-profile',
    });
    // Binding mirrors the persona allow-list onto the session, so the authored
    // tool_result passes the chat layer's own fail-closed authoring gate too.
    const bound = await bindPersonaToSession({
      chatService,
      session,
      actorProfileId: 'human-profile',
      tenantId,
      persona: allowedPersona,
    });

    const context: ChatStreamContext = {
      ai: makeToolThenTextAI({
        toolFunctionName: 'assistance-request',
        toolArgs: { note: 'reset my password' },
        finalChunks: ['Filed', ' it.'],
        offeredEachRound,
      }),
      binding: {
        chatService,
        db,
        persona: allowedPersona,
        session: bound,
        tenantId,
        recall: false,
        extraTools: [makeAssistanceRequestTool(filed)],
      },
    };

    const events = await collect(
      runChatConversationStream({
        context,
        messages: [{ role: 'user', content: 'help me sign in' }],
      }),
    );

    // (a) The custom tool was OFFERED to the model at the wire, and EXECUTED
    // through the streamed loop (the model called it → its side effect ran).
    expect(offeredEachRound[0]).toContain('assistance-request');
    expect(filed).toEqual([{ note: 'reset my password' }]);

    // (c) token/done framing is unaffected: deltas stream live, no error frame,
    // then the persisted assistant message as the authoritative `done`.
    expect(
      events
        .filter((e) => e.type === 'token')
        .map((e) => (e as { text: string }).text)
        .join(''),
    ).toBe('Filed it.');
    expect(events.some((e) => e.type === 'error')).toBe(false);
    const done = events.at(-1) as {
      type: 'done';
      message: { id?: string; content: string };
    };
    expect(done.type).toBe('done');
    expect(done.message.content).toBe('Filed it.');
    expect(done.message.id).toBeTruthy();

    // The tool observation was authored into the bound room as a tool message.
    const roomMessages = await chatService.getRoomMessages({
      roomId: bound.chatRoomId as string,
      actorProfileId: 'human-profile',
      tenantId,
      limit: 50,
    });
    expect(
      roomMessages.some(
        (m) =>
          m.role === 'tool' &&
          m.content === 'Completed this action' &&
          m.getToolCallData()?.name === 'assistance.request',
      ),
    ).toBe(true);
  });

  it('does NOT offer or execute the custom tool when the persona omits it from allowedTools (fail-closed)', async () => {
    const filed: FiledLead[] = [];
    const offeredEachRound: string[][] = [];
    // `persona` (from beforeEach) has an empty allow-list. The tool is handed to
    // the binding, but a tool being OFFERED to the binding is not the same as
    // AUTHORIZED: the offer gate must drop it before the model ever sees it.

    const chatService = await ChatService.create({ tenantId, db });
    await chatService.initialize();
    const { session } = await chatService.createAgentSession({
      tenantId,
      agentId: 'stream-agent',
      actorProfileId: 'human-profile',
    });
    const bound = await bindPersonaToSession({
      chatService,
      session,
      actorProfileId: 'human-profile',
      tenantId,
      persona,
    });

    const context: ChatStreamContext = {
      ai: makeToolThenTextAI({
        toolFunctionName: 'assistance-request',
        toolArgs: { note: 'reset my password' },
        finalChunks: ['I can', ' only talk.'],
        offeredEachRound,
      }),
      binding: {
        chatService,
        db,
        persona,
        session: bound,
        tenantId,
        recall: false,
        extraTools: [makeAssistanceRequestTool(filed)],
      },
    };

    const events = await collect(
      runChatConversationStream({
        context,
        messages: [{ role: 'user', content: 'file a lead for me' }],
      }),
    );

    // (b) Fail-closed: the tool was never offered to the model, so it never
    // executed — the same tool + same mock AI that fired it under an allow-listing
    // persona stays inert here. The only difference is the persona's allowedTools.
    expect(
      offeredEachRound.every((round) => !round.includes('assistance-request')),
    ).toBe(true);
    expect(filed).toEqual([]);

    // (c) The stream is otherwise unaffected: deltas still flow to a `done`, no
    // error frame.
    expect(
      events
        .filter((e) => e.type === 'token')
        .map((e) => (e as { text: string }).text)
        .join(''),
    ).toBe('I can only talk.');
    expect(events.some((e) => e.type === 'error')).toBe(false);
    expect(events.at(-1)?.type).toBe('done');
  });
});
