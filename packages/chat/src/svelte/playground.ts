import { CHAT_MODULE_META } from '../ui.js';

const noop = () => {};

const sampleRooms = [
  {
    id: 'room-editorial',
    name: 'Editorial Ops',
    description: 'Daily coordination room',
    roomType: 'public',
    topic: 'Launch readiness and governance',
    participantCount: 8,
    unreadCount: 4,
    lastMessageAt: '2026-03-21T16:08:00.000Z',
    lastMessage: {
      id: 'room-editorial-last',
      roomId: 'room-editorial',
      senderProfileId: 'profile-taylor',
      senderName: 'Taylor Rowan',
      content: 'Content QA is clear for tonight’s publication window.',
      messageType: 'text',
      role: 'user',
      isEdited: false,
      isDeleted: false,
      reactions: [],
      attachments: [],
      createdAt: '2026-03-21T16:08:00.000Z',
    },
  },
  {
    id: 'room-governance',
    name: 'Governance',
    description: 'Policy review',
    roomType: 'agent',
    topic: 'Publication profile monitoring',
    participantCount: 3,
    unreadCount: 1,
    isPinned: true,
    lastMessageAt: '2026-03-21T15:55:00.000Z',
  },
  {
    id: 'room-jordan',
    name: 'Jordan Lee',
    description: 'Direct message',
    roomType: 'dm',
    topic: '',
    participantCount: 2,
    unreadCount: 0,
    lastMessageAt: '2026-03-21T14:12:00.000Z',
  },
];

const sampleMessages = [
  {
    id: 'chat-message-1',
    roomId: 'room-editorial',
    senderProfileId: 'profile-taylor',
    senderName: 'Taylor Rowan',
    content: 'The editorial checklist is ready for review.',
    messageType: 'text',
    role: 'user',
    isEdited: false,
    isDeleted: false,
    replyTo: null,
    reactions: [
      {
        emoji: '✅',
        count: 2,
        reacted: true,
        profileIds: ['profile-taylor', 'profile-jordan'],
      },
    ],
    attachments: [],
    createdAt: '2026-03-21T15:52:00.000Z',
  },
  {
    id: 'chat-message-2',
    roomId: 'room-editorial',
    senderProfileId: 'profile-jordan',
    senderName: 'Jordan Lee',
    content:
      'I’ll verify the governance states and flag anything that needs attention.',
    messageType: 'text',
    role: 'user',
    isEdited: false,
    isDeleted: false,
    replyTo: {
      id: 'chat-message-1',
      senderName: 'Taylor Rowan',
      content: 'The editorial checklist is ready for review.',
    },
    reactions: [],
    attachments: [],
    createdAt: '2026-03-21T15:58:00.000Z',
  },
];

/**
 * Browser-safe static fixture for hosts demonstrating the chat.rooms recipe.
 * It is intentionally mock data and does not connect to ChatService.
 */
export const chatRoomsFixture = {
  rooms: sampleRooms,
  messages: sampleMessages,
};

const loadMessageInput = () =>
  import('./components/messages/MessageInput.svelte');
const loadMessageList = () =>
  import('./components/messages/MessageList.svelte');
const loadRoomList = () => import('./components/layout/RoomList.svelte');

export default {
  packageName: '@happyvertical/smrt-chat',
  displayName: CHAT_MODULE_META.displayName,
  displayNameKey: CHAT_MODULE_META.displayNameKey,
  description: CHAT_MODULE_META.description,
  descriptionKey: CHAT_MODULE_META.descriptionKey,
  moduleMeta: CHAT_MODULE_META,
  entries: [
    {
      id: 'room-list',
      title: 'Room List',
      titleKey: 'chat.metadata.room_list',
      description:
        'Sidebar navigation for rooms, DMs, and agent conversations with unread state.',
      descriptionKey:
        'chat.metadata.sidebar_navigation_for_rooms_dms_and_agent_conversations_with_unread_state',
      loadComponent: loadRoomList,
      order: 1,
      props: {
        rooms: chatRoomsFixture.rooms,
        currentRoomId: 'room-editorial',
        onselectroom: noop,
        oncreateroom: noop,
      },
      modes: {
        mock: {
          label: 'Static mock fixture',
          labelKey: 'chat.metadata.static_mock_fixture',
          description:
            'Static room data only; no live chat service is connected.',
          descriptionKey:
            'chat.metadata.static_room_data_only_no_live_chat_service_is_connected',
        },
      },
    },
    {
      id: 'message-list',
      title: 'Message List',
      titleKey: 'chat.metadata.message_list',
      description:
        'Grouped chat transcript with replies and reactions for a conversation thread.',
      descriptionKey:
        'chat.metadata.grouped_chat_transcript_with_replies_and_reactions_for_a_conversation_threa',
      loadComponent: loadMessageList,
      order: 2,
      props: {
        messages: chatRoomsFixture.messages,
        currentProfileId: 'profile-taylor',
        onreply: noop,
        onreact: noop,
      },
      modes: {
        mock: {
          label: 'Static mock fixture',
          labelKey: 'chat.metadata.static_mock_fixture',
          description:
            'Static transcript data only; no live chat service is connected.',
          descriptionKey:
            'chat.metadata.static_transcript_data_only_no_live_chat_service_is_connected',
        },
      },
    },
    {
      id: 'message-input',
      title: 'Message Input',
      titleKey: 'chat.metadata.message_input',
      description:
        'Chat composer with reply context and keyboard send affordance.',
      descriptionKey:
        'chat.metadata.chat_composer_with_reply_context_and_keyboard_send_affordance',
      loadComponent: loadMessageInput,
      order: 3,
      props: {
        onsend: noop,
        placeholder: 'Reply to Editorial Ops…',
        replyTo: {
          id: 'chat-message-1',
          senderName: 'Taylor Rowan',
          content: 'The editorial checklist is ready for review.',
        },
        oncancelreply: noop,
      },
      modes: {
        mock: {
          label: 'Static mock fixture',
          labelKey: 'chat.metadata.static_mock_fixture',
          description:
            'Static composer state only; no live chat service is connected.',
          descriptionKey:
            'chat.metadata.static_composer_state_only_no_live_chat_service_is_connected',
        },
      },
    },
  ],
};
