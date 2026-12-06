import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import {
  MANAGE_MESSAGE_CREDENTIALS_PERMISSION,
  MANAGE_MESSAGE_ROUTES_PERMISSION,
  type MessagingAccountInput,
  type MessagingEndpointInput,
  type MessagingProviderDefinition,
  MessagingSettingsService,
  messagingPrincipalFromPermissions,
  registerMessagingProvider,
} from '../../../dist/index.js';
import {
  ComposeForm,
  MessagingSettingsPanel,
} from '../../../dist/svelte/index.js';
import { messageCatalog } from '../../i18n/catalog.js';
import EmailAccountManager from '../components/EmailAccountManager.svelte';
import EmailFilterManager from '../components/EmailFilterManager.svelte';
import MessageDetail from '../components/MessageDetail.svelte';
import MessageFilters from '../components/MessageFilters.svelte';
import MessageToolbar from '../components/MessageToolbar.svelte';
import MessageTypeBadge from '../components/MessageTypeBadge.svelte';
import type { EmailAccountData } from '../types.js';
import Harness from './Round34Harness.svelte';

function snapshot(locale: 'en' | 'es') {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((row) => row.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
      'fixture.configuration.label':
        locale === 'en' ? 'Limit' : 'Límite de conexión',
      'fixture.endpoint.label':
        locale === 'en' ? 'Address' : 'Dirección del destino',
    },
  };
}

const mounted: Array<ReturnType<typeof mount>> = [];
const registrations: Array<() => void> = [];
function render<Props extends object>(
  View: Component<Props>,
  props: NoInfer<Props>,
  locale: 'en' | 'es' = 'es',
) {
  const store = createI18nContext(snapshot(locale));
  const target = document.createElement('section');
  document.body.append(target);
  let context: Map<unknown, unknown> | undefined;
  mounted.push(
    mount(Harness, {
      target,
      props: {
        store,
        onContext: (next: Map<unknown, unknown>) => {
          context = next;
        },
      },
    }),
  );
  if (!context)
    throw new Error('Localization harness did not provide its context');
  mounted.push(mount(View, { target, props, context }));
  flushSync();
  return { store, target };
}

afterEach(async () => {
  for (const app of mounted.splice(0).reverse()) await unmount(app);
  for (const unregister of registrations.splice(0)) unregister();
  document.body.replaceChildren();
});

async function click(target: ParentNode, caption: string) {
  const button = [...target.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === caption,
  );
  expect(button, caption).toBeDefined();
  button?.click();
  await tick();
}

async function change(target: ParentNode, selector: string, value: string) {
  const element = target.querySelector<HTMLInputElement | HTMLSelectElement>(
    selector,
  );
  expect(element, selector).toBeDefined();
  if (!element) return;
  element.value = value;
  element.dispatchEvent(
    new Event(element instanceof HTMLSelectElement ? 'change' : 'input', {
      bubbles: true,
    }),
  );
  await tick();
}

async function submit(target: ParentNode) {
  const form = target.querySelector('form');
  expect(form).toBeTruthy();
  form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  await tick();
}

const provider: MessagingProviderDefinition = {
  id: 'r34-local',
  label: 'Local fixture',
  channel: 'email',
  available: true,
  configurationFields: [
    {
      id: 'limit',
      label: 'Limit',
      labelKey: 'fixture.configuration.label',
      required: true,
      type: 'number',
    },
  ],
  credentialFields: [
    { id: 'credentialLimit', label: 'Limit', required: true, type: 'string' },
    { id: 'other', label: 'Other', type: 'string' },
  ],
  endpointFields: [
    {
      id: 'address',
      label: 'Address',
      labelKey: 'fixture.endpoint.label',
      required: true,
      type: 'string',
    },
  ],
};

function settings() {
  return new MessagingSettingsService({
    db: {} as never,
    tenantId: 'fixture-tenant',
    principal: messagingPrincipalFromPermissions(
      [MANAGE_MESSAGE_CREDENTIALS_PERMISSION, MANAGE_MESSAGE_ROUTES_PERMISSION],
      { tenantId: 'fixture-tenant' },
    ),
    resolvePersonaTenantId: async () => 'fixture-tenant',
  });
}
const panel = {
  personaId: 'persona',
  accounts: [],
  endpoints: [],
  routes: [],
  providers: [provider],
};
const account = {
  id: 'account',
  name: 'Fixture email',
  providerType: 'imap' as const,
  email: 'fixture@example.test',
  isActive: true,
};

