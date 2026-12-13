// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASSISTANT_CONVERSATION_OPERATIONS,
  AssistantConversationTools,
} from '../index.js';

type Tool = {
  name: string;
  execute(args: Record<string, unknown>): Promise<string>;
};
const registry = new Map<string, Tool>();

beforeEach(() => {
  registry.clear();
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool: async (tool: Tool, options?: { signal?: AbortSignal }) => {
        registry.set(tool.name, tool);
        options?.signal?.addEventListener('abort', () =>
          registry.delete(tool.name),
        );
      },
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(document, 'modelContext');
});

describe('AssistantConversationTools', () => {
  it('offers every conversation action and asks before a send', async () => {
    const transport = {
      listThreads: vi.fn(async () => []),
      createThread: vi.fn(async () => ({ id: 't1' }) as never),
      loadMessages: vi.fn(async () => []),
      sendMessage: vi.fn(async () => ({}) as never),
    };
    render(AssistantConversationTools, { transport });
    await vi.waitFor(() =>
      expect([...registry.keys()].sort()).toEqual(
        ASSISTANT_CONVERSATION_OPERATIONS.map((entry) => entry.tool).sort(),
      ),
    );
    await registry.get('assistant_conversations_list')?.execute({});
    expect(transport.listThreads).toHaveBeenCalled();

    const sending = registry
      .get('assistant_conversations_send')
      ?.execute({ conversationId: 't1', content: 'hello' });
    await screen.findByRole('button', { name: 'Allow' });
    expect(transport.sendMessage).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await sending;
    expect(transport.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: 't1', content: 'hello' }),
    );
  });
});
