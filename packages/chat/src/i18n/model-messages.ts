/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'chat.models.AgentSession.label': 'Agent Session',
  'chat.models.AgentSession.description': 'Agent conversation session.',
  'chat.models.ChatMessage.label': 'Chat Message',
  'chat.models.ChatMessage.description':
    'Chat message. Internal model — all mutations must go through the membership-checked ChatService (S5 #1392).',
  'chat.models.ChatParticipant.label': 'Chat Participant',
  'chat.models.ChatParticipant.description':
    'Room membership row. Internal model — membership must be established and mutated only through the membership/owner-checked ChatService (S5 #1392).',
  'chat.models.ChatReaction.label': 'Chat Reaction',
  'chat.models.ChatReaction.description':
    'Message reaction. Internal model — reactions must be added/removed only through the membership-checked ChatService (S5 #1392).',
  'chat.models.ChatRoom.label': 'Chat Room',
  'chat.models.ChatRoom.description':
    'Chat room supporting public channels, private groups, DMs, and agent conversations.',
  'chat.models.ChatThread.label': 'Chat Thread',
  'chat.models.ChatThread.description':
    'Conversation thread. Internal model — threads must be created/mutated only through the membership-checked ChatService (S5 #1392).',
  'chat.models.VoiceGatewayTurn.label': 'Voice Gateway Turn',
  'chat.models.VoiceGatewayTurn.description':
    'Durable reservation for a gateway turn. The natural key makes turn_id replay checks concurrency-safe before transcript messages are written.',
  'chat.models.VoiceSession.label': 'Voice Session',
  'chat.models.VoiceSession.description':
    'Short-lived binding proving a voice gateway turn belongs to an authenticated SMRT actor, persona, and chat session.',
} as const;