it('keeps two distinct custom types visible and preserves the selected raw type on locale changes', async () => {
  const onfilterchange = vi.fn();
  const { store, target } = render(
    MessageFilters,
    { availableTypes: ['email', 'telegram', 'zulip'], onfilterchange },
    'en',
  );
  const badges = ['telegram', 'zulip'].map((type) =>
    render(MessageTypeBadge, { type }, 'en'),
  );
  for (const locale of ['en', 'es'] as const) {
    store.snapshot = snapshot(locale);
    for (const badge of badges) badge.store.snapshot = snapshot(locale);
    await tick();
    expect(
      [...target.querySelectorAll('option')]
        .filter(({ value }) => ['telegram', 'zulip'].includes(value))
        .map((option) => option.text),
    ).toEqual(['telegram', 'zulip']);
    expect(badges[0].target.textContent).toContain('telegram');
    expect(badges[1].target.textContent).toContain('zulip');
  }
  const typeSelect = [...target.querySelectorAll('select')].find((select) =>
    select.querySelector('[value="zulip"]'),
  );
  if (!typeSelect) throw new Error('Type selector not found');
  typeSelect.value = 'zulip';
  typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
  expect(onfilterchange.mock.calls.at(-1)?.[0]).toEqual({ type: 'zulip' });
});

it.each([
  'Draft not found.',
  'Message not found.',
  'constructor',
  'toString',
])('renders the plain callback diagnostic %s literally', async (message) => {
  const { target } = render(ComposeForm, {
    onsend: () => {
      throw new Error(message);
    },
  });
  await submit(target);
  expect(target.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
    `No se pudo enviar el mensaje: ${message}`,
  );
});

it('localizes an actual service-produced endpoint validation refusal and keeps its diagnostic', async () => {
  registrations.push(registerMessagingProvider(provider));
  const service = settings();
  const onSaveEndpoint = vi.fn(async (input: MessagingEndpointInput) => {
    await service.saveEndpoint(input);
  });
  const { target, store } = render(
    MessagingSettingsPanel,
    { ...panel, onSaveEndpoint },
    'en',
  );
  await click(target, 'Add destination');
  await change(target, '#messaging-endpoint-provider', provider.id);
  await change(target, '#messaging-endpoint-label', 'Fixture destination');
  await submit(target);
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      'Address is required in the destination address.',
    ),
  );
  store.snapshot = snapshot('es');
  await tick();
  expect(target.querySelector('[role="alert"]')?.textContent).toContain(
    'Dirección del destino es obligatorio en la dirección de destino.',
  );
  expect(onSaveEndpoint.mock.calls[0][0].address).toEqual({});
  await expect(
    service.saveEndpoint(onSaveEndpoint.mock.calls[0][0]),
  ).rejects.toThrow('Address is required in endpoint.');
});

it('localizes the correct duplicate-label group and preserves matching plain settings text', async () => {
  registrations.push(registerMessagingProvider(provider));
  const service = settings();
  let owned = true;
  const onSaveAccount = vi.fn(async (input: MessagingAccountInput) => {
    if (!owned) throw new Error('Limit is required in configuration.');
    await service.saveAccount(input);
  });
  const { target } = render(MessagingSettingsPanel, {
    ...panel,
    accounts: [
      {
        id: 'existing',
        name: 'Current account',
        providerId: provider.id,
        channel: 'email',
        configuration: { limit: 2 },
        active: true,
        hasCredentials: true,
        ownerUserId: null,
        label: null,
        connectionStatus: null,
        statusMessage: null,
      },
    ],
    onSaveAccount,
  });
  target
    .querySelector<HTMLButtonElement>(
      '.smrt-messaging-settings-panel__list button',
    )
    ?.click();
  await tick();
  await change(target, '#account-secret-other', 'fixture-unused');
  await submit(target);
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      'Limit es obligatorio en las credenciales.',
    ),
  );
  expect(target.querySelector('[role="alert"]')?.textContent).not.toContain(
    'Límite de conexión',
  );
  owned = false;
  await submit(target);
  expect(target.querySelector('[role="alert"]')?.textContent).toContain(
    'Limit is required in configuration.',
  );
});

it('localizes the unavailable provider when editing the account that already uses it', async () => {
  const unavailable = {
    ...provider,
    id: 'r34-unavailable',
    available: false,
    configurationFields: [],
    credentialFields: [],
  };
  registrations.push(registerMessagingProvider(unavailable));
  const onSaveAccount = vi.fn(async (input: MessagingAccountInput) => {
    await settings().saveAccount(input);
  });
  const { target } = render(MessagingSettingsPanel, {
    ...panel,
    providers: [unavailable],
    onSaveAccount,
    accounts: [
      {
        id: 'existing',
        name: 'Unavailable account',
        providerId: unavailable.id,
        channel: 'email',
        configuration: {},
        active: true,
        hasCredentials: true,
        ownerUserId: null,
        label: null,
        connectionStatus: null,
        statusMessage: null,
      },
    ],
  });
  target
    .querySelector<HTMLButtonElement>(
      '.smrt-messaging-settings-panel__list button',
    )
    ?.click();
  await tick();
  await submit(target);
  await vi.waitFor(() =>
    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      'El proveedor «r34-unavailable» no está disponible.',
    ),
  );
});

