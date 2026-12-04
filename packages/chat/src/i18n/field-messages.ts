/** Stock field captions by concrete npm registry identity; values and properties stay unchanged. */
export const fieldEnglishMessages: Readonly<Record<string, string>> = {
  'chat.fields.AgentSession.agentId.label': 'Agent ID',
  'chat.fields.AgentSession.agentProfileId.label': 'Agent profile ID',
  'chat.fields.AgentSession.allowedTools.label': 'Allowed tools',
  'chat.fields.AgentSession.chatRoomId.label': 'Chat room ID',
  'chat.fields.AgentSession.closedAt.label': 'Closed at',
  'chat.fields.AgentSession.expiresAt.label': 'Expires at',
  'chat.fields.AgentSession.lastMessageAt.label': 'Last message at',
  'chat.fields.AgentSession.maxMessages.label': 'Maximum messages',
  'chat.fields.AgentSession.maxTokens.label': 'Maximum tokens',
  'chat.fields.AgentSession.messageCount.label': 'Message count',
  'chat.fields.AgentSession.participantProfileId.label':
    'Participant profile ID',
  'chat.fields.AgentSession.status.label': 'Status',
  'chat.fields.AgentSession.systemPrompt.label': 'System prompt',
  'chat.fields.AgentSession.totalTokensUsed.label': 'Total tokens used',
  'chat.fields.ChatMessage.agentSessionId.description':
    'The assistant conversation associated with this message, when applicable.',
  'chat.fields.ChatMessage.agentSessionId.label': 'Agent session ID',
  'chat.fields.ChatMessage.attachments.description':
    'Files shared alongside the text of this message.',
  'chat.fields.ChatMessage.attachments.label': 'Attachments',
  'chat.fields.ChatMessage.content.description':
    'The text of the message shared with the conversation.',
  'chat.fields.ChatMessage.content.label': 'Content',
  'chat.fields.ChatMessage.editedAt.description':
    'When the message was most recently edited.',
  'chat.fields.ChatMessage.editedAt.label': 'Edited at',
  'chat.fields.ChatMessage.isDeleted.description':
    'Whether this message has been removed from the conversation.',
  'chat.fields.ChatMessage.isDeleted.label': 'Deleted',
  'chat.fields.ChatMessage.isEdited.description':
    'Whether the message has changed since it was sent.',
  'chat.fields.ChatMessage.isEdited.label': 'Edited',
  'chat.fields.ChatMessage.messageType.description':
    'The kind of message, such as text, a file, or an activity notice.',
  'chat.fields.ChatMessage.messageType.label': 'Message type',
  'chat.fields.ChatMessage.metadata.description':
    'Additional message details maintained by the application.',
  'chat.fields.ChatMessage.metadata.label': 'Metadata',
  'chat.fields.ChatMessage.replyToMessageId.description':
    'The earlier message this reply responds to.',
  'chat.fields.ChatMessage.replyToMessageId.label': 'Reply-to message ID',
  'chat.fields.ChatMessage.role.description':
    'Whether this message comes from a person, an assistant, or an automated action.',
  'chat.fields.ChatMessage.role.label': 'Role',
  'chat.fields.ChatMessage.roomId.description':
    'The room in which this message was sent.',
  'chat.fields.ChatMessage.roomId.label': 'Room ID',
  'chat.fields.ChatMessage.senderProfileId.description':
    'The person or assistant who sent this message.',
  'chat.fields.ChatMessage.senderProfileId.label': 'Sender profile ID',
  'chat.fields.ChatMessage.threadId.description':
    'The discussion thread containing this message, when there is one.',
  'chat.fields.ChatMessage.threadId.label': 'Thread ID',
  'chat.fields.ChatMessage.toolCallData.description':
    'Details of an automated action associated with this message.',
  'chat.fields.ChatMessage.toolCallData.label': 'Tool call data',
  'chat.fields.ChatParticipant.isMuted.description':
    'Whether notifications for this room are muted for this member.',
  'chat.fields.ChatParticipant.isMuted.label': 'Muted',
  'chat.fields.ChatParticipant.isPinned.description':
    'Whether this room is pinned for this member.',
  'chat.fields.ChatParticipant.isPinned.label': 'Pinned',
  'chat.fields.ChatParticipant.joinedAt.description':
    'When this member joined the room.',
  'chat.fields.ChatParticipant.joinedAt.label': 'Joined at',
  'chat.fields.ChatParticipant.lastReadMessageId.description':
    'The most recent message this member has read.',
  'chat.fields.ChatParticipant.lastReadMessageId.label': 'Last read message ID',
  'chat.fields.ChatParticipant.lastSeenAt.description':
    'When this member was last seen in the conversation.',
  'chat.fields.ChatParticipant.lastSeenAt.label': 'Last seen at',
  'chat.fields.ChatParticipant.nickname.description':
    'The display name this member uses within the room.',
  'chat.fields.ChatParticipant.nickname.label': 'Nickname',
  'chat.fields.ChatParticipant.onlineStatus.description':
    'The availability shown for this member, such as online or away.',
  'chat.fields.ChatParticipant.onlineStatus.label': 'Online status',
  'chat.fields.ChatParticipant.profileId.description':
    'The person or assistant participating in the room.',
  'chat.fields.ChatParticipant.profileId.label': 'Profile ID',
  'chat.fields.ChatParticipant.role.description':
    'The member role that determines what they can do in the room.',
  'chat.fields.ChatParticipant.role.label': 'Role',
  'chat.fields.ChatParticipant.roomId.description':
    'The room to which this membership belongs.',
  'chat.fields.ChatParticipant.roomId.label': 'Room ID',
  'chat.fields.ChatParticipant.status.description':
    'Whether this member is active, has left, was removed, or is banned.',
  'chat.fields.ChatParticipant.status.label': 'Status',
  'chat.fields.ChatReaction.emoji.description':
    'The symbol chosen to express a response to the message.',
  'chat.fields.ChatReaction.emoji.label': 'Emoji',
  'chat.fields.ChatReaction.messageId.description':
    'The message to which this reaction was added.',
  'chat.fields.ChatReaction.messageId.label': 'Message ID',
  'chat.fields.ChatReaction.profileId.description':
    'The person who added this reaction.',
  'chat.fields.ChatReaction.profileId.label': 'Profile ID',
  'chat.fields.ChatRoom.avatarUrl.description':
    'The address of the image used to represent this room.',
  'chat.fields.ChatRoom.avatarUrl.label': 'Avatar URL',
  'chat.fields.ChatRoom.createdByProfileId.description':
    'The person who originally created this room.',
  'chat.fields.ChatRoom.createdByProfileId.label': 'Created by profile ID',
  'chat.fields.ChatRoom.description.description':
    'Explain the purpose of the room and who should join.',
  'chat.fields.ChatRoom.description.label': 'Description',
  'chat.fields.ChatRoom.isArchived.description':
    'Whether the room has been archived from active conversations.',
  'chat.fields.ChatRoom.isArchived.label': 'Archived',
  'chat.fields.ChatRoom.lastMessageAt.description':
    'When the most recent message was sent in this room.',
  'chat.fields.ChatRoom.lastMessageAt.label': 'Last message at',
  'chat.fields.ChatRoom.maxParticipants.description':
    'The maximum number of members; zero means no configured limit.',
  'chat.fields.ChatRoom.maxParticipants.label': 'Maximum participants',
  'chat.fields.ChatRoom.metadata.description':
    'Additional room details maintained by the application.',
  'chat.fields.ChatRoom.metadata.label': 'Metadata',
  'chat.fields.ChatRoom.name.description':
    'A recognizable name that helps teammates find this room.',
  'chat.fields.ChatRoom.name.label': 'Name',
  'chat.fields.ChatRoom.roomType.description':
    'Whether the room is public, private, a direct message, or an assistant conversation.',
  'chat.fields.ChatRoom.roomType.label': 'Room type',
  'chat.fields.ChatRoom.status.description':
    'Whether this room is active, archived, or deleted.',
  'chat.fields.ChatRoom.status.label': 'Status',
  'chat.fields.ChatRoom.topic.description':
    'The current subject or focus of the room.',
  'chat.fields.ChatRoom.topic.label': 'Topic',
  'chat.fields.ChatThread.isResolved.description':
    'Whether the discussion has reached a resolution.',
  'chat.fields.ChatThread.isResolved.label': 'Resolved',
  'chat.fields.ChatThread.lastMessageAt.description':
    'When the most recent message was sent in this thread.',
  'chat.fields.ChatThread.lastMessageAt.label': 'Last message at',
  'chat.fields.ChatThread.messageCount.description':
    'The number of messages in this thread.',
  'chat.fields.ChatThread.messageCount.label': 'Message count',
  'chat.fields.ChatThread.participantCount.description':
    'The number of people participating in this thread.',
  'chat.fields.ChatThread.participantCount.label': 'Participant count',
  'chat.fields.ChatThread.roomId.description':
    'The room containing this discussion thread.',
  'chat.fields.ChatThread.roomId.label': 'Room ID',
  'chat.fields.ChatThread.rootMessageId.description':
    'The message that started this thread, when it began as a reply.',
  'chat.fields.ChatThread.rootMessageId.label': 'Root message ID',
  'chat.fields.ChatThread.title.description':
    'A short title describing the subject of this thread.',
  'chat.fields.ChatThread.title.label': 'Title',
  'chat.fields.VoiceGatewayTurn.completedAt.label': 'Completed at',
  'chat.fields.VoiceGatewayTurn.failedAt.label': 'Failed at',
  'chat.fields.VoiceGatewayTurn.gatewaySessionId.label': 'Gateway session ID',
  'chat.fields.VoiceGatewayTurn.gatewayTurnId.label': 'Gateway turn ID',
  'chat.fields.VoiceGatewayTurn.status.label': 'Status',
  'chat.fields.VoiceGatewayTurn.target.label': 'Target',
  'chat.fields.VoiceGatewayTurn.voiceSessionId.label': 'Voice session ID',
  'chat.fields.VoiceSession.actorProfileId.label': 'Actor profile ID',
  'chat.fields.VoiceSession.actorUserId.label': 'Actor user ID',
  'chat.fields.VoiceSession.agentSessionId.label': 'Agent session ID',
  'chat.fields.VoiceSession.chatRoomId.label': 'Chat room ID',
  'chat.fields.VoiceSession.expiresAt.label': 'Expires at',
  'chat.fields.VoiceSession.gatewaySessionId.label': 'Gateway session ID',
  'chat.fields.VoiceSession.lastGatewayTurnId.label': 'Last gateway turn ID',
  'chat.fields.VoiceSession.lastTurnAt.label': 'Last turn at',
  'chat.fields.VoiceSession.metadata.label': 'Metadata',
  'chat.fields.VoiceSession.personaId.label': 'Persona ID',
  'chat.fields.VoiceSession.personaSnapshot.label': 'Persona snapshot',
  'chat.fields.VoiceSession.processedTurnIds.label': 'Processed turn IDs',
  'chat.fields.VoiceSession.status.label': 'Status',
  'chat.fields.VoiceSession.target.label': 'Target',
  'chat.fields.VoiceSession.threadId.label': 'Thread ID',
};
