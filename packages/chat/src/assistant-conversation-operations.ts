/**
 * `@happyvertical/smrt-chat/assistant-conversations/operations`: the dock's
 * conversation actions as one list. MCP tools, CLI commands and WebMCP tools
 * derive from it; each names the route of `./sveltekit` it stands for.
 * Browser-safe: types only from core.
 *
 * Approval decisions are deliberately absent: they stay with a person.
 *
 * @packageDocumentation
 */
import type {
  HostOperationDefinition,
  OperationSchema,
} from '@happyvertical/smrt-core/operation-surface';

export const ASSISTANT_CONVERSATION_PERMISSION = 'assistant.use';
/** Tools with this prefix are never offered to the dock's own model. */
export const ASSISTANT_CONVERSATION_TOOL_PREFIX = 'assistant_conversations_';

export type AssistantConversationOperationName =
  | 'list'
  | 'create'
  | 'read'
  | 'send';

const text = (maxLength: number, description?: string): OperationSchema => ({
  type: 'string',
  minLength: 1,
  maxLength,
  ...(description ? { description } : {}),
});
const object = (
  properties: Record<string, OperationSchema>,
  required: string[] = [],
): OperationSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const conversationId = text(100);

export const ASSISTANT_CONVERSATION_OPERATIONS: readonly HostOperationDefinition<AssistantConversationOperationName>[] =
  [
    {
      name: 'list',
      tool: 'assistant_conversations_list',
      description: 'List your own assistant conversations.',
      permission: ASSISTANT_CONVERSATION_PERMISSION,
      effect: 'read',
      idempotent: true,
      openWorld: false,
      http: { method: 'GET', path: '/threads' },
      cli: { command: ['assistant', 'list'] },
      inputSchema: object({}),
    },
    {
      name: 'create',
      tool: 'assistant_conversations_create',
      description: 'Start a new assistant conversation.',
      permission: ASSISTANT_CONVERSATION_PERMISSION,
      effect: 'write',
      idempotent: false,
      openWorld: false,
      http: { method: 'POST', path: '/threads' },
      cli: { command: ['assistant', 'new'] },
      inputSchema: object({ title: text(500) }, ['title']),
    },
    {
      name: 'read',
      tool: 'assistant_conversations_read',
      description: 'Read the messages of one of your conversations.',
      permission: ASSISTANT_CONVERSATION_PERMISSION,
      effect: 'read',
      idempotent: true,
      openWorld: false,
      http: { method: 'GET', path: '/threads/:conversationId/messages' },
      cli: { command: ['assistant', 'read'] },
      inputSchema: object({ conversationId }, ['conversationId']),
    },
    {
      name: 'send',
      tool: 'assistant_conversations_send',
      description:
        'Send a message in one of your conversations. The assistant answers with your permissions; read the conversation if the reply is still pending.',
      permission: ASSISTANT_CONVERSATION_PERMISSION,
      effect: 'write',
      idempotent: false,
      openWorld: true,
      http: { method: 'POST', path: '/threads/:conversationId/messages' },
      cli: { command: ['assistant', 'send'] },
      inputSchema: object(
        {
          conversationId,
          content: text(100_000),
          clientRequestId: text(
            128,
            'Repeat it to send the same message only once.',
          ),
        },
        ['conversationId', 'content'],
      ),
    },
  ];
