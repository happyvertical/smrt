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
  unavailable(): Error;
}): Pick<Awaited<ReturnType<typeof configuredAssistantAI>>, 'chat'> {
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
    const prompt =
      history.length === 1 && history[0].role === 'user'
        ? history[0].content
        : JSON.stringify(history);
    if (
      !prompt ||
      Buffer.byteLength(systemText) + Buffer.byteLength(prompt) >
        MANAGED_INPUT_BYTES
    )
      throw input.unavailable();
    try {
      const provider = await input.selected();
      if (!provider || options?.signal?.aborted) throw input.unavailable();
      const { text } = await provider.complete({
        system: systemText,
        prompt,
        maxOutputTokens: Math.min(
          options?.maxTokens ?? MANAGED_OUTPUT_TOKENS,
          MANAGED_OUTPUT_TOKENS,
        ),
        signal: options?.signal,
      });
      if (
        !text.trim() ||
        Buffer.byteLength(text) > MANAGED_INPUT_BYTES ||
        options?.signal?.aborted ||
        !(await input.selected())
      )
        throw input.unavailable();
      return { content: text, model: input.model, finishReason: 'stop' };
    } catch {
      throw input.unavailable();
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
