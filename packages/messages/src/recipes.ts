import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Email } from './models/Email.js';
import { EmailAccount } from './models/EmailAccount.js';
import { SlackAccount } from './models/SlackAccount.js';
import { SlackMessage } from './models/SlackMessage.js';
import { UserNotification } from './models/UserNotification.js';

/** Email reading and composing with application-owned transport. */
export class MailboxRecipe extends SmrtRecipe {
  static id = 'messages.mailbox';
  static label = 'Mailbox';
  static labelKey = 'messages.recipe.mailbox';
  static summary = 'Read and compose email from your connected accounts.';
  static summaryKey =
    'messages.recipe.read_and_compose_email_from_your_connected_accounts';
  static synonyms = ['email', 'inbox', 'mail'];
  static group = {
    id: 'messages',
    label: 'Messaging',
    labelKey: 'messages.recipe.messaging',
    summary: 'Choose email and personal updates independently.',
    summaryKey:
      'messages.recipe.choose_email_and_personal_updates_independently',
  };
  static section = {
    id: 'messages',
    label: 'Messaging',
    labelKey: 'messages.recipe.messaging',
    icon: 'folder',
    description: 'Read email and keep up with updates addressed to you.',
    descriptionKey:
      'messages.recipe.read_email_and_keep_up_with_updates_addressed_to_you',
  };
  static models = [Email, EmailAccount];
  static runtime = 'both' as const;
  static surfaces = [
    {
      kind: 'route',
      path: '/messages/mailbox',
      export: '@happyvertical/smrt-messages/svelte#MessageList',
      label: 'Mailbox',
      labelKey: 'messages.recipe.mailbox',
    },
    {
      kind: 'playground',
      export: '@happyvertical/smrt-messages/svelte#MailboxDemo',
      label: 'Mailbox with mocked sending',
      labelKey: 'messages.recipe.mailbox_with_mocked_sending',
    },
  ] as const;
  static providers = [
    {
      id: 'email-inbox',
      kind: 'email',
      options: ['imap', 'pop3', 'gmail', 'jmap'],
      required: true,
    },
    {
      id: 'email-send',
      kind: 'email',
      options: ['smtp', 'gmail'],
      required: false,
    },
  ];
  static demoSeed = {
    data: {
      accounts: [
        {
          id: 'demo-account',
          name: 'Demo Inbox',
          providerType: 'email',
          email: 'you@example.com',
          isActive: true,
        },
      ],
      messages: [
        {
          id: 'demo-welcome',
          type: 'email',
          accountId: 'demo-account',
          subject: 'Welcome to your mailbox',
          body: 'Fictional mail. Sending is mocked; nothing leaves this browser.',
          senderName: 'Demo colleague',
          senderAddress: 'colleague@example.com',
          recipientAddresses: [{ address: 'you@example.com' }],
          date: '2026-01-01T12:00:00Z',
          isRead: false,
          isFlagged: false,
          hasAttachments: false,
        },
      ],
    },
  };
  static nav = [
    {
      label: 'Mailbox',
      labelKey: 'messages.recipe.mailbox',
      model: Email,
      key: 'mailbox',
      icon: 'folder',
      noun: 'email',
      nounKey: 'messages.recipe.email',
      description: 'Read email from your connected accounts.',
      descriptionKey: 'messages.recipe.read_email_from_your_connected_accounts',
    },
    {
      label: 'Failed sends',
      labelKey: 'messages.recipe.failed_sends',
      model: Email,
      key: 'failed-sends',
      icon: 'fileText',
      noun: 'email',
      nounKey: 'messages.recipe.email',
      description: 'Review email whose last send attempt failed.',
      descriptionKey:
        'messages.recipe.review_email_whose_last_send_attempt_failed',
      filter: { field: 'sendStatus', value: 'failed' },
    },
  ];
  static help = './help/mailbox.md';
  static options = {
    Email: {
      fields: {
        created_at: {
          help: 'When this email was first recorded.',
          helpKey: 'messages.recipe.when_this_email_was_first_recorded',
        },
        updated_at: {
          help: 'When this email record was last changed.',
          helpKey: 'messages.recipe.when_this_email_record_was_last_changed',
        },
      },
    },
    EmailAccount: {
      fields: {
        created_at: {
          help: 'When this mailbox connection was first recorded.',
          helpKey:
            'messages.recipe.when_this_mailbox_connection_was_first_recorded',
        },
        updated_at: {
          help: 'When this mailbox connection was last changed.',
          helpKey:
            'messages.recipe.when_this_mailbox_connection_was_last_changed',
        },
      },
    },
  } as const;
}

