import type {
  SmrtRuntimeLocals,
  SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import { AssistantTurnUserError } from '@happyvertical/smrt-chat';
import {
  bindAssistantAI,
  type configuredAssistantAI,
  wrapAssistantAI,
} from '@happyvertical/smrt-chat/sveltekit';
import type {
  LocalChatReply,
  LocalTextProvider,
} from '@happyvertical/smrt-desktop/local-inference';
import type { RequestEvent } from '@sveltejs/kit';
import {
  amountsRecord,
  checkedAnswer,
  convertAmounts,
  fitLocalTools,
  localAnswer,
  localConversation,
  localRoom,
  plainResult,
  type ReplayedMessage,
  withPlainAmounts,
} from './managed-tools.js';

export const MANAGED_INPUT_BYTES = 16 * 1024;
/** The most the model's runtime takes: a reply cut short is refused whole. */
export const MANAGED_OUTPUT_TOKENS = 4096;
const ANSWER_NOW =
  'Answer now from the results above, without calling tools. A change was saved only if a result above says so. If you cannot finish what was asked, say so.';
/** The code of the sentences below, which chat shows as written. */
export const LOCAL_TOO_LONG = 'local_ai_too_long';

export function localTooLong(part: 'message' | 'conversation') {
  return new AssistantTurnUserError(
    part === 'message'
      ? 'That message is too long for the AI on this computer. Send a shorter one, or choose another AI in Settings.'
      : 'This conversation is now too long for the AI on this computer. Start a new conversation, or choose another AI in Settings.',
    LOCAL_TOO_LONG,
  );
}

/** A normal browser owner can view status; a direct desktop session can operate the installer. */
export async function managedDesktopSession(
  runtime: SmrtSvelteKitRuntime,
  event: RequestEvent,
  principal: { userId: string; tenantId: string },
): Promise<boolean> {
  try {
    const locals = event.locals as SmrtRuntimeLocals;
    if (
      !locals.sessionId ||
      locals.user?.id !== principal.userId ||
      locals.tenantId !== principal.tenantId ||
      event.request.headers.has('authorization') ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
        event.getClientAddress(),
      ) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(event.url.hostname) ||
      event.request.headers.get('host') !== event.url.host ||
      new URL(event.request.url).origin !== event.url.origin ||
      (event.request.method !== 'GET' &&
        event.request.headers.get('origin') !== event.url.origin) ||
      (await runtime.resolvedRuntime()).profile !== 'local'
    )
      return false;
    const sessionId = event.cookies.get(runtime.sessionCookie.name);
    if (sessionId !== locals.sessionId) return false;
    const session = await (await runtime.localRuntime()).restoreSession(
      sessionId,
    );
    return (
      session?.user.id === principal.userId &&
      session.tenantId === principal.tenantId &&
      !session.parent &&
      session.permissionCeiling === null &&
      session.authMethod === 'local-bootstrap'
    );
  } catch {
    return false;
  }
}

/** A record as it is saved now, for the tool about to change it. */
export type SavedRecord = (
  tool: string,
  id: string,
) => Promise<Readonly<Record<string, unknown>> | undefined>;

type OfferedTools = readonly {
  function: { name: string; parameters?: unknown };
}[];

/** One turn's calls, between the amounts a model says and those the app stores. */
function amounts(tools: OfferedTools | undefined, saved?: SavedRecord) {
  const schemas = new Map(
    (tools ?? []).map(({ function: tool }) => [tool.name, tool.parameters]),
  );
  const convert = async (name: string, json: string, to: 'minor' | 'plain') => {
    const parameters = schemas.get(name);
    const id = saved && amountsRecord(parameters, json);
    return convertAmounts(
      parameters,
      json,
      to,
      id ? await saved(name, id) : undefined,
    );
  };
  return {
    /**
     * The name the call runs under. The app also knows its tools by a dotted
     * name; one sent that way was never converted, so it must not run.
     */
    nameOf: (name: string) => (schemas.has(name) ? name : `unknown_${name}`),
    toMinor: (name: string, json: string) => convert(name, json, 'minor'),
    /** The model sees its own earlier calls, and their results, as it made them. */
    replay: async <M extends ReplayedMessage>(
      messages: readonly M[],
    ): Promise<M[]> => {
      const called = new Map(
        messages.flatMap(({ tool_calls }) =>
          (tool_calls ?? []).map((call) => [call.id, call.function.name]),
        ),
      );
      return Promise.all(
        messages.map(async (message) => {
          const name = called.get(message.tool_call_id ?? '');
          if (name && typeof message.content === 'string')
            return {
              ...message,
              content: plainResult(schemas.get(name), message.content),
            };
          if (!message.tool_calls) return message;
          return {
            ...message,
            // biome-ignore lint/style/useNamingConvention: the AI client's own field
            tool_calls: await Promise.all(
              message.tool_calls.map(async (call) => ({
                ...call,
                function: {
                  ...call.function,
                  arguments: await convert(
                    call.function.name,
                    call.function.arguments,
                    'plain',
                  ),
                },
              })),
            ),
          };
        }),
      );
    },
  };
}

