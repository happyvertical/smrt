/** Spanish captions and sourced help for exposed stock Cookbook models. */
export const modelSpanishMessages = {
  'chat.models.AgentSession.label': 'Sesión de agente',
  'chat.models.AgentSession.description': 'Sesión de conversación de agente.',
  'chat.models.ChatMessage.label': 'Mensaje de chat',
  'chat.models.ChatMessage.description':
    'Mensaje de chat. Modelo interno: todas las modificaciones deben pasar por ChatService, que comprueba la afiliación (S5 #1392).',
  'chat.models.ChatParticipant.label': 'Participante de chat',
  'chat.models.ChatParticipant.description':
    'Fila de afiliación a una sala. Modelo interno: la afiliación solo debe establecerse y modificarse mediante ChatService, que comprueba la afiliación y la propiedad (S5 #1392).',
  'chat.models.ChatReaction.label': 'Reacción de chat',
  'chat.models.ChatReaction.description':
    'Reacción a un mensaje. Modelo interno: las reacciones solo deben añadirse o eliminarse mediante ChatService, que comprueba la afiliación (S5 #1392).',
  'chat.models.ChatRoom.label': 'Sala de chat',
  'chat.models.ChatRoom.description':
    'Sala de chat con canales públicos, grupos privados, mensajes directos y conversaciones con agentes.',
  'chat.models.ChatThread.label': 'Hilo de chat',
  'chat.models.ChatThread.description':
    'Hilo de conversación. Modelo interno: los hilos solo deben crearse o modificarse mediante ChatService, que comprueba la afiliación (S5 #1392).',
  'chat.models.VoiceGatewayTurn.label': 'Turno de pasarela de voz',
  'chat.models.VoiceGatewayTurn.description':
    'Reserva persistente de un turno de pasarela. La clave natural permite comprobar repeticiones de turn_id con seguridad ante concurrencia antes de escribir los mensajes de transcripción.',
  'chat.models.VoiceSession.label': 'Sesión de voz',
  'chat.models.VoiceSession.description':
    'Vinculación de corta duración que acredita que un turno de pasarela de voz pertenece a un actor SMRT autenticado, una personalidad y una sesión de chat.',
} as const;
