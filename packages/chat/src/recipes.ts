/**
 * Declared recipes for smrt-chat (#3719): small, user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { AgentSession } from './models/AgentSession.js';
import { ChatMessage } from './models/ChatMessage.js';
import { ChatParticipant } from './models/ChatParticipant.js';
import { ChatReaction } from './models/ChatReaction.js';
import { ChatRoom } from './models/ChatRoom.js';
import { ChatThread } from './models/ChatThread.js';

/**
 * Assistant: an AI chat dock in the app shell that sees the page you are on.
 *
 * The shell hosts the dock through its `dockToggles`/`ShellDockTool` pair; the
 * toggle button lives in `header.end` by default and the host passes the
 * dock a transport and the shell's data surface registry. Conversations are
 * kept in the agent-session room, thread and message records below, which no
 * screen lists: they are read through the member-checked assistant routes.
 */
export class AssistantRecipe extends SmrtRecipe {
  static id = 'chat.assistant';
  static help = './assistant.recipe.md';
  static label = 'Assistant';
  static labelKey = 'chat.recipe.assistant';
  static summary =
    'Ask an AI assistant about the page you are on, from a dock in the app shell.';
  static summaryKey =
    'chat.recipe.ask_an_ai_assistant_about_the_page_you_are_on_from_a_dock_in_the_app_shell';
  static synonyms = [
    'ai assistant',
    'ai chat',
    'copilot',
    'chatbot',
    'ask ai',
    'helper',
  ];
  static models = [
    AgentSession,
    ChatRoom,
    ChatParticipant,
    ChatThread,
    ChatMessage,
  ];
  // The dock runs in the browser, with the in-memory transport or a browser
  // model; saved conversations and tool use go through server routes.
  static runtime = 'both' as const;
  static surfaces = [
    {
      kind: 'shell-widget',
      slot: 'header.end',
      export: '@happyvertical/smrt-chat/svelte#AssistantDock',
      label: 'Assistant',
      labelKey: 'chat.recipe.assistant',
      icon: 'bot',
    },
  ] as const;
  // Names only, never values. A hosted model needs the key for the option the
  // app picks (the other two are unused); the browser options need none.
  static providers = [
    {
      id: 'llm',
      kind: 'llm',
      options: ['openai', 'anthropic', 'gemini', 'webllm', 'bitgpu'],
      required: true,
      secrets: ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY'],
      browserOptions: ['webllm', 'bitgpu'],
    },
  ] as const;
}
/** Team rooms and their conversations. */
export class ChatRoomsRecipe extends SmrtRecipe {
  static id = 'chat.rooms';
  static help = './chat-rooms.recipe.md';
  static label = 'Team Chat';
  static labelKey = 'chat.recipe.team_chat';
  static summary =
    'Organize team conversations in rooms with threads and reactions.';
  static summaryKey =
    'chat.recipe.organize_team_conversations_in_rooms_with_threads_and_reactions';
  static synonyms = ['team chat', 'channels', 'group chat', 'conversations'];
  static models = [
    ChatRoom,
    ChatMessage,
    ChatParticipant,
    ChatThread,
    ChatReaction,
  ];
  static group = {
    id: 'team-collaboration',
    label: 'Team collaboration',
    labelKey: 'chat.recipe.team_collaboration',
    summary: 'Keep conversations and shared work in one place.',
    summaryKey: 'chat.recipe.keep_conversations_and_shared_work_in_one_place',
  };
  static section = {
    id: 'team',
    label: 'Team',
    labelKey: 'chat.recipe.team',
    icon: 'users',
    description: 'People and the conversations that keep them aligned.',
    descriptionKey:
      'chat.recipe.people_and_the_conversations_that_keep_them_aligned',
  };
  static nav = [
    {
      label: 'Chat rooms',
      labelKey: 'chat.recipe.chat_rooms',
      model: ChatRoom,
      icon: 'users',
      description: 'Team conversations organized by topic or audience.',
      descriptionKey:
        'chat.recipe.team_conversations_organized_by_topic_or_audience',
      noun: 'chat room',
      nounKey: 'chat.recipe.chat_room',
    },
  ];
  static runtime = 'both' as const;
  static surfaces = [
    {
      kind: 'route',
      path: '/chat/rooms',
      export: '@happyvertical/smrt-chat/svelte#ChatLayout',
      label: 'Team chat',
      labelKey: 'chat.recipe.team_chat_2',
    },
  ] as const;
  static demoSeed = {
    export: '@happyvertical/smrt-chat/playground#chatRoomsFixture',
  } as const;
  static options = {
    ChatRoom: {
      fields: {
        metadata: { visibility: 'hidden' },
        createdByProfileId: { visibility: 'hidden' },
        lastMessageAt: {
          label: 'Last message',
          labelKey: 'chat.recipe.last_message',
          order: 1,
        },
      },
    },
    ChatMessage: {
      fields: {
        metadata: { visibility: 'hidden' },
        toolCallData: { visibility: 'hidden' },
        attachments: { visibility: 'advanced' },
      },
    },
    ChatParticipant: {
      fields: {
        lastReadMessageId: { visibility: 'hidden' },
        lastSeenAt: { visibility: 'advanced' },
      },
    },
  } as const;
}
