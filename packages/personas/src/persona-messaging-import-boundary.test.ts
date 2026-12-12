import type { PrincipalRun } from '@happyvertical/smrt-agents';
import { describe, expect, it, vi } from 'vitest';

const dependency = vi.hoisted(() => ({
  loaded: vi.fn(),
  construct: vi.fn(),
  principal: vi.fn(),
  send: vi.fn(async () => ({ sent: true })),
}));
vi.mock('@happyvertical/smrt-messages', () => {
  dependency.loaded();
  return {
    SEND_MESSAGES_PERMISSION: 'messages.send',
    messagingPrincipalFromPermissions: (
      permissions: string[],
      context: unknown,
    ) => {
      dependency.principal(permissions, context);
      return { native: true };
    },
    PersonaMessagingService: class {
      constructor(options: unknown) {
        dependency.construct(options);
      }
      send = dependency.send;
    },
  };
});

import {
  createPersonaMessagingTool,
  SEND_PERSONA_MESSAGE_TOOL_SLUG,
} from './index.js';

const run = {
  context: { tenantId: 'tenant', userId: 'user' },
  permissions: ['messages.send'],
  assertToolAllowed: vi.fn(),
} as unknown as PrincipalRun;
describe('optional persona messaging import boundary', () => {
  it('loads no messaging models on import, tool construction, injected execution, or failed gates', async () => {
    expect(SEND_PERSONA_MESSAGE_TOOL_SLUG).toBe('messages.send');
    expect(dependency.loaded).not.toHaveBeenCalled();
    const injected = createPersonaMessagingTool({
      personaId: 'persona',
      createService: () => ({ send: vi.fn(async () => 'injected') }),
    });
    expect(await injected.execute({ run, args: { body: 'hello' } })).toBe(
      'injected',
    );
    const native = createPersonaMessagingTool({
      personaId: 'persona',
      tenantId: 'tenant',
    });
    await expect(
      native.execute({
        run: {
          ...run,
          assertToolAllowed: vi.fn(() => {
            throw new Error('Tool denied');
          }),
        },
        args: { body: 'hello' },
      }),
    ).rejects.toThrow('Tool denied');
    await expect(
      native.execute({
        run: { ...run, permissions: [] },
        args: { body: 'hello' },
      }),
    ).rejects.toThrow('Missing required permission');
    await expect(
      native.execute({ run: { ...run, context: {} }, args: { body: 'hello' } }),
    ).rejects.toThrow('tenant-bound');
    await expect(
      native.execute({
        run: { ...run, context: { tenantId: 'other-tenant' } },
        args: { body: 'hello' },
      }),
    ).rejects.toThrow('bound to another tenant');
    await expect(native.execute({ run, args: { body: ' ' } })).rejects.toThrow(
      'non-empty',
    );
    await expect(
      native.execute({ run, args: { body: 'hello' } }),
    ).rejects.toThrow('database connection');
    expect(dependency.loaded).not.toHaveBeenCalled();
  });
  it('loads the native service only for an authorized default execution, preserving scope and forwarding input', async () => {
    const db = { query: vi.fn() };
    const tool = createPersonaMessagingTool({
      personaId: 'persona',
      tenantId: 'tenant',
      db,
    });
    expect(
      await tool.execute({
        run,
        args: {
          body: ' hello ',
          subject: ' topic ',
          personaId: 'other-persona',
        },
      }),
    ).toEqual({ sent: true });
    expect(dependency.loaded).toHaveBeenCalledOnce();
    expect(dependency.principal).toHaveBeenCalledWith(['messages.send'], {
      id: 'user',
      tenantId: 'tenant',
    });
    expect(dependency.construct).toHaveBeenCalledWith({
      db,
      tenantId: 'tenant',
      principal: { native: true },
    });
    expect(dependency.send).toHaveBeenCalledWith({
      personaId: 'persona',
      body: 'hello',
      subject: 'topic',
    });
  });
});