it('keeps the password blank on edit and omits it unless a new value is supplied', async () => {
  const onsave = vi.fn(
    async (_data: Partial<EmailAccountData>, _id?: string) => {},
  );
  const { store, target } = render(
    EmailAccountManager,
    { accounts: [account], onsave },
    'en',
  );
  target
    .querySelector<HTMLElement>('.smrt-email-account-manager__mail-account')
    ?.click();
  await tick();
  const password = target.querySelector<HTMLInputElement>('#ea-password');
  expect(password?.placeholder).toBe('(unchanged)');
  store.snapshot = snapshot('es');
  await tick();
  expect(password?.placeholder).toBe('(sin cambios)');
  expect(password?.value).toBe('');
  target.querySelector<HTMLButtonElement>('.save-btn')?.click();
  await tick();
  expect(onsave.mock.calls[0]?.[0]).not.toHaveProperty('password');
  target
    .querySelector<HTMLElement>('.smrt-email-account-manager__mail-account')
    ?.click();
  await tick();
  await change(target, '#ea-password', 'fixture-password');
  target.querySelector<HTMLButtonElement>('.save-btn')?.click();
  await tick();
  expect(onsave.mock.calls[1]?.[0]).toMatchObject({
    password: 'fixture-password',
  });
});

it('localizes saved domain titles in both lists and retains the filter wire value', async () => {
  const onaddblacklist = vi.fn(
    async (_data: { type: string; pattern: string }) => {},
  );
  const { target } = render(EmailFilterManager, {
    whitelist: [{ id: 'allowed', type: 'domain', pattern: 'allow.test' }],
    blacklist: [{ id: 'blocked', type: 'domain', pattern: 'deny.test' }],
    onaddblacklist,
  });
  expect(
    target
      .querySelector('[data-smrt-part="icon"][title]')
      ?.getAttribute('title'),
  ).toBe('Dominio');
  [...target.querySelectorAll('button')]
    .find((button) => button.textContent?.includes('Lista de bloqueados'))
    ?.click();
  await tick();
  expect(
    target
      .querySelector('[data-smrt-part="icon"][title]')
      ?.getAttribute('title'),
  ).toBe('Dominio');
  target.querySelector<HTMLButtonElement>('.add-btn')?.click();
  await tick();
  await change(target, '#bl-type', 'domain');
  await change(target, '#bl-pattern', 'new.test');
  target.querySelector<HTMLButtonElement>('.save-btn')?.click();
  await tick();
  expect(onaddblacklist.mock.calls[0]?.[0]).toMatchObject({
    type: 'domain',
    pattern: 'new.test',
  });
});

it('uses active attachment, message count, and connection failure templates while retaining the legacy lookup', async () => {
  const message = {
    id: 'message-fixture',
    type: 'email',
    accountId: 'account',
    subject: 'Literal subject',
    body: 'Literal body',
    senderName: 'Sender',
    senderAddress: 'sender@example.test',
    recipientAddresses: [],
    isRead: true,
    isFlagged: false,
    hasAttachments: true,
    date: '2026-03-18T00:00:00Z',
  };
  const attachments = [
    { id: 'one', filename: 'One.txt', size: 1, contentType: 'text/plain' },
    { id: 'two', filename: 'Two.txt', size: 2, contentType: 'text/plain' },
  ];
  const detail = render(MessageDetail, { message, attachments });
  const toolbar = render(MessageToolbar, { selectedCount: 0, totalCount: 2 });
  const ontest = vi.fn(async () => ({
    success: false,
    error: 'Literal service detail',
  }));
  const manager = render(EmailAccountManager, { accounts: [account], ontest });
  const overrides = snapshot('es');
  expect(overrides.messages).toHaveProperty([
    'messages.email_account_manager.connection_failed',
  ]);
  const messages: Record<string, string> = overrides.messages;
  expect(messages['messages.messagedetail.attachments']).toBeUndefined();
  expect(messages['messages.messagetoolbar.messages']).toBeUndefined();
  Object.assign(messages, {
    'messages.detail.attachments_other': 'Archivos personalizados: {count}',
    'messages.toolbar.messages_other': 'Mensajes visibles: {count}',
    'messages.email_account_manager.connection_failure_detail':
      'Detalle de conexión: {message}',
    'messages.email_account_manager.connection_failed':
      'Caption intended only for legacy consumers',
  });
  for (const entry of [detail, toolbar, manager])
    entry.store.snapshot = overrides;
  await tick();
  manager.target.querySelector<HTMLButtonElement>('.test-btn')?.click();
  await tick();
  expect(detail.target.querySelector('h3')?.textContent).toBe(
    'Archivos personalizados: 2',
  );
  expect(toolbar.target.textContent).toContain('Mensajes visibles: 2');
  await vi.waitFor(() =>
    expect(manager.target.textContent).toContain(
      'Detalle de conexión: Literal service detail',
    ),
  );
  expect(manager.target.textContent).not.toContain(
    'Caption intended only for legacy consumers',
  );
});
