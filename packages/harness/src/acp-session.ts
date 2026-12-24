import {
  AGENT_METHODS,
  type AnyMessage,
  CLIENT_METHODS,
  type ClientConnection,
  client,
  type NewSessionResponse,
  ndJsonStream,
  PROTOCOL_VERSION,
  type PromptResponse,
  RequestError,
  type RequestPermissionResponse,
  type SessionNotification,
  type StopReason,
  type Stream,
} from '@agentclientprotocol/sdk';
import type { RemoteSandboxProcess } from './remote-sandbox.js';

const maxFrameBytes = 64 * 1024;
/** Agent messages are larger than ours: one tool-call update carries the whole
 * output of a command. The session byte budget still bounds the total. */
const maxAgentFrameBytes = 4 * 1024 * 1024;
const stopReasons: readonly StopReason[] = [
  'end_turn',
  'max_tokens',
  'max_turn_requests',
  'refusal',
  'cancelled',
];

/** The host resolves the absolute directory inside the allocated image. An
 * optional provider session ID is allowed only from its scoped resume record. */
export interface AcpSessionTarget {
  cwd: string;
  loadSessionId?: string;
}

function byteStream(
  source: AsyncIterable<Uint8Array>,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();
  let total = 0;
  return new ReadableStream({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) return controller.close();
      total += next.value.byteLength;
      if (total > maxBytes) throw new Error('ACP output limit exceeded');
      controller.enqueue(next.value);
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

/** Guard the SDK connection from unsolicited response IDs and unbounded
 * output via the underlying byte budget. Unknown requests reach the SDK's safe error handler. */
function guardedTransport(stream: Stream): Stream {
  const pending = new Set<string | number | null>();
  const writer = stream.writable.getWriter();
  return {
    writable: new WritableStream<AnyMessage>({
      async write(message) {
        if ('method' in message && 'id' in message) pending.add(message.id);
        await writer.write(message);
      },
      async close() {
        await writer.close();
      },
      async abort(reason) {
        await writer.abort(reason);
      },
    }),
    readable: stream.readable.pipeThrough(
      new TransformStream<AnyMessage, AnyMessage>({
        transform(message, controller) {
          if (message.jsonrpc !== '2.0') throw new Error('Invalid ACP message');
          if ('method' in message) {
            if (typeof message.method !== 'string')
              throw new Error('Invalid ACP method');
            if (
              !('id' in message) &&
              message.method !== CLIENT_METHODS.session_update
            )
              return;
          } else if (!('id' in message) || !pending.delete(message.id)) {
            // The SDK otherwise logs unknown response IDs, which are agent input.
            throw new Error('Unexpected ACP response');
          }
          controller.enqueue(message);
        },
      }),
    ),
  };
}

export class AcpTurnError extends Error {
  constructor() {
    super('ACP prompt turn failed');
  }
}

/** ACP stable v1 ClientApp over a scoped, bidirectional non-TTY process. */
export class AcpSession {
  private readonly connection: ClientConnection;
  private sessionId?: string;

  constructor(
    process: RemoteSandboxProcess,
    maxOutputBytes: number,
    onText: (text: string) => void,
    onFailure: () => void,
  ) {
    const notifications = ({ params }: { params: SessionNotification }) => {
      // Initialization and session/load can send unassociated metadata and
      // replay history. Work owns replay; do not import agent-side history.
      if (!this.sessionId) return;
      if (params.sessionId !== this.sessionId) return onFailure();
      const update = params.update;
      if (
        update.sessionUpdate === 'agent_message_chunk' &&
        update.content.type === 'text'
      ) {
        if (update.content.text.length > 16_384) return onFailure();
        onText(update.content.text);
      }
    };
    const app = client()
      .onRequest(
        CLIENT_METHODS.session_request_permission,
        ({ params }): RequestPermissionResponse => {
          const reject =
            params.sessionId === this.sessionId &&
            params.options.find((option) => option.kind === 'reject_once');
          return {
            outcome: reject
              ? { outcome: 'selected', optionId: reject.optionId }
              : { outcome: 'cancelled' },
          };
        },
      )
      .onRequest('*', () => {
        throw RequestError.methodNotFound('unsupported');
      })
      .onNotification(CLIENT_METHODS.session_update, notifications);
    const output = new WritableStream<Uint8Array>({
      async write(bytes) {
        if (bytes.byteLength > maxFrameBytes)
          throw new Error('ACP input frame limit exceeded');
        await process.writeInput(bytes);
      },
      async close() {
        await process.closeInput();
      },
    });
    this.connection = app.connect(
      guardedTransport(
        ndJsonStream(output, byteStream(process.stdout, maxOutputBytes), {
          maxMessageBytes: Math.min(maxOutputBytes, maxAgentFrameBytes),
        }),
      ),
    );
    // Drain stderr without retaining or forwarding its contents.
    void (async () => {
      for await (const _chunk of process.stderr) {
        /* drain */
      }
    })().catch(onFailure);
    void process.wait().then(onFailure, onFailure);
    void this.connection.closed.then(onFailure, onFailure);
  }

  async initialize(target: AcpSessionTarget): Promise<void> {
    const { agent } = this.connection;
    const initialization = await agent.request(AGENT_METHODS.initialize, {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
      clientInfo: { name: 'smrt-harness', version: '1' },
    });
    if (initialization.protocolVersion !== PROTOCOL_VERSION)
      throw new Error('Unsupported ACP version');
    const session = { cwd: target.cwd, mcpServers: [] };
    if (target.loadSessionId !== undefined) {
      if (!initialization.agentCapabilities?.loadSession)
        throw new Error('ACP session load unsupported');
      await agent.request(AGENT_METHODS.session_load, {
        ...session,
        sessionId: target.loadSessionId,
      });
      this.sessionId = target.loadSessionId;
    } else {
      const result = await agent.request<NewSessionResponse>(
        AGENT_METHODS.session_new,
        session,
      );
      if (
        typeof result.sessionId !== 'string' ||
        !result.sessionId ||
        result.sessionId.length > 1024
      ) {
        throw new Error('Invalid ACP session ID');
      }
      this.sessionId = result.sessionId;
    }
  }

  /** Throws `AcpTurnError` when the agent answered, so only the turn is over. */
  async prompt(text: string): Promise<StopReason> {
    if (!this.sessionId) throw new Error('ACP session not initialized');
    let response: PromptResponse;
    try {
      response = await this.connection.agent.request(
        AGENT_METHODS.session_prompt,
        {
          sessionId: this.sessionId,
          prompt: [{ type: 'text', text }],
        },
      );
    } catch (error) {
      if (error instanceof RequestError && !this.connection.signal.aborted)
        throw new AcpTurnError();
      throw error;
    }
    if (!stopReasons.includes(response?.stopReason)) throw new AcpTurnError();
    return response.stopReason;
  }

  async cancel(): Promise<void> {
    if (!this.sessionId) throw new Error('ACP session not initialized');
    await this.connection.agent.notify(AGENT_METHODS.session_cancel, {
      sessionId: this.sessionId,
    });
  }

  close(): void {
    this.connection.close();
  }
}
