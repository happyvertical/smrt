// @vitest-environment jsdom

import type { I18nStore } from '@happyvertical/smrt-ui/i18n';
import {
  fireEvent,
  render,
  screen,
  userEvent,
} from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { messageCatalog as comments } from '../../../comments/src/i18n/catalog.js';
import RecordComments from '../../../comments/src/svelte/RecordComments.svelte';
import { messageCatalog as messages } from '../../../messages/src/i18n/catalog.js';
import { getMessagingProvider } from '../../../messages/src/providers.js';
import AccountCard from '../../../messages/src/svelte/components/AccountCard.svelte';
import MessageCard from '../../../messages/src/svelte/components/MessageCard.svelte';
import MessagingSettingsPanel from '../../../messages/src/svelte/components/MessagingSettingsPanel.svelte';
import RecipientInput from '../../../messages/src/svelte/components/RecipientInput.svelte';
import { messagingFeedback } from '../../../messages/src/svelte/feedback.js';
import { messageCatalog as reactions } from '../../../reactions/src/i18n/catalog.js';
import PollCard from '../../../reactions/src/svelte/PollCard.svelte';
import ReactionBar from '../../../reactions/src/svelte/ReactionBar.svelte';
import { messageCatalog as chat } from '../i18n/catalog.js';
import AgentSessionPanel from './components/agent/AgentSessionPanel.svelte';
import ToolCallDisplay from './components/agent/ToolCallDisplay.svelte';
import Fixture from './components/assistant/__tests__/LocalizationFixture.svelte';
import RoomCreateDialog from './components/dialogs/RoomCreateDialog.svelte';
import RoomHeader from './components/layout/RoomHeader.svelte';
import RoomList from './components/layout/RoomList.svelte';
import FileUpload from './components/shared/FileUpload.svelte';
import ReadReceipts from './components/shared/ReadReceipts.svelte';
import UserPresence from './components/shared/UserPresence.svelte';
import ChatTabList from './components/tabs/ChatTabList.svelte';
import { feedbackText } from './feedback.js';
import { pluralKey } from './localization.js';
import playground, { chatRoomsFixture } from './playground.js';

const inventory = [
  ...chat.messages,
  ...messages.messages,
  ...comments.messages,
  ...reactions.messages,
];
const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    inventory
      .filter((row) => row.locale === locale)
      .map((row) => [row.key, row.template]),
  ),
});