/** Recipient-scoped in-app notification bell. */
export class NotificationsRecipe extends SmrtRecipe {
  static id = 'messages.notifications';
  static label = 'Notifications';
  static labelKey = 'messages.recipe.notifications';
  static summary = 'See updates addressed to you and mark them read.';
  static summaryKey =
    'messages.recipe.see_updates_addressed_to_you_and_mark_them_read';
  static synonyms = ['alerts', 'notification bell'];
  static group = {
    id: 'messages',
    label: 'Messaging',
    labelKey: 'messages.recipe.messaging',
    summary: 'Choose email and personal updates independently.',
    summaryKey:
      'messages.recipe.choose_email_and_personal_updates_independently',
  };
  static section = {
    id: 'messages',
    label: 'Messaging',
    labelKey: 'messages.recipe.messaging',
    icon: 'folder',
    description: 'Read email and keep up with updates addressed to you.',
    descriptionKey:
      'messages.recipe.read_email_and_keep_up_with_updates_addressed_to_you',
  };
  static models = [UserNotification];
  static runtime = 'both' as const;
  static surfaces = [
    {
      kind: 'shell-widget',
      slot: 'header.end',
      export: '@happyvertical/smrt-svelte/notifications#NotificationBell',
      label: 'Notifications',
      labelKey: 'messages.recipe.notifications',
    },
  ] as const;
  static providers = [
    {
      id: 'notifications',
      kind: 'notifications',
      options: ['user-notification-service'],
      required: true,
    },
  ];
  static demoSeed = {
    data: {
      items: [
        {
          id: 'demo-notification',
          title: 'You were mentioned',
          body: 'A fictional update for the demo user.',
          occurredAt: '2026-01-01T12:00:00Z',
          severity: 'info',
          readAt: null,
        },
      ],
    },
  };
  // Recipient-scoped reads use the bell provider, never generated model routes.
  static nav = [];
  static help = './help/notifications.md';
}

