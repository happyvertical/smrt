/** Exact Spanish field captions and explicitly authored help; no inferred descriptions. */
export const fieldSpanishMessages: Readonly<Record<string, string>> = {
  'messages.fields.Account.channelType.description':
    'El tipo de mensajería que admite esta cuenta, como correo o chat.',
  'messages.fields.Account.channelType.label': 'Tipo de canal',
  'messages.fields.Account.configuration.description':
    'La configuración pública de conexión de esta cuenta; las credenciales se guardan por separado.',
  'messages.fields.Account.configuration.label': 'Configuración',
  'messages.fields.Account.connectionStatus.description':
    'Si el inicio de sesión guardado sigue funcionando: connected, o needs_reconnect cuando el servidor lo ha rechazado.',
  'messages.fields.Account.connectionStatus.label': 'Estado de conexión',
  'messages.fields.Account.isActive.description':
    'Si esta cuenta está habilitada para mensajería.',
  'messages.fields.Account.isActive.label': 'Activo',
  'messages.fields.Account.label.description':
    'Un nombre breve junto a esta cuenta, como Soporte o Personal.',
  'messages.fields.Account.label.label': 'Etiqueta',
  'messages.fields.Account.lastSyncAt.description':
    'Cuándo esta cuenta comprobó por última vez si había mensajes nuevos.',
  'messages.fields.Account.lastSyncAt.label':
    'Fecha de la última sincronización',
  'messages.fields.Account.name.description':
    'El nombre visible de esta cuenta de mensajería conectada.',
  'messages.fields.Account.name.label': 'Nombre',
  'messages.fields.Account.ownerUserId.description':
    'La persona propietaria de esta cuenta, que decide quién más puede usarla.',
  'messages.fields.Account.ownerUserId.label': 'ID del usuario propietario',
  'messages.fields.Account.providerType.description':
    'El servicio que conecta esta cuenta a tu aplicación.',
  'messages.fields.Account.providerType.label': 'Tipo de proveedor',
  'messages.fields.Account.statusMessage.description':
    'Por qué la cuenta necesita atención, en palabras sencillas.',
  'messages.fields.Account.statusMessage.label': 'Mensaje de estado',
  'messages.fields.Attachment.accountId.label': 'ID de la cuenta',
  'messages.fields.Attachment.contentDisposition.label':
    'Disposición del contenido',
  'messages.fields.Attachment.contentId.label': 'ID del contenido',
  'messages.fields.Attachment.contentType.label': 'Tipo de contenido',
  'messages.fields.Attachment.filePath.label': 'Ruta del archivo',
  'messages.fields.Attachment.filename.label': 'Nombre del archivo',
  'messages.fields.Attachment.messageId.label': 'ID del mensaje',
  'messages.fields.Attachment.size.label': 'Tamaño',
  'messages.fields.Attachment.sourceUrl.label': 'URL de origen',
  'messages.fields.Blacklist.autoArchive.label': 'Archivo automático',
  'messages.fields.Blacklist.pattern.label': 'Patrón',
  'messages.fields.Blacklist.reason.label': 'Motivo',
  'messages.fields.Blacklist.type.label': 'Tipo',
  'messages.fields.Correspondent.accountBreakdown.label': 'Desglose por cuenta',
  'messages.fields.Correspondent.accountIds.label': 'IDs de las cuentas',
  'messages.fields.Correspondent.address.label': 'Dirección',
  'messages.fields.Correspondent.displayName.label': 'Nombre visible',
  'messages.fields.Correspondent.firstContactAt.label':
    'Fecha del primer contacto',
  'messages.fields.Correspondent.lastContactAt.label':
    'Fecha del último contacto',
  'messages.fields.Correspondent.messageCount.label': 'Número de mensajes',
  'messages.fields.Correspondent.ownerUserId.label':
    'ID del usuario propietario',
  'messages.fields.Correspondent.profileId.label': 'ID del perfil',
  'messages.fields.Correspondent.receivedCount.label':
    'Número de mensajes recibidos',
  'messages.fields.Correspondent.sentCount.label':
    'Número de mensajes enviados',
  'messages.fields.Email.accountId.label': 'ID de la cuenta',
  'messages.fields.Email.bccAddresses.description':
    'Destinatarios que reciben una copia sin aparecer en la lista visible de destinatarios.',
  'messages.fields.Email.bccAddresses.label': 'Direcciones de copia oculta',
  'messages.fields.Email.body.label': 'Cuerpo',
  'messages.fields.Email.ccAddresses.description':
    'Destinatarios que reciben una copia visible de este correo.',
  'messages.fields.Email.ccAddresses.label': 'Direcciones de copia',
  'messages.fields.Email.correlationId.label': 'ID de correlación',
  'messages.fields.Email.date.label': 'Fecha',
  'messages.fields.Email.endpointId.label': 'ID del destino',
  'messages.fields.Email.flags.description':
    'Indicadores del buzón, como leído, respondido o destacado.',
  'messages.fields.Email.flags.label': 'Indicadores',
  'messages.fields.Email.folderId.description':
    'La referencia de carpeta de buzón proporcionada por la conexión de correo.',
  'messages.fields.Email.folderId.label': 'ID de la carpeta',
  'messages.fields.Email.folderPath.description':
    'La ubicación de este correo dentro de las carpetas del buzón.',
  'messages.fields.Email.folderPath.label': 'Ruta de la carpeta',
  'messages.fields.Email.fromAddress.label': 'Dirección del remitente',
  'messages.fields.Email.fromName.label': 'Nombre del remitente',
  'messages.fields.Email.handledAt.label': 'Fecha de gestión',
  'messages.fields.Email.handledById.label': 'ID de quien lo gestionó',
  'messages.fields.Email.handledByKind.label': 'Tipo de quien lo gestionó',
  'messages.fields.Email.hasAttachments.label': 'Tiene archivos adjuntos',
  'messages.fields.Email.headers.description':
    'Detalles de entrega y enrutamiento incluidos en el correo.',
  'messages.fields.Email.headers.label': 'Cabeceras',
  'messages.fields.Email.htmlBody.description':
    'La versión con formato del correo.',
  'messages.fields.Email.htmlBody.label': 'Cuerpo HTML',
  'messages.fields.Email.inReplyTo.description':
    'La referencia asignada por el remitente al correo al que se responde.',
  'messages.fields.Email.inReplyTo.label': 'En respuesta a',
  'messages.fields.Email.inReplyToMessageId.label':
    'ID del mensaje al que se responde',
  'messages.fields.Email.isAnswered.description':
    'Si se ha respondido a este correo.',
  'messages.fields.Email.isAnswered.label': 'Respondido',
  'messages.fields.Email.isDraft.description':
    'Si este correo está guardado como un borrador sin terminar.',
  'messages.fields.Email.isDraft.label': 'Borrador',
  'messages.fields.Email.isFlagged.label': 'Destacado',
  'messages.fields.Email.isRead.label': 'Leído',
  'messages.fields.Email.labels.description':
    'Etiquetas que el proveedor del buzón ha aplicado a este correo.',
  'messages.fields.Email.labels.label': 'Etiquetas',
  'messages.fields.Email.maxRetries.label': 'Reintentos máximos',
  'messages.fields.Email.messageId.description':
    'La referencia de correo asignada por el remitente para seguir las respuestas.',
  'messages.fields.Email.messageId.label': 'ID del mensaje',
  'messages.fields.Email.metadata.label': 'Metadatos',
  'messages.fields.Email.personaId.label': 'ID de la persona',
  'messages.fields.Email.providerMessageId.description':
    'El ID que el servidor de correo asigna a este mensaje, utilizado para evitar duplicados al sincronizar el buzón.',
  'messages.fields.Email.providerMessageId.label':
    'ID del mensaje del proveedor',
  'messages.fields.Email.rawMessage.description':
    'El contenido original del correo tal como se recibió del servidor.',
  'messages.fields.Email.rawMessage.label': 'Mensaje original sin procesar',
  'messages.fields.Email.replyToAddress.description':
    'La dirección a la que deben enviarse las respuestas.',
  'messages.fields.Email.replyToAddress.label': 'Dirección de respuesta',
  'messages.fields.Email.replyToName.description':
    'El nombre asociado a la dirección de respuesta.',
  'messages.fields.Email.replyToName.label': 'Nombre de respuesta',
  'messages.fields.Email.retryCount.label': 'Número de reintentos',
  'messages.fields.Email.scheduledSendAt.label': 'Fecha de envío programado',
  'messages.fields.Email.sendError.label': 'Error de envío',
  'messages.fields.Email.sendStatus.label': 'Estado de envío',
  'messages.fields.Email.sentAt.label': 'Fecha de envío',
  'messages.fields.Email.size.label': 'Tamaño',
  'messages.fields.Email.subject.label': 'Asunto',
  'messages.fields.Email.textBody.description':
    'La versión en texto sin formato del correo.',
  'messages.fields.Email.textBody.label': 'Cuerpo de texto',
  'messages.fields.Email.threadId.label': 'ID del hilo',
  'messages.fields.Email.toAddresses.label': 'Direcciones de destinatarios',
  'messages.fields.EmailAccount.agentSendPolicy.description':
    'Si un asistente puede enviar desde este buzón por su cuenta o necesita que una persona apruebe cada mensaje.',
  'messages.fields.EmailAccount.agentSendPolicy.label':
    'Política de envío del agente',
  'messages.fields.EmailAccount.backfillSince.description':
    'No se guardan los correos anteriores a esta fecha. Si está vacía, se incluye todo el buzón.',
  'messages.fields.EmailAccount.backfillSince.label':
    'Importar historial desde',
  'messages.fields.EmailAccount.backlog.description':
    'Si quedaba más correo pendiente después de la última comprobación.',
  'messages.fields.EmailAccount.backlog.label': 'Mensajes pendientes',
  'messages.fields.EmailAccount.channelType.label': 'Tipo de canal',
  'messages.fields.EmailAccount.configuration.label': 'Configuración',
  'messages.fields.EmailAccount.connectionStatus.label': 'Estado de conexión',
  'messages.fields.EmailAccount.cursorHorizon.description':
    'La fecha de importación de historial utilizada para crear la posición guardada del buzón.',
  'messages.fields.EmailAccount.cursorHorizon.label':
    'Límite temporal del cursor',
  'messages.fields.EmailAccount.email.description':
    'La dirección de correo asociada a este buzón.',
  'messages.fields.EmailAccount.email.label': 'Correo electrónico',
  'messages.fields.EmailAccount.isActive.label': 'Activo',
  'messages.fields.EmailAccount.label.label': 'Etiqueta',
  'messages.fields.EmailAccount.lastSyncAt.label':
    'Fecha de la última sincronización',
  'messages.fields.EmailAccount.lastSyncError.description':
    'Por qué falló la última comprobación del buzón, si falló.',
  'messages.fields.EmailAccount.lastSyncError.label':
    'Último error de sincronización',
  'messages.fields.EmailAccount.name.label': 'Nombre',
  'messages.fields.EmailAccount.ownerUserId.label':
    'ID del usuario propietario',
  'messages.fields.EmailAccount.providerType.label': 'Tipo de proveedor',
  'messages.fields.EmailAccount.statusMessage.label': 'Mensaje de estado',
  'messages.fields.EmailAccount.syncIntervalMinutes.description':
    'El tiempo en minutos entre las comprobaciones programadas del buzón.',
  'messages.fields.EmailAccount.syncIntervalMinutes.label':
    'Intervalo de sincronización en minutos',
  'messages.fields.EmailFolder.accountId.label': 'ID de la cuenta',
  'messages.fields.EmailFolder.delimiter.label': 'Separador',
  'messages.fields.EmailFolder.messageCount.label': 'Número de mensajes',
  'messages.fields.EmailFolder.name.label': 'Nombre',
  'messages.fields.EmailFolder.path.label': 'Ruta',
  'messages.fields.EmailFolder.specialUse.label': 'Uso especial',
  'messages.fields.EmailFolder.subscribed.label': 'Suscrito',
  'messages.fields.EmailFolder.unreadCount.label':
    'Número de mensajes sin leer',
  'messages.fields.Message.accountId.description':
    'La cuenta conectada que se utiliza para recibir o enviar este mensaje.',
  'messages.fields.Message.accountId.label': 'ID de la cuenta',
  'messages.fields.Message.body.description':
    'El contenido del mensaje en texto sin formato.',
  'messages.fields.Message.body.label': 'Cuerpo',
  'messages.fields.Message.correlationId.description':
    'Una referencia de seguimiento que vincula este mensaje con actividad relacionada.',
  'messages.fields.Message.correlationId.label': 'ID de correlación',
  'messages.fields.Message.date.description':
    'Cuándo se envió o recibió el mensaje.',
  'messages.fields.Message.date.label': 'Fecha',
  'messages.fields.Message.endpointId.description':
    'El destino guardado que se utilizó para entregar este mensaje.',
  'messages.fields.Message.endpointId.label': 'ID del destino',
  'messages.fields.Message.fromAddress.description':
    'La dirección desde la que se envió el mensaje.',
  'messages.fields.Message.fromAddress.label': 'Dirección del remitente',
  'messages.fields.Message.fromName.description':
    'El nombre del remitente que se muestra junto a su dirección.',
  'messages.fields.Message.fromName.label': 'Nombre del remitente',
  'messages.fields.Message.handledAt.description':
    'Cuándo se actuó por última vez sobre este mensaje.',
  'messages.fields.Message.handledAt.label': 'Fecha de gestión',
  'messages.fields.Message.handledById.description':
    'La persona o el asistente que actuó por última vez sobre este mensaje.',
  'messages.fields.Message.handledById.label': 'ID de quien lo gestionó',
  'messages.fields.Message.handledByKind.description':
    'Si fue una persona o un asistente quien actuó por última vez sobre este mensaje.',
  'messages.fields.Message.handledByKind.label': 'Tipo de quien lo gestionó',
  'messages.fields.Message.hasAttachments.description':
    'Si este mensaje tiene archivos adjuntos.',
  'messages.fields.Message.hasAttachments.label': 'Tiene archivos adjuntos',
  'messages.fields.Message.inReplyToMessageId.description':
    'El mensaje anterior al que responde este mensaje.',
  'messages.fields.Message.inReplyToMessageId.label':
    'ID del mensaje al que se responde',
  'messages.fields.Message.isFlagged.description':
    'Si este mensaje se ha destacado para su seguimiento.',
  'messages.fields.Message.isFlagged.label': 'Destacado',
  'messages.fields.Message.isRead.description':
    'Si este mensaje se ha marcado como leído.',
  'messages.fields.Message.isRead.label': 'Leído',
  'messages.fields.Message.maxRetries.description':
    'El número máximo de reintentos de entrega permitidos.',
  'messages.fields.Message.maxRetries.label': 'Reintentos máximos',
  'messages.fields.Message.metadata.description':
    'Detalles adicionales proporcionados por la conexión de mensajería.',
  'messages.fields.Message.metadata.label': 'Metadatos',
  'messages.fields.Message.personaId.description':
    'La identidad del asistente asociada a este mensaje, si se utilizó alguna.',
  'messages.fields.Message.personaId.label': 'ID de la persona',
  'messages.fields.Message.retryCount.description':
    'Cuántas veces se ha reintentado la entrega.',
  'messages.fields.Message.retryCount.label': 'Número de reintentos',
  'messages.fields.Message.scheduledSendAt.description':
    'Cuándo está programado el envío de este mensaje.',
  'messages.fields.Message.scheduledSendAt.label': 'Fecha de envío programado',
  'messages.fields.Message.sendError.description':
    'El motivo por el que falló el último intento de envío.',
  'messages.fields.Message.sendError.label': 'Error de envío',
  'messages.fields.Message.sendStatus.description':
    'El último estado de envío: draft, sending, sent o failed. Los correos recibidos también pueden mostrar draft aquí.',
  'messages.fields.Message.sendStatus.label': 'Estado de envío',
  'messages.fields.Message.sentAt.description':
    'Cuándo se envió correctamente el mensaje.',
  'messages.fields.Message.sentAt.label': 'Fecha de envío',
  'messages.fields.Message.size.description': 'El tamaño del mensaje en bytes.',
  'messages.fields.Message.size.label': 'Tamaño',
  'messages.fields.Message.subject.description':
    'El asunto que se muestra en la lista de mensajes.',
  'messages.fields.Message.subject.label': 'Asunto',
  'messages.fields.Message.threadId.description':
    'La conversación a la que pertenece este mensaje.',
  'messages.fields.Message.threadId.label': 'ID del hilo',
  'messages.fields.Message.toAddresses.description':
    'Las personas o direcciones que reciben este mensaje.',
  'messages.fields.Message.toAddresses.label': 'Direcciones de destinatarios',
  'messages.fields.MessagingEndpoint.channel.label': 'Canal',
  'messages.fields.MessagingEndpoint.isActive.label': 'Activo',
  'messages.fields.MessagingEndpoint.label.label': 'Etiqueta',
  'messages.fields.MessagingEndpoint.profileId.label': 'ID del perfil',
  'messages.fields.MessagingEndpoint.verifiedAt.label': 'Fecha de verificación',
  'messages.fields.NotificationDelivery.accountId.label': 'ID de la cuenta',
  'messages.fields.NotificationDelivery.attempts.label': 'Intentos',
  'messages.fields.NotificationDelivery.channel.label': 'Canal',
  'messages.fields.NotificationDelivery.deliveredAt.label': 'Fecha de entrega',
  'messages.fields.NotificationDelivery.dispatchPolicyBinding.label':
    'Vinculación de la política de entrega',
  'messages.fields.NotificationDelivery.handedOffAt.label':
    'Fecha de transferencia',
  'messages.fields.NotificationDelivery.href.label': 'URL del enlace',
  'messages.fields.NotificationDelivery.kind.label': 'Tipo',
  'messages.fields.NotificationDelivery.lastError.label': 'Último error',
  'messages.fields.NotificationDelivery.leaseExpiresAt.label':
    'Caducidad de la reserva',
  'messages.fields.NotificationDelivery.leaseToken.label': 'Token de reserva',
  'messages.fields.NotificationDelivery.maxAttempts.label': 'Intentos máximos',
  'messages.fields.NotificationDelivery.messageId.label': 'ID del mensaje',
  'messages.fields.NotificationDelivery.nextAttemptAt.label':
    'Fecha del próximo intento',
  'messages.fields.NotificationDelivery.providerMessageId.label':
    'ID del mensaje del proveedor',
  'messages.fields.NotificationDelivery.recipientAddress.label':
    'Dirección del destinatario',
  'messages.fields.NotificationDelivery.recipientKind.label':
    'Tipo de destinatario',
  'messages.fields.NotificationDelivery.recipientName.label':
    'Nombre del destinatario',
  'messages.fields.NotificationDelivery.recipientProfileId.label':
    'ID del perfil destinatario',
  'messages.fields.NotificationDelivery.recipientUserId.label':
    'ID del usuario destinatario',
  'messages.fields.NotificationDelivery.requiredDispatchPolicy.label':
    'Política de entrega requerida',
  'messages.fields.NotificationDelivery.sourceRef.label':
    'Referencia de origen',
  'messages.fields.NotificationDelivery.stateVersion.label':
    'Versión del estado',
  'messages.fields.NotificationDelivery.status.label': 'Estado',
  'messages.fields.NotificationDelivery.subject.label': 'Asunto',
  'messages.fields.NotificationDelivery.textBody.label': 'Cuerpo de texto',
  'messages.fields.NotificationDelivery.transitionId.label': 'ID de transición',
  'messages.fields.NotificationOptOut.channel.label': 'Canal',
  'messages.fields.NotificationOptOut.optedOutAt.label': 'Fecha de baja',
  'messages.fields.NotificationOptOut.recipientUserId.label':
    'ID del usuario destinatario',
  'messages.fields.NotificationOptOut.scope.label': 'Ámbito',
  'messages.fields.NotificationOptOut.updatedBy.label': 'Actualizado por',
  'messages.fields.PersonaMessageRoute.accountId.label': 'ID de la cuenta',
  'messages.fields.PersonaMessageRoute.enabled.label': 'Habilitado',
  'messages.fields.PersonaMessageRoute.endpointId.label': 'ID del destino',
  'messages.fields.PersonaMessageRoute.personaId.label': 'ID de la persona',
  'messages.fields.PersonaMessageRoute.priority.label': 'Prioridad',
  'messages.fields.PersonaMessageRoute.purpose.label': 'Propósito',
  'messages.fields.SlackAccount.botUserId.description':
    'El usuario del bot con el que tu aplicación publica en este espacio de trabajo.',
  'messages.fields.SlackAccount.botUserId.label': 'ID del usuario del bot',
  'messages.fields.SlackAccount.channelType.label': 'Tipo de canal',
  'messages.fields.SlackAccount.configuration.label': 'Configuración',
  'messages.fields.SlackAccount.connectionStatus.label': 'Estado de conexión',
  'messages.fields.SlackAccount.isActive.label': 'Activo',
  'messages.fields.SlackAccount.label.label': 'Etiqueta',
  'messages.fields.SlackAccount.lastSyncAt.label':
    'Fecha de la última sincronización',
  'messages.fields.SlackAccount.name.label': 'Nombre',
  'messages.fields.SlackAccount.ownerUserId.label':
    'ID del usuario propietario',
  'messages.fields.SlackAccount.providerType.label': 'Tipo de proveedor',
  'messages.fields.SlackAccount.statusMessage.label': 'Mensaje de estado',
  'messages.fields.SlackAccount.workspaceId.description':
    'El identificador del espacio de trabajo conectado.',
  'messages.fields.SlackAccount.workspaceId.label': 'ID del espacio de trabajo',
  'messages.fields.SlackAccount.workspaceName.description':
    'El nombre del espacio de trabajo conectado.',
  'messages.fields.SlackAccount.workspaceName.label':
    'Nombre del espacio de trabajo',
  'messages.fields.SlackMessage.accountId.label': 'ID de la cuenta',
  'messages.fields.SlackMessage.blocks.description':
    'La disposición con formato del mensaje tal como la guarda el espacio de trabajo.',
  'messages.fields.SlackMessage.blocks.label': 'Bloques',
  'messages.fields.SlackMessage.body.label': 'Cuerpo',
  'messages.fields.SlackMessage.channelId.description':
    'El identificador del canal en el que está este mensaje.',
  'messages.fields.SlackMessage.channelId.label': 'ID del canal',
  'messages.fields.SlackMessage.channelName.description':
    'El nombre del canal en el que se publicó este mensaje.',
  'messages.fields.SlackMessage.channelName.label': 'Nombre del canal',
  'messages.fields.SlackMessage.correlationId.label': 'ID de correlación',
  'messages.fields.SlackMessage.date.label': 'Fecha',
  'messages.fields.SlackMessage.endpointId.label': 'ID del destino',
  'messages.fields.SlackMessage.fromAddress.label': 'Dirección del remitente',
  'messages.fields.SlackMessage.fromName.label': 'Nombre del remitente',
  'messages.fields.SlackMessage.handledAt.label': 'Fecha de gestión',
  'messages.fields.SlackMessage.handledById.label': 'ID de quien lo gestionó',
  'messages.fields.SlackMessage.handledByKind.label':
    'Tipo de quien lo gestionó',
  'messages.fields.SlackMessage.hasAttachments.label':
    'Tiene archivos adjuntos',
  'messages.fields.SlackMessage.inReplyToMessageId.label':
    'ID del mensaje al que se responde',
  'messages.fields.SlackMessage.isEdited.description':
    'Si este mensaje se editó después de publicarse.',
  'messages.fields.SlackMessage.isEdited.label': 'Editado',
  'messages.fields.SlackMessage.isFlagged.label': 'Destacado',
  'messages.fields.SlackMessage.isRead.label': 'Leído',
  'messages.fields.SlackMessage.maxRetries.label': 'Reintentos máximos',
  'messages.fields.SlackMessage.messageType.description':
    'El tipo de mensaje, como uno de una persona o de un bot.',
  'messages.fields.SlackMessage.messageType.label': 'Tipo de mensaje',
  'messages.fields.SlackMessage.metadata.label': 'Metadatos',
  'messages.fields.SlackMessage.personaId.label': 'ID de la persona',
  'messages.fields.SlackMessage.reactions.description':
    'Las reacciones que se añadieron a este mensaje.',
  'messages.fields.SlackMessage.reactions.label': 'Reacciones',
  'messages.fields.SlackMessage.retryCount.label': 'Número de reintentos',
  'messages.fields.SlackMessage.scheduledSendAt.label':
    'Fecha de envío programado',
  'messages.fields.SlackMessage.sendError.label': 'Error de envío',
  'messages.fields.SlackMessage.sendStatus.label': 'Estado de envío',
  'messages.fields.SlackMessage.sentAt.label': 'Fecha de envío',
  'messages.fields.SlackMessage.size.label': 'Tamaño',
  'messages.fields.SlackMessage.slackThreadTs.description':
    'La referencia que el espacio de trabajo asigna al hilo al que pertenece este mensaje.',
  'messages.fields.SlackMessage.slackThreadTs.label':
    'Marca de tiempo del hilo de Slack',
  'messages.fields.SlackMessage.slackTs.description':
    'La referencia que el espacio de trabajo asigna a este mensaje.',
  'messages.fields.SlackMessage.slackTs.label': 'Marca de tiempo de Slack',
  'messages.fields.SlackMessage.subject.label': 'Asunto',
  'messages.fields.SlackMessage.threadId.label': 'ID del hilo',
  'messages.fields.SlackMessage.toAddresses.label':
    'Direcciones de destinatarios',
  'messages.fields.TelegramAccount.channelType.label': 'Tipo de canal',
  'messages.fields.TelegramAccount.configuration.label': 'Configuración',
  'messages.fields.TelegramAccount.connectionStatus.label':
    'Estado de conexión',
  'messages.fields.TelegramAccount.isActive.label': 'Activo',
  'messages.fields.TelegramAccount.label.label': 'Etiqueta',
  'messages.fields.TelegramAccount.lastSyncAt.label':
    'Fecha de la última sincronización',
  'messages.fields.TelegramAccount.name.label': 'Nombre',
  'messages.fields.TelegramAccount.ownerUserId.label':
    'ID del usuario propietario',
  'messages.fields.TelegramAccount.providerType.label': 'Tipo de proveedor',
  'messages.fields.TelegramAccount.statusMessage.label': 'Mensaje de estado',
  'messages.fields.Tweet.accountId.label': 'ID de la cuenta',
  'messages.fields.Tweet.body.label': 'Cuerpo',
  'messages.fields.Tweet.correlationId.label': 'ID de correlación',
  'messages.fields.Tweet.date.label': 'Fecha',
  'messages.fields.Tweet.endpointId.label': 'ID del destino',
  'messages.fields.Tweet.fromAddress.label': 'Dirección del remitente',
  'messages.fields.Tweet.fromName.label': 'Nombre del remitente',
  'messages.fields.Tweet.handledAt.label': 'Fecha de gestión',
  'messages.fields.Tweet.handledById.label': 'ID de quien lo gestionó',
  'messages.fields.Tweet.handledByKind.label': 'Tipo de quien lo gestionó',
  'messages.fields.Tweet.hasAttachments.label': 'Tiene archivos adjuntos',
  'messages.fields.Tweet.hashtags.label': 'Etiquetas temáticas',
  'messages.fields.Tweet.inReplyToMessageId.label':
    'ID del mensaje al que se responde',
  'messages.fields.Tweet.isFlagged.label': 'Destacado',
  'messages.fields.Tweet.isRead.label': 'Leído',
  'messages.fields.Tweet.isReply.label': 'Respuesta',
  'messages.fields.Tweet.isRetweet.label': 'Republicación',
  'messages.fields.Tweet.likeCount.label': 'Número de me gusta',
  'messages.fields.Tweet.maxRetries.label': 'Reintentos máximos',
  'messages.fields.Tweet.mediaUrls.label': 'URLs de archivos multimedia',
  'messages.fields.Tweet.mentions.label': 'Menciones',
  'messages.fields.Tweet.metadata.label': 'Metadatos',
  'messages.fields.Tweet.personaId.label': 'ID de la persona',
  'messages.fields.Tweet.replyCount.label': 'Número de respuestas',
  'messages.fields.Tweet.retryCount.label': 'Número de reintentos',
  'messages.fields.Tweet.retweetCount.label': 'Número de republicaciones',
  'messages.fields.Tweet.scheduledSendAt.label': 'Fecha de envío programado',
  'messages.fields.Tweet.sendError.label': 'Error de envío',
  'messages.fields.Tweet.sendStatus.label': 'Estado de envío',
  'messages.fields.Tweet.sentAt.label': 'Fecha de envío',
  'messages.fields.Tweet.size.label': 'Tamaño',
  'messages.fields.Tweet.subject.label': 'Asunto',
  'messages.fields.Tweet.threadId.label': 'ID del hilo',
  'messages.fields.Tweet.toAddresses.label': 'Direcciones de destinatarios',
  'messages.fields.Tweet.tweetId.label': 'ID de la publicación',
  'messages.fields.TwitterAccount.channelType.label': 'Tipo de canal',
  'messages.fields.TwitterAccount.configuration.label': 'Configuración',
  'messages.fields.TwitterAccount.connectionStatus.label': 'Estado de conexión',
  'messages.fields.TwitterAccount.handle.label': 'Nombre de usuario',
  'messages.fields.TwitterAccount.isActive.label': 'Activo',
  'messages.fields.TwitterAccount.label.label': 'Etiqueta',
  'messages.fields.TwitterAccount.lastSyncAt.label':
    'Fecha de la última sincronización',
  'messages.fields.TwitterAccount.name.label': 'Nombre',
  'messages.fields.TwitterAccount.ownerUserId.label':
    'ID del usuario propietario',
  'messages.fields.TwitterAccount.providerType.label': 'Tipo de proveedor',
  'messages.fields.TwitterAccount.statusMessage.label': 'Mensaje de estado',
  'messages.fields.TwitterAccount.twitterUserId.label':
    'ID del usuario de Twitter',
  'messages.fields.UserNotification.body.label': 'Cuerpo',
  'messages.fields.UserNotification.dismissedAt.label': 'Fecha de descarte',
  'messages.fields.UserNotification.href.label': 'URL del enlace',
  'messages.fields.UserNotification.kind.label': 'Tipo',
  'messages.fields.UserNotification.occurredAt.label': 'Fecha del suceso',
  'messages.fields.UserNotification.readAt.label': 'Fecha de lectura',
  'messages.fields.UserNotification.recipientUserId.label':
    'ID del usuario destinatario',
  'messages.fields.UserNotification.severity.label': 'Gravedad',
  'messages.fields.UserNotification.sourceRef.label': 'Referencia de origen',
  'messages.fields.UserNotification.title.label': 'Título',
  'messages.fields.Whitelist.category.label': 'Categoría',
  'messages.fields.Whitelist.description.label': 'Descripción',
  'messages.fields.Whitelist.pattern.label': 'Patrón',
  'messages.fields.Whitelist.type.label': 'Tipo',
  'messages.fields.ZulipAccount.channelType.label': 'Tipo de canal',
  'messages.fields.ZulipAccount.configuration.label': 'Configuración',
  'messages.fields.ZulipAccount.connectionStatus.label': 'Estado de conexión',
  'messages.fields.ZulipAccount.isActive.label': 'Activo',
  'messages.fields.ZulipAccount.label.label': 'Etiqueta',
  'messages.fields.ZulipAccount.lastSyncAt.label':
    'Fecha de la última sincronización',
  'messages.fields.ZulipAccount.name.label': 'Nombre',
  'messages.fields.ZulipAccount.ownerUserId.label':
    'ID del usuario propietario',
  'messages.fields.ZulipAccount.providerType.label': 'Tipo de proveedor',
  'messages.fields.ZulipAccount.statusMessage.label': 'Mensaje de estado',
};
