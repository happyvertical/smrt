// @vitest-environment jsdom

import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { expect, it, vi } from 'vitest';
import { encodeAssistantTurnEvent } from '../../../../assistant-turn-events.js';
import { messageCatalog } from '../../../../i18n/catalog.js';
import AssistantDock from '../AssistantDock.svelte';
import {
  type AssistantTransport,
  readAssistantTurnResult,
} from '../assistant-transport.js';
import Fixture from './LocalizationFixture.svelte';

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((row) => row.locale === locale)
      .map((row) => [row.key, row.template]),
  ),
});
const stockFailure = 'The assistant failed.';
const stockFailureKey = 'chat.route_feedback.the_assistant_failed';

it.each([
  { error: stockFailure, en: stockFailure, es: stockFailure },
  { error: stockFailureKey, en: stockFailureKey, es: stockFailureKey },
  { error: '', en: stockFailure, es: 'El asistente falló.' },
])('updates only reader-owned feedback for SSE error "$error"', async ({
  error,
  en,
  es,
}) => {
  const rawEvent = { type: 'error', error, code: 'internal_error' } as const;
  const onEvent = vi.fn();
  const sendMessage = vi.fn<AssistantTransport['sendMessage']>(
    ({ onEvent: notify }) =>
      readAssistantTurnResult(
        new Response(encodeAssistantTurnEvent(rawEvent)),
        {
          mapMessage: vi.fn(),
          onEvent: (event) => {
            onEvent(event);
            notify?.(event);
          },
        },
      ),
  );
  const transport: AssistantTransport = {
    listThreads: async () => [
      {
        id: 'thread',
        title: 'Thread',
        isResolved: false,
        messageCount: 0,
      },
    ],
    loadMessages: async () => [],
    sendMessage,
  };
  let store!: I18nStore;
  render(Fixture, {
    props: {
      view: AssistantDock,
      viewProps: {
        transport,
        registry: createDataSurfaceRegistry(),
        contextMode: 'server',
        conversations: 'single',
      },
      snapshot: snapshot('es'),
      onstore: (current) => {
        store = current;
      },
    },
  });
  const input = await screen.findByRole('textbox', { name: 'Mensaje' });
  await vi.waitFor(() => expect(input).toBeEnabled());
  await userEvent.type(input, 'Keep this prompt');
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toBe(es);
  store.snapshot = snapshot('en');
  await tick();
  expect(alert.textContent).toBe(en);
  store.snapshot = snapshot('es');
  await tick();
  expect(alert.textContent).toBe(es);

  expect(screen.getAllByRole('alert')).toEqual([alert]);
  expect(input).toHaveValue('Keep this prompt');
  expect(onEvent).toHaveBeenCalledExactlyOnceWith(rawEvent);
  expect(sendMessage).toHaveBeenCalledTimes(1);
});
