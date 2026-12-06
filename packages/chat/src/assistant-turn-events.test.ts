import { describe, expect, it, vi } from 'vitest';
import {
  AssistantTurnStreamError,
  encodeAssistantTurnEvent,
  readAssistantTurnStream,
} from './assistant-turn-events.js';

const stockFailure = 'The assistant failed.';
const stockFailureKey = 'chat.route_feedback.the_assistant_failed';

describe('assistant stream failure provenance', () => {
  it.each([
    stockFailure,
    stockFailureKey,
  ])('keeps the host event and its diagnostic literal: %s', async (error) => {
    const event = { type: 'error', error, code: 'internal_error' } as const;
    const onEvent = vi.fn();
    const response = new Response(encodeAssistantTurnEvent(event));
    await expect(
      readAssistantTurnStream(response, onEvent),
    ).rejects.toMatchObject({
      name: 'AssistantTurnStreamError',
      message: error,
    });
    expect(onEvent).toHaveBeenCalledExactlyOnceWith(event);
  });

  it('marks the reader fallback and forwards the empty host event unchanged', async () => {
    const event = { type: 'error', error: '', code: 'internal_error' } as const;
    const onEvent = vi.fn();
    const response = new Response(encodeAssistantTurnEvent(event));
    await expect(
      readAssistantTurnStream(response, onEvent),
    ).rejects.toMatchObject({
      name: 'AssistantTurnStreamError',
      message: stockFailure,
      messageKey: stockFailureKey,
    });
    expect(onEvent).toHaveBeenCalledExactlyOnceWith(event);
  });

  it.each([
    [
      null,
      'The assistant sent no response.',
      'chat.route_feedback.the_assistant_sent_no_response',
    ],
    [
      ': heartbeat\n\n',
      'The assistant stopped responding before finishing.',
      'chat.route_feedback.the_assistant_stopped_responding_before_finishing',
    ],
  ])('marks locally generated failure for a missing or cut stream', async (body, message, messageKey) => {
    await expect(
      readAssistantTurnStream(new Response(body)),
    ).rejects.toMatchObject({
      name: 'AssistantTurnStreamError',
      message,
      messageKey,
    });
  });

  it('keeps the public message available to existing error consumers', () => {
    const error = new AssistantTurnStreamError(stockFailure);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(stockFailure);
    expect(error.name).toBe('AssistantTurnStreamError');
  });
});