type AssistantAI = Pick<
  Awaited<ReturnType<typeof configuredAssistantAI>>,
  'chat'
>;

/**
 * A model on the owner's own server, such as Ollama, taking amounts as people
 * say them. Asked for cents, a small model drops a zero and $980 becomes $98.
 */
export function plainAmountsAI<T extends AssistantAI>(
  ai: T,
  saved?: SavedRecord,
): T {
  return wrapAssistantAI(ai, (chat) => async (messages, options) => {
    const money = amounts(options?.tools, saved);
    const reply = await chat(
      (await money.replay(messages as ReplayedMessage[])) as typeof messages,
      {
        ...options,
        ...(options?.tools
          ? {
              tools: options.tools.map((tool) => ({
                ...tool,
                function: withPlainAmounts(tool.function),
              })),
            }
          : {}),
      },
    );
    return {
      ...reply,
      ...(reply.toolCalls
        ? {
            toolCalls: await Promise.all(
              reply.toolCalls.map(async (call) => ({
                ...call,
                function: {
                  ...call.function,
                  name: money.nameOf(call.function.name),
                  arguments: await money.toMinor(
                    call.function.name,
                    call.function.arguments,
                  ),
                },
              })),
            ),
          }
        : {}),
    };
  });
}

/** Adapt the process-private text transport without inventing a provider socket URL. */
export function managedCookbookAI(input: {
  model: string;
  selected(): Promise<LocalTextProvider | null>;
  /**
   * May the person still have the answer? A different choice made meanwhile
   * does not take away one already asked for.
   */
  permitted(): Promise<boolean>;
  unavailable(): Error;
  /** This Mac's built-in AI takes less than a downloaded model. */
  limits?: { inputBytes: number; outputTokens: number };
  /** Names an over-long request, or its history, instead of `unavailable`. */
  tooLong?(part: 'message' | 'conversation'): Error;
  /** Names what a failed completion means to the person, by its fixed code. */
  failed?(error: unknown): Error | undefined;
  /** The model may call the app's tools; says which of them only read. */
  tools?: { isRead(name: string): boolean };
  saved?: SavedRecord;
}): Pick<Awaited<ReturnType<typeof configuredAssistantAI>>, 'chat'> {
  const { inputBytes, outputTokens } = input.limits ?? {
    inputBytes: MANAGED_INPUT_BYTES,
    outputTokens: MANAGED_OUTPUT_TOKENS,
  };
  const withTools = async (
    messages: readonly ReplayedMessage[],
    options: Parameters<ReturnType<typeof managedCookbookAI>['chat']>[1],
    isRead: (name: string) => boolean,
  ) => {
    const money = amounts(options?.tools, input.saved);
    const replayed = await money.replay(messages);
    const format = options?.responseFormat;
    const schema =
      format?.type === 'json_schema' ? format.json_schema.schema : undefined;
    if ((format && !schema) || options?.signal?.aborted)
      throw input.unavailable();
    const provider = await input.selected().catch(() => null);
    if (!provider?.chat || options?.signal?.aborted) throw input.unavailable();
    const { toolBytes, resultChars } = localRoom(provider.contextTokens?.());
    const conversation = localConversation(replayed, { resultChars });
    if (!conversation) throw input.unavailable();
    const tools = fitLocalTools(
      (options?.tools ?? []).map(({ function: tool }) =>
        withPlainAmounts(tool),
      ),
      isRead,
      toolBytes,
      messages
        .filter(({ role }) => role === 'user')
        .slice(-4)
        .map(({ content }) => content)
        .join('\n'),
    );
    const ask = async (request: typeof conversation, offered = tools) => {
      // biome-ignore lint/style/noNonNullAssertion: checked just above.
      const reply = await provider.chat!({
        messages: request.messages,
        tools: offered,
        ...(schema ? { schema } : {}),
        maxOutputTokens: Math.min(
          options?.maxTokens ?? outputTokens,
          outputTokens,
        ),
        signal: options?.signal,
      });
      // The model can name a tool it was not given; the caller would run it.
      if (offered.length || !reply.toolCalls.length) return reply;
      if (!reply.text.trim()) throw input.unavailable();
      return { ...reply, toolCalls: [] };
    };
    const codeOf = (error: unknown) =>
      (error as { code?: unknown } | null)?.code;
    const exceeded = (error: unknown) => codeOf(error) === 'context-exceeded';
    let reply: LocalChatReply;
    try {
      reply = await ask(conversation).catch((error: unknown) => {
        // A small model can talk itself in circles over its tools until it is
        // cut off. Nothing of that ran, so let it answer from what it has.
        if (codeOf(error) === 'incomplete-reply' && tools.length)
          return ask(
            {
              ...conversation,
              messages: [
                ...conversation.messages,
                { role: 'user', content: ANSWER_NOW },
              ],
            },
            [],
          );
        // Once more without the notes and with short results, then say so.
        const shorter = exceeded(error)
          ? localConversation(replayed, { notes: false, short: true })
          : null;
        if (!shorter) throw error;
        return ask(shorter);
      });
    } catch (error) {
      throw (
        (exceeded(error)
          ? input.tooLong?.(
              conversation.latest.length > 4_000 ? 'message' : 'conversation',
            )
          : input.failed?.(error)) ?? input.unavailable()
      );
    }
    if (options?.signal?.aborted || !(await input.permitted()))
      throw input.unavailable();
    return {
      content: schema
        ? reply.text
        : reply.toolCalls.length
          ? localAnswer(reply.text)
          : // Against the amounts the model was shown, not the stored ones.
            checkedAnswer(localAnswer(reply.text), replayed),
      model: input.model,
      ...(reply.toolCalls.length
        ? {
            finishReason: 'tool_calls' as const,
            toolCalls: await Promise.all(
              reply.toolCalls.map(async (call) => ({
                id: call.id,
                type: 'function' as const,
                function: {
                  name: money.nameOf(call.name),
                  arguments: await money.toMinor(call.name, call.arguments),
                },
              })),
            ),
          }
        : { finishReason: 'stop' as const }),
    };
  };
  const chat: ReturnType<typeof managedCookbookAI>['chat'] = async (
    messages,
    options,
  ) => {
    if (input.tools) return withTools(messages, options, input.tools.isRead);
    if (
      options?.tools?.length ||
      options?.responseFormat ||
      options?.signal?.aborted
    )
      throw input.unavailable();
    let failure: Error | undefined;
    const system: string[] = [];
    const history: { role: 'user' | 'assistant'; content: string }[] = [];
    for (const message of messages) {
      // Keep text history usable after switching away from a tool-enabled AI.
      if (
        message.role === 'tool' ||
        message.tool_calls?.length ||
        message.tool_call_id
      )
        continue;
      if (typeof message.content !== 'string') throw input.unavailable();
      if (message.role === 'system') system.push(message.content);
      else if (message.role === 'user' || message.role === 'assistant')
        history.push({ role: message.role, content: message.content });
      else throw input.unavailable();
    }
    const systemText = system.join('\n\n');
    const systemBytes = Buffer.byteLength(systemText);
    const fits = (text: string) =>
      systemBytes + Buffer.byteLength(text) <= inputBytes;
    // A message refused as too long was never answered, and its sender was told
    // to send a shorter one. Chat replays it; it is not part of this exchange.
    if (input.tooLong)
      for (let index = history.length - 2; index >= 0; index--)
        if (
          history[index].role === 'user' &&
          history[index + 1].role === 'user' &&
          !fits(history[index].content)
        )
          history.splice(index, 1);
    const prompt =
      history.length === 1 && history[0].role === 'user'
        ? history[0].content
        : JSON.stringify(history);
    if (!prompt) throw input.unavailable();
    if (!fits(prompt)) {
      // Nothing is dropped to make it fit: the person is told instead.
      const latest = history.at(-1)?.content ?? '';
      throw (
        input.tooLong?.(fits(latest) ? 'conversation' : 'message') ??
        input.unavailable()
      );
    }
    try {
      const provider = await input.selected();
      if (!provider || options?.signal?.aborted) throw input.unavailable();
      const { text } = await provider
        .complete({
          system: systemText,
          prompt,
          maxOutputTokens: Math.min(
            options?.maxTokens ?? outputTokens,
            outputTokens,
          ),
          signal: options?.signal,
        })
        .catch((error: unknown) => {
          failure = input.failed?.(error);
          throw error;
        });
      if (
        !text.trim() ||
        Buffer.byteLength(text) > MANAGED_INPUT_BYTES ||
        options?.signal?.aborted ||
        !(await input.permitted())
      )
        throw input.unavailable();
      return { content: text, model: input.model, finishReason: 'stop' };
    } catch {
      throw failure ?? input.unavailable();
    }
  };
  return bindAssistantAI(
    { chat },
    {
      label: { provider: 'managed-local', model: input.model },
      source: 'local',
    },
  );
}
