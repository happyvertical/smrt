// @vitest-environment jsdom
import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { messageCatalog } from '../i18n/catalog.js';
import Fixture from './components/assistant/__tests__/LocalizationFixture.svelte';
import AssistantDock from './components/assistant/AssistantDock.svelte';
import type {
  AssistantMessage,
  AssistantTransport,
} from './components/assistant/assistant-transport.js';

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((row) => row.locale === locale)
      .map((row) => [row.key, row.template]),
  ),
});

describe('explicit fallback presentation', () => {
  it('switches only explicitly marked package replies, leaving equal model/user bodies literal', async () => {
    let store!: I18nStore;
    const canonical =
      'I reached the limit for this turn before finishing. Ask again to continue.';
    const rows: AssistantMessage[] = [
      {
        id: 'owned',
        threadId: 't',
        role: 'assistant',
        content: canonical,
        contentKey: 'chat.feedback.turn_budget',
        createdAt: new Date(),
      },
      {
        id: 'model',
        threadId: 't',
        role: 'assistant',
        content: canonical,
        createdAt: new Date(),
      },
      {
        id: 'user',
        threadId: 't',
        role: 'user',
        content: canonical,
        createdAt: new Date(),
      },
    ];
    const transport: AssistantTransport = {
      listThreads: async () => [
        {
          id: 't',
          title: 'Literal thread',
          messageCount: 3,
          isResolved: false,
        },
      ],
      loadMessages: async () => rows,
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
        snapshot: snapshot('en'),
        onstore: (next) => {
          store = next;
        },
      },
    });
    expect((await screen.findAllByText(canonical)).length).toBe(3);
    store.snapshot = snapshot('es');
    await tick();
    expect(
      screen.getByText(
        'Alcancé el límite de este turno antes de terminar. Vuelve a preguntar para continuar.',
      ),
    ).toBeTruthy();
    expect(screen.getAllByText(canonical)).toHaveLength(2);
    expect(rows.every((row) => row.content === canonical)).toBe(true);
  });
});
