/** Exact Spanish field captions and explicitly authored help; no inferred descriptions. */
export const fieldSpanishMessages: Readonly<Record<string, string>> = {
  'chat.fields.AgentSession.agentId.label': 'ID del agente',
  'chat.fields.AgentSession.agentProfileId.label': 'ID del perfil del agente',
  'chat.fields.AgentSession.allowedTools.label': 'Herramientas permitidas',
  'chat.fields.AgentSession.chatRoomId.label': 'ID de la sala de chat',
  'chat.fields.AgentSession.closedAt.label': 'Fecha de cierre',
  'chat.fields.AgentSession.expiresAt.label': 'Fecha de caducidad',
  'chat.fields.AgentSession.lastMessageAt.label': 'Fecha del último mensaje',
  'chat.fields.AgentSession.maxMessages.label': 'Mensajes máximos',
  'chat.fields.AgentSession.maxTokens.label': 'Tokens máximos',
  'chat.fields.AgentSession.messageCount.label': 'Número de mensajes',
  'chat.fields.AgentSession.participantProfileId.label':
    'ID del perfil participante',
  'chat.fields.AgentSession.status.label': 'Estado',
  'chat.fields.AgentSession.systemPrompt.label': 'Instrucciones del sistema',
  'chat.fields.AgentSession.totalTokensUsed.label': 'Total de tokens usados',
  'chat.fields.ChatMessage.agentSessionId.description':
    'La conversación con el asistente asociada a este mensaje, cuando corresponda.',
  'chat.fields.ChatMessage.agentSessionId.label': 'ID de sesión del agente',
  'chat.fields.ChatMessage.attachments.description':
    'Archivos compartidos junto al texto de este mensaje.',
  'chat.fields.ChatMessage.attachments.label': 'Archivos adjuntos',
  'chat.fields.ChatMessage.content.description':
    'El texto del mensaje compartido en la conversación.',
  'chat.fields.ChatMessage.content.label': 'Contenido',
  'chat.fields.ChatMessage.editedAt.description':
    'Cuándo se editó el mensaje por última vez.',
  'chat.fields.ChatMessage.editedAt.label': 'Fecha de edición',
  'chat.fields.ChatMessage.isDeleted.description':
    'Si este mensaje se ha eliminado de la conversación.',
  'chat.fields.ChatMessage.isDeleted.label': 'Eliminado',
  'chat.fields.ChatMessage.isEdited.description':
    'Si el mensaje ha cambiado desde que se envió.',
  'chat.fields.ChatMessage.isEdited.label': 'Editado',
  'chat.fields.ChatMessage.messageType.description':
    'El tipo de mensaje, como texto, un archivo o un aviso de actividad.',
  'chat.fields.ChatMessage.messageType.label': 'Tipo de mensaje',
  'chat.fields.ChatMessage.metadata.description':
    'Detalles adicionales del mensaje mantenidos por la aplicación.',
  'chat.fields.ChatMessage.metadata.label': 'Metadatos',
  'chat.fields.ChatMessage.replyToMessageId.description':
    'El mensaje anterior al que responde este mensaje.',
  'chat.fields.ChatMessage.replyToMessageId.label':
    'ID del mensaje al que se responde',
  'chat.fields.ChatMessage.role.description':
    'Si este mensaje procede de una persona, un asistente o una acción automatizada.',
  'chat.fields.ChatMessage.role.label': 'Rol',
  'chat.fields.ChatMessage.roomId.description':
    'La sala en la que se envió este mensaje.',
  'chat.fields.ChatMessage.roomId.label': 'ID de la sala',
  'chat.fields.ChatMessage.senderProfileId.description':
    'La persona o el asistente que envió este mensaje.',
  'chat.fields.ChatMessage.senderProfileId.label': 'ID del perfil remitente',
  'chat.fields.ChatMessage.threadId.description':
    'El hilo de conversación que contiene este mensaje, si lo hay.',
  'chat.fields.ChatMessage.threadId.label': 'ID del hilo',
  'chat.fields.ChatMessage.toolCallData.description':
    'Detalles de una acción automatizada asociada a este mensaje.',
  'chat.fields.ChatMessage.toolCallData.label':
    'Datos de la llamada a herramienta',
  'chat.fields.ChatParticipant.isMuted.description':
    'Si las notificaciones de esta sala están silenciadas para este miembro.',
  'chat.fields.ChatParticipant.isMuted.label': 'Silenciado',
  'chat.fields.ChatParticipant.isPinned.description':
    'Si esta sala está fijada para este miembro.',
  'chat.fields.ChatParticipant.isPinned.label': 'Fijado',
  'chat.fields.ChatParticipant.joinedAt.description':
    'Cuándo se incorporó este miembro a la sala.',
  'chat.fields.ChatParticipant.joinedAt.label': 'Fecha de incorporación',
  'chat.fields.ChatParticipant.lastReadMessageId.description':
    'El mensaje más reciente que ha leído este miembro.',
  'chat.fields.ChatParticipant.lastReadMessageId.label':
    'ID del último mensaje leído',
  'chat.fields.ChatParticipant.lastSeenAt.description':
    'Cuándo se vio por última vez a este miembro en la conversación.',
  'chat.fields.ChatParticipant.lastSeenAt.label': 'Última conexión',
  'chat.fields.ChatParticipant.nickname.description':
    'El nombre visible que utiliza este miembro en la sala.',
  'chat.fields.ChatParticipant.nickname.label': 'Apodo',
  'chat.fields.ChatParticipant.onlineStatus.description':
    'La disponibilidad que se muestra para este miembro, como en línea o ausente.',
  'chat.fields.ChatParticipant.onlineStatus.label': 'Estado de conexión',
  'chat.fields.ChatParticipant.profileId.description':
    'La persona o el asistente que participa en la sala.',
  'chat.fields.ChatParticipant.profileId.label': 'ID del perfil',
  'chat.fields.ChatParticipant.role.description':
    'El rol del miembro que determina lo que puede hacer en la sala.',
  'chat.fields.ChatParticipant.role.label': 'Rol',
  'chat.fields.ChatParticipant.roomId.description':
    'La sala a la que pertenece esta participación.',
  'chat.fields.ChatParticipant.roomId.label': 'ID de la sala',
  'chat.fields.ChatParticipant.status.description':
    'Si este miembro está activo, se ha ido, se ha eliminado o está bloqueado.',
  'chat.fields.ChatParticipant.status.label': 'Estado',
  'chat.fields.ChatReaction.emoji.description':
    'El símbolo elegido para expresar una respuesta al mensaje.',
  'chat.fields.ChatReaction.emoji.label': 'Emoji',
  'chat.fields.ChatReaction.messageId.description':
    'El mensaje al que se añadió esta reacción.',
  'chat.fields.ChatReaction.messageId.label': 'ID del mensaje',
  'chat.fields.ChatReaction.profileId.description':
    'La persona que añadió esta reacción.',
  'chat.fields.ChatReaction.profileId.label': 'ID del perfil',
  'chat.fields.ChatRoom.avatarUrl.description':
    'La dirección de la imagen que representa esta sala.',
  'chat.fields.ChatRoom.avatarUrl.label': 'URL del avatar',
  'chat.fields.ChatRoom.createdByProfileId.description':
    'La persona que creó originalmente esta sala.',
  'chat.fields.ChatRoom.createdByProfileId.label': 'ID del perfil creador',
  'chat.fields.ChatRoom.description.description':
    'Explica el propósito de la sala y quién debería unirse.',
  'chat.fields.ChatRoom.description.label': 'Descripción',
  'chat.fields.ChatRoom.isArchived.description':
    'Si la sala se ha archivado y ya no aparece entre las conversaciones activas.',
  'chat.fields.ChatRoom.isArchived.label': 'Archivado',
  'chat.fields.ChatRoom.lastMessageAt.description':
    'Cuándo se envió el mensaje más reciente en esta sala.',
  'chat.fields.ChatRoom.lastMessageAt.label': 'Fecha del último mensaje',
  'chat.fields.ChatRoom.maxParticipants.description':
    'El número máximo de miembros; cero significa que no hay límite configurado.',
  'chat.fields.ChatRoom.maxParticipants.label': 'Participantes máximos',
  'chat.fields.ChatRoom.metadata.description':
    'Detalles adicionales de la sala mantenidos por la aplicación.',
  'chat.fields.ChatRoom.metadata.label': 'Metadatos',
  'chat.fields.ChatRoom.name.description':
    'Un nombre reconocible que ayude al equipo a encontrar esta sala.',
  'chat.fields.ChatRoom.name.label': 'Nombre',
  'chat.fields.ChatRoom.roomType.description':
    'Si la sala es pública, privada, un mensaje directo o una conversación con el asistente.',
  'chat.fields.ChatRoom.roomType.label': 'Tipo de sala',
  'chat.fields.ChatRoom.status.description':
    'Si esta sala está activa, archivada o eliminada.',
  'chat.fields.ChatRoom.status.label': 'Estado',
  'chat.fields.ChatRoom.topic.description':
    'El tema o enfoque actual de la sala.',
  'chat.fields.ChatRoom.topic.label': 'Tema',
  'chat.fields.ChatThread.isResolved.description':
    'Si la conversación ha llegado a una resolución.',
  'chat.fields.ChatThread.isResolved.label': 'Resuelto',
  'chat.fields.ChatThread.lastMessageAt.description':
    'Cuándo se envió el mensaje más reciente de este hilo.',
  'chat.fields.ChatThread.lastMessageAt.label': 'Fecha del último mensaje',
  'chat.fields.ChatThread.messageCount.description':
    'El número de mensajes de este hilo.',
  'chat.fields.ChatThread.messageCount.label': 'Número de mensajes',
  'chat.fields.ChatThread.participantCount.description':
    'El número de personas que participan en este hilo.',
  'chat.fields.ChatThread.participantCount.label': 'Número de participantes',
  'chat.fields.ChatThread.roomId.description':
    'La sala que contiene este hilo de conversación.',
  'chat.fields.ChatThread.roomId.label': 'ID de la sala',
  'chat.fields.ChatThread.rootMessageId.description':
    'El mensaje que inició este hilo, cuando comenzó como respuesta.',
  'chat.fields.ChatThread.rootMessageId.label': 'ID del mensaje inicial',
  'chat.fields.ChatThread.title.description':
    'Un título breve que describa el tema de este hilo.',
  'chat.fields.ChatThread.title.label': 'Título',
  'chat.fields.VoiceGatewayTurn.completedAt.label': 'Fecha de finalización',
  'chat.fields.VoiceGatewayTurn.failedAt.label': 'Fecha del fallo',
  'chat.fields.VoiceGatewayTurn.gatewaySessionId.label':
    'ID de sesión de la pasarela',
  'chat.fields.VoiceGatewayTurn.gatewayTurnId.label':
    'ID del turno de la pasarela',
  'chat.fields.VoiceGatewayTurn.status.label': 'Estado',
  'chat.fields.VoiceGatewayTurn.target.label': 'Destino',
  'chat.fields.VoiceGatewayTurn.voiceSessionId.label': 'ID de sesión de voz',
  'chat.fields.VoiceSession.actorProfileId.label': 'ID del perfil que actúa',
  'chat.fields.VoiceSession.actorUserId.label': 'ID del usuario que actúa',
  'chat.fields.VoiceSession.agentSessionId.label': 'ID de sesión del agente',
  'chat.fields.VoiceSession.chatRoomId.label': 'ID de la sala de chat',
  'chat.fields.VoiceSession.expiresAt.label': 'Fecha de caducidad',
  'chat.fields.VoiceSession.gatewaySessionId.label':
    'ID de sesión de la pasarela',
  'chat.fields.VoiceSession.lastGatewayTurnId.label':
    'ID del último turno de la pasarela',
  'chat.fields.VoiceSession.lastTurnAt.label': 'Fecha del último turno',
  'chat.fields.VoiceSession.metadata.label': 'Metadatos',
  'chat.fields.VoiceSession.personaId.label': 'ID de la persona',
  'chat.fields.VoiceSession.personaSnapshot.label': 'Instantánea de la persona',
  'chat.fields.VoiceSession.processedTurnIds.label':
    'IDs de los turnos procesados',
  'chat.fields.VoiceSession.status.label': 'Estado',
  'chat.fields.VoiceSession.target.label': 'Destino',
  'chat.fields.VoiceSession.threadId.label': 'ID del hilo',
};
