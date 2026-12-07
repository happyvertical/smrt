/**
 * `@happyvertical/smrt-chat/assistant-conversations`: MCP and CLI adapters
 * for the dock's conversation actions. Every call runs the same route
 * handlers as REST, so a person reaches only their own conversations.
 *
 * Server-only.
 *
 * @packageDocumentation
 */
import {
  createOperationSurface,
  type OperationContext,
  OperationError,
  type OperationErrorCode,
  type OperationSurface,
  type OperationSurfaceOptions,
} from '@happyvertical/smrt-core/operation-surface';
import {
  ASSISTANT_CONVERSATION_OPERATIONS,
  type AssistantConversationOperationName,
} from './assistant-conversation-operations.js';
import { readAssistantTurnStream } from './assistant-turn-events.js';
import type { AssistantPrincipal, AssistantRoutes } from './sveltekit.js';

export * from './assistant-conversation-operations.js';

/** The signed-in person behind a trusted context. */
export interface AssistantConversationCaller {
  /**
   * `permissions` is required: the ceiling of the credential this call came
   * with. The assistant's tools never exceed it.
   */
  principal: AssistantPrincipal & { permissions: string[] };
  /** What the host's hooks would put on a browser request. */
  locals?: unknown;
}

export interface AssistantConversationSurfaceOptions
  extends Pick<
    OperationSurfaceOptions<AssistantConversationOperationName>,
    'around' | 'onUnexpected'
  > {
  /** The same mounted routes REST uses. */
  routes: AssistantRoutes;
  /** From the host's session or credential records; null refuses. */
  caller: (
    context: OperationContext,
  ) =>
    | AssistantConversationCaller
    | null
    | Promise<AssistantConversationCaller | null>;
  /** Narrows who may call. Default: like REST, any signed-in person. */
  permit?: OperationSurfaceOptions<AssistantConversationOperationName>['permit'];
}

const CODES: Record<number, OperationErrorCode> = {
  400: 'invalid',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'invalid',
  429: 'unavailable',
  503: 'unavailable',
};

async function answer(response: Response): Promise<Record<string, unknown>> {
  const body = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (response.ok && body) return body;
  // Route error text is written for the person; anything else is withheld.
  const code = CODES[response.status];
  throw new OperationError(
    code ?? 'internal',
    code && typeof body?.error === 'string'
      ? body.error
      : 'The assistant request failed.',
  );
}

export function createAssistantConversationSurface(
  options: AssistantConversationSurfaceOptions,
): OperationSurface<AssistantConversationOperationName> {
  const { routes } = options;

  const callerFor = async (context: OperationContext) => {
    const found =
      context.actor.type === 'user' ? await options.caller(context) : null;
    // The principal may not be anyone but the authenticated context.
    if (
      !found ||
      found.principal.userId !== context.actor.id ||
      found.principal.tenantId !== context.tenantId ||
      !Array.isArray(found.principal.permissions)
    )
      throw new OperationError(
        'forbidden',
        'This identity cannot use the assistant.',
      );
    return found;
  };

  return createOperationSurface<AssistantConversationOperationName>({
    operations: ASSISTANT_CONVERSATION_OPERATIONS,
    permit: options.permit ?? (() => true),
    around: options.around,
    onUnexpected: options.onUnexpected,
    // An id is a path segment of the route it stands for.
    validate: (_name, input) =>
      typeof input.conversationId === 'string' &&
      !/^[A-Za-z0-9_-]+$/.test(input.conversationId)
        ? 'input.conversationId is not a conversation id'
        : null,
    async run(name, context, input) {
      const { principal, locals } = await callerFor(context);
      const messages = `threads/${input.conversationId}/messages`;
      const call = (
        method: 'GET' | 'POST',
        path: string,
        body?: Record<string, unknown>,
      ) =>
        routes.asPrincipal(principal, {
          method,
          path,
          locals,
          ...(body ? { body } : {}),
        });
      if (name === 'list')
        return answer((await call('GET', 'threads')).response);
      if (name === 'create')
        return answer(
          (await call('POST', 'threads', { title: input.title })).response,
        );
      if (name === 'read')
        return answer((await call('GET', messages)).response);

      const clientRequestId =
        (input.clientRequestId as string | undefined) ??
        globalThis.crypto.randomUUID();
      const { response, deferred } = await call('POST', messages, {
        content: input.content,
        clientRequestId,
      });
      const streamed = response.headers
        .get('content-type')
        ?.startsWith('text/event-stream');
      // A refusal, or the stored answer to a repeated send.
      if (!streamed) return { clientRequestId, ...(await answer(response)) };
      if (deferred) {
        // The turn runs once this request ends; drain it without waiting.
        void response.text().catch(() => {});
        return { clientRequestId, status: 'pending' };
      }
      try {
        await readAssistantTurnStream(response, () => {});
      } catch {
        throw new OperationError(
          'unavailable',
          'The assistant could not answer this message.',
        );
      }
      return {
        clientRequestId,
        status: 'completed',
        ...(await answer((await call('GET', messages)).response)),
      };
    },
  });
}
