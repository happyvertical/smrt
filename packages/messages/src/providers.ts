import type { EmailClient, GetEmailClientOptions } from '@happyvertical/email';
import type { Account } from './models/Account.js';
import type { NotificationSmsOptions } from './notification-sms.js';
import { TelegramSender } from './senders/TelegramSender.js';
import { ZulipSender } from './senders/ZulipSender.js';
import type {
  MessageClientFactory,
  MessageSenderInterface,
  MessagingChannel,
} from './types.js';

export type MessagingProviderFieldType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'select'
  | 'url'
  | 'email'
  | 'password';

export interface MessagingProviderField {
  id: string;
  label: string;
  /** Optional shipped interface key; host-owned labels remain literal when absent. */
  labelKey?: string;
  type: MessagingProviderFieldType;
  required?: boolean;
  description?: string;
  placeholder?: string;
  options?: Array<{ value: string; label: string; labelKey?: string }>;
}

/** Public setup contract. Credential values are never represented here. */
export interface MessagingProviderDefinition {
  id: string;
  label: string;
  /** Optional shipped interface key; host-owned labels remain literal when absent. */
  labelKey?: string;
  channel: MessagingChannel;
  available: boolean;
  configurationFields: MessagingProviderField[];
  credentialFields: MessagingProviderField[];
  endpointFields: MessagingProviderField[];
  createSender?: (account: Account) => Promise<MessageSenderInterface>;
  /** Explicit server registration for the protected SMS outbox. */
  createSmsTransport?: () => NotificationSmsOptions['transport'];
  /**
   * Creates the SDK email client for this provider. Absent on the builtin
   * metadata-only definitions — registered by the explicit
   * `@happyvertical/smrt-messages/providers/email` entry point so the
   * @happyvertical/email SDK (googleapis/nodemailer) never enters
   * provider-neutral consumer bundles (#1979).
   */
  createEmailClient?: (options: GetEmailClientOptions) => Promise<EmailClient>;
  /**
   * Creates the SDK message client (Slack, Twitter, …) for this provider.
   * Registered by the matching `@happyvertical/smrt-messages/providers/*`
   * entry point; absent until that entry is imported.
   */
  createMessageClient?: MessageClientFactory;
}

/**
 * Function-valued definition keys. Stripped by MessagingSettingsService before
 * definitions are serialized to setup UIs.
 */
export type MessagingProviderFunctionKey =
  | 'createSender'
  | 'createSmsTransport'
  | 'createEmailClient'
  | 'createMessageClient';

const REGISTRY_KEY = Symbol.for('smrt.messaging.providers');

function registry(): Map<string, MessagingProviderDefinition> {
  const root = globalThis as typeof globalThis & {
    [REGISTRY_KEY]?: Map<string, MessagingProviderDefinition>;
  };
  root[REGISTRY_KEY] ??= new Map();
  return root[REGISTRY_KEY];
}

export function registerMessagingProvider(
  provider: MessagingProviderDefinition,
): () => void {
  registry().set(provider.id, provider);
  return () => registry().delete(provider.id);
}

export function getMessagingProvider(
  id: string,
): MessagingProviderDefinition | undefined {
  ensureBuiltinMessagingProvidersRegistered();
  return registry().get(id);
}

export function listMessagingProviders(
  options: { includeUnavailable?: boolean } = {},
) {
  ensureBuiltinMessagingProvidersRegistered();
  return [...registry().values()].filter(
    (provider) => options.includeUnavailable || provider.available,
  );
}

let builtinsRegistered = false;

/**
 * Registers a builtin definition only when its id is still absent.
 *
 * The registry lives on globalThis (survives HMR and duplicate module
 * instances) while the `builtinsRegistered` flag is module-scoped, so a
 * second module instance re-runs this function against a registry that may
 * already hold upgraded definitions — e.g. the functional client hooks
 * registered by the explicit `providers/*` entry points (#1979). Builtins
 * therefore only fill gaps; they never overwrite an existing definition.
 */