/** Slack messages from connected workspaces, read by channel and thread. */
export class SlackRecipe extends SmrtRecipe {
  static id = 'messages.slack';
  static label = 'Slack';
  static labelKey = 'messages.recipe.slack';
  static summary = 'Read Slack messages from your connected workspaces.';
  static summaryKey =
    'messages.recipe.read_slack_messages_from_your_connected_workspaces';
  static synonyms = [
    'slack',
    'slack messages',
    'slack channels',
    'workspace chat',
    'team chat',
  ];
  static group = {
    id: 'messages',
    label: 'Messaging',
    labelKey: 'messages.recipe.messaging',
    summary: 'Choose email and personal updates independently.',
    summaryKey:
      'messages.recipe.choose_email_and_personal_updates_independently',
  };
  static section = {
    id: 'messages',
    label: 'Messaging',
    labelKey: 'messages.recipe.messaging',
    icon: 'folder',
    description: 'Read email and keep up with updates addressed to you.',
    descriptionKey:
      'messages.recipe.read_email_and_keep_up_with_updates_addressed_to_you',
  };
  static models = [SlackMessage, SlackAccount];
  static nav = [
    {
      label: 'Slack messages',
      labelKey: 'messages.recipe.slack_messages',
      model: SlackMessage,
      key: 'slack-messages',
      icon: 'folder',
      noun: 'message',
      nounKey: 'messages.recipe.message',
      description: 'Read messages from your connected workspaces by channel.',
      descriptionKey:
        'messages.recipe.read_messages_from_your_connected_workspaces_by_channel',
    },
    {
      label: 'Slack workspaces',
      labelKey: 'messages.recipe.slack_workspaces',
      model: SlackAccount,
      icon: 'users',
      noun: 'workspace',
      nounKey: 'messages.recipe.workspace',
      description: 'The workspaces your application is connected to.',
      descriptionKey:
        'messages.recipe.the_workspaces_your_application_is_connected_to',
    },
  ];
  static help = './help/slack.md';
  static options = {
    SlackMessage: {
      fields: {
        channelName: {
          label: 'Channel',
          labelKey: 'messages.recipe.channel',
          order: 1,
        },
        body: {
          label: 'Message',
          labelKey: 'messages.recipe.message_2',
          order: 2,
        },
        threadId: {
          label: 'Thread',
          labelKey: 'messages.recipe.thread',
          order: 3,
        },
        sendStatus: {
          label: 'Sent status',
          labelKey: 'messages.recipe.sent_status',
          order: 4,
        },
        accountId: {
          label: 'Workspace',
          labelKey: 'messages.recipe.workspace_2',
          order: 5,
        },
        fromName: {
          label: 'From',
          labelKey: 'messages.recipe.from',
          visibility: 'advanced',
        },
        fromAddress: { visibility: 'advanced' },
        toAddresses: { visibility: 'advanced' },
        subject: { visibility: 'advanced' },
        date: { visibility: 'advanced' },
        isRead: { visibility: 'advanced' },
        isFlagged: { visibility: 'advanced' },
        isEdited: {
          label: 'Edited',
          labelKey: 'messages.recipe.edited',
          visibility: 'advanced',
        },
        messageType: {
          label: 'Message kind',
          labelKey: 'messages.recipe.message_kind',
          visibility: 'advanced',
        },
        reactions: { visibility: 'advanced' },
        hasAttachments: { visibility: 'advanced' },
        channelId: { visibility: 'advanced' },
        sentAt: { visibility: 'advanced' },
        sendError: { visibility: 'advanced' },
        scheduledSendAt: { visibility: 'advanced' },
        inReplyToMessageId: {
          label: 'Replying to',
          labelKey: 'messages.recipe.replying_to',
          visibility: 'advanced',
        },
        personaId: { visibility: 'advanced' },
        endpointId: { visibility: 'advanced' },
        retryCount: { visibility: 'hidden' },
        maxRetries: { visibility: 'hidden' },
        size: { visibility: 'hidden' },
        correlationId: { visibility: 'hidden' },
        slackTs: { visibility: 'hidden' },
        slackThreadTs: { visibility: 'hidden' },
        blocks: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
        tenantId: { visibility: 'hidden' },
        created_at: {
          help: 'When this message was first recorded.',
          helpKey: 'messages.recipe.when_this_message_was_first_recorded',
        },
        updated_at: {
          help: 'When this message record was last changed.',
          helpKey: 'messages.recipe.when_this_message_record_was_last_changed',
        },
      },
    },
    SlackAccount: {
      fields: {
        name: { order: 1 },
        workspaceName: {
          label: 'Workspace',
          labelKey: 'messages.recipe.workspace_2',
          order: 2,
        },
        isActive: {
          label: 'Enabled',
          labelKey: 'messages.recipe.enabled',
          order: 3,
        },
        lastSyncAt: {
          label: 'Last checked',
          labelKey: 'messages.recipe.last_checked',
          order: 4,
        },
        workspaceId: { visibility: 'advanced' },
        credentialSecretId: { visibility: 'hidden' },
        settings: { visibility: 'hidden' },
        botUserId: {
          label: 'Bot user',
          labelKey: 'messages.recipe.bot_user',
          visibility: 'advanced',
        },
        providerType: { visibility: 'advanced' },
        channelType: { visibility: 'advanced' },
        configuration: { visibility: 'advanced' },
        tenantId: { visibility: 'hidden' },
        created_at: {
          help: 'When this workspace connection was first recorded.',
          helpKey:
            'messages.recipe.when_this_workspace_connection_was_first_recorded',
        },
        updated_at: {
          help: 'When this workspace connection was last changed.',
          helpKey:
            'messages.recipe.when_this_workspace_connection_was_last_changed',
        },
      },
    },
  } as const;
}
