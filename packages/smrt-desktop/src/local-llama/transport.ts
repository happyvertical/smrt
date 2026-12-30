import { request } from 'node:http';
import type { Socket } from 'node:net';
import { Duplex } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type { TLSSocket } from 'node:tls';
import { connectPinned } from '@happyvertical/smrt-connection-ticket/node';
import {
  type LocalChatReply,
  type LocalChatRequest,
  LocalContextExceededError,
  LocalIncompleteReplyError,
  type LocalTextRequest,
  type LocalToolCall,
} from '../local-inference/index.js';

export type LlamaEndpoint = {
  apiKey: string;
  model: string;
} & (
  | { socketPath: string; tls?: never }
  | { socketPath?: never; tls: { port: number; pin: string } }
);

const TLS_CONNECT_TIMEOUT_MS = 3000;

/** Authenticate the server's per-run key before writing any prompt or bearer
 * credential. The host is a literal loopback address and never caller-owned. */
async function connectLocalTls(
  endpoint: LlamaEndpoint,
  signal: AbortSignal,
): Promise<TLSSocket> {
  const proof = endpoint.tls;
  if (
    !proof ||
    endpoint.socketPath !== undefined ||
    Object.keys(proof).some((key) => key !== 'port' && key !== 'pin') ||
    !Number.isInteger(proof.port) ||
    proof.port < 1 ||
    proof.port > 65535 ||
    typeof proof.pin !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(proof.pin) ||
    Buffer.from(proof.pin, 'base64url').toString('base64url') !== proof.pin
  )
    throw new Error('Invalid local inference TLS proof.');

  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void connectPinned({
      host: '127.0.0.1',
      port: proof.port,
      pin: proof.pin,
      timeoutMs: TLS_CONNECT_TIMEOUT_MS,
    }).then(
      (socket) => {
        signal.removeEventListener('abort', abort);
        // connectPinned has a bounded handshake timeout but no cancellation
        // option. Destroy any verified socket that arrives after cancellation.
        if (signal.aborted) socket.destroy();
        else resolve(socket);
      },
      (error) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}

type Route = '/health' | '/props' | '/v1/chat/completions';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function jsonRequest(
  endpoint: LlamaEndpoint,
  path: Route,
  signal: AbortSignal,
  body?: object,
): Promise<{ status: number; body: unknown }> {
  const payload = body && JSON.stringify(body);
  const tls =
    'tls' in endpoint ? await connectLocalTls(endpoint, signal) : undefined;
  try {
    signal.throwIfAborted();
    if (!tls && !endpoint.socketPath)
      throw new Error('Invalid local inference socket.');
    return await new Promise((resolve, reject) => {
      const req = request(
        {
          ...(tls
            ? {
                host: '127.0.0.1',
                port: endpoint.tls?.port,
                // Node 26.15 hangs up on a given socket that already has
                // unread bytes, and the server's TLS session ticket is often
                // there by now. This connection is new and its peer proven, so
                // hand it over as a stream, without the handle Node looks at.
                createConnection: () =>
                  Duplex.from({ readable: tls, writable: tls }) as Socket,
              }
            : { socketPath: endpoint.socketPath, agent: false }),
          path,
          method: payload ? 'POST' : 'GET',
          signal,
          headers: {
            host: '127.0.0.1',
            authorization: `Bearer ${endpoint.apiKey}`,
            ...(payload
              ? {
                  'content-type': 'application/json',
                  'content-length': Buffer.byteLength(payload),
                }
              : {}),
          },
        },
        (res) => {
          let bytes = 0;
          const chunks: Buffer[] = [];
          res.on('error', reject);
          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 256 * 1024) {
              req.destroy(
                new Error('Local inference response exceeds its limit.'),
              );
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            try {
              resolve({
                status: res.statusCode ?? 0,
                body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
              });
            } catch {
              reject(new Error('Invalid local inference response.'));
            }
          });
        },
      );
      req.on('error', reject);
      req.end(payload);
    });
  } finally {
    tls?.destroy();
  }
}

/** Match the existing local OpenAI chat mapping (system/user, max_tokens,
 * assistant content, finish_reason) through the private socket transport. */
export async function chat(
  endpoint: LlamaEndpoint,
  input: LocalTextRequest,
  signal: AbortSignal,
  allowLength = false,
): Promise<{ text: string }> {
  const response = await jsonRequest(endpoint, '/v1/chat/completions', signal, {
    model: endpoint.model,
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content: input.prompt },
    ],
    max_tokens: input.maxOutputTokens,
    temperature: 0,
    stream: false,
  });
  const body = record(response.body);
  const choices = Array.isArray(body.choices) ? body.choices : [];
  const choice = record(choices[0]);
  const message = record(choice.message);
  if (!allowLength && choice.finish_reason === 'length')
    throw new LocalIncompleteReplyError();
  if (
    response.status !== 200 ||
    body.model !== endpoint.model ||
    choices.length !== 1 ||
    (choice.finish_reason !== 'stop' &&
      !(allowLength && choice.finish_reason === 'length')) ||
    message.role !== 'assistant' ||
    message.tool_calls != null ||
    message.function_call != null ||
    typeof message.content !== 'string' ||
    !message.content.trim()
  ) {
    throw new Error('Local inference returned no complete text.');
  }
  return { text: message.content };
}

