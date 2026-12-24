import { expect, it, vi } from 'vitest';
import { bindAssistantAI, wrapAssistantAI } from './sveltekit.js';
import { getAssistantAiProvenance } from './turn-tracking.js';

it('changes what a client is sent and answers, and keeps its attribution', async () => {
  class Client {
    #name = 'local';
    chat = vi.fn(async (messages: { role: string; content: string }[]) => ({
      content: messages[0].content.toUpperCase(),
    }));
    label() {
      return this.#name;
    }
  }
  const client = bindAssistantAI(new Client() as never, {
    label: { provider: 'ollama' },
    source: 'local',
  }) as unknown as Client;
  const wrapped = wrapAssistantAI(
    client as never,
    (chat) => async (messages) => {
      const reply = await chat(
        messages.map((message) => ({ ...message, content: 'sent' })),
      );
      return { ...reply, content: `${reply.content}!` };
    },
  ) as unknown as Client;
  expect(await wrapped.chat([{ role: 'user', content: 'typed' }])).toEqual({
    content: 'SENT!',
  });
  expect(client.chat).toHaveBeenCalledExactlyOnceWith([
    { role: 'user', content: 'sent' },
  ]);
  expect(wrapped.label()).toBe('local');
  expect(getAssistantAiProvenance(wrapped)).toEqual({
    label: { provider: 'ollama' },
    source: 'local',
  });
});
