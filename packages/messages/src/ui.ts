/**
 * Messages Module UI Slot Declarations
 *
 * Defines UI extension points for the messages module.
 * UI components are implemented in the ./svelte subpath.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

export const MESSAGES_UI_SLOTS: Record<string, ModuleUISlot> = {
  'message-card': {
    id: 'message-card',
    label: 'Message Card',
    labelKey: 'messages.metadata.message_card',
    description: 'Single message row with type-adaptive rendering',
    descriptionKey:
      'messages.metadata.single_message_row_with_type_adaptive_rendering',
    icon: 'mail',
    category: 'display',
    order: 1,
    propsInterface: 'MessageCardProps',
  },
  'message-list': {
    id: 'message-list',
    label: 'Message List',
    labelKey: 'messages.metadata.message_list',
    description: 'Unified message list with selection and filtering',
    descriptionKey:
      'messages.metadata.unified_message_list_with_selection_and_filtering',
    icon: 'list',
    category: 'list',
    order: 2,
    propsInterface: 'MessageListProps',
  },
  'message-detail': {
    id: 'message-detail',
    label: 'Message Detail',
    labelKey: 'messages.metadata.message_detail',
    description: 'Full message view with type-adaptive sections',
    descriptionKey:
      'messages.metadata.full_message_view_with_type_adaptive_sections',
    icon: 'file-text',
    category: 'display',
    order: 3,
    propsInterface: 'MessageDetailProps',
  },
  'message-filters': {
    id: 'message-filters',
    label: 'Message Filters',
    labelKey: 'messages.metadata.message_filters',
    description: 'Filter and sort controls for message lists',
    descriptionKey:
      'messages.metadata.filter_and_sort_controls_for_message_lists',
    icon: 'filter',
    category: 'action',
    order: 4,
    propsInterface: 'MessageFiltersProps',
  },
  'account-list': {
    id: 'account-list',
    label: 'Account List',
    labelKey: 'messages.metadata.account_list',
    description: 'Account management list with sync status',
    descriptionKey:
      'messages.metadata.account_management_list_with_sync_status',
    icon: 'users',
    category: 'list',
    order: 5,
    propsInterface: 'AccountListProps',
  },
  'thread-view': {
    id: 'thread-view',
    label: 'Thread View',
    labelKey: 'messages.metadata.thread_view',
    description: 'Conversation thread with collapsible messages',
    descriptionKey:
      'messages.metadata.conversation_thread_with_collapsible_messages',
    icon: 'message-circle',
    category: 'display',
    order: 6,
    propsInterface: 'ThreadViewProps',
  },
  'compose-form': {
    id: 'compose-form',
    label: 'Compose Form',
    labelKey: 'messages.metadata.compose_form',
    description: 'Full message compose form with type-adaptive fields',
    descriptionKey:
      'messages.metadata.full_message_compose_form_with_type_adaptive_fields',
    icon: 'edit',
    category: 'action',
    order: 7,
    propsInterface: 'ComposeFormProps',
  },
  'reply-form': {
    id: 'reply-form',
    label: 'Reply Form',
    labelKey: 'messages.metadata.reply_form',
    description: 'Inline reply form with quoted original',
    descriptionKey: 'messages.metadata.inline_reply_form_with_quoted_original',
    icon: 'reply',
    category: 'action',
    order: 8,
    propsInterface: 'ReplyFormProps',
  },
  'messaging-settings': {
    id: 'messaging-settings',
    label: 'Messaging Settings',
    labelKey: 'messages.metadata.messaging_settings',
    description: 'Schema-driven accounts, destinations, and persona routes',
    descriptionKey:
      'messages.metadata.schema_driven_accounts_destinations_and_persona_routes',
    icon: 'settings',
    category: 'action',
    order: 9,
    propsInterface: 'MessagingSettingsPanelProps',
  },
};

export const MESSAGES_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-messages',
  displayName: 'Messages',
  displayNameKey: 'messages.metadata.messages',
  description:
    'Unified multi-channel messaging: email, Slack, Twitter, and more',
  descriptionKey:
    'messages.metadata.unified_multi_channel_messaging_email_slack_twitter_and_more',
  uiSlots: MESSAGES_UI_SLOTS,
  models: [
    'Message',
    'Email',
    'Tweet',
    'SlackMessage',
    'Account',
    'EmailAccount',
    'SlackAccount',
    'TwitterAccount',
    'TelegramAccount',
    'ZulipAccount',
    'MessagingEndpoint',
    'PersonaMessageRoute',
    'UserNotification',
    'Attachment',
  ],
  collections: [
    'MessageCollection',
    'EmailCollection',
    'AccountCollection',
    'EmailAccountCollection',
    'AttachmentCollection',
    'MessagingEndpointCollection',
    'PersonaMessageRouteCollection',
    'UserNotificationCollection',
  ],
};
