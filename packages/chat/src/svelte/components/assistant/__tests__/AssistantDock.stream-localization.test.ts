// @vitest-environment jsdom

import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import {
  fireEvent,
  render,
  screen,
  userEvent,
} from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { expect, it, vi } from 'vitest';
import { encodeAssistantTurnEvent } from '../../../../assistant-turn-events.js';
import { messageCatalog } from '../../../../i18n/catalog.js';
import AssistantDock from '../AssistantDock.svelte';
import { createAssistantHttpTransport } from '../assistant-http-client.js';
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

it.each([
  [null, 'La solicitud al asistente falló (503).'],
  ['', 'La solicitud al asistente falló (503).'],
  [
    'The assistant request failed (503).',
    'The assistant request failed (503).',
  ],
  [
    'chat.route_feedback.request_failed_status',
    'chat.route_feedback.request_failed_status',
  ],
] as const)('localizes only the stock HTTP failure for payload %j', async (diagnostic, spanish) => {
  const sent: Array<{ content: string; clientRequestId: string }> = [];
  const fetchImpl = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const pathname = new URL(String(input)).pathname;
      if (
        init?.method === 'POST' &&
        pathname.endsWith('/threads/thread/messages')
      ) {
        sent.push(JSON.parse(String(init.body)));
        return diagnostic === null
          ? new Response('opaque non-JSON status response', { status: 503 })
          : Response.json({ error: diagnostic }, { status: 503 });
      }
      if (pathname.endsWith('/threads'))
        return Response.json({
          items: [
            {
              id: 'thread',
              title: 'Thread',
              isResolved: false,
              messageCount: 0,
            },
          ],
        });
      return Response.json({ items: [], approvals: [] });
    },
  );
  const transport = createAssistantHttpTransport({
    endpoint: 'https://app.test/api/assistant',
    fetchImpl,
  });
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
  await userEvent.type(input, 'Keep this HTTP prompt');
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toBe(spanish);
  store.snapshot = snapshot('en');
  await tick();
  expect(alert.textContent).toBe(
    diagnostic || 'The assistant request failed (503).',
  );
  store.snapshot = snapshot('es');
  await tick();
  expect(alert.textContent).toBe(spanish);
  expect(screen.getAllByRole('alert')).toEqual([alert]);
  expect(input).toHaveValue('Keep this HTTP prompt');
  await userEvent.click(
    screen.getByRole('button', {
      name: snapshot('es').messages['chat.assistant_dock.retry'].replace(
        '{content}',
        'Keep this HTTP prompt',
      ),
    }),
  );
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[0]).toMatchObject({ content: 'Keep this HTTP prompt' });
  expect(sent[0].clientRequestId).toBeTruthy();
  expect(sent[1].clientRequestId).toBe(sent[0].clientRequestId);
});

