import type {
  SmrtRuntimeLocals,
  SmrtSvelteKitRuntime,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import {
  bindAssistantAI,
  type configuredAssistantAI,
} from '@happyvertical/smrt-chat/sveltekit';
import type { LocalTextProvider } from '@happyvertical/smrt-desktop/local-inference';
import type { RequestEvent } from '@sveltejs/kit';

export const MANAGED_INPUT_BYTES = 16 * 1024;
export const MANAGED_OUTPUT_TOKENS = 1024;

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
}): Pick<Awaited<ReturnType<typeof configuredAssistantAI>>, 'chat'> {
  const { inputBytes, outputTokens } = input.limits ?? {
    inputBytes: MANAGED_INPUT_BYTES,
    outputTokens: MANAGED_OUTPUT_TOKENS,
  };
  const chat: ReturnType<typeof managedCookbookAI>['chat'] = async (
    messages,
    options,
  ) => {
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