describe('request-owned complete component localization', () => {
  it('switches mounted labels and accessibility names without changing host data', async () => {
    let store!: I18nStore;
    const onsubmit = vi.fn();
    render(Fixture, {
      props: {
        view: RecordComments,
        viewProps: {
          contextKey: 'tenant/actor/record',
          comments: [
            {
              id: '1',
              authorLabel: 'Customer {name}',
              body: 'Keep this English user message',
            },
          ],
          onsubmit,
        },
        snapshot: snapshot('en'),
        onstore: (next) => {
          store = next;
        },
      },
    });
    expect(screen.getByRole('region', { name: 'Comments' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Post comment' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Write a comment before posting.',
    );
    store.snapshot = snapshot('es');
    await tick();
    expect(screen.getByRole('region', { name: 'Comentarios' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(
      'Escribe un comentario antes de publicarlo.',
    );
    expect(screen.getByText('Customer {name}')).toBeTruthy();
    expect(screen.getByText('Keep this English user message')).toBeTruthy();
    expect(onsubmit).not.toHaveBeenCalled();
  });
  it('announces localized callback failure, busy state and plural poll counts', async () => {
    let reject!: () => void;
    render(Fixture, {
      props: {
        view: PollCard,
        viewProps: {
          poll: {
            id: 'p',
            question: 'Keep question?',
            options: [{ id: 'a', label: 'Keep option' }],
            closed: false,
            selectedOptionId: null,
            results: { a: 1 },
            totalVotes: 1,
          },
          onVote: () =>
            new Promise<void>((_resolve, fail) => {
              reject = () => fail(new Error('provider diagnostics'));
            }),
        },
        snapshot: snapshot('es'),
      },
    });
    expect(screen.getByText('1 voto en total')).toBeTruthy();
    expect(screen.getByLabelText('Votos para Keep option')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Keep option' }));
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(
      true,
    );
    reject();
    await tick();
    await tick();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'No se pudo registrar el voto. Inténtalo de nuevo.',
    );
  });
  it('switches derived presence and tool states, and uses a localized unknown fallback', async () => {
    let store!: I18nStore;
    const { unmount } = render(Fixture, {
      props: {
        view: UserPresence,
        viewProps: { status: 'online', showLabel: true },
        snapshot: snapshot('en'),
        onstore: (next) => {
          store = next;
        },
      },
    });
    store.snapshot = snapshot('es');
    await tick();
    expect(screen.getByLabelText('En línea')).toBeTruthy();
    unmount();
    render(Fixture, {
      props: {
        view: ToolCallDisplay,
        viewProps: {
          toolCall: {
            toolCallId: 't',
            toolName: 'custom.tool',
            status: 'future-value',
            arguments: {},
          },
        },
        snapshot: snapshot('es'),
      },
    });
    expect(screen.getByText('Estado desconocido')).toBeTruthy();
    expect(
      screen.getByLabelText('Llamada a herramienta: custom.tool'),
    ).toBeTruthy();
  });
  it('keeps default recipient accessible labels reactive and sends literal addresses', async () => {
    let store!: I18nStore;
    const onchange = vi.fn();
    render(Fixture, {
      props: {
        view: RecipientInput,
        viewProps: { recipients: [], onchange },
        snapshot: snapshot('en'),
        onstore: (next) => {
          store = next;
        },
      },
    });
    store.snapshot = snapshot('es');
    await tick();
    const input = screen.getByRole('textbox', { name: 'Para' });
    expect(input.getAttribute('placeholder')).toBe('Añade un destinatario…');
    await userEvent.type(input, 'person@example.com{Enter}');
    expect(onchange).toHaveBeenCalledWith([
      expect.objectContaining({ address: 'person@example.com', isValid: true }),
    ]);
  });
  it('localizes reaction kinds while preserving authorized callback identifiers', async () => {
    const onChange = vi.fn();
    render(Fixture, {
      props: {
        view: ReactionBar,
        viewProps: {
          reactions: [{ kind: 'like', count: 1200, selected: false }],
          onChange,
        },
        snapshot: snapshot('es'),
      },
    });
    const button = screen.getByRole('button', { name: /Me gusta/ });
    expect(screen.getByRole('group', { name: 'Reacciones' })).toBeTruthy();
    await userEvent.click(button);
    expect(onChange).toHaveBeenCalledWith('like', true);
  });
  it('respects explicit format locale and time zone while interface copy stays Spanish', () => {
    const at = '2026-01-01T01:15:00Z';
    render(Fixture, {
      props: {
        view: AccountCard,
        viewProps: {
          account: {
            id: 'a',
            name: 'Literal account',
            providerType: 'custom',
            isActive: true,
            unreadCount: 0,
            lastSyncAt: at,
          },
          formatLocale: 'en-GB',
          timeZone: 'UTC',
        },
        snapshot: snapshot('es'),
      },
    });
    expect(
      screen.getByText(
        `Última sincronización: ${new Date(at).toLocaleString('en-GB', { timeZone: 'UTC' })}`,
      ),
    ).toBeTruthy();
  });
  it('chooses calendar-day presentation in the explicit user time zone', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T22:00:00Z'));
    try {
      render(Fixture, {
        props: {
          view: MessageCard,
          viewProps: {
            message: {
              id: 'calendar',
              type: 'email',
              date: '2026-01-01T01:00:00Z',
              senderName: 'Literal sender',
              senderAddress: 'person@example.com',
              subject: 'Literal subject',
              body: 'Literal body',
              isRead: true,
              isFlagged: false,
              hasAttachments: false,
            },
            formatLocale: 'en-GB',
            timeZone: 'America/Los_Angeles',
          },
          snapshot: snapshot('es'),
        },
      });
      expect(screen.getByText('31 Dec')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
  it('renders a stable fallback for malformed dates and invalid explicit format preferences', () => {
    render(Fixture, {
      props: {
        view: AccountCard,
        viewProps: {
          account: {
            id: 'invalid',
            name: 'Literal account',
            providerType: 'custom',
            isActive: true,
            unreadCount: 0,
            lastSyncAt: 'not-a-date',
          },
          formatLocale: 'invalid_locale',
          timeZone: 'Invalid/Zone',
        },
        snapshot: snapshot('es'),
      },
    });
    expect(screen.getByText('Última sincronización: –')).toBeTruthy();
  });
  it('localizes builtin provider schemas while preserving host labels and wire option values', async () => {
    const smtp = getMessagingProvider('smtp');
    if (!smtp) throw new Error('SMTP metadata is unavailable');
    const providers = [
      smtp,
      {
        id: 'custom',
        label: 'Literal provider',
        channel: 'email',
        available: true,
        configurationFields: [
          { id: 'customField', label: 'Literal host field', type: 'string' },
        ],
        credentialFields: [],
        endpointFields: [],
      },
    ];
    const before = JSON.stringify(providers);
    let store!: I18nStore;
    render(Fixture, {
      props: {
        view: MessagingSettingsPanel,
        viewProps: {
          personaId: 'p',
          providers,
          onSaveAccount: vi.fn(),
          accounts: [],
          endpoints: [],
          routes: [],
        },
        snapshot: snapshot('en'),
        onstore: (next) => {
          store = next;
        },
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Add account' }));
    await userEvent.selectOptions(screen.getByLabelText('Provider'), 'smtp');
    expect(screen.getByLabelText('Mail server')).toBeTruthy();
    store.snapshot = snapshot('es');
    await tick();
    expect(screen.getByLabelText('Servidor de correo')).toBeTruthy();
    const tls = screen.getByLabelText('Usar TLS');
    expect(
      Array.from((tls as HTMLSelectElement).options).map((option) => [
        option.value,
        option.text,
      ]),
    ).toEqual([
      ['', 'Seleccionar…'],
      ['true', 'Sí'],
      ['false', 'No'],
    ]);
    await userEvent.selectOptions(screen.getByLabelText('Proveedor'), 'custom');
    expect(screen.getByLabelText('Literal host field')).toBeTruthy();
    expect(JSON.stringify(providers)).toBe(before);
  });
  it('preserves plain Messages callback diagnostics and localizes the assistant feedback', () => {
    const es = snapshot('es');
    const t = (key: string, variables: Record<string, unknown> = {}) =>
      (es.messages[key] ?? key).replace(/\{([^}]+)\}/g, (_match, name) =>
        String(variables[name] ?? `{${name}}`),
      );
    expect(messagingFeedback('Port is required in configuration.', t)).toBe(
      'Port is required in configuration.',
    );
    expect(messagingFeedback(new Error('Draft not found.'), t)).toBe(
      'Draft not found.',
    );
    expect(messagingFeedback('Opaque host diagnostics', t)).toBe(
      'Opaque host diagnostics',
    );
    expect(feedbackText('The assistant request failed (429).', t)).toBe(
      'La solicitud al asistente falló (429).',
    );
    // The host's fixed sentences for this Mac's built-in AI, as it writes them.
    const sentences = chat.messages.filter(
      ({ key, locale }) =>
        locale === 'en' && key.startsWith('chat.route_feedback.built_in_ai_'),
    );
    expect(sentences).toHaveLength(7);
    for (const { template } of sentences) {
      expect(feedbackText(template, t)).not.toBe(template);
      expect(feedbackText(template, t)).toContain('Mac');
    }
    expect(feedbackText('Adding literal.table', t)).toBe(
      'Añadiendo literal.table',
    );
  });
  it('reformats a visible upload validation notice after switching locale without changing file names', async () => {
    let store!: I18nStore;
    const { container } = render(Fixture, {
      props: {
        view: FileUpload,
        viewProps: { maxSize: 1, onupload: vi.fn() },
        snapshot: snapshot('en'),
        onstore: (next) => {
          store = next;
        },
      },
    });
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('File input is missing');
    await userEvent.upload(
      input,
      new File(['large'], 'Literal {name}.txt', { type: 'text/plain' }),
    );
    expect(screen.getByRole('alert').textContent).toContain(
      'The selected files exceed the 1 B limit: Literal {name}.txt',
    );
    store.snapshot = snapshot('es');
    await tick();
    expect(screen.getByRole('alert').textContent).toContain(
      'Los archivos seleccionados superan el límite de 1 B: Literal {name}.txt',
    );
  });
  it('selects whole CLDR plural messages and resolves generated feedback without touching arbitrary text', () => {
    const es = snapshot('es');
    const t = (key: string, vars: Record<string, string | number> = {}) =>
      (es.messages[key] ?? key).replace(/\{([^}]+)\}/g, (_match, name) =>
        String(vars[name] ?? `{${name}}`),
      );
    expect(
      [0, 1, 2].map((count) =>
        t(pluralKey('chat.thread_panel.replies', count, 'es'), { count }),
      ),
    ).toEqual(['0 respuestas', '1 respuesta', '2 respuestas']);
    expect(pluralKey('chat.thread_panel.replies', 0, 'ar')).toBe(
      'chat.thread_panel.replies_other',
    );
    expect(feedbackText('Sending…', t)).toBe('Enviando…');
    expect(
      feedbackText('Thinking this through · Custom step (1/3) · note', t),
    ).toBe('Analizando · Custom step (1/3) · note');
    expect(feedbackText('Keep literal host diagnostics', t)).toBe(
      'Keep literal host diagnostics',
    );
  });
});

it('formats the fractional tool duration and explicit session count locale independently of UI language', () => {
  render(Fixture, {
    props: {
      view: ToolCallDisplay,
      viewProps: {
        toolCall: {
          toolCallId: 'duration',
          toolName: 'host.compute',
          status: 'success',
          arguments: {},
          duration: 12.5,
        },
      },
      snapshot: snapshot('es'),
    },
  });
  expect(screen.getByText('12,5 ms')).toBeInTheDocument();
  expect(screen.getByText('host.compute')).toBeInTheDocument();

  render(Fixture, {
    props: {
      view: AgentSessionPanel,
      viewProps: {
        formatLocale: 'es-u-nu-arab',
        sessions: [
          {
            id: 'session',
            agentId: 'raw-agent',
            agentName: 'Host agent',
            status: 'active',
            messageCount: 1200,
            allowedTools: ['host.one', 'host.two', 'host.three', 'host.four'],
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
        onselectsession: vi.fn(),
      },
      snapshot: snapshot('es'),
    },
  });
  expect(
    screen.getByText(
      `${new Intl.NumberFormat('es-u-nu-arab').format(1200)} mensajes`,
    ),
  ).toBeInTheDocument();
  expect(screen.getByText('+١')).toBeInTheDocument();
  expect(screen.getByText('host.one')).toBeInTheDocument();
});

it('formats the runtime file preview without rewriting selected names or its MIME classification', async () => {
  let store!: I18nStore;
  const picked = [
    new File([new Uint8Array(512)], 'Literal {log}.txt', {
      type: 'text/plain',
    }),
    new File(['x'], 'Image.png', { type: 'image/png' }),
    new File(['x'], 'Video.webm', { type: 'video/webm' }),
    new File(['x'], 'Audio.wav', { type: 'audio/wav' }),
    new File(['x'], 'Document.pdf', { type: 'application/pdf' }),
  ];
  const { container } = render(Fixture, {
    props: {
      view: FileUpload,
      viewProps: { onupload: vi.fn() },
      snapshot: snapshot('en'),
      onstore: (next) => {
        store = next;
      },
    },
  });
  await userEvent.upload(
    container.querySelector<HTMLInputElement>('input[type="file"]')!,
    picked,
  );
  const labels = () =>
    [...container.querySelectorAll('.smrt-file-upload__file-icon')].map(
      (node) => node.textContent,
    );
  expect(labels()).toEqual(['file', 'img', 'vid', 'aud', 'pdf']);
  store.snapshot = snapshot('es');
  await tick();
  expect(labels()).toEqual(['archivo', 'img', 'víd', 'aud', 'pdf']);
  expect(screen.getByText('512 B')).toBeInTheDocument();
  for (const file of picked)
    expect(screen.getByText(file.name)).toBeInTheDocument();
});

it('formats visible unread caps and genuine count labels while preserving caller formats', () => {
  const room = { ...chatRoomsFixture.rooms[0], unreadCount: 120 };
  const second = { ...chatRoomsFixture.rooms[1], unreadCount: 3 };
  const alternateDigits = { ...snapshot('es'), locale: 'es-u-nu-arab' };
  const textOf = (container: HTMLElement) =>
    [...container.querySelectorAll('[data-smrt-part="badge"]')].map((node) =>
      node.textContent?.trim(),
    );
  const list = render(Fixture, {
    props: {
      view: RoomList,
      viewProps: {
        rooms: [room, second],
        onselectroom: vi.fn(),
        formatLocale: alternateDigits.locale,
      },
      snapshot: snapshot('es'),
    },
  });
  expect(textOf(list.container)).toEqual(['٩٩+', '٣']);
  expect(
    list.container
      .querySelector('[data-smrt-part="badge"]')
      ?.getAttribute('aria-label'),
  ).toContain('١٢٠');

  const tabs = render(Fixture, {
    props: {
      view: ChatTabList,
      viewProps: {
        tabs: [room, second].map((item) => ({
          roomId: item.id,
          room: item,
          unreadCount: item.unreadCount,
          isMinimized: true,
        })),
        onselect: vi.fn(),
        onclose: vi.fn(),
      },
      snapshot: alternateDigits,
    },
  });
  expect(textOf(tabs.container)).toEqual(['٩٩+', '٣']);
  expect(
    tabs.container
      .querySelector('[data-smrt-part="badge"]')
      ?.getAttribute('aria-label'),
  ).toContain('١٢٠');

  const header = render(Fixture, {
    props: {
      view: RoomHeader,
      viewProps: { room, participantCount: 12, onshowmembers: vi.fn() },
      snapshot: alternateDigits,
    },
  });
  expect(
    header.container.querySelector('[data-smrt-part="count"]')?.textContent,
  ).toBe('١٢');
  expect(
    header.container.querySelector('button')?.getAttribute('aria-label'),
  ).toContain('١٢');

  const receipts = render(Fixture, {
    props: {
      view: ReadReceipts,
      viewProps: {
        readBy: Array.from({ length: 7 }, (_, i) => ({ name: `Host ${i}` })),
        totalParticipants: 12,
      },
      snapshot: alternateDigits,
    },
  });
  expect(
    receipts.container.querySelector('[data-smrt-part="count"]')?.textContent,
  ).toBe('٧');
  expect(
    receipts.container
      .querySelector('[aria-label]')
      ?.getAttribute('aria-label'),
  ).toContain('١٢');
});

it('formats a live description character limit without coercing the input or shrinking its limit', async () => {
  render(Fixture, {
    props: {
      view: RoomCreateDialog,
      viewProps: { isOpen: true, onclose: vi.fn(), oncreate: vi.fn() },
      snapshot: { ...snapshot('es'), locale: 'es-u-nu-arab' },
    },
  });
  const textarea =
    document.querySelector<HTMLTextAreaElement>('#room-description')!;
  expect(textarea.maxLength).toBe(500);
  await fireEvent.input(textarea, { target: { value: 'ABC' } });
  expect(textarea).toHaveValue('ABC');
  expect(screen.getByText('٣/٥٠٠')).toBeInTheDocument();
});

it('uses the actual playground message input default and keeps explicit host placeholder literals', async () => {
  const entry = playground.entries.find((item) => item.id === 'message-input')!;
  const { default: view } = await entry.loadComponent();
  const stock = render(Fixture, {
    props: { view, viewProps: entry.props, snapshot: snapshot('es') },
  });
  const defaultPlaceholder =
    stock.container.querySelector('textarea')?.placeholder;
  expect(defaultPlaceholder).toBe(
    snapshot('es').messages['chat.messageinput.type_a_message'],
  );
  expect(
    screen.getByText('The editorial checklist is ready for review.'),
  ).toBeInTheDocument();
  const explicit = render(Fixture, {
    props: {
      view,
      viewProps: { ...entry.props, placeholder: 'Reply to Editorial Ops…' },
      snapshot: snapshot('es'),
    },
  });
  expect(explicit.container.querySelector('textarea')?.placeholder).toBe(
    'Reply to Editorial Ops…',
  );
});