it.each([
  ['pick', null, 'La solicitud al asistente falló (503).'],
  [
    'pick',
    'The assistant request failed (503).',
    'The assistant request failed (503).',
  ],
  ['drop', null, 'La solicitud al asistente falló (503).'],
  [
    'drop',
    'The assistant request failed (503).',
    'The assistant request failed (503).',
  ],
] as const)('preserves attachment failure provenance on %s for payload %j', async (interaction, diagnostic, spanish) => {
  const stock = 'The assistant request failed (503).';
  const postedFiles: string[] = [];
  const fetchImpl = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const pathname = new URL(String(input)).pathname;
      if (init?.method === 'POST' && pathname.endsWith('/attachments')) {
        const file = (init.body as FormData).get('file') as File;
        postedFiles.push(file.name);
        if (postedFiles.length === 1)
          return Response.json({
            attachment: { id: 'staged-file', name: file.name },
          });
        return diagnostic === null
          ? new Response('opaque non-JSON status response', { status: 503 })
          : Response.json({ error: diagnostic }, { status: 503 });
      }
      if (pathname.endsWith('/threads'))
        return Response.json({
          items: [
            {
              id: 'thread',
              title: 'Thread',
              isResolved: false,
              messageCount: 0,
            },
          ],
        });
      return Response.json({ items: [], approvals: [] });
    },
  );
  const transport = createAssistantHttpTransport({
    endpoint: 'https://app.test/api/assistant',
    fetchImpl,
  });
  let store!: I18nStore;
  const { container } = render(Fixture, {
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
  await userEvent.type(input, 'Keep this upload draft');

  const fileInput =
    container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!fileInput) throw new Error('Attachment file input is missing');
  await userEvent.upload(fileInput, new File(['staged'], stock));
  const stagedFilename = await screen.findByText(stock);
  const rejectedFile = new File(['rejected'], 'another-file.txt');
  if (interaction === 'pick') {
    await userEvent.upload(fileInput, rejectedFile);
  } else {
    const composer = input.closest('[data-smrt-component="AssistantComposer"]');
    if (!composer) throw new Error('Attachment drop target is missing');
    await fireEvent.drop(composer, { dataTransfer: { files: [rejectedFile] } });
  }

  function expectAlerts(locale: string, message: string) {
    const { messages } = snapshot(locale);
    const alerts = screen.getAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent?.trim())).toEqual([
      messages['chat.assistant_dock.error'].replace('{message}', message),
      messages['chat.assistant_composer.upload_error'].replace(
        '{message}',
        message,
      ),
    ]);
  }

  await vi.waitFor(() => expectAlerts('es', spanish));
  store.snapshot = snapshot('en');
  await tick();
  expectAlerts('en', stock);
  store.snapshot = snapshot('es');
  await tick();
  expectAlerts('es', spanish);
  expect(stagedFilename).toHaveTextContent(stock);
  expect(stagedFilename).toBeInTheDocument();
  expect(input).toHaveValue('Keep this upload draft');
  expect(postedFiles).toEqual([stock, 'another-file.txt']);
});

it('uses the existing assistant transcript marker without rewriting an identical literal', async () => {
  const raw = 'The owner denied this tool call. It did not run.';
  const contentKey =
    'chat.route_feedback.the_owner_denied_this_tool_call_it_did_not_run';
  const transport: AssistantTransport = {
    listThreads: async () => [
      { id: 'thread', title: 'Thread', isResolved: false, messageCount: 2 },
    ],
    loadMessages: async () => [
      {
        id: 'stock',
        threadId: 'thread',
        role: 'assistant',
        createdAt: '2026-01-01T00:00:00Z',
        content: raw,
        contentKey,
      },
      {
        id: 'host',
        threadId: 'thread',
        role: 'assistant',
        createdAt: '2026-01-01T00:00:01Z',
        content: raw,
      },
      {
        // The approval card already says this, and then the outcome.
        id: 'held',
        threadId: 'thread',
        role: 'assistant',
        createdAt: '2026-01-01T00:00:02Z',
        content: 'Waiting for owner approval.',
        contentKey: 'chat.feedback.approval_waiting',
      },
    ],
    sendMessage: vi.fn(),
  };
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
    },
  });
  expect(
    await screen.findByText(snapshot('es').messages[contentKey]),
  ).toBeInTheDocument();
  expect(screen.getAllByText(raw)).toHaveLength(1);
  expect(screen.queryByText(/Waiting for owner|Esperando/)).toBeNull();
});

it('shows fractional bytes without rounding and retains the binary scaled attachment precision', async () => {
  const transport: AssistantTransport = {
    listThreads: async () => [
      { id: 'thread', title: 'Thread', isResolved: false, messageCount: 1 },
    ],
    loadMessages: async () => [
      {
        id: 'files',
        threadId: 'thread',
        role: 'user',
        createdAt: '2026-01-01T00:00:00Z',
        content: 'Read these',
        attachments: [
          { id: 'fractional', name: 'Exact.txt', size: 512.25 },
          { id: 'scaled', name: 'Scaled.txt', size: 1280 },
          { id: 'megabyte', name: 'Larger.txt', size: 1048576 },
        ],
      },
    ],
    sendMessage: vi.fn(),
  };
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
    },
  });
  expect(await screen.findByText('512,25 B')).toBeInTheDocument();
  expect(screen.getByText('1,3 kB')).toBeInTheDocument();
  expect(screen.getByText('1 MB')).toBeInTheDocument();
  expect(screen.getByText('Exact.txt')).toBeInTheDocument();
});
