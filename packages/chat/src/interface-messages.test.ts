import { describe, expect, it } from 'vitest';
import { ownedAssistantContentKey } from './interface-messages.js';
import type { ChatMessage } from './models/ChatMessage.js';
import { normalizeAssistantMessage } from './svelte/components/assistant/assistant-transport.js';
import { toAssistantMessageWire } from './sveltekit.js';

function message(
  role: string,
  metadata: Record<string, unknown>,
  content = 'Canonical stored content — {name}',
) {
  return {
    id: 'm',
    threadId: 't',
    role,
    content,
    metadata: JSON.stringify(metadata),
    toolCallData: '{}',
    attachments: '[]',
    created_at: new Date('2026-01-01T00:00:00Z'),
  } as unknown as ChatMessage;
}

describe('explicit owned fallback presentation hints', () => {
  it.each([
    ['empty-answer', 'chat.feedback.empty_answer'],
    ['turn-budget', 'chat.feedback.turn_budget'],
    ['workflow-handoff', 'chat.feedback.workflow_handoff'],
  ])('projects only the known %s marker and keeps canonical content', (marker, key) => {
    const raw = message('assistant', {
      _smrtInterfaceMessage: marker,
      privateNote: 'private sentinel',
      runId: 'run',
    });
    const wire = toAssistantMessageWire(raw);
    expect(wire.contentKey).toBe(key);
    expect(wire.content).toBe(raw.content);
    expect(wire.metadata).toEqual({ runId: 'run' });
    expect(JSON.stringify(wire)).not.toContain('private sentinel');
    expect(normalizeAssistantMessage(wire).contentKey).toBe(key);
    expect(normalizeAssistantMessage(wire).content).toBe(raw.content);
  });
  it('never infers presentation from body equality, generic fallback flags, unknown markers or user metadata', () => {
    const content =
      'I reached the limit for this turn before finishing. Ask again to continue.';
    for (const [role, metadata] of [
      ['assistant', {}],
      ['assistant', { fallback: 'empty' }],
      ['assistant', { contentKey: 'chat.feedback.turn_budget' }],
      ['assistant', { _smrtInterfaceMessage: 'unknown' }],
      ['assistant', { _smrtInterfaceMessage: '__proto__' }],
      ['user', { _smrtInterfaceMessage: 'turn-budget' }],
    ] as const) {
      const wire = toAssistantMessageWire(message(role, metadata, content));
      expect(wire.contentKey).toBeUndefined();
      expect(wire.content).toBe(content);
    }
    expect(ownedAssistantContentKey(null, 'assistant')).toBeUndefined();
    expect(
      normalizeAssistantMessage({
        id: 'm',
        role: 'assistant',
        content,
        contentKey: 'host.arbitrary',
      }).contentKey,
    ).toBeUndefined();
    expect(
      normalizeAssistantMessage({
        id: 'm',
        role: 'user',
        content,
        contentKey: 'chat.feedback.turn_budget',
      }).contentKey,
    ).toBeUndefined();
  });
});
