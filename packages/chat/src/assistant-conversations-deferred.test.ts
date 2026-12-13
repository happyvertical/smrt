/**
 * Inside a database request transaction a turn waits for that request to
 * end, so `send` must answer without waiting for it.
 */
import { describe, expect, it, vi } from 'vitest';
import { createAssistantConversationSurface } from './assistant-conversations.js';
import type { AssistantRoutes } from './sveltekit.js';

describe('assistant conversation send inside a request', () => {
  it('answers pending without awaiting the turn', async () => {
    const cancel = vi.fn();
    const asPrincipal = vi.fn(async () => ({
      deferred: true,
      // A turn that cannot start until the caller returns.
      response: new Response(new ReadableStream({ cancel }), {
        headers: { 'content-type': 'text/event-stream' },
      }),
    }));
    const surface = createAssistantConversationSurface({
      routes: { asPrincipal } as unknown as AssistantRoutes,
      caller: () => ({
        principal: {
          userId: 'u',
          profileId: 'p',
          tenantId: 't',
          permissions: [],
        },
      }),
    });
    await expect(
      surface.invoke(
        'send',
        { tenantId: 't', actor: { type: 'user', id: 'u' } },
        { conversationId: 'c1', content: 'hi', clientRequestId: 'r1' },
      ),
    ).resolves.toEqual({ clientRequestId: 'r1', status: 'pending' });
    // Left running: leaving does not cancel it.
    expect(cancel).not.toHaveBeenCalled();
  });
});
