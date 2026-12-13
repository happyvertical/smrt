import type { AssistantConversationOperationName } from '@happyvertical/smrt-chat/assistant-conversations/operations';
import type { AssistantTransport } from '@happyvertical/smrt-chat/svelte';

/** The conversation operations over the dock's own transport. */
export function assistantConversationCall(transport: AssistantTransport) {
  return async (
    name: AssistantConversationOperationName,
    input: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> => {
    const threadId = String(input.conversationId);
    switch (name) {
      case 'list':
        return { items: await transport.listThreads() };
      case 'create':
        if (!transport.createThread)
          throw new Error('This assistant cannot start conversations.');
        return { thread: await transport.createThread(String(input.title)) };
      case 'read':
        return { items: await transport.loadMessages(threadId) };
      case 'send': {
        const clientRequestId =
          (input.clientRequestId as string | undefined) ??
          globalThis.crypto.randomUUID();
        await transport.sendMessage({
          threadId,
          content: String(input.content),
          clientRequestId,
          onEvent: () => {},
        });
        return {
          clientRequestId,
          items: await transport.loadMessages(threadId),
        };
      }
    }
  };
}