/**
 * One round of a conversation with tools. It never runs a tool: the caller
 * checks each call's name and arguments against what it offered.
 */
export async function toolChat(
  endpoint: LlamaEndpoint,
  input: LocalChatRequest,
  signal: AbortSignal,
): Promise<LocalChatReply> {
  let imageUrl: string | undefined;
  if (input.image !== undefined) {
    const { bytes, mimeType } = input.image;
    const signature =
      mimeType === 'image/jpeg'
        ? [0xff, 0xd8, 0xff]
        : mimeType === 'image/png'
          ? [137, 80, 78, 71, 13, 10, 26, 10]
          : undefined;
    if (
      !signature ||
      !(bytes instanceof Uint8Array) ||
      bytes.byteLength > 512 * 1024 ||
      !signature.every((byte, i) => bytes[i] === byte)
    )
      throw new Error('Invalid local inference image.');
    imageUrl = `data:${mimeType};base64,${Buffer.from(bytes).toString('base64')}`;
  }
  const response = await jsonRequest(endpoint, '/v1/chat/completions', signal, {
    model: endpoint.model,
    messages: input.messages.map((message, index) =>
      message.role === 'tool'
        ? {
            role: 'tool',
            tool_call_id: message.toolCallId,
            content: message.content,
          }
        : {
            role: message.role,
            content:
              imageUrl && index === input.messages.length - 1
                ? [
                    { type: 'text', text: message.content },
                    { type: 'image_url', image_url: { url: imageUrl } },
                  ]
                : message.content,
            ...(message.role === 'assistant' && message.toolCalls?.length
              ? {
                  tool_calls: message.toolCalls.map((call) => ({
                    id: call.id,
                    type: 'function',
                    function: { name: call.name, arguments: call.arguments },
                  })),
                }
              : {}),
          },
    ),
    ...(input.tools.length
      ? {
          tools: input.tools.map((tool) => ({
            type: 'function',
            function: {
              name: tool.name,
              ...(tool.description ? { description: tool.description } : {}),
              parameters: tool.parameters ?? { type: 'object', properties: {} },
            },
          })),
        }
      : input.schema
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'reply', schema: input.schema },
            },
          }
        : {}),
    max_tokens: input.maxOutputTokens,
    temperature: 0,
    stream: false,
  });
  const body = record(response.body);
  if (record(body.error).type === 'exceed_context_size_error')
    throw new LocalContextExceededError();
  const choices = Array.isArray(body.choices) ? body.choices : [];
  const choice = record(choices[0]);
  const message = record(choice.message);
  const text = message.content ?? '';
  const calls = message.tool_calls ?? [];
  // A reply cut at its limit is refused: a partial call must never run.
  if (
    response.status !== 200 ||
    body.model !== endpoint.model ||
    choices.length !== 1 ||
    (choice.finish_reason !== 'stop' &&
      choice.finish_reason !== 'tool_calls') ||
    message.role !== 'assistant' ||
    message.function_call != null ||
    typeof text !== 'string' ||
    !Array.isArray(calls) ||
    (choice.finish_reason === 'tool_calls' && !calls.length) ||
    (calls.length && !input.tools.length) ||
    (!calls.length && !text.trim())
  )
    throw new LocalIncompleteReplyError();
  const seen = new Set<string>();
  const toolCalls = calls.map((value): LocalToolCall => {
    const call = record(value);
    const target = record(call.function);
    if (
      call.type !== 'function' ||
      typeof call.id !== 'string' ||
      !call.id ||
      seen.has(call.id) ||
      typeof target.name !== 'string' ||
      typeof target.arguments !== 'string'
    )
      throw new Error('Local inference returned an invalid tool call.');
    seen.add(call.id);
    return { id: call.id, name: target.name, arguments: target.arguments };
  });
  return { text, toolCalls };
}

export async function proveReadiness(
  endpoint: LlamaEndpoint,
  modelPath: string,
  contextTokens: number,
  signal: AbortSignal,
  vision = false,
): Promise<void> {
  for (;;) {
    const health = await jsonRequest(endpoint, '/health', signal).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') {
          return null;
        }
        throw error;
      },
    );
    if (health?.status === 200 && record(health.body).status === 'ok') break;
    if (health && health.status !== 503) {
      throw new Error('Unexpected local inference health response.');
    }
    await delay(100, undefined, { signal });
  }
  const props = await jsonRequest(endpoint, '/props', signal);
  const settings = record(props.body);
  const modalities = record(settings.modalities);
  if (
    props.status !== 200 ||
    settings.model_alias !== endpoint.model ||
    settings.model_path !== modelPath ||
    settings.is_sleeping !== false ||
    settings.total_slots !== 1 ||
    record(settings.default_generation_settings).n_ctx !== contextTokens ||
    modalities.vision !== vision ||
    // The pinned binary can advertise video alongside vision. This transport
    // accepts only one still image and never forwards caller-provided URLs.
    (vision
      ? typeof modalities.video !== 'boolean'
      : modalities.video !== false) ||
    modalities.audio !== false
  ) {
    throw new Error('Local inference loaded unexpected model settings.');
  }
  // This smoke probe can end at its token limit. Consumer completions cannot.
  await chat(
    endpoint,
    {
      system: 'Reply with one short word.',
      prompt: 'Say ready.',
      maxOutputTokens: 8,
    },
    signal,
    true,
  );
}
