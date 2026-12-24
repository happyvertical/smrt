/** Exact shipped Spanish defaults; identifiers and user-provided variables stay literal. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
export const spanishCatalog: ApplicationMessageCatalog = {
  packageName: '@happyvertical/smrt-chat',
  messages: [
    {
      key: 'chat.file_upload.type_audio',
      locale: 'es',
      template: 'aud',
    },
    {
      key: 'chat.file_upload.type_image',
      locale: 'es',
      template: 'img',
    },
    {
      key: 'chat.file_upload.type_other',
      locale: 'es',
      template: 'archivo',
    },
    {
      key: 'chat.file_upload.type_pdf',
      locale: 'es',
      template: 'pdf',
    },
    {
      key: 'chat.file_upload.type_video',
      locale: 'es',
      template: 'víd',
    },
    {
      key: 'chat.preview.caption_guest_attribution',
      locale: 'es',
      template: 'El invitado dijo',
    },
    {
      key: 'chat.preview.listening_assistant_launcher',
      locale: 'es',
      template: 'Abrir el asistente de escucha',
    },
    {
      key: 'chat.preview.order_instruction',
      locale: 'es',
      template:
        'Escribe {command} y confirma la acción propuesta para ver cómo se actualiza la tabla de pedidos.',
    },
    {
      key: 'chat.workbench.agent_message_placeholder',
      locale: 'es',
      template: 'Escribe al asistente de desarrollo',
    },
    {
      key: 'chat.workbench.pinned_backend_fallback',
      locale: 'es',
      template:
        '{backend} / {status} (el backend fijado «{requested}» no está disponible; se omitieron: {skipped})',
    },
    {
      key: 'chat.workbench.room_message_placeholder',
      locale: 'es',
      template: 'Escribe en esta sala',
    },
    {
      key: 'chat.workbench.voice_message_placeholder',
      locale: 'es',
      template: 'Envía un mensaje escrito a la conversación de voz',
    },
    {
      key: 'chat.workbench.voice_token_server_only',
      locale: 'es',
      template:
        'El token de la pasarela de voz no está disponible en esta ruta local de desarrollo del navegador.',
    },
    {
      key: 'chat.agent_chat.conversation',
      locale: 'es',
      template: 'Conversación con el agente',
    },
    {
      key: 'chat.agent_chat.empty',
      locale: 'es',
      template: 'Pide a la IA que escriba o edite tu contenido',
    },
    {
      key: 'chat.agent_chat.field_changes',
      locale: 'es',
      template: 'Cambios en los campos',
    },
    {
      key: 'chat.agent_chat.inactive_notice',
      locale: 'es',
      template: 'Sesión {status}. No se pueden enviar mensajes.',
    },
    {
      key: 'chat.agent_chat.input_placeholder',
      locale: 'es',
      template: 'Pide a la IA que escriba o edite contenido…',
    },
    {
      key: 'chat.agent_chat.message_input',
      locale: 'es',
      template: 'Entrada de mensaje',
    },
    {
      key: 'chat.agent_chat.messages',
      locale: 'es',
      template: 'Mensajes de la conversación',
    },
    {
      key: 'chat.agent_chat.send_message',
      locale: 'es',
      template: 'Enviar mensaje',
    },
    {
      key: 'chat.agent_chat.updated_fields',
      locale: 'es',
      template: '✓ Se actualizaron {count} campo{plural}',
    },
    {
      key: 'chat.agent_chat.updated_fields_one',
      locale: 'es',
      template: '✓ Se actualizó {count} campo',
    },
    {
      key: 'chat.agent_chat.updated_fields_other',
      locale: 'es',
      template: '✓ Se actualizaron {count} campos',
    },
    {
      key: 'chat.agent_selector.available_agents',
      locale: 'es',
      template: 'Agentes disponibles',
    },
    {
      key: 'chat.agent_selector.empty',
      locale: 'es',
      template: 'No hay agentes disponibles',
    },
    {
      key: 'chat.agent_selector.select_an_agent',
      locale: 'es',
      template: 'Seleccionar un agente',
    },
    {
      key: 'chat.agent_selector.title',
      locale: 'es',
      template: 'Elige un agente',
    },
    {
      key: 'chat.agent_session_panel.empty',
      locale: 'es',
      template: 'Aún no hay sesiones',
    },
    {
      key: 'chat.agent_session_panel.messages_one',
      locale: 'es',
      template: '{count} mensaje',
    },
    {
      key: 'chat.agent_session_panel.messages_other',
      locale: 'es',
      template: '{count} mensajes',
    },
    {
      key: 'chat.agent_session_panel.new_session',
      locale: 'es',
      template: 'Nueva sesión',
    },
    {
      key: 'chat.agent_session_panel.session_list',
      locale: 'es',
      template: 'Lista de sesiones',
    },
    {
      key: 'chat.agent_session_panel.sessions',
      locale: 'es',
      template: 'Sesiones del agente',
    },
    {
      key: 'chat.agentchat.apply',
      locale: 'es',
      template: 'Aplicar',
    },
    {
      key: 'chat.agentchat.diff',
      locale: 'es',
      template: 'Comparar cambios',
    },
    {
      key: 'chat.agentselector.unavailable',
      locale: 'es',
      template: 'No disponible',
    },
    {
      key: 'chat.agentsessionpanel.active',
      locale: 'es',
      template: 'Activo',
    },
    {
      key: 'chat.agentsessionpanel.closed',
      locale: 'es',
      template: 'Cerrada',
    },
    {
      key: 'chat.agentsessionpanel.expired',
      locale: 'es',
      template: 'Caducada',
    },
    {
      key: 'chat.agentsessionpanel.sessions',
      locale: 'es',
      template: 'Sesiones',
    },
    {
      key: 'chat.ai_unavailable.capability',
      locale: 'es',
      template: 'El modelo de IA configurado no puede hacer esto.',
    },
    {
      key: 'chat.ai_unavailable.entitlement',
      locale: 'es',
      template: 'La IA no está incluida en tu plan.',
    },
    {
      key: 'chat.ai_unavailable.off',
      locale: 'es',
      template: 'La IA está desactivada.',
    },
    {
      key: 'chat.ai_unavailable.open_settings',
      locale: 'es',
      template: 'Abrir configuración de IA',
    },
    {
      key: 'chat.ai_unavailable.unconfigured',
      locale: 'es',
      template: 'La IA aún no está configurada.',
    },
    {
      key: 'chat.approval.approve',
      locale: 'es',
      template: 'Aprobar',
    },
    {
      key: 'chat.approval.approved',
      locale: 'es',
      template: 'Aprobado',
    },
    {
      key: 'chat.approval.denied',
      locale: 'es',
      template: 'Denegado. La herramienta no se ejecutó.',
    },
    {
      key: 'chat.approval.deny',
      locale: 'es',
      template: 'Denegar',
    },
    {
      key: 'chat.approval.error',
      locale: 'es',
      template: 'No se pudo actualizar esta aprobación. Inténtalo de nuevo.',
    },
    {
      key: 'chat.approval.executing',
      locale: 'es',
      template: 'Aprobado. Ejecutando…',
    },
    {
      key: 'chat.approval.expired',
      locale: 'es',
      template: 'Caducado. La herramienta no se ejecutó.',
    },
    {
      key: 'chat.approval.failed',
      locale: 'es',
      template: 'La herramienta aprobada falló',
    },
    {
      key: 'chat.approval.pending',
      locale: 'es',
      template: 'Esperando tu aprobación',
    },
    {
      key: 'chat.approval.review_change',
      locale: 'es',
      template: 'Revisar este cambio',
    },
    {
      key: 'chat.approval.succeeded',
      locale: 'es',
      template: 'Aprobado y completado',
    },
    {
      key: 'chat.approval.unavailable',
      locale: 'es',
      template: 'Los controles de aprobación no están disponibles.',
    },
    {
      key: 'chat.assistant_composer.attach_files',
      locale: 'es',
      template: 'Adjuntar archivos',
    },
    {
      key: 'chat.assistant_composer.dictation_language',
      locale: 'es',
      template: 'Aquí no se puede dictar en este idioma. Escribe, por favor.',
    },
    {
      key: 'chat.assistant_composer.message_label',
      locale: 'es',
      template: 'Mensaje',
    },
    {
      key: 'chat.assistant_composer.microphone_blocked',
      locale: 'es',
      template:
        'El micrófono está bloqueado. Permite su uso en los ajustes de privacidad del equipo, o para este sitio en la configuración del navegador, y vuelve a intentarlo.',
    },
    {
      key: 'chat.assistant_composer.remove_attachment',
      locale: 'es',
      template: 'Eliminar {name}',
    },
    {
      key: 'chat.assistant_composer.awaiting_words',
      locale: 'es',
      template: 'Podrás enviar cuando tus palabras estén escritas.',
    },
    {
      key: 'chat.assistant_composer.discard_recording',
      locale: 'es',
      template: 'Descartar grabación',
    },
    {
      key: 'chat.assistant_composer.send',
      locale: 'es',
      template: 'Enviar',
    },
    {
      key: 'chat.assistant_composer.send_error',
      locale: 'es',
      template: 'No se pudo enviar: {message}',
    },
    {
      key: 'chat.assistant_composer.send_failed',
      locale: 'es',
      template: 'Error al enviar',
    },
    {
      key: 'chat.assistant_composer.upload_error',
      locale: 'es',
      template: 'No se pudo adjuntar el archivo: {message}',
    },
    {
      key: 'chat.assistant_composer.upload_failed',
      locale: 'es',
      template: 'Error al adjuntar',
    },
    {
      key: 'chat.assistant_dock.action_check_again',
      locale: 'es',
      template: 'Comprobar de nuevo',
    },
    {
      key: 'chat.assistant_dock.action_outcome_unknown',
      locale: 'es',
      template:
        'No pudimos confirmar si se aplicó este cambio. Puedes comprobarlo de nuevo con seguridad: se reenvía la misma solicitud, por lo que el cambio no se puede aplicar dos veces.',
    },
    {
      key: 'chat.assistant_dock.attachments',
      locale: 'es',
      template: 'Archivos adjuntos',
    },
    {
      key: 'chat.assistant_dock.choices_applied',
      locale: 'es',
      template: 'Se usó: {label}',
    },
    {
      key: 'chat.assistant_dock.choices_applying',
      locale: 'es',
      template: 'Usando tu elección…',
    },
    {
      key: 'chat.assistant_dock.choices_failed',
      locale: 'es',
      template: 'No funcionó: {message}. Elige de nuevo.',
    },
    {
      key: 'chat.assistant_dock.choices_making',
      locale: 'es',
      template: 'Creando…',
    },
    {
      key: 'chat.assistant_dock.choices_none',
      locale: 'es',
      template: 'Ninguna de estas',
    },
    {
      key: 'chat.assistant_dock.choices_pick',
      locale: 'es',
      template: 'Elige una opción para usarla.',
    },
    {
      key: 'chat.assistant_dock.choices_unavailable',
      locale: 'es',
      template: 'No se pudo crear: {message}',
    },
    {
      key: 'chat.assistant_dock.choose_conversation',
      locale: 'es',
      template: 'Elige una conversación',
    },
    {
      key: 'chat.assistant_dock.choose_conversation_hint',
      locale: 'es',
      template:
        'Selecciona una conversación para empezar a hablar con el asistente.',
    },
    {
      key: 'chat.assistant_dock.clear_conversation',
      locale: 'es',
      template: 'Vaciar conversación',
    },
    {
      key: 'chat.assistant_dock.conversation_starters',
      locale: 'es',
      template: 'Sugerencias para iniciar una conversación',
    },
    {
      key: 'chat.assistant_dock.conversations_toggle',
      locale: 'es',
      template: 'Conversaciones',
    },
    {
      key: 'chat.assistant_dock.error',
      locale: 'es',
      template: 'Se produjo un error: {message}',
    },
    {
      key: 'chat.assistant_dock.loading_conversations',
      locale: 'es',
      template: 'Cargando conversaciones…',
    },
    {
      key: 'chat.assistant_dock.no_conversations',
      locale: 'es',
      template: 'No hay conversaciones disponibles',
    },
    {
      key: 'chat.assistant_dock.no_conversations_hint',
      locale: 'es',
      template:
        'Aún no hay conversaciones disponibles para este espacio de trabajo.',
    },
    {
      key: 'chat.assistant_dock.no_surfaces',
      locale: 'es',
      template:
        'No se puede cambiar nada de esta página desde el chat. Puedes seguir haciendo preguntas.',
    },
    {
      key: 'chat.assistant_dock.opening_conversation',
      locale: 'es',
      template: 'Abriendo el asistente…',
    },
    {
      key: 'chat.assistant_dock.reply_in_progress',
      locale: 'es',
      template: 'Respuesta en curso',
    },
    {
      key: 'chat.assistant_dock.resume_workflow',
      locale: 'es',
      template: 'Reanudar',
    },
    {
      key: 'chat.assistant_dock.retry',
      locale: 'es',
      template: 'Reintentar «{content}»',
    },
    {
      key: 'chat.assistant_dock.retry_conversation',
      locale: 'es',
      template: 'Intentar de nuevo',
    },
    {
      key: 'chat.assistant_dock.review_action',
      locale: 'es',
      template: 'Revisar esta acción',
    },
    {
      key: 'chat.assistant_dock.send_failed',
      locale: 'es',
      template: 'No se pudo enviar un mensaje. Puedes reintentarlo abajo.',
    },
    {
      key: 'chat.assistant_dock.start_conversation',
      locale: 'es',
      template: 'Iniciar una conversación',
    },
    {
      key: 'chat.assistant_dock.start_conversation_hint',
      locale: 'es',
      template: 'Crea una conversación para empezar a hablar con el asistente.',
    },
    {
      key: 'chat.assistant_dock.start_new_conversation',
      locale: 'es',
      template: 'Crear conversación',
    },
    {
      key: 'chat.assistant_dock.steps_label',
      locale: 'es',
      template: 'Lo que hizo el asistente',
    },
    {
      key: 'chat.assistant_dock.stop',
      locale: 'es',
      template: 'Detener',
    },
    {
      key: 'chat.assistant_dock.taking_longer',
      locale: 'es',
      template: 'El asistente está tardando más de lo previsto.',
    },
    {
      key: 'chat.assistant_dock.tool_request_allow',
      locale: 'es',
      template: 'Permitir',
    },
    {
      key: 'chat.assistant_dock.tool_request_decline',
      locale: 'es',
      template: 'No permitir',
    },
    {
      key: 'chat.assistant_dock.tool_request_destructive',
      locale: 'es',
      template: 'Esta acción no se puede deshacer.',
    },
    {
      key: 'chat.assistant_dock.tool_request_details',
      locale: 'es',
      template: 'Detalles',
    },
    {
      key: 'chat.assistant_dock.tool_request_title',
      locale: 'es',
      template: 'El asistente quiere hacer lo siguiente:',
    },
    {
      key: 'chat.assistant_dock.view_conversations',
      locale: 'es',
      template: 'Ver conversaciones',
    },
    {
      key: 'chat.assistant_question.choose',
      locale: 'es',
      template: 'Elegir…',
    },
    {
      key: 'chat.assistant_question.submit',
      locale: 'es',
      template: 'Continuar',
    },
    {
      key: 'chat.assistant_thread_list.conversations_label',
      locale: 'es',
      template: 'Conversaciones con el asistente',
    },
    {
      key: 'chat.assistant_thread_list.new_conversation',
      locale: 'es',
      template: '+ Nueva conversación',
    },
    {
      key: 'chat.assistant_thread_list.untitled',
      locale: 'es',
      template: 'Sin título',
    },
    {
      key: 'chat.assistantcomposer.ask_the_assistant',
      locale: 'es',
      template: 'Pregunta al asistente…',
    },
    {
      key: 'chat.assistantcomposer.speech_input_is_not_available',
      locale: 'es',
      template: 'La entrada de voz no está disponible.',
    },
    {
      key: 'chat.assistantdock.continue',
      locale: 'es',
      template: 'Continuar',
    },
    {
      key: 'chat.assistantdock.new_conversation',
      locale: 'es',
      template: 'Nueva conversación',
    },
    {
      key: 'chat.assistantdock.pause',
      locale: 'es',
      template: 'Pausar',
    },
    {
      key: 'chat.caption_overlay.scroll_down',
      locale: 'es',
      template: 'Desplazar subtítulos hacia abajo',
    },
    {
      key: 'chat.caption_overlay.scroll_up',
      locale: 'es',
      template: 'Desplazar subtítulos hacia arriba',
    },
    {
      key: 'chat.captionoverlay.captions',
      locale: 'es',
      template: 'Subtítulos',
    },
    {
      key: 'chat.character_conversation.assistant_reply',
      locale: 'es',
      template: 'Respuesta del asistente',
    },
    {
      key: 'chat.character_conversation.listening_notice',
      locale: 'es',
      template:
        'El modo de escucha mantiene la conversación y las confirmaciones activas y oculta el historial de mensajes.',
    },
    {
      key: 'chat.character_conversation.message',
      locale: 'es',
      template: 'Escribe tu mensaje',
    },
    {
      key: 'chat.character_conversation.saved_character',
      locale: 'es',
      template: 'Personaje fotográfico guardado',
    },
    {
      key: 'chat.character_conversation.saved_conversation',
      locale: 'es',
      template: 'Conversación con el personaje guardado',
    },
    {
      key: 'chat.character_conversation.send',
      locale: 'es',
      template: 'Enviar mensaje',
    },
    {
      key: 'chat.character_conversation.speak',
      locale: 'es',
      template: 'Habla con tu asistente',
    },
    {
      key: 'chat.character_conversation.speech_failed',
      locale: 'es',
      template:
        'No se pudo reproducir la respuesta hablada. La respuesta se muestra abajo.',
    },
    {
      key: 'chat.character_conversation.unavailable',
      locale: 'es',
      template:
        'La entrada de voz no está disponible. Escribe tu mensaje abajo.',
    },
    {
      key: 'chat.character_conversation.voice_input',
      locale: 'es',
      template: 'Entrada de voz',
    },
    {
      key: 'chat.characterconversation.apply_draft_proposal',
      locale: 'es',
      template: 'Aplicar propuesta de borrador',
    },
    {
      key: 'chat.characterconversation.apply_navigation_proposal',
      locale: 'es',
      template: 'Aplicar propuesta de navegación',
    },
    {
      key: 'chat.characterconversation.character_assistant',
      locale: 'es',
      template: 'Asistente del personaje',
    },
    {
      key: 'chat.characterconversation.character_conversation_controls',
      locale: 'es',
      template: 'Controles de conversación del personaje',
    },
    {
      key: 'chat.characterconversation.disable_spoken_replies',
      locale: 'es',
      template: 'Desactivar respuestas habladas',
    },
    {
      key: 'chat.characterconversation.draft_subject',
      locale: 'es',
      template: 'Asunto del borrador',
    },
    {
      key: 'chat.characterconversation.enable_spoken_replies',
      locale: 'es',
      template: 'Activar respuestas habladas',
    },
    {
      key: 'chat.characterconversation.leave_listening_mode',
      locale: 'es',
      template: 'Salir del modo de escucha',
    },
    {
      key: 'chat.characterconversation.listening_mode',
      locale: 'es',
      template: 'Modo de escucha',
    },
    {
      key: 'chat.characterconversation.navigate_workbench',
      locale: 'es',
      template: 'Navegar por el entorno',
    },
    {
      key: 'chat.characterconversation.open_a_known_local_workbench_section',
      locale: 'es',
      template: 'Abrir una sección conocida del entorno local.',
    },
    {
      key: 'chat.characterconversation.open_the_assistant_before_speaking',
      locale: 'es',
      template: 'Abre el asistente antes de hablar.',
    },
    {
      key: 'chat.characterconversation.save_a_character_in_character_setup_to_bring_it_into_this_conversation',
      locale: 'es',
      template:
        'Guarda un personaje en Configuración del personaje para incorporarlo a esta conversación.',
    },
    {
      key: 'chat.characterconversation.stage_a_draft_subject_for_review',
      locale: 'es',
      template: 'Preparar el asunto de un borrador para revisión.',
    },
    {
      key: 'chat.characterconversation.stage_draft_subject',
      locale: 'es',
      template: 'Preparar asunto del borrador',
    },
    {
      key: 'chat.characterconversation.talk_to_your_assistant',
      locale: 'es',
      template: 'Habla con tu asistente',
    },
    {
      key: 'chat.characterconversation.workbench_section',
      locale: 'es',
      template: 'Sección del entorno',
    },
    {
      key: 'chat.characterconversationvoice.stop_listening',
      locale: 'es',
      template: 'Detener escucha',
    },
    {
      key: 'chat.characterconversationvoice.your_message_could_not_be_sent_try_typing_it_again',
      locale: 'es',
      template: 'No se pudo enviar tu mensaje. Intenta escribirlo de nuevo.',
    },
    {
      key: 'chat.chat_layout.resize_sidebar',
      locale: 'es',
      template: 'Cambiar el tamaño de la barra lateral',
    },
    {
      key: 'chat.chat_layout.rooms_label',
      locale: 'es',
      template: 'Salas de chat',
    },
    {
      key: 'chat.chat_tab.chat_with',
      locale: 'es',
      template: 'Chat con {name}',
    },
    {
      key: 'chat.chat_tab.close',
      locale: 'es',
      template: 'Cerrar',
    },
    {
      key: 'chat.chat_tab.collapse',
      locale: 'es',
      template: 'Contraer chat',
    },
    {
      key: 'chat.chat_tab.minimize',
      locale: 'es',
      template: 'Minimizar',
    },
    {
      key: 'chat.chat_tab.open_chat_with',
      locale: 'es',
      template: 'Abrir chat con {name}',
    },
    {
      key: 'chat.chat_tab.unread',
      locale: 'es',
      template: '{count} sin leer',
    },
    {
      key: 'chat.chat_tab_list.close',
      locale: 'es',
      template: 'Cerrar',
    },
    {
      key: 'chat.chat_tab_list.close_chat_with',
      locale: 'es',
      template: 'Cerrar chat con {name}',
    },
    {
      key: 'chat.chat_tab_list.minimized_chats',
      locale: 'es',
      template: 'Chats minimizados',
    },
    {
      key: 'chat.chat_tab_list.open_chat_with',
      locale: 'es',
      template: 'Abrir chat con {name}',
    },
    {
      key: 'chat.chat_tab_list.unread',
      locale: 'es',
      template: '{count} sin leer',
    },
    {
      key: 'chat.chat_tabs.tabs_label',
      locale: 'es',
      template: 'Pestañas de chat',
    },
    {
      key: 'chat.devphotohelpersetup.saved_photo_helper',
      locale: 'es',
      template: 'Ayudante fotográfico guardado',
    },
    {
      key: 'chat.devphotohelpersetup.saved_photo_helper_is_unavailable',
      locale: 'es',
      template: 'El ayudante fotográfico guardado no está disponible.',
    },
    {
      key: 'chat.feedback.action_error',
      locale: 'es',
      template: 'No se pudo completar esta acción. Inténtalo de nuevo.',
    },
    {
      key: 'chat.feedback.added',
      locale: 'es',
      template: 'Se añadió {name}',
    },
    {
      key: 'chat.feedback.adding',
      locale: 'es',
      template: 'Añadiendo {name}',
    },
    {
      key: 'chat.feedback.cancel',
      locale: 'es',
      template: 'Cancelar',
    },
    {
      key: 'chat.feedback.checked_app_history',
      locale: 'es',
      template: 'Se revisó el historial de la aplicación',
    },
    {
      key: 'chat.feedback.checked_how_a_list_works',
      locale: 'es',
      template: 'Se revisó cómo funciona una lista',
    },
    {
      key: 'chat.feedback.checked_pending_approvals',
      locale: 'es',
      template: 'Se revisaron las aprobaciones pendientes',
    },
    {
      key: 'chat.feedback.checked_records',
      locale: 'es',
      template: 'Se revisaron los registros',
    },
    {
      key: 'chat.feedback.checked_the_app_structure',
      locale: 'es',
      template: 'Se revisó la estructura de la aplicación',
    },
    {
      key: 'chat.feedback.completed',
      locale: 'es',
      template: 'Se completó {name}',
    },
    {
      key: 'chat.feedback.completed_this_action',
      locale: 'es',
      template: 'Se completó esta acción',
    },
    {
      key: 'chat.feedback.conversation',
      locale: 'es',
      template: 'Conversación',
    },
    {
      key: 'chat.feedback.could_not_complete_this_action',
      locale: 'es',
      template: 'No se pudo completar esta acción',
    },
    {
      key: 'chat.feedback.deleted',
      locale: 'es',
      template: 'Se eliminó {name}',
    },
    {
      key: 'chat.feedback.deleting',
      locale: 'es',
      template: 'Eliminando {name}',
    },
    {
      key: 'chat.feedback.done',
      locale: 'es',
      template: 'Listo',
    },
    {
      key: 'chat.feedback.empty_answer',
      locale: 'es',
      template:
        'No pude responder a eso. Inténtalo de nuevo o reformula la pregunta.',
    },
    {
      key: 'chat.feedback.getting_a_change_ready',
      locale: 'es',
      template: 'Preparando un cambio…',
    },
    {
      key: 'chat.feedback.looked_for_useful_lists',
      locale: 'es',
      template: 'Se buscaron listas útiles',
    },
    {
      key: 'chat.feedback.looked_up',
      locale: 'es',
      template: 'Se consultó {name}',
    },
    {
      key: 'chat.feedback.looking_up',
      locale: 'es',
      template: 'Consultando {name}',
    },
    {
      key: 'chat.feedback.making_options',
      locale: 'es',
      template: 'Creando opciones…',
    },
    {
      key: 'chat.feedback.making_the_change',
      locale: 'es',
      template: 'Aplicando el cambio…',
    },
    {
      key: 'chat.feedback.new_conversation',
      locale: 'es',
      template: 'Nueva conversación',
    },
    {
      key: 'chat.feedback.nothing_came_back_try_again',
      locale: 'es',
      template: 'No se recibió nada. Inténtalo de nuevo.',
    },
    {
      key: 'chat.feedback.paused',
      locale: 'es',
      template: 'En pausa',
    },
    {
      key: 'chat.feedback.pick_one',
      locale: 'es',
      template: 'Elige una opción',
    },
    {
      key: 'chat.feedback.pick_one_of_the_options',
      locale: 'es',
      template: 'Elige una de las opciones',
    },
    {
      key: 'chat.feedback.sending',
      locale: 'es',
      template: 'Enviando…',
    },
    {
      key: 'chat.feedback.stopped',
      locale: 'es',
      template: 'Detenido',
    },
    {
      key: 'chat.feedback.thinking',
      locale: 'es',
      template: 'Analizando · {name} ({index}/{count}){note}',
    },
    {
      key: 'chat.feedback.thinking_2',
      locale: 'es',
      template: 'Pensando…',
    },
    {
      key: 'chat.feedback.this_is_no_longer_on_the_page',
      locale: 'es',
      template: 'Esto ya no está en la página.',
    },
    {
      key: 'chat.feedback.turn_budget',
      locale: 'es',
      template:
        'Alcancé el límite de este turno antes de terminar. Vuelve a preguntar para continuar.',
    },
    {
      key: 'chat.feedback.updated',
      locale: 'es',
      template: 'Se actualizó {name}',
    },
    {
      key: 'chat.feedback.updating',
      locale: 'es',
      template: 'Actualizando {name}',
    },
    {
      key: 'chat.feedback.use_this',
      locale: 'es',
      template: 'Usar esta opción',
    },
    {
      key: 'chat.feedback.waiting',
      locale: 'es',
      template: 'Esperando tu respuesta',
    },
    {
      key: 'chat.feedback.waiting_for_your_ok',
      locale: 'es',
      template: 'Esperando tu confirmación…',
    },
    {
      key: 'chat.feedback.workflow_handoff',
      locale: 'es',
      template: 'Analizando la situación',
    },
    {
      key: 'chat.feedback.approval_waiting',
      locale: 'es',
      template: 'Esperando tu aprobación.',
    },
    {
      key: 'chat.feedback.working_on',
      locale: 'es',
      template: 'Trabajando en {name}',
    },
    {
      key: 'chat.feedback.working_on_it',
      locale: 'es',
      template: 'Trabajando en ello…',
    },
    {
      key: 'chat.feedback.working_on_this_action',
      locale: 'es',
      template: 'Trabajando en esta acción',
    },
    {
      key: 'chat.file_upload.disabled',
      locale: 'es',
      template: 'Carga desactivada',
    },
    {
      key: 'chat.file_upload.drop_files',
      locale: 'es',
      template: 'Suelta archivos aquí o haz clic para buscarlos',
    },
    {
      key: 'chat.file_upload.max_size',
      locale: 'es',
      template: 'Máximo {size} por archivo',
    },
    {
      key: 'chat.file_upload.preview',
      locale: 'es',
      template: 'Archivos para subir',
    },
    {
      key: 'chat.file_upload.remove',
      locale: 'es',
      template: 'Eliminar {name}',
    },
    {
      key: 'chat.file_upload.the_selected_files_exceed_the_limit',
      locale: 'es',
      template:
        'Los archivos seleccionados superan el límite de {limit}: {names}',
    },
    {
      key: 'chat.file_upload.upload_files',
      locale: 'es',
      template: 'Subir {count} archivo{plural}',
    },
    {
      key: 'chat.file_upload.upload_one',
      locale: 'es',
      template: 'Subir {count} archivo',
    },
    {
      key: 'chat.file_upload.upload_other',
      locale: 'es',
      template: 'Subir {count} archivos',
    },
    {
      key: 'chat.fileupload.clear',
      locale: 'es',
      template: 'Borrar',
    },
    {
      key: 'chat.floating_assistant.close',
      locale: 'es',
      template: 'Cerrar',
    },
    {
      key: 'chat.floating_assistant.collapse',
      locale: 'es',
      template: 'Contraer asistente',
    },
    {
      key: 'chat.floatingassistant.assistant',
      locale: 'es',
      template: 'Asistente',
    },
    {
      key: 'chat.floatingassistant.open_assistant',
      locale: 'es',
      template: 'Abrir asistente',
    },
    {
      key: 'chat.heardcaptions.you_said',
      locale: 'es',
      template: 'Dijiste',
    },
    {
      key: 'chat.helper.add_style',
      locale: 'es',
      template: 'Añadir {style}',
    },
    {
      key: 'chat.helper.back_to_settings',
      locale: 'es',
      template: 'Volver a la configuración del ayudante',
    },
    {
      key: 'chat.helper.bad_happy_payload',
      locale: 'es',
      template: 'Happy no admite un archivo como contenido.',
    },
    {
      key: 'chat.helper.bad_happy_runtime',
      locale: 'es',
      template: 'Happy requiere un entorno de ejecución GSAP de confianza.',
    },
    {
      key: 'chat.helper.bad_photo_payload',
      locale: 'es',
      template:
        'El ayudante fotográfico requiere una estructura y una imagen validadas.',
    },
    {
      key: 'chat.helper.bottom_left',
      locale: 'es',
      template: 'Abajo a la izquierda',
    },
    {
      key: 'chat.helper.bottom_right',
      locale: 'es',
      template: 'Abajo a la derecha',
    },
    {
      key: 'chat.helper.conversation_unavailable',
      locale: 'es',
      template:
        'No se pudo abrir el asistente. Inténtalo de nuevo antes de iniciar el modo de escucha.',
    },
    {
      key: 'chat.helper.custom_setup',
      locale: 'es',
      template: 'Crear un ayudante fotográfico',
    },
    {
      key: 'chat.helper.gallery',
      locale: 'es',
      template: 'Galería de ayudantes',
    },
    {
      key: 'chat.helper.heard_subtitles',
      locale: 'es',
      template: 'Mostrar subtítulos de lo escuchado',
    },
    {
      key: 'chat.helper.load_failed',
      locale: 'es',
      template: 'No se pudo cargar la configuración del ayudante.',
    },
    {
      key: 'chat.helper.load_renderer_failed',
      locale: 'es',
      template: 'No se pudo cargar el ayudante seleccionado.',
    },
    {
      key: 'chat.helper.loading',
      locale: 'es',
      template: 'Cargando la configuración del ayudante…',
    },
    {
      key: 'chat.helper.name',
      locale: 'es',
      template: 'Nombre visible',
    },
    {
      key: 'chat.helper.open_settings_to_choose',
      locale: 'es',
      template: 'Abre la configuración del ayudante para elegir uno guardado.',
    },
    {
      key: 'chat.helper.opening_assistant',
      locale: 'es',
      template: 'Abriendo el asistente. Inicia la escucha cuando esté listo.',
    },
    {
      key: 'chat.helper.photo_saved_apply',
      locale: 'es',
      template: 'Foto guardada. Guarda la configuración para usarla.',
    },
    {
      key: 'chat.helper.photo_style',
      locale: 'es',
      template: 'Foto canadiense de cabeza dividida',
    },
    {
      key: 'chat.helper.placement',
      locale: 'es',
      template: 'Posición',
    },
    {
      key: 'chat.helper.preview',
      locale: 'es',
      template: 'Vista previa del ayudante seleccionado',
    },
    {
      key: 'chat.helper.preview_failed',
      locale: 'es',
      template: 'No se pudo mostrar la vista previa del ayudante seleccionado.',
    },
    {
      key: 'chat.helper.reset',
      locale: 'es',
      template: 'Configuración del ayudante restablecida.',
    },
    {
      key: 'chat.helper.reset_button',
      locale: 'es',
      template: 'Restablecer los valores de la aplicación',
    },
    {
      key: 'chat.helper.reset_failed',
      locale: 'es',
      template: 'No se pudo restablecer la configuración del ayudante.',
    },
    {
      key: 'chat.helper.save',
      locale: 'es',
      template: 'Guardar configuración',
    },
    {
      key: 'chat.helper.save_changes',
      locale: 'es',
      template: 'Guardar cambios',
    },
    {
      key: 'chat.helper.save_failed',
      locale: 'es',
      template: 'No se pudo guardar la configuración del ayudante.',
    },
    {
      key: 'chat.helper.saved',
      locale: 'es',
      template: 'Configuración del ayudante guardada.',
    },
    {
      key: 'chat.helper.saved_photo_named',
      locale: 'es',
      template: '{name} ({date}, {count})',
    },
    {
      key: 'chat.helper.saved_photo_number',
      locale: 'es',
      template: 'Ayudante fotográfico guardado {count}',
    },
    {
      key: 'chat.helper.saving',
      locale: 'es',
      template: 'Guardando…',
    },
    {
      key: 'chat.helper.selected_style_unavailable',
      locale: 'es',
      template: 'El estilo de ayudante seleccionado no está disponible.',
    },
    {
      key: 'chat.helper.spoken_subtitles',
      locale: 'es',
      template: 'Mostrar subtítulos de lo hablado',
    },
    {
      key: 'chat.helper.title',
      locale: 'es',
      template: 'Configuración del ayudante',
    },
    {
      key: 'chat.helper.unavailable',
      locale: 'es',
      template:
        'La configuración del ayudante no está disponible para esta aplicación.',
    },
    {
      key: 'chat.helper.unsaved_changes',
      locale: 'es',
      template: 'Tienes cambios sin guardar.',
    },
    {
      key: 'chat.helper.voice',
      locale: 'es',
      template: 'Voz',
    },
    {
      key: 'chat.listening.start_browser_speech_recognition',
      locale: 'es',
      template: 'Iniciar reconocimiento de voz del navegador',
    },
    {
      key: 'chat.listening.start_the_synthetic_speech_source',
      locale: 'es',
      template: 'Iniciar la fuente de voz sintética',
    },
    {
      key: 'chat.listening.synthetic_mode_no_microphone_provider_or_audio_device_reload_to_change_voic',
      locale: 'es',
      template:
        'Modo sintético: sin micrófono, proveedor ni dispositivo de audio. Vuelve a cargar para cambiar la fuente de voz después de iniciar.',
    },
    {
      key: 'chat.listening.the_start_listening_button_requests_browser_speech_access_browser_speech_ma',
      locale: 'es',
      template:
        'El botón Iniciar escucha solicita acceso a la voz del navegador. El navegador puede utilizar su servicio de voz. Vuelve a cargar para cambiar la fuente de voz después de iniciar.',
    },
    {
      key: 'chat.localization.preview',
      locale: 'es',
      template: 'Vista previa de localización de componentes',
    },
    {
      key: 'chat.localization.switch',
      locale: 'es',
      template: 'Cambiar idioma',
    },
    {
      key: 'chat.member_list.close',
      locale: 'es',
      template: 'Cerrar la lista de miembros',
    },
    {
      key: 'chat.member_list.empty',
      locale: 'es',
      template: 'No hay miembros',
    },
    {
      key: 'chat.member_list.room_members',
      locale: 'es',
      template: 'Miembros de la sala',
    },
    {
      key: 'chat.memberlist.admin',
      locale: 'es',
      template: 'Administrador',
    },
    {
      key: 'chat.memberlist.away',
      locale: 'es',
      template: 'Ausente',
    },
    {
      key: 'chat.memberlist.do_not_disturb',
      locale: 'es',
      template: 'No molestar',
    },
    {
      key: 'chat.memberlist.members',
      locale: 'es',
      template: 'Miembros',
    },
    {
      key: 'chat.memberlist.offline',
      locale: 'es',
      template: 'Desconectado',
    },
    {
      key: 'chat.memberlist.online',
      locale: 'es',
      template: 'En línea',
    },
    {
      key: 'chat.memberlist.owner',
      locale: 'es',
      template: 'Propietario',
    },
    {
      key: 'chat.mention_autocomplete.suggestions',
      locale: 'es',
      template: 'Sugerencias de menciones',
    },
    {
      key: 'chat.message_input.cancel_reply',
      locale: 'es',
      template: 'Cancelar respuesta',
    },
    {
      key: 'chat.message_input.input_label',
      locale: 'es',
      template: 'Entrada de mensaje',
    },
    {
      key: 'chat.message_input.send',
      locale: 'es',
      template: 'Enviar mensaje',
    },
    {
      key: 'chat.message_item.add_reaction',
      locale: 'es',
      template: 'Añadir reacción',
    },
    {
      key: 'chat.message_item.delete',
      locale: 'es',
      template: 'Eliminar',
    },
    {
      key: 'chat.message_item.edit',
      locale: 'es',
      template: 'Editar',
    },
    {
      key: 'chat.message_item.message_from',
      locale: 'es',
      template: 'Mensaje de {name}',
    },
    {
      key: 'chat.message_item.more_actions',
      locale: 'es',
      template: 'Acciones del mensaje',
    },
    {
      key: 'chat.message_item.reply',
      locale: 'es',
      template: 'Responder',
    },
    {
      key: 'chat.message_list.messages_label',
      locale: 'es',
      template: 'Mensajes',
    },
    {
      key: 'chat.message_list.no_messages',
      locale: 'es',
      template: 'Aún no hay mensajes',
    },
    {
      key: 'chat.message_tool_status.completed',
      locale: 'es',
      template: 'Completado',
    },
    {
      key: 'chat.message_tool_status.failed',
      locale: 'es',
      template: 'Falló',
    },
    {
      key: 'chat.message_tool_status.pending',
      locale: 'es',
      template: 'Pendiente',
    },
    {
      key: 'chat.message_tool_status.running',
      locale: 'es',
      template: 'En ejecución',
    },
    {
      key: 'chat.messageinput.type_a_message',
      locale: 'es',
      template: 'Escribe un mensaje…',
    },
    {
      key: 'chat.messageitem.edited',
      locale: 'es',
      template: '(editado)',
    },
    {
      key: 'chat.messageitem.ms',
      locale: 'es',
      template: '{duration} ms',
    },
    {
      key: 'chat.metadata.agent_chat',
      locale: 'es',
      template: 'Chat con agentes',
    },
    {
      key: 'chat.metadata.chat',
      locale: 'es',
      template: 'Chat',
    },
    {
      key: 'chat.metadata.chat_composer_with_reply_context_and_keyboard_send_affordance',
      locale: 'es',
      template:
        'Editor de chat con contexto de respuesta y envío mediante teclado.',
    },
    {
      key: 'chat.metadata.chat_layout',
      locale: 'es',
      template: 'Diseño del chat',
    },
    {
      key: 'chat.metadata.chat_message_input_with_attachments',
      locale: 'es',
      template: 'Entrada de mensajes de chat con archivos adjuntos',
    },
    {
      key: 'chat.metadata.chat_tabs',
      locale: 'es',
      template: 'Pestañas de chat',
    },
    {
      key: 'chat.metadata.discord_slack_style_chat_layout_with_sidebar',
      locale: 'es',
      template: 'Diseño de chat al estilo de Discord o Slack con barra lateral',
    },
    {
      key: 'chat.metadata.facebook_style_expandable_chat_tabs',
      locale: 'es',
      template: 'Pestañas de chat ampliables al estilo de Facebook',
    },
    {
      key: 'chat.metadata.full_agent_conversation_interface',
      locale: 'es',
      template: 'Interfaz completa de conversación con agentes',
    },
    {
      key: 'chat.metadata.grouped_chat_transcript_with_replies_and_reactions_for_a_conversation_threa',
      locale: 'es',
      template:
        'Transcripción de chat agrupada con respuestas y reacciones de un hilo de conversación.',
    },
    {
      key: 'chat.metadata.message_input',
      locale: 'es',
      template: 'Entrada de mensaje',
    },
    {
      key: 'chat.metadata.message_list',
      locale: 'es',
      template: 'Lista de mensajes',
    },
    {
      key: 'chat.metadata.real_time_chat_rooms_dms_threads_and_agent_conversations',
      locale: 'es',
      template:
        'Salas de chat en tiempo real, mensajes directos, hilos y conversaciones con agentes',
    },
    {
      key: 'chat.metadata.room_list',
      locale: 'es',
      template: 'Lista de salas',
    },
    {
      key: 'chat.metadata.scrollable_chat_message_feed',
      locale: 'es',
      template: 'Lista desplazable de mensajes de chat',
    },
    {
      key: 'chat.metadata.sidebar_navigation_for_rooms_dms_and_agent_conversations_with_unread_state',
      locale: 'es',
      template:
        'Navegación lateral para salas, mensajes directos y conversaciones con agentes con estado de lectura.',
    },
    {
      key: 'chat.metadata.sidebar_room_navigation_with_unread_badges',
      locale: 'es',
      template:
        'Navegación lateral de salas con indicadores de mensajes sin leer',
    },
    {
      key: 'chat.metadata.static_composer_state_only_no_live_chat_service_is_connected',
      locale: 'es',
      template:
        'Solo muestra el estado estático del editor; no hay ningún servicio de chat conectado.',
    },
    {
      key: 'chat.metadata.static_mock_fixture',
      locale: 'es',
      template: 'Ejemplo simulado estático',
    },
    {
      key: 'chat.metadata.static_room_data_only_no_live_chat_service_is_connected',
      locale: 'es',
      template:
        'Solo contiene datos estáticos de salas; no hay ningún servicio de chat conectado.',
    },
    {
      key: 'chat.metadata.static_transcript_data_only_no_live_chat_service_is_connected',
      locale: 'es',
      template:
        'Solo contiene una transcripción estática; no hay ningún servicio de chat conectado.',
    },
    {
      key: 'chat.metadata.thread_panel',
      locale: 'es',
      template: 'Panel de hilo',
    },
    {
      key: 'chat.metadata.threaded_conversation_side_panel',
      locale: 'es',
      template: 'Panel lateral de conversación en hilos',
    },
    {
      key: 'chat.mini_chat.input_label',
      locale: 'es',
      template: 'Entrada de mensaje',
    },
    {
      key: 'chat.mini_chat.messages_label',
      locale: 'es',
      template: 'Mensajes del chat',
    },
    {
      key: 'chat.mini_chat.no_messages',
      locale: 'es',
      template: 'Aún no hay mensajes',
    },
    {
      key: 'chat.mini_chat.placeholder',
      locale: 'es',
      template: 'Escribe un mensaje…',
    },
    {
      key: 'chat.mini_chat.send',
      locale: 'es',
      template: 'Enviar mensaje',
    },
    {
      key: 'chat.model_picker.label',
      locale: 'es',
      template: 'Modelo',
    },
    {
      key: 'chat.page.agent_addressable_draft_form',
      locale: 'es',
      template: 'Formulario de borrador accesible para el agente',
    },
    {
      key: 'chat.page.agent_lab',
      locale: 'es',
      template: 'Laboratorio de agentes',
    },
    {
      key: 'chat.page.and_confirm_the_proposed_action_to_see_the_orders_table_below_update',
      locale: 'es',
      template:
        'y confirma la acción propuesta para ver cómo se actualiza la tabla de pedidos.',
    },
    {
      key: 'chat.page.application_revision',
      locale: 'es',
      template: 'Revisión de la aplicación:',
    },
    {
      key: 'chat.page.assistant_is_replying',
      locale: 'es',
      template: 'El asistente está respondiendo…',
    },
    {
      key: 'chat.page.assistant_replying',
      locale: 'es',
      template: 'El asistente está respondiendo',
    },
    {
      key: 'chat.page.assistant_response_received',
      locale: 'es',
      template: 'Respuesta del asistente recibida',
    },
    {
      key: 'chat.page.assistantdock_demo',
      locale: 'es',
      template: 'Demostración de AssistantDock',
    },
    {
      key: 'chat.page.assistantdock_demo_2',
      locale: 'es',
      template: 'Demostración de AssistantDock',
    },
    {
      key: 'chat.page.assistantdock_width_fixture',
      locale: 'es',
      template: 'Prueba de ancho de AssistantDock',
    },
    {
      key: 'chat.page.attachments',
      locale: 'es',
      template: 'Archivos adjuntos',
    },
    {
      key: 'chat.page.auto',
      locale: 'es',
      template: 'Automático',
    },
    {
      key: 'chat.page.backend',
      locale: 'es',
      template: 'Motor',
    },
    {
      key: 'chat.page.barge_in_detected',
      locale: 'es',
      template: 'Interrupción detectada',
    },
    {
      key: 'chat.page.bonsai_1_7b_bitgpu',
      locale: 'es',
      template: 'Bonsai 1.7B (bitgpu)',
    },
    {
      key: 'chat.page.bonsai_1_7b_bitgpu_2',
      locale: 'es',
      template: 'Bonsai 1.7B — bitgpu',
    },
    {
      key: 'chat.page.caption_controls',
      locale: 'es',
      template: 'Controles de subtítulos',
    },
    {
      key: 'chat.page.caption_mounted',
      locale: 'es',
      template: 'Subtítulo montado',
    },
    {
      key: 'chat.page.caption_overlay_layout_fixture',
      locale: 'es',
      template: 'Prueba de diseño de la capa de subtítulos',
    },
    {
      key: 'chat.page.character_conversation',
      locale: 'es',
      template: 'Conversación con el personaje',
    },
    {
      key: 'chat.page.character_setup',
      locale: 'es',
      template: 'Configuración del personaje',
    },
    {
      key: 'chat.page.character_speech_is_unavailable',
      locale: 'es',
      template: 'La voz del personaje no está disponible.',
    },
    {
      key: 'chat.page.chat_dev',
      locale: 'es',
      template: 'Desarrollo de chat',
    },
    {
      key: 'chat.page.chat_dev_2',
      locale: 'es',
      template: 'Desarrollo de chat',
    },
    {
      key: 'chat.page.chat_dev_navigation',
      locale: 'es',
      template: 'Navegación de desarrollo de chat',
    },
    {
      key: 'chat.page.chat_package_behavior_and_ui_states',
      locale: 'es',
      template: 'Comportamiento del paquete de chat y estados de la interfaz',
    },
    {
      key: 'chat.page.chat_previews',
      locale: 'es',
      template: 'Vistas previas del chat',
    },
    {
      key: 'chat.page.chat_workbench',
      locale: 'es',
      template: 'Entorno de chat',
    },
    {
      key: 'chat.page.controller_mounts',
      locale: 'es',
      template: 'Montajes del controlador',
    },
    {
      key: 'chat.page.credential_backed_chat_when_ai_environment_variables_are_present',
      locale: 'es',
      template: 'Chat con credenciales cuando hay variables de entorno de IA',
    },
    {
      key: 'chat.page.customer',
      locale: 'es',
      template: 'Cliente',
    },
    {
      key: 'chat.page.decision_evidence',
      locale: 'es',
      template: 'Evidencia de decisiones',
    },
    {
      key: 'chat.page.demo_orders_surface_revision',
      locale: 'es',
      template: 'Vista de pedidos de demostración (revisión {revision})',
    },
    {
      key: 'chat.page.dev_chat_status',
      locale: 'es',
      template: 'Estado del chat de desarrollo',
    },
    {
      key: 'chat.page.development_workbenches',
      locale: 'es',
      template: 'Entornos de desarrollo',
    },
    {
      key: 'chat.page.draft_form_agent_addressable',
      locale: 'es',
      template: 'Formulario de borrador — accesible para el agente',
    },
    {
      key: 'chat.page.draft_subject',
      locale: 'es',
      template: 'Asunto del borrador',
    },
    {
      key: 'chat.page.error',
      locale: 'es',
      template: 'Error',
    },
    {
      key: 'chat.page.floating_assistant',
      locale: 'es',
      template: 'Asistente flotante',
    },
    {
      key: 'chat.page.floating_assistant_preview',
      locale: 'es',
      template: 'Vista previa del asistente flotante',
    },
    {
      key: 'chat.page.grow_captions',
      locale: 'es',
      template: 'Alargar subtítulos',
    },
    {
      key: 'chat.page.happyvertical_smrt_chat',
      locale: 'es',
      template: '@happyvertical/smrt-chat',
    },
    {
      key: 'chat.page.heard_enabled',
      locale: 'es',
      template: 'Subtítulos de escucha habilitados',
    },
    {
      key: 'chat.page.helper_settings',
      locale: 'es',
      template: 'Configuración del ayudante',
    },
    {
      key: 'chat.page.hide_assistant',
      locale: 'es',
      template: 'Ocultar asistente',
    },
    {
      key: 'chat.page.hide_conversation_history',
      locale: 'es',
      template: 'Ocultar historial de conversación',
    },
    {
      key: 'chat.page.host_closes_panel',
      locale: 'es',
      template: 'La aplicación cierra el panel',
    },
    {
      key: 'chat.page.idle',
      locale: 'es',
      template: 'Inactivo',
    },
    {
      key: 'chat.page.inference',
      locale: 'es',
      template: 'Inferencia',
    },
    {
      key: 'chat.page.inference_backend_controls',
      locale: 'es',
      template: 'Controles del motor de inferencia',
    },
    {
      key: 'chat.page.inference_request_failed',
      locale: 'es',
      template: 'La solicitud de inferencia falló.',
    },
    {
      key: 'chat.page.inference_returned_an_empty_reply',
      locale: 'es',
      template: 'La inferencia devolvió una respuesta vacía.',
    },
    {
      key: 'chat.page.input',
      locale: 'es',
      template: 'Entrada',
    },
    {
      key: 'chat.page.input_mode',
      locale: 'es',
      template: 'Modo de entrada',
    },
    {
      key: 'chat.page.inspect_decisions',
      locale: 'es',
      template: 'Inspeccionar decisiones',
    },
    {
      key: 'chat.page.listening',
      locale: 'es',
      template: 'Escuchando',
    },
    {
      key: 'chat.page.listening_demo',
      locale: 'es',
      template: 'Demostración de escucha',
    },
    {
      key: 'chat.page.listening_mode_fixture',
      locale: 'es',
      template: 'Prueba del modo de escucha',
    },
    {
      key: 'chat.page.listening_workbench_closed',
      locale: 'es',
      template: 'Entorno de escucha cerrado',
    },
    {
      key: 'chat.page.loading',
      locale: 'es',
      template: 'Cargando…',
    },
    {
      key: 'chat.page.loading_voice_gateway',
      locale: 'es',
      template: 'Cargando pasarela de voz',
    },
    {
      key: 'chat.page.local',
      locale: 'es',
      template: 'Local',
    },
    {
      key: 'chat.page.local_agent_chat_workbench',
      locale: 'es',
      template: 'Entorno local de chat con agente',
    },
    {
      key: 'chat.page.local_endpoint_ready',
      locale: 'es',
      template: 'Punto de acceso local listo',
    },
    {
      key: 'chat.page.mark_order_2_shipped',
      locale: 'es',
      template: 'mark order 2 shipped',
    },
    {
      key: 'chat.page.mark_project_ready',
      locale: 'es',
      template: 'Marcar proyecto como listo',
    },
    {
      key: 'chat.page.message_appended',
      locale: 'es',
      template: 'Mensaje añadido',
    },
    {
      key: 'chat.page.messages',
      locale: 'es',
      template: 'Mensajes',
    },
    {
      key: 'chat.page.microphone_unavailable',
      locale: 'es',
      template: 'Micrófono no disponible',
    },
    {
      key: 'chat.page.mode',
      locale: 'es',
      template: 'Modo',
    },
    {
      key: 'chat.page.new_conversation',
      locale: 'es',
      template: 'Nueva conversación',
    },
    {
      key: 'chat.page.no_ai_response_yet',
      locale: 'es',
      template: 'Aún no hay respuesta de la IA',
    },
    {
      key: 'chat.page.no_assistant_in_this_room',
      locale: 'es',
      template: 'No hay asistente en esta sala',
    },
    {
      key: 'chat.page.no_data_surfaces_mounted',
      locale: 'es',
      template: 'No hay vistas de datos montadas.',
    },
    {
      key: 'chat.page.no_voice_transcript_yet',
      locale: 'es',
      template: 'Aún no hay transcripción de voz',
    },
    {
      key: 'chat.page.not_started',
      locale: 'es',
      template: 'Sin iniciar',
    },
    {
      key: 'chat.page.nothing_staged_yet',
      locale: 'es',
      template: 'Aún no hay cambios preparados',
    },
    {
      key: 'chat.page.observed_application',
      locale: 'es',
      template: 'Aplicación observada',
    },
    {
      key: 'chat.page.offer_choices',
      locale: 'es',
      template: 'Ofrecer opciones',
    },
    {
      key: 'chat.page.on_device_model',
      locale: 'es',
      template: 'Modelo en el dispositivo',
    },
    {
      key: 'chat.page.on_device_model_webllm',
      locale: 'es',
      template: 'Modelo en el dispositivo — WebLLM',
    },
    {
      key: 'chat.page.open_preview_conversation',
      locale: 'es',
      template: 'Abrir conversación de vista previa',
    },
    {
      key: 'chat.page.opening_microphone',
      locale: 'es',
      template: 'Abriendo micrófono',
    },
    {
      key: 'chat.page.order',
      locale: 'es',
      template: 'Pedido',
    },
    {
      key: 'chat.page.order_support',
      locale: 'es',
      template: 'Asistencia con pedidos',
    },
    {
      key: 'chat.page.orders',
      locale: 'es',
      template: 'Pedidos',
    },
    {
      key: 'chat.page.overlay_mounted',
      locale: 'es',
      template: 'Capa montada',
    },
    {
      key: 'chat.page.playback_boundary',
      locale: 'es',
      template: 'Límite de reproducción',
    },
    {
      key: 'chat.page.playback_ended',
      locale: 'es',
      template: 'Reproducción finalizada',
    },
    {
      key: 'chat.page.playback_started',
      locale: 'es',
      template: 'Reproducción iniciada',
    },
    {
      key: 'chat.page.playing_audio',
      locale: 'es',
      template: 'Reproduciendo audio',
    },
    {
      key: 'chat.page.playing_voice_response',
      locale: 'es',
      template: 'Reproduciendo respuesta de voz',
    },
    {
      key: 'chat.page.preview_action',
      locale: 'es',
      template: 'Previsualizar acción',
    },
    {
      key: 'chat.page.preview_failure_remains_visible',
      locale: 'es',
      template: 'El error de vista previa permanece visible',
    },
    {
      key: 'chat.page.previews',
      locale: 'es',
      template: 'Vistas previas',
    },
    {
      key: 'chat.page.project_name',
      locale: 'es',
      template: 'Nombre del proyecto',
    },
    {
      key: 'chat.page.project_status',
      locale: 'es',
      template: 'Estado del proyecto',
    },
    {
      key: 'chat.page.real_microphone_and_browser_speech_opt_in',
      locale: 'es',
      template: 'Micrófono real y voz del navegador (opcional)',
    },
    {
      key: 'chat.page.reload',
      locale: 'es',
      template: 'Volver a cargar',
    },
    {
      key: 'chat.page.request_failed',
      locale: 'es',
      template: 'La solicitud falló',
    },
    {
      key: 'chat.page.request_tool',
      locale: 'es',
      template: 'Solicitar herramienta',
    },
    {
      key: 'chat.page.reset',
      locale: 'es',
      template: 'Restablecer',
    },
    {
      key: 'chat.page.response_received',
      locale: 'es',
      template: 'Respuesta recibida',
    },
    {
      key: 'chat.page.review_the_pending_action_or_finish_the_existing_draft_before_another_voice',
      locale: 'es',
      template:
        'Revisa la acción pendiente o termina el borrador actual antes de otro turno de voz.',
    },
    {
      key: 'chat.page.saved_helper_is_unavailable',
      locale: 'es',
      template: 'El ayudante guardado no está disponible.',
    },
    {
      key: 'chat.page.sent_turns',
      locale: 'es',
      template: 'Turnos enviados:',
    },
    {
      key: 'chat.page.server_route',
      locale: 'es',
      template: 'Ruta del servidor',
    },
    {
      key: 'chat.page.session',
      locale: 'es',
      template: 'Sesión',
    },
    {
      key: 'chat.page.set_status',
      locale: 'es',
      template: 'Establecer estado',
    },
    {
      key: 'chat.page.short_caption',
      locale: 'es',
      template: 'Subtítulo corto',
    },
    {
      key: 'chat.page.short_captions',
      locale: 'es',
      template: 'Subtítulos cortos',
    },
    {
      key: 'chat.page.show_assistant',
      locale: 'es',
      template: 'Mostrar asistente',
    },
    {
      key: 'chat.page.show_assistant_speech',
      locale: 'es',
      template: 'Mostrar lo que dice el asistente',
    },
    {
      key: 'chat.page.show_error',
      locale: 'es',
      template: 'Mostrar error',
    },
    {
      key: 'chat.page.show_what_i_said',
      locale: 'es',
      template: 'Mostrar lo que dije',
    },
    {
      key: 'chat.page.spoken_enabled',
      locale: 'es',
      template: 'Subtítulos hablados habilitados',
    },
    {
      key: 'chat.page.standalone_caption_containment',
      locale: 'es',
      template: 'Contención de subtítulos independientes',
    },
    {
      key: 'chat.page.start',
      locale: 'es',
      template: 'Iniciar',
    },
    {
      key: 'chat.page.start_listening',
      locale: 'es',
      template: 'Iniciar escucha',
    },
    {
      key: 'chat.page.start_listening_to_use_the_synthetic_speech_controls',
      locale: 'es',
      template: 'Inicia la escucha para usar los controles de voz sintética.',
    },
    {
      key: 'chat.page.start_voice_conversation_before_sending_a_voice_turn',
      locale: 'es',
      template:
        'Inicia una conversación de voz antes de enviar un turno de voz.',
    },
    {
      key: 'chat.page.start_work',
      locale: 'es',
      template: 'Iniciar trabajo',
    },
    {
      key: 'chat.page.starting_voice_session',
      locale: 'es',
      template: 'Iniciando sesión de voz',
    },
    {
      key: 'chat.page.starts_with_synthetic_voice_and_playback_events_to_talk_to_the_app_choose_r',
      locale: 'es',
      template:
        'Comienza con voz sintética y eventos de reproducción. Para hablar con la aplicación, elige Micrófono real antes de iniciar y di «mark the project ready». Se requiere compatibilidad del navegador con voz.',
    },
    {
      key: 'chat.page.status',
      locale: 'es',
      template: 'Estado',
    },
    {
      key: 'chat.page.stop',
      locale: 'es',
      template: 'Detener',
    },
    {
      key: 'chat.page.stop_listening',
      locale: 'es',
      template: 'Detener escucha',
    },
    {
      key: 'chat.page.stop_playback',
      locale: 'es',
      template: 'Detener reproducción',
    },
    {
      key: 'chat.page.synthesizing_audio',
      locale: 'es',
      template: 'Sintetizando audio',
    },
    {
      key: 'chat.page.synthetic_final',
      locale: 'es',
      template: 'Transcripción final sintética',
    },
    {
      key: 'chat.page.synthetic_interim',
      locale: 'es',
      template: 'Transcripción parcial sintética',
    },
    {
      key: 'chat.page.tall_captions',
      locale: 'es',
      template: 'Subtítulos altos',
    },
    {
      key: 'chat.page.text',
      locale: 'es',
      template: 'Texto',
    },
    {
      key: 'chat.page.text_chat',
      locale: 'es',
      template: 'Chat de texto',
    },
    {
      key: 'chat.page.the_project_stays_unchanged_until_you_confirm_speech_cannot_approve_it',
      locale: 'es',
      template:
        'El proyecto no cambia hasta que confirmes. La voz no puede aprobarlo.',
    },
    {
      key: 'chat.page.third_caption',
      locale: 'es',
      template: 'Tercer subtítulo',
    },
    {
      key: 'chat.page.this_browser_does_not_support_audioworklet_capture',
      locale: 'es',
      template: 'Este navegador no admite captura mediante AudioWorklet.',
    },
    {
      key: 'chat.page.this_browser_does_not_support_microphone_capture',
      locale: 'es',
      template: 'Este navegador no admite captura de micrófono.',
    },
    {
      key: 'chat.page.this_mock_transport_uses_the_same_permanently_mounted_dock_as_production_co',
      locale: 'es',
      template:
        'Este transporte simulado usa el mismo panel permanente que en producción; ciérralo y vuelve a abrirlo conservando el estado de la conversación.',
    },
    {
      key: 'chat.page.transcribing',
      locale: 'es',
      template: 'Transcribiendo',
    },
    {
      key: 'chat.page.transcript',
      locale: 'es',
      template: 'Transcripción',
    },
    {
      key: 'chat.page.transcript_received',
      locale: 'es',
      template: 'Transcripción recibida',
    },
    {
      key: 'chat.page.try_saying_mark_the_project_ready',
      locale: 'es',
      template: 'Prueba a decir: mark the project ready.',
    },
    {
      key: 'chat.page.type',
      locale: 'es',
      template: 'Escribe',
    },
    {
      key: 'chat.page.voice',
      locale: 'es',
      template: 'Voz',
    },
    {
      key: 'chat.page.voice_audio_playback_failed',
      locale: 'es',
      template: 'No se pudo reproducir el audio de voz.',
    },
    {
      key: 'chat.page.voice_config_failed',
      locale: 'es',
      template: 'Error de configuración de voz',
    },
    {
      key: 'chat.page.voice_config_request_failed',
      locale: 'es',
      template: 'La solicitud de configuración de voz falló.',
    },
    {
      key: 'chat.page.voice_controls',
      locale: 'es',
      template: 'Controles de voz',
    },
    {
      key: 'chat.page.voice_conversation_controls',
      locale: 'es',
      template: 'Controles de conversación de voz',
    },
    {
      key: 'chat.page.voice_conversation_failed',
      locale: 'es',
      template: 'La conversación de voz falló.',
    },
    {
      key: 'chat.page.voice_disconnected',
      locale: 'es',
      template: 'Voz desconectada',
    },
    {
      key: 'chat.page.voice_error',
      locale: 'es',
      template: 'Error de voz',
    },
    {
      key: 'chat.page.voice_gateway_error',
      locale: 'es',
      template: 'Error de la pasarela de voz.',
    },
    {
      key: 'chat.page.voice_gateway_is_not_configured',
      locale: 'es',
      template: 'La pasarela de voz no está configurada.',
    },
    {
      key: 'chat.page.voice_gateway_not_configured',
      locale: 'es',
      template: 'Pasarela de voz sin configurar',
    },
    {
      key: 'chat.page.voice_gateway_not_loaded',
      locale: 'es',
      template: 'Pasarela de voz sin cargar',
    },
    {
      key: 'chat.page.voice_gateway_ready',
      locale: 'es',
      template: 'Pasarela de voz lista',
    },
    {
      key: 'chat.page.voice_gateway_sent_invalid_json',
      locale: 'es',
      template: 'La pasarela de voz envió JSON no válido.',
    },
    {
      key: 'chat.page.voice_is_not_connected',
      locale: 'es',
      template: 'La voz no está conectada',
    },
    {
      key: 'chat.page.voice_response_received',
      locale: 'es',
      template: 'Respuesta de voz recibida',
    },
    {
      key: 'chat.page.voice_socket_connection_failed',
      locale: 'es',
      template: 'La conexión de voz falló.',
    },
    {
      key: 'chat.page.voice_socket_failed',
      locale: 'es',
      template: 'Error de conexión de voz',
    },
    {
      key: 'chat.page.voice_socket_ready',
      locale: 'es',
      template: 'Conexión de voz lista',
    },
    {
      key: 'chat.page.voice_start_failed',
      locale: 'es',
      template: 'No se pudo iniciar la voz',
    },
    {
      key: 'chat.page.voice_stopped',
      locale: 'es',
      template: 'Voz detenida',
    },
    {
      key: 'chat.page.voice_target',
      locale: 'es',
      template: 'Destino de voz',
    },
    {
      key: 'chat.page.voice_text_turn_sent',
      locale: 'es',
      template: 'Turno de texto de voz enviado',
    },
    {
      key: 'chat.page.voice_token_is_server_side_only',
      locale: 'es',
      template: 'El token de voz solo está en el servidor',
    },
    {
      key: 'chat.page.voice_token_unavailable',
      locale: 'es',
      template: 'Token de voz no disponible',
    },
    {
      key: 'chat.page.waiting_for_response',
      locale: 'es',
      template: 'Esperando respuesta',
    },
    {
      key: 'chat.page.watch_the_app_talk_to_your_assistant',
      locale: 'es',
      template: 'Mira la aplicación y habla con tu asistente',
    },
    {
      key: 'chat.presence.unknown',
      locale: 'es',
      template: 'Presencia desconocida',
    },
    {
      key: 'chat.previews.component_previews_for_happyvertical_smrt_chat',
      locale: 'es',
      template: 'Vistas previas de componentes de @happyvertical/smrt-chat.',
    },
    {
      key: 'chat.reaction_picker.react_with',
      locale: 'es',
      template: 'Reaccionar con {emoji}',
    },
    {
      key: 'chat.reaction_picker.reactions',
      locale: 'es',
      template: 'Reacciones con emojis',
    },
    {
      key: 'chat.read_receipts.read_status',
      locale: 'es',
      template: 'Lecturas: {readCount} de {total}',
    },
    {
      key: 'chat.recipe.ask_an_ai_assistant_about_the_page_you_are_on_from_a_dock_in_the_app_shell',
      locale: 'es',
      template:
        'Consulta a un asistente de IA sobre la página actual desde un panel de la aplicación.',
    },
    {
      key: 'chat.recipe.assistant',
      locale: 'es',
      template: 'Asistente',
    },
    {
      key: 'chat.recipe.chat_room',
      locale: 'es',
      template: 'sala de chat',
    },
    {
      key: 'chat.recipe.chat_rooms',
      locale: 'es',
      template: 'Salas de chat',
    },
    {
      key: 'chat.recipe.keep_conversations_and_shared_work_in_one_place',
      locale: 'es',
      template:
        'Mantén las conversaciones y el trabajo compartido en un solo lugar.',
    },
    {
      key: 'chat.recipe.last_message',
      locale: 'es',
      template: 'Último mensaje',
    },
    {
      key: 'chat.recipe.organize_team_conversations_in_rooms_with_threads_and_reactions',
      locale: 'es',
      template:
        'Organiza las conversaciones del equipo en salas con hilos y reacciones.',
    },
    {
      key: 'chat.recipe.people_and_the_conversations_that_keep_them_aligned',
      locale: 'es',
      template:
        'Las personas y las conversaciones que las mantienen coordinadas.',
    },
    {
      key: 'chat.recipe.team',
      locale: 'es',
      template: 'Equipo',
    },
    {
      key: 'chat.recipe.team_chat',
      locale: 'es',
      template: 'Chat de equipo',
    },
    {
      key: 'chat.recipe.team_chat_2',
      locale: 'es',
      template: 'Chat de equipo',
    },
    {
      key: 'chat.recipe.team_collaboration',
      locale: 'es',
      template: 'Colaboración en equipo',
    },
    {
      key: 'chat.recipe.team_conversations_organized_by_topic_or_audience',
      locale: 'es',
      template:
        'Conversaciones de equipo organizadas por tema o destinatarios.',
    },
    {
      key: 'chat.room_choices.agent',
      locale: 'es',
      template: 'Agente',
    },
    {
      key: 'chat.room_choices.anyone_can_join_and_view_messages',
      locale: 'es',
      template: 'Cualquiera puede unirse y ver los mensajes',
    },
    {
      key: 'chat.room_choices.conversation_with_an_ai_agent',
      locale: 'es',
      template: 'Conversación con un agente de IA',
    },
    {
      key: 'chat.room_choices.direct_message',
      locale: 'es',
      template: 'Mensaje directo',
    },
    {
      key: 'chat.room_choices.invite_only_hidden_from_non_members',
      locale: 'es',
      template: 'Solo con invitación, oculto para quienes no son miembros',
    },
    {
      key: 'chat.room_choices.private_channel',
      locale: 'es',
      template: 'Canal privado',
    },
    {
      key: 'chat.room_choices.private_conversation_between_users',
      locale: 'es',
      template: 'Conversación privada entre usuarios',
    },
    {
      key: 'chat.room_choices.public_channel',
      locale: 'es',
      template: 'Canal público',
    },
    {
      key: 'chat.room_create_dialog.close',
      locale: 'es',
      template: 'Cerrar el diálogo de creación de sala',
    },
    {
      key: 'chat.room_create_dialog.create_room',
      locale: 'es',
      template: 'Crear sala',
    },
    {
      key: 'chat.room_create_dialog.description_placeholder',
      locale: 'es',
      template: '¿De qué trata esta sala?',
    },
    {
      key: 'chat.room_create_dialog.name_placeholder',
      locale: 'es',
      template: 'p. ej., general, novedades-del-proyecto',
    },
    {
      key: 'chat.room_create_dialog.required',
      locale: 'es',
      template: 'obligatorio',
    },
    {
      key: 'chat.room_create_dialog.room_name',
      locale: 'es',
      template: 'Nombre de la sala',
    },
    {
      key: 'chat.room_create_dialog.room_type',
      locale: 'es',
      template: 'Tipo de sala',
    },
    {
      key: 'chat.room_create_dialog.title',
      locale: 'es',
      template: 'Crear una sala',
    },
    {
      key: 'chat.room_header.members',
      locale: 'es',
      template: 'Miembros',
    },
    {
      key: 'chat.room_header.room_label',
      locale: 'es',
      template: 'Sala: {name}',
    },
    {
      key: 'chat.room_header.search',
      locale: 'es',
      template: 'Buscar',
    },
    {
      key: 'chat.room_header.search_messages',
      locale: 'es',
      template: 'Buscar mensajes',
    },
    {
      key: 'chat.room_header.show_members',
      locale: 'es',
      template: 'Mostrar miembros ({count})',
    },
    {
      key: 'chat.room_list.create_first_room',
      locale: 'es',
      template: 'Crea tu primera sala',
    },
    {
      key: 'chat.room_list.create_new_room',
      locale: 'es',
      template: 'Crear una sala nueva',
    },
    {
      key: 'chat.room_list.direct_messages',
      locale: 'es',
      template: 'Mensajes directos',
    },
    {
      key: 'chat.room_list.new_room',
      locale: 'es',
      template: '+ Nueva sala',
    },
    {
      key: 'chat.room_list.no_rooms',
      locale: 'es',
      template: 'Aún no hay salas',
    },
    {
      key: 'chat.room_list.rooms_label',
      locale: 'es',
      template: 'Salas de chat',
    },
    {
      key: 'chat.room_list.unread_messages',
      locale: 'es',
      template: '{count} mensajes sin leer',
    },
    {
      key: 'chat.room_list.unread_one',
      locale: 'es',
      template: '{count} mensaje sin leer',
    },
    {
      key: 'chat.room_list.unread_other',
      locale: 'es',
      template: '{count} mensajes sin leer',
    },
    {
      key: 'chat.roomcreatedialog.cancel',
      locale: 'es',
      template: 'Cancelar',
    },
    {
      key: 'chat.roomcreatedialog.description',
      locale: 'es',
      template: 'Descripción',
    },
    {
      key: 'chat.roomheader.agent_conversation',
      locale: 'es',
      template: 'Conversación con el agente',
    },
    {
      key: 'chat.roomheader.channel',
      locale: 'es',
      template: 'Canal',
    },
    {
      key: 'chat.roomheader.direct_message',
      locale: 'es',
      template: 'Mensaje directo',
    },
    {
      key: 'chat.roomheader.private_channel',
      locale: 'es',
      template: 'Canal privado',
    },
    {
      key: 'chat.roomheader.public_channel',
      locale: 'es',
      template: 'Canal público',
    },
    {
      key: 'chat.roomlist.agents',
      locale: 'es',
      template: 'Agentes',
    },
    {
      key: 'chat.roomlist.channels',
      locale: 'es',
      template: 'Canales',
    },
    {
      key: 'chat.route_feedback.an_attachment_could_not_be_found',
      locale: 'es',
      template: 'No se encontró un archivo adjunto.',
    },
    {
      key: 'chat.route_feedback.choose_approve_or_deny',
      locale: 'es',
      template: 'Elige aprobar o denegar.',
    },
    {
      key: 'chat.route_feedback.conversation_not_found',
      locale: 'es',
      template: 'No se encontró la conversación.',
    },
    {
      key: 'chat.route_feedback.could_not_complete_this_request',
      locale: 'es',
      template: 'No se pudo completar esta solicitud.',
    },
    {
      key: 'chat.route_feedback.invalid_request_origin',
      locale: 'es',
      template: 'Origen de solicitud no válido.',
    },
    {
      key: 'chat.route_feedback.method_not_allowed',
      locale: 'es',
      template: 'Método no permitido.',
    },
    {
      key: 'chat.route_feedback.not_found',
      locale: 'es',
      template: 'No se encontró.',
    },
    {
      key: 'chat.route_feedback.owner_approval_is_unavailable',
      locale: 'es',
      template: 'La aprobación de la persona propietaria no está disponible.',
    },
    {
      key: 'chat.route_feedback.request_failed_status',
      locale: 'es',
      template: 'La solicitud al asistente falló ({status}).',
    },
    {
      key: 'chat.route_feedback.saved_helper_is_unavailable',
      locale: 'es',
      template: 'El ayudante guardado no está disponible.',
    },
    {
      key: 'chat.route_feedback.select_an_organization_to_use_the_assistant',
      locale: 'es',
      template: 'Selecciona una organización para usar el asistente.',
    },
    {
      key: 'chat.route_feedback.sign_in_to_use_the_assistant',
      locale: 'es',
      template: 'Inicia sesión para usar el asistente.',
    },
    {
      key: 'chat.route_feedback.that_model_is_not_available',
      locale: 'es',
      template: 'Ese modelo no está disponible.',
    },
    {
      key: 'chat.route_feedback.the_approved_tool_could_not_run',
      locale: 'es',
      template: 'La herramienta aprobada no pudo ejecutarse.',
    },
    {
      key: 'chat.route_feedback.the_approved_tool_is_no_longer_offered',
      locale: 'es',
      template: 'La herramienta aprobada ya no está disponible.',
    },
    {
      key: 'chat.route_feedback.the_assistant_could_not_answer_this_message_send_it_again',
      locale: 'es',
      template:
        'El asistente no pudo responder a este mensaje. Envíalo de nuevo.',
    },
    {
      key: 'chat.route_feedback.the_assistant_failed',
      locale: 'es',
      template: 'El asistente falló.',
    },
    {
      key: 'chat.route_feedback.the_assistant_is_unavailable_ai_usage_tracking_is_turned_off',
      locale: 'es',
      template:
        'El asistente no está disponible: el seguimiento del uso de IA está desactivado.',
    },
    {
      key: 'chat.route_feedback.the_assistant_is_unavailable_right_now_please_try_again_later',
      locale: 'es',
      template:
        'El asistente no está disponible en este momento. Inténtalo más tarde.',
    },
    {
      key: 'chat.route_feedback.the_assistant_ran_into_a_problem_please_try_again',
      locale: 'es',
      template: 'El asistente encontró un problema. Inténtalo de nuevo.',
    },
    {
      key: 'chat.route_feedback.the_assistant_request_failed',
      locale: 'es',
      template: 'La solicitud al asistente falló.',
    },
    {
      key: 'chat.route_feedback.the_assistant_sent_no_response',
      locale: 'es',
      template: 'El asistente no envió ninguna respuesta.',
    },
    {
      key: 'chat.route_feedback.the_assistant_session_is_no_longer_active',
      locale: 'es',
      template: 'La sesión del asistente ya no está activa.',
    },
    {
      key: 'chat.route_feedback.the_assistant_stopped_responding_before_finishing',
      locale: 'es',
      template: 'El asistente dejó de responder antes de terminar.',
    },
    {
      key: 'chat.route_feedback.the_change_may_or_may_not_have_been_applied_check_again',
      locale: 'es',
      template:
        'Es posible que se haya aplicado el cambio. Compruébalo de nuevo.',
    },
    {
      key: 'chat.route_feedback.local_ai_conversation_too_long',
      locale: 'es',
      template:
        'Esta conversación ya es demasiado larga para la IA de este equipo. Empieza una conversación nueva o elige otra IA en Configuración.',
    },
    {
      key: 'chat.route_feedback.local_ai_not_answering',
      locale: 'es',
      template:
        'La IA de este equipo no responde. Abre la aplicación que la ejecuta, como Ollama, e inténtalo de nuevo, o elige otra IA en Configuración.',
    },
    {
      key: 'chat.route_feedback.local_ollama_outdated',
      locale: 'es',
      template:
        'Esta versión de Ollama es demasiado antigua para usarla aquí. Actualiza Ollama a la versión 0.40.22 o posterior e inténtalo de nuevo.',
    },
    {
      key: 'chat.route_feedback.local_ai_message_too_long',
      locale: 'es',
      template:
        'Ese mensaje es demasiado largo para la IA de este equipo. Envía uno más corto o elige otra IA en Configuración.',
    },
    {
      key: 'chat.route_feedback.built_in_ai_busy',
      locale: 'es',
      template:
        'La IA integrada en este Mac no terminó su respuesta. Inténtalo de nuevo en un momento.',
    },
    {
      key: 'chat.route_feedback.built_in_ai_conversation_too_long',
      locale: 'es',
      template:
        'Esta conversación ya es demasiado larga para la IA integrada en este Mac. Empieza una conversación nueva o elige otra IA en Configuración.',
    },
    {
      key: 'chat.route_feedback.built_in_ai_message_too_long',
      locale: 'es',
      template:
        'Ese mensaje es demasiado largo para la IA integrada en este Mac. Envía uno más corto o elige otra IA en Configuración.',
    },
    {
      key: 'chat.route_feedback.built_in_ai_no_changes',
      locale: 'es',
      template:
        'La IA integrada en este Mac no puede hacer cambios en la aplicación por ti. Elige otra IA en Configuración para eso.',
    },
    {
      key: 'chat.route_feedback.built_in_ai_off',
      locale: 'es',
      template:
        'La IA integrada en este Mac está desactivada. Activa Apple Intelligence en Ajustes del Sistema o elige otra IA en Configuración.',
    },
    {
      key: 'chat.route_feedback.built_in_ai_preparing',
      locale: 'es',
      template:
        'Este Mac todavía está preparando su IA integrada. Inténtalo más tarde o elige otra IA en Configuración.',
    },
    {
      key: 'chat.route_feedback.built_in_ai_refused',
      locale: 'es',
      template:
        'La IA integrada en este Mac no puede responder a eso. Pregunta de otra forma o elige otra IA en Configuración.',
    },
    {
      key: 'chat.route_feedback.built_in_ai_unavailable',
      locale: 'es',
      template:
        'La IA integrada en este Mac no está disponible ahora mismo. Inténtalo de nuevo o elige otra IA en Configuración.',
    },
    {
      key: 'chat.route_feedback.the_file_is_too_large',
      locale: 'es',
      template: 'El archivo es demasiado grande.',
    },
    {
      key: 'chat.route_feedback.the_message_is_empty',
      locale: 'es',
      template: 'El mensaje está vacío.',
    },
    {
      key: 'chat.route_feedback.the_model_is_invalid',
      locale: 'es',
      template: 'El modelo no es válido.',
    },
    {
      key: 'chat.route_feedback.the_owner_denied_this_tool_call_it_did_not_run',
      locale: 'es',
      template:
        'La persona propietaria denegó esta llamada a herramienta. No se ejecutó.',
    },
    {
      key: 'chat.route_feedback.the_pass_input_is_empty',
      locale: 'es',
      template: 'La entrada del paso está vacía.',
    },
    {
      key: 'chat.route_feedback.the_request_is_too_large',
      locale: 'es',
      template: 'La solicitud es demasiado grande.',
    },
    {
      key: 'chat.route_feedback.the_upload_could_not_be_read',
      locale: 'es',
      template: 'No se pudo leer el archivo subido.',
    },
    {
      key: 'chat.route_feedback.this_assistant_does_not_accept_attachments',
      locale: 'es',
      template: 'Este asistente no admite archivos adjuntos.',
    },
    {
      key: 'chat.route_feedback.this_assistant_has_no_actions',
      locale: 'es',
      template: 'Este asistente no tiene acciones.',
    },
    {
      key: 'chat.route_feedback.this_change_needs_a_workflow_run_and_chat_cannot_start_one_here_turn_on_han',
      locale: 'es',
      template:
        'Este cambio requiere ejecutar un flujo de trabajo y el chat no puede iniciarlo aquí. Activa la transferencia de cambios a un flujo de trabajo en la configuración del asistente y vuelve a preguntar.',
    },
    {
      key: 'chat.route_feedback.this_step_could_not_be_resumed_right_now_try_again_in_a_minute',
      locale: 'es',
      template:
        'No se pudo reanudar este paso. Inténtalo de nuevo en un minuto.',
    },
    {
      key: 'chat.route_feedback.this_step_expired_or_was_already_answered_ask_again_to_continue',
      locale: 'es',
      template:
        'Este paso caducó o ya se respondió. Vuelve a preguntar para continuar.',
    },
    {
      key: 'chat.route_feedback.working_on_your_request',
      locale: 'es',
      template: 'Trabajando en tu solicitud',
    },
    {
      key: 'chat.route_feedback.your_account_has_no_profile_so_it_cannot_use_the_assistant',
      locale: 'es',
      template:
        'Tu cuenta no tiene un perfil, por lo que no puede usar el asistente.',
    },
    {
      key: 'chat.route_feedback.your_session_cannot_use_the_assistant',
      locale: 'es',
      template: 'Tu sesión no puede usar el asistente.',
    },
    {
      key: 'chat.search_messages.clear',
      locale: 'es',
      template: 'Borrar búsqueda',
    },
    {
      key: 'chat.search_messages.close',
      locale: 'es',
      template: 'Cerrar búsqueda',
    },
    {
      key: 'chat.search_messages.empty',
      locale: 'es',
      template: 'Introduce un término para buscar mensajes',
    },
    {
      key: 'chat.search_messages.input_placeholder',
      locale: 'es',
      template: 'Buscar mensajes…',
    },
    {
      key: 'chat.search_messages.no_results',
      locale: 'es',
      template: 'No se encontraron mensajes para «{query}»',
    },
    {
      key: 'chat.search_messages.no_results_hint',
      locale: 'es',
      template: 'Prueba otras palabras clave o revisa la ortografía',
    },
    {
      key: 'chat.search_messages.query',
      locale: 'es',
      template: 'Consulta de búsqueda',
    },
    {
      key: 'chat.search_messages.results',
      locale: 'es',
      template: 'Resultados de búsqueda',
    },
    {
      key: 'chat.search_messages.results_count',
      locale: 'es',
      template: 'Se encontraron {count} resultado{plural}',
    },
    {
      key: 'chat.search_messages.results_one',
      locale: 'es',
      template: 'Se encontró {count} resultado',
    },
    {
      key: 'chat.search_messages.results_other',
      locale: 'es',
      template: 'Se encontraron {count} resultados',
    },
    {
      key: 'chat.search_messages.search',
      locale: 'es',
      template: 'Buscar mensajes',
    },
    {
      key: 'chat.search_messages.title',
      locale: 'es',
      template: 'Buscar mensajes',
    },
    {
      key: 'chat.session.closed',
      locale: 'es',
      template: 'Cerrada',
    },
    {
      key: 'chat.session.expired',
      locale: 'es',
      template: 'Caducada',
    },
    {
      key: 'chat.session.unknown',
      locale: 'es',
      template: 'Estado de sesión desconocido',
    },
    {
      key: 'chat.spokencaptions.assistant_is_speaking',
      locale: 'es',
      template: 'El asistente está hablando',
    },
    {
      key: 'chat.thread_panel.close',
      locale: 'es',
      template: 'Cerrar hilo',
    },
    {
      key: 'chat.thread_panel.participants_one',
      locale: 'es',
      template: '· {count} participante',
    },
    {
      key: 'chat.thread_panel.participants_other',
      locale: 'es',
      template: '· {count} participantes',
    },
    {
      key: 'chat.thread_panel.replies_one',
      locale: 'es',
      template: '{count} respuesta',
    },
    {
      key: 'chat.thread_panel.replies_other',
      locale: 'es',
      template: '{count} respuestas',
    },
    {
      key: 'chat.thread_panel.reply_placeholder',
      locale: 'es',
      template: 'Responder en el hilo…',
    },
    {
      key: 'chat.thread_panel.thread_label',
      locale: 'es',
      template: 'Hilo: {title}',
    },
    {
      key: 'chat.threadpanel.resolved',
      locale: 'es',
      template: 'Resuelto',
    },
    {
      key: 'chat.threadpanel.thread',
      locale: 'es',
      template: 'Hilo',
    },
    {
      key: 'chat.tool_call.unknown_status',
      locale: 'es',
      template: 'Estado desconocido',
    },
    {
      key: 'chat.tool_call_display.applied_successfully',
      locale: 'es',
      template: 'Cambio aplicado correctamente.',
    },
    {
      key: 'chat.tool_call_display.confirm',
      locale: 'es',
      template: 'Confirmar',
    },
    {
      key: 'chat.tool_call_display.reject',
      locale: 'es',
      template: 'Rechazar',
    },
    {
      key: 'chat.tool_call_display.running',
      locale: 'es',
      template: 'En ejecución',
    },
    {
      key: 'chat.tool_call_display.tool_call',
      locale: 'es',
      template: 'Llamada a herramienta: {toolName}',
    },
    {
      key: 'chat.toolcalldisplay.action_failed',
      locale: 'es',
      template: 'La acción falló',
    },
    {
      key: 'chat.toolcalldisplay.applied',
      locale: 'es',
      template: 'Aplicado',
    },
    {
      key: 'chat.toolcalldisplay.applied_change',
      locale: 'es',
      template: 'Cambio aplicado',
    },
    {
      key: 'chat.toolcalldisplay.arguments',
      locale: 'es',
      template: 'Argumentos',
    },
    {
      key: 'chat.toolcalldisplay.awaiting_confirmation',
      locale: 'es',
      template: 'Esperando confirmación',
    },
    {
      key: 'chat.toolcalldisplay.completed',
      locale: 'es',
      template: 'Completado',
    },
    {
      key: 'chat.toolcalldisplay.error',
      locale: 'es',
      template: 'Error',
    },
    {
      key: 'chat.toolcalldisplay.executing',
      locale: 'es',
      template: 'Ejecutando…',
    },
    {
      key: 'chat.toolcalldisplay.failed',
      locale: 'es',
      template: 'Falló',
    },
    {
      key: 'chat.toolcalldisplay.pending',
      locale: 'es',
      template: 'Pendiente',
    },
    {
      key: 'chat.toolcalldisplay.proposed_change',
      locale: 'es',
      template: 'Cambio propuesto',
    },
    {
      key: 'chat.toolcalldisplay.result',
      locale: 'es',
      template: 'Resultado',
    },
    {
      key: 'chat.toolcalldisplay.running',
      locale: 'es',
      template: 'En ejecución',
    },
    {
      key: 'chat.userpresence.away',
      locale: 'es',
      template: 'Ausente',
    },
    {
      key: 'chat.userpresence.do_not_disturb',
      locale: 'es',
      template: 'No molestar',
    },
    {
      key: 'chat.userpresence.offline',
      locale: 'es',
      template: 'Desconectado',
    },
    {
      key: 'chat.userpresence.online',
      locale: 'es',
      template: 'En línea',
    },
    {
      key: 'chat.workbench.playing_kb_audio',
      locale: 'es',
      template: 'Reproduciendo {size} KB de audio',
    },
    {
      key: 'chat.workbench.transcribing',
      locale: 'es',
      template: 'Transcribiendo ({reason})',
    },
    {
      key: 'chat.workbench.voice_conversation',
      locale: 'es',
      template: 'Conversación de voz',
    },
    {
      key: 'chat.workbench.voice_gateway',
      locale: 'es',
      template: 'Pasarela de voz / {target}',
    },
    {
      key: 'chat.workflow.thinking_step',
      locale: 'es',
      template: 'Analizando esto · {step} ({index}/{count})',
    },
    {
      key: 'chat.workflow.thinking_step_note',
      locale: 'es',
      template: 'Analizando esto · {step} ({index}/{count}) · {note}',
    },
  ],
};
