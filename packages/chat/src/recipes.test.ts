import { describe, expect, it } from 'vitest';
import {
  ChatMessage,
  ChatParticipant,
  ChatReaction,
  ChatRoom,
  ChatThread,
} from './models/index.js';
import { ChatRoomsRecipe } from './recipes.js';
import playground, { chatRoomsFixture } from './svelte/playground.js';

describe('ChatRoomsRecipe', () => {
  it('declares the read-only team chat models under the rooms navigation entry', () => {
    expect(ChatRoomsRecipe.id).toBe('chat.rooms');
    expect(ChatRoomsRecipe.models).toEqual([
      ChatRoom,
      ChatMessage,
      ChatParticipant,
      ChatThread,
      ChatReaction,
    ]);
    expect(ChatRoomsRecipe.nav).toEqual([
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
    ]);
    expect(ChatRoomsRecipe.group).toEqual({
      id: 'team-collaboration',
      label: 'Team collaboration',
      labelKey: 'chat.recipe.team_collaboration',
      summary: 'Keep conversations and shared work in one place.',
      summaryKey: 'chat.recipe.keep_conversations_and_shared_work_in_one_place',
    });
    expect(ChatRoomsRecipe.section).toEqual({
      id: 'team',
      label: 'Team',
      labelKey: 'chat.recipe.team',
      icon: 'users',
      description: 'People and the conversations that keep them aligned.',
      descriptionKey:
        'chat.recipe.people_and_the_conversations_that_keep_them_aligned',
    });
    expect(ChatRoomsRecipe.help).toBe('./chat-rooms.recipe.md');
    expect(ChatRoomsRecipe.runtime).toBe('both');
    expect(ChatRoomsRecipe.surfaces).toEqual([
      {
        kind: 'route',
        path: '/chat/rooms',
        export: '@happyvertical/smrt-chat/svelte#ChatLayout',
        label: 'Team chat',
        labelKey: 'chat.recipe.team_chat_2',
      },
    ]);
    expect(ChatRoomsRecipe.demoSeed).toEqual({
      export: '@happyvertical/smrt-chat/playground#chatRoomsFixture',
    });
  });

  it('labels its preview data as static mock fixtures', () => {
    expect(chatRoomsFixture.rooms).toHaveLength(3);
    expect(chatRoomsFixture.messages).toHaveLength(2);

    for (const entry of playground.entries) {
      expect(entry.modes?.mock).toMatchObject({
        label: 'Static mock fixture',
        description: expect.stringContaining('no live chat service'),
      });
      expect(entry.modes?.live).toBeUndefined();
    }
  });
});