function registerBuiltinMessagingProvider(
  provider: MessagingProviderDefinition,
): void {
  if (registry().has(provider.id)) return;
  registerMessagingProvider(provider);
}

export function ensureBuiltinMessagingProvidersRegistered(): void {
  if (builtinsRegistered) return;
  builtinsRegistered = true;

  const phoneNumber: MessagingProviderField = {
    id: 'to',
    label: 'Phone number',
    labelKey: 'messages.provider.phone_number',
    type: 'string',
    required: true,
  };
  registerBuiltinMessagingProvider({
    id: 'telnyx',
    label: 'Telnyx',
    channel: 'sms',
    available: false,
    configurationFields: [{ ...phoneNumber, id: 'from' }],
    credentialFields: [
      {
        id: 'apiKey',
        label: 'API key',
        labelKey: 'messages.provider.api_key',
        type: 'password',
        required: true,
      },
    ],
    endpointFields: [phoneNumber],
  });

  const emailEndpoint: MessagingProviderField[] = [
    {
      id: 'email',
      label: 'Email address',
      labelKey: 'messages.provider.email_address',
      type: 'email',
      required: true,
    },
  ];
  const serverConfiguration: MessagingProviderField[] = [
    {
      id: 'email',
      label: 'From address',
      labelKey: 'messages.provider.from_address',
      type: 'email',
      required: true,
    },
    {
      id: 'host',
      label: 'Mail server',
      labelKey: 'messages.provider.mail_server',
      type: 'string',
      required: true,
    },
    {
      id: 'port',
      label: 'Port',
      labelKey: 'messages.provider.port',
      type: 'number',
      required: true,
    },
    {
      id: 'secure',
      label: 'Use TLS',
      labelKey: 'messages.provider.use_tls',
      type: 'select',
      options: [
        { value: 'true', label: 'Yes', labelKey: 'messages.provider.yes' },
        { value: 'false', label: 'No', labelKey: 'messages.provider.no' },
      ],
    },
  ];
  const passwordCredentials: MessagingProviderField[] = [
    {
      id: 'username',
      label: 'Username',
      labelKey: 'messages.provider.username',
      type: 'string',
      required: true,
    },
    {
      id: 'password',
      label: 'Password',
      labelKey: 'messages.provider.password',
      type: 'password',
      required: true,
    },
  ];

  for (const id of ['smtp', 'imap', 'pop3'] as const) {
    registerBuiltinMessagingProvider({
      id,
      label: id.toUpperCase(),
      channel: 'email',
      // IMAP/POP3 remain registered for existing receive/sync accounts but are
      // not valid outbound transports.
      available: id === 'smtp',
      configurationFields: serverConfiguration,
      credentialFields: passwordCredentials,
      endpointFields: emailEndpoint,
    });
  }

  // JMAP (RFC 8620/8621): receive and sync only. Mailbox changes arrive through
  // the server's change feed (see `EmailAccount.syncChanges()`); sending stays
  // on SMTP, so JMAP is not offered as an outbound transport.
  registerBuiltinMessagingProvider({
    id: 'jmap',
    label: 'JMAP',
    labelKey: 'messages.provider.jmap',
    channel: 'email',
    available: false,
    configurationFields: [
      {
        id: 'email',
        label: 'Mailbox address',
        labelKey: 'messages.provider.mailbox_address',
        type: 'email',
        required: true,
      },
      {
        id: 'url',
        label: 'Mail server URL',
        labelKey: 'messages.provider.mail_server_url',
        type: 'string',
        required: true,
      },
    ],
    credentialFields: [
      {
        id: 'username',
        label: 'Username',
        labelKey: 'messages.provider.username',
        type: 'string',
      },
      {
        id: 'password',
        label: 'Password',
        labelKey: 'messages.provider.password',
        type: 'password',
      },
      {
        id: 'token',
        label: 'Access token',
        labelKey: 'messages.provider.access_token',
        type: 'password',
      },
    ],
    endpointFields: emailEndpoint,
  });

  registerBuiltinMessagingProvider({
    id: 'gmail',
    label: 'Gmail',
    labelKey: 'messages.provider.gmail',
    channel: 'email',
    available: true,
    configurationFields: [
      {
        id: 'email',
        label: 'From address',
        labelKey: 'messages.provider.from_address',
        type: 'email',
        required: true,
      },
    ],
    credentialFields: [
      {
        id: 'clientId',
        label: 'OAuth client ID',
        labelKey: 'messages.provider.oauth_client_id',
        type: 'string',
        required: true,
      },
      {
        id: 'clientSecret',
        label: 'OAuth client secret',
        labelKey: 'messages.provider.oauth_client_secret',
        type: 'password',
        required: true,
      },
      {
        id: 'refreshToken',
        label: 'OAuth refresh token',
        labelKey: 'messages.provider.oauth_refresh_token',
        type: 'password',
        required: true,
      },
      {
        id: 'accessToken',
        label: 'OAuth access token',
        labelKey: 'messages.provider.oauth_access_token',
        type: 'password',
      },
    ],
    endpointFields: emailEndpoint,
  });

  registerBuiltinMessagingProvider({
    id: 'zulip',
    label: 'Zulip',
    labelKey: 'messages.provider.zulip',
    channel: 'zulip',
    available: true,
    configurationFields: [
      {
        id: 'site',
        label: 'Zulip site URL',
        labelKey: 'messages.provider.zulip_site_url',
        type: 'url',
        required: true,
      },
      {
        id: 'email',
        label: 'Bot email',
        labelKey: 'messages.provider.bot_email',
        type: 'email',
        required: true,
      },
    ],
    credentialFields: [
      {
        id: 'apiKey',
        label: 'Bot API key',
        labelKey: 'messages.provider.bot_api_key',
        type: 'password',
        required: true,
      },
    ],
    endpointFields: [
      {
        id: 'type',
        label: 'Destination type',
        labelKey: 'messages.provider.destination_type',
        type: 'select',
        required: true,
        options: [
          {
            value: 'stream',
            label: 'Stream',
            labelKey: 'messages.provider.stream',
          },
          {
            value: 'private',
            label: 'Private message',
            labelKey: 'messages.provider.private_message',
          },
        ],
      },
      {
        id: 'to',
        label: 'Stream or recipient',
        labelKey: 'messages.provider.stream_or_recipient',
        type: 'string',
        required: true,
      },
      {
        id: 'topic',
        label: 'Topic',
        labelKey: 'messages.provider.topic',
        type: 'string',
      },
    ],
    createSender: async (account) => new ZulipSender(account),
  });

  registerBuiltinMessagingProvider({
    id: 'telegram',
    label: 'Telegram',
    labelKey: 'messages.provider.telegram',
    channel: 'telegram',
    available: true,
    configurationFields: [],
    credentialFields: [
      {
        id: 'botToken',
        label: 'Bot token',
        labelKey: 'messages.provider.bot_token',
        type: 'password',
        required: true,
      },
    ],
    endpointFields: [
      {
        id: 'chatId',
        label: 'Chat ID',
        labelKey: 'messages.provider.chat_id',
        type: 'string',
        required: true,
      },
      {
        id: 'threadId',
        label: 'Topic/thread ID',
        labelKey: 'messages.provider.topic_thread_id',
        type: 'number',
      },
    ],
    createSender: async (account) => new TelegramSender(account),
  });

  registerBuiltinMessagingProvider({
    id: 'sms',
    label: 'SMS (provider required)',
    labelKey: 'messages.provider.sms_provider_required',
    channel: 'sms',
    available: false,
    configurationFields: [],
    credentialFields: [],
    endpointFields: [
      {
        id: 'phoneNumber',
        label: 'Phone number',
        labelKey: 'messages.provider.phone_number',
        type: 'string',
        required: true,
      },
    ],
  });
}
