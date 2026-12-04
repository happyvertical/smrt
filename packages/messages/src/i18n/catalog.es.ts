/** Exact shipped Spanish defaults; identifiers and user-provided variables stay literal. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
export const spanishCatalog: ApplicationMessageCatalog = {
  packageName: '@happyvertical/smrt-messages',
  messages: [
    {
      key: 'messages.account.last_sync',
      locale: 'es',
      template: 'Última sincronización: {date}',
    },
    {
      key: 'messages.account_list.accounts',
      locale: 'es',
      template: 'Cuentas',
    },
    {
      key: 'messages.account_list.empty',
      locale: 'es',
      template: 'No hay cuentas configuradas.',
    },
    {
      key: 'messages.account_list.loading',
      locale: 'es',
      template: 'Cargando cuentas…',
    },
    {
      key: 'messages.accountcard.activate',
      locale: 'es',
      template: 'Activar',
    },
    {
      key: 'messages.accountcard.active',
      locale: 'es',
      template: 'Activo',
    },
    {
      key: 'messages.accountcard.deactivate',
      locale: 'es',
      template: 'Desactivar',
    },
    {
      key: 'messages.accountcard.inactive',
      locale: 'es',
      template: 'Inactivo',
    },
    {
      key: 'messages.accountcard.never_synced',
      locale: 'es',
      template: 'Nunca se ha sincronizado',
    },
    {
      key: 'messages.accountcard.remove',
      locale: 'es',
      template: 'Eliminar',
    },
    {
      key: 'messages.accountcard.sync',
      locale: 'es',
      template: 'Sincronizar',
    },
    {
      key: 'messages.accountcard.unread',
      locale: 'es',
      template: '{unreadCount} sin leer',
    },
    {
      key: 'messages.attachment_upload.drop_files',
      locale: 'es',
      template: 'Suelta archivos o haz clic para adjuntarlos',
    },
    {
      key: 'messages.attachment_upload.remove',
      locale: 'es',
      template: 'Eliminar {name}',
    },
    {
      key: 'messages.compose_form.channel_id_placeholder',
      locale: 'es',
      template: 'ID del canal',
    },
    {
      key: 'messages.compose_form.save_draft',
      locale: 'es',
      template: 'Guardar borrador',
    },
    {
      key: 'messages.compose_form.subject_placeholder',
      locale: 'es',
      template: 'Asunto',
    },
    {
      key: 'messages.composeform.bcc',
      locale: 'es',
      template: 'Cco',
    },
    {
      key: 'messages.composeform.cc',
      locale: 'es',
      template: 'Cc',
    },
    {
      key: 'messages.composeform.channel',
      locale: 'es',
      template: 'Canal',
    },
    {
      key: 'messages.composeform.could_not_send_message',
      locale: 'es',
      template: 'No se pudo enviar el mensaje: {message}',
    },
    {
      key: 'messages.composeform.discard',
      locale: 'es',
      template: 'Descartar',
    },
    {
      key: 'messages.composeform.from',
      locale: 'es',
      template: 'De',
    },
    {
      key: 'messages.composeform.send',
      locale: 'es',
      template: 'Enviar',
    },
    {
      key: 'messages.composeform.sending',
      locale: 'es',
      template: 'Enviando…',
    },
    {
      key: 'messages.composeform.subject',
      locale: 'es',
      template: 'Asunto',
    },
    {
      key: 'messages.composeform.to',
      locale: 'es',
      template: 'Para',
    },
    {
      key: 'messages.composeform.what_s_happening',
      locale: 'es',
      template: '¿Qué está pasando?',
    },
    {
      key: 'messages.composeform.write_your_message',
      locale: 'es',
      template: 'Escribe tu mensaje…',
    },
    {
      key: 'messages.detail.attachments_one',
      locale: 'es',
      template: 'Archivo adjunto ({count})',
    },
    {
      key: 'messages.detail.attachments_other',
      locale: 'es',
      template: 'Archivos adjuntos ({count})',
    },
    {
      key: 'messages.email_account_manager.account_name',
      locale: 'es',
      template: 'Nombre de la cuenta',
    },
    {
      key: 'messages.email_account_manager.account_name_placeholder',
      locale: 'es',
      template: 'p. ej., Trabajo, Personal',
    },
    {
      key: 'messages.email_account_manager.add_account',
      locale: 'es',
      template: '+ Añadir cuenta',
    },
    {
      key: 'messages.email_account_manager.add_account_title',
      locale: 'es',
      template: 'Añadir cuenta de correo',
    },
    {
      key: 'messages.email_account_manager.connection_failed',
      locale: 'es',
      template: 'Error de conexión:',
    },
    {
      key: 'messages.email_account_manager.connection_failure_detail',
      locale: 'es',
      template: 'Error de conexión: {message}',
    },
    {
      key: 'messages.email_account_manager.connection_successful',
      locale: 'es',
      template: 'Conexión establecida',
    },
    {
      key: 'messages.email_account_manager.dismiss_connection_result',
      locale: 'es',
      template: 'Descartar resultado de conexión',
    },
    {
      key: 'messages.email_account_manager.dismiss_error',
      locale: 'es',
      template: 'Descartar error',
    },
    {
      key: 'messages.email_account_manager.edit_account',
      locale: 'es',
      template: 'Editar cuenta de correo',
    },
    {
      key: 'messages.email_account_manager.email_address',
      locale: 'es',
      template: 'Dirección de correo',
    },
    {
      key: 'messages.email_account_manager.email_placeholder',
      locale: 'es',
      template: 'user@example.com',
    },
    {
      key: 'messages.email_account_manager.empty',
      locale: 'es',
      template: 'Aún no hay cuentas de correo configuradas.',
    },
    {
      key: 'messages.email_account_manager.imap_host_placeholder',
      locale: 'es',
      template: 'imap.example.com',
    },
    {
      key: 'messages.email_account_manager.imap_host_title',
      locale: 'es',
      template: 'IMAP: {host}:{port}',
    },
    {
      key: 'messages.email_account_manager.incoming_mail',
      locale: 'es',
      template: 'Correo entrante (IMAP)',
    },
    {
      key: 'messages.email_account_manager.mail_account',
      locale: 'es',
      template: 'Cuenta de correo',
    },
    {
      key: 'messages.email_account_manager.outgoing_mail',
      locale: 'es',
      template: 'Correo saliente (SMTP)',
    },
    {
      key: 'messages.email_account_manager.remove',
      locale: 'es',
      template: 'Eliminar',
    },
    {
      key: 'messages.email_account_manager.section_description',
      locale: 'es',
      template:
        'Configura las cuentas de correo para acceder al buzón y enrutar mensajes.',
    },
    {
      key: 'messages.email_account_manager.smtp_host_placeholder',
      locale: 'es',
      template: 'smtp.example.com',
    },
    {
      key: 'messages.email_account_manager.test',
      locale: 'es',
      template: 'Probar',
    },
    {
      key: 'messages.email_account_manager.test_connection',
      locale: 'es',
      template: 'Probar conexión',
    },
    {
      key: 'messages.email_account_manager.testing',
      locale: 'es',
      template: 'Probando…',
    },
    {
      key: 'messages.email_account_manager.username_placeholder',
      locale: 'es',
      template: 'user@example.com',
    },
    {
      key: 'messages.email_filter_manager.add_blacklist_entry',
      locale: 'es',
      template: 'Añadir entrada bloqueada',
    },
    {
      key: 'messages.email_filter_manager.add_whitelist_entry',
      locale: 'es',
      template: 'Añadir entrada permitida',
    },
    {
      key: 'messages.email_filter_manager.blacklist_description',
      locale: 'es',
      template:
        'Los remitentes bloqueados se bloquean o archivan automáticamente.',
    },
    {
      key: 'messages.email_filter_manager.blacklist_remove',
      locale: 'es',
      template: 'Eliminar',
    },
    {
      key: 'messages.email_filter_manager.category_placeholder',
      locale: 'es',
      template: 'p. ej., soporte, ventas',
    },
    {
      key: 'messages.email_filter_manager.dismiss_error',
      locale: 'es',
      template: 'Descartar error',
    },
    {
      key: 'messages.email_filter_manager.no_blacklist_entries',
      locale: 'es',
      template: 'Aún no hay entradas bloqueadas.',
    },
    {
      key: 'messages.email_filter_manager.no_whitelist_entries',
      locale: 'es',
      template: 'Aún no hay entradas permitidas.',
    },
    {
      key: 'messages.email_filter_manager.reason_placeholder',
      locale: 'es',
      template: '¿Por qué se bloquea esta entrada?',
    },
    {
      key: 'messages.email_filter_manager.whitelist_description',
      locale: 'es',
      template:
        'Los remitentes permitidos omiten las comprobaciones de bloqueo y siempre se aceptan.',
    },
    {
      key: 'messages.email_filter_manager.whitelist_description_placeholder',
      locale: 'es',
      template: '¿Por qué se permite esta entrada?',
    },
    {
      key: 'messages.email_filter_manager.whitelist_remove',
      locale: 'es',
      template: 'Eliminar',
    },
    {
      key: 'messages.emailaccountmanager.active',
      locale: 'es',
      template: 'Activo',
    },
    {
      key: 'messages.emailaccountmanager.add',
      locale: 'es',
      template: 'Añadir',
    },
    {
      key: 'messages.emailaccountmanager.add_account',
      locale: 'es',
      template: 'Añadir cuenta',
    },
    {
      key: 'messages.emailaccountmanager.cancel',
      locale: 'es',
      template: 'Cancelar',
    },
    {
      key: 'messages.emailaccountmanager.could_not_update_mail_account',
      locale: 'es',
      template: 'No se pudo actualizar la cuenta de correo: {message}',
    },
    {
      key: 'messages.emailaccountmanager.credentials',
      locale: 'es',
      template: 'Credenciales',
    },
    {
      key: 'messages.emailaccountmanager.edit',
      locale: 'es',
      template: 'Editar',
    },
    {
      key: 'messages.emailaccountmanager.exchange',
      locale: 'es',
      template: 'Exchange',
    },
    {
      key: 'messages.emailaccountmanager.gmail',
      locale: 'es',
      template: 'Gmail',
    },
    {
      key: 'messages.emailaccountmanager.host',
      locale: 'es',
      template: 'Servidor',
    },
    {
      key: 'messages.emailaccountmanager.imap',
      locale: 'es',
      template: 'IMAP',
    },
    {
      key: 'messages.emailaccountmanager.inactive',
      locale: 'es',
      template: 'inactivo',
    },
    {
      key: 'messages.emailaccountmanager.none',
      locale: 'es',
      template: 'Ninguna',
    },
    {
      key: 'messages.emailaccountmanager.outlook',
      locale: 'es',
      template: 'Outlook',
    },
    {
      key: 'messages.emailaccountmanager.password',
      locale: 'es',
      template: 'Contraseña',
    },
    {
      key: 'messages.emailaccountmanager.port',
      locale: 'es',
      template: 'Puerto',
    },
    {
      key: 'messages.emailaccountmanager.provider',
      locale: 'es',
      template: 'Proveedor',
    },
    {
      key: 'messages.emailaccountmanager.saving',
      locale: 'es',
      template: 'Guardando…',
    },
    {
      key: 'messages.emailaccountmanager.security',
      locale: 'es',
      template: 'Seguridad',
    },
    {
      key: 'messages.emailaccountmanager.ssl_tls',
      locale: 'es',
      template: 'SSL/TLS',
    },
    {
      key: 'messages.emailaccountmanager.starttls',
      locale: 'es',
      template: 'STARTTLS',
    },
    {
      key: 'messages.emailaccountmanager.unknown_error',
      locale: 'es',
      template: 'Error desconocido',
    },
    {
      key: 'messages.emailaccountmanager.update',
      locale: 'es',
      template: 'Actualizar',
    },
    {
      key: 'messages.emailaccountmanager.username',
      locale: 'es',
      template: 'Nombre de usuario',
    },
    {
      key: 'messages.emailfiltermanager.add',
      locale: 'es',
      template: '+ Añadir',
    },
    {
      key: 'messages.emailfiltermanager.add_2',
      locale: 'es',
      template: 'Añadir',
    },
    {
      key: 'messages.emailfiltermanager.auto_archive',
      locale: 'es',
      template: 'Archivar automáticamente',
    },
    {
      key: 'messages.emailfiltermanager.auto_archive_2',
      locale: 'es',
      template: 'archivo automático',
    },
    {
      key: 'messages.emailfiltermanager.blacklist',
      locale: 'es',
      template: 'Lista de bloqueados',
    },
    {
      key: 'messages.emailfiltermanager.cancel',
      locale: 'es',
      template: 'Cancelar',
    },
    {
      key: 'messages.emailfiltermanager.category',
      locale: 'es',
      template: 'Categoría',
    },
    {
      key: 'messages.emailfiltermanager.could_not_update_mail_filter',
      locale: 'es',
      template: 'No se pudo actualizar el filtro de correo: {message}',
    },
    {
      key: 'messages.emailfiltermanager.description',
      locale: 'es',
      template: 'Descripción',
    },
    {
      key: 'messages.emailfiltermanager.domain',
      locale: 'es',
      template: 'Dominio',
    },
    {
      key: 'messages.emailfiltermanager.email',
      locale: 'es',
      template: 'Correo electrónico',
    },
    {
      key: 'messages.emailfiltermanager.optional',
      locale: 'es',
      template: '(opcional)',
    },
    {
      key: 'messages.emailfiltermanager.pattern',
      locale: 'es',
      template: 'Patrón',
    },
    {
      key: 'messages.emailfiltermanager.reason',
      locale: 'es',
      template: 'Motivo',
    },
    {
      key: 'messages.emailfiltermanager.regex',
      locale: 'es',
      template: 'Expresión regular',
    },
    {
      key: 'messages.emailfiltermanager.saving',
      locale: 'es',
      template: 'Guardando…',
    },
    {
      key: 'messages.emailfiltermanager.type',
      locale: 'es',
      template: 'Tipo',
    },
    {
      key: 'messages.emailfiltermanager.whitelist',
      locale: 'es',
      template: 'Lista de permitidos',
    },
    {
      key: 'messages.emailaccountmanager.password_unchanged',
      locale: 'es',
      template: '(sin cambios)',
    },
    {
      key: 'messages.feedback.provider_unavailable',
      locale: 'es',
      template: 'El proveedor «{provider}» no está disponible.',
    },
    {
      key: 'messages.feedback.unknown_provider',
      locale: 'es',
      template: 'Proveedor de mensajería desconocido: «{provider}».',
    },
    {
      key: 'messages.feedback.unknown_configuration_field',
      locale: 'es',
      template: 'Campo de configuración desconocido: «{field}».',
    },
    {
      key: 'messages.feedback.unknown_credential_field',
      locale: 'es',
      template: 'Campo de credenciales desconocido: «{field}».',
    },
    {
      key: 'messages.feedback.unknown_destination_field',
      locale: 'es',
      template: 'Campo de destino desconocido: «{field}».',
    },
    {
      key: 'messages.feedback.new_account_credentials_required',
      locale: 'es',
      template: 'Las cuentas nuevas de {provider} requieren credenciales.',
    },
    {
      key: 'messages.feedback.a_messaging_account_provider_cannot_be_changed_in_place',
      locale: 'es',
      template:
        'No se puede cambiar directamente el proveedor de una cuenta de mensajería.',
    },
    {
      key: 'messages.feedback.a_new_mail_account_can_only_be_owned_by_its_creator',
      locale: 'es',
      template:
        'Una cuenta de correo nueva solo puede pertenecer a quien la creó.',
    },
    {
      key: 'messages.feedback.a_tenant_is_required_to_connect_a_mailbox',
      locale: 'es',
      template: 'Se requiere una organización para conectar un buzón.',
    },
    {
      key: 'messages.feedback.change_a_mail_account_owner_with_mailaccessservice_setowner',
      locale: 'es',
      template:
        'Cambia la persona propietaria mediante la gestión de acceso a la cuenta.',
    },
    {
      key: 'messages.feedback.connecting_a_mailbox_needs_a_signed_in_user',
      locale: 'es',
      template: 'Para conectar un buzón es necesario iniciar sesión.',
    },
    {
      key: 'messages.feedback.draft_not_found',
      locale: 'es',
      template: 'No se encontró el borrador.',
    },
    {
      key: 'messages.feedback.field_has_an_invalid_option_in_the_connection_settings',
      locale: 'es',
      template:
        '{field} tiene una opción no válida en la configuración de conexión.',
    },
    {
      key: 'messages.feedback.field_has_an_invalid_option_in_the_credentials',
      locale: 'es',
      template: '{field} tiene una opción no válida en las credenciales.',
    },
    {
      key: 'messages.feedback.field_has_an_invalid_option_in_the_destination_address',
      locale: 'es',
      template:
        '{field} tiene una opción no válida en la dirección de destino.',
    },
    {
      key: 'messages.feedback.field_is_required_in_the_connection_settings',
      locale: 'es',
      template: '{field} es obligatorio en la configuración de conexión.',
    },
    {
      key: 'messages.feedback.field_is_required_in_the_credentials',
      locale: 'es',
      template: '{field} es obligatorio en las credenciales.',
    },
    {
      key: 'messages.feedback.field_is_required_in_the_destination_address',
      locale: 'es',
      template: '{field} es obligatorio en la dirección de destino.',
    },
    {
      key: 'messages.feedback.field_must_be_a_boolean_in_the_connection_settings',
      locale: 'es',
      template:
        '{field} debe ser un valor booleano en la configuración de conexión.',
    },
    {
      key: 'messages.feedback.field_must_be_a_boolean_in_the_credentials',
      locale: 'es',
      template: '{field} debe ser un valor booleano en las credenciales.',
    },
    {
      key: 'messages.feedback.field_must_be_a_boolean_in_the_destination_address',
      locale: 'es',
      template:
        '{field} debe ser un valor booleano en la dirección de destino.',
    },
    {
      key: 'messages.feedback.field_must_be_a_finite_number_in_the_connection_settings',
      locale: 'es',
      template:
        '{field} debe ser un número finito en la configuración de conexión.',
    },
    {
      key: 'messages.feedback.field_must_be_a_finite_number_in_the_credentials',
      locale: 'es',
      template: '{field} debe ser un número finito en las credenciales.',
    },
    {
      key: 'messages.feedback.field_must_be_a_finite_number_in_the_destination_address',
      locale: 'es',
      template: '{field} debe ser un número finito en la dirección de destino.',
    },
    {
      key: 'messages.feedback.field_must_be_a_string_in_the_connection_settings',
      locale: 'es',
      template: '{field} debe ser un texto en la configuración de conexión.',
    },
    {
      key: 'messages.feedback.field_must_be_a_string_in_the_credentials',
      locale: 'es',
      template: '{field} debe ser un texto en las credenciales.',
    },
    {
      key: 'messages.feedback.field_must_be_a_string_in_the_destination_address',
      locale: 'es',
      template: '{field} debe ser un texto en la dirección de destino.',
    },
    {
      key: 'messages.feedback.mail_account_not_found',
      locale: 'es',
      template: 'No se encontró la cuenta de correo.',
    },
    {
      key: 'messages.feedback.message_not_found',
      locale: 'es',
      template: 'No se encontró el mensaje.',
    },
    {
      key: 'messages.feedback.messaging_account_and_endpoint_channels_do_not_match',
      locale: 'es',
      template: 'Los canales de la cuenta y del destino no coinciden.',
    },
    {
      key: 'messages.feedback.messaging_account_belongs_to_another_tenant',
      locale: 'es',
      template: 'La cuenta de mensajería pertenece a otra organización.',
    },
    {
      key: 'messages.feedback.messaging_account_provider_is_not_available_for_outbound_delivery',
      locale: 'es',
      template:
        'El proveedor de esta cuenta no está disponible para envíos salientes.',
    },
    {
      key: 'messages.feedback.messaging_account_was_not_found_in_this_tenant',
      locale: 'es',
      template: 'No se encontró la cuenta de mensajería en esta organización.',
    },
    {
      key: 'messages.feedback.messaging_endpoint_belongs_to_another_tenant',
      locale: 'es',
      template: 'El destino de mensajería pertenece a otra organización.',
    },
    {
      key: 'messages.feedback.messaging_endpoint_was_not_found_in_this_tenant',
      locale: 'es',
      template: 'No se encontró el destino de mensajería en esta organización.',
    },
    {
      key: 'messages.feedback.messaging_persona_was_not_found_in_this_tenant',
      locale: 'es',
      template: 'No se encontró la persona de mensajería en esta organización.',
    },
    {
      key: 'messages.feedback.messaging_route_belongs_to_another_tenant',
      locale: 'es',
      template: 'La ruta de mensajería pertenece a otra organización.',
    },
    {
      key: 'messages.feedback.only_an_unsent_draft_can_be_changed',
      locale: 'es',
      template: 'Solo se puede modificar un borrador sin enviar.',
    },
    {
      key: 'messages.feedback.only_the_mail_account_owner_can_change_this_account',
      locale: 'es',
      template:
        'Solo la persona propietaria de la cuenta de correo puede modificarla.',
    },
    {
      key: 'messages.feedback.sign_in_before_connecting_a_mailbox',
      locale: 'es',
      template: 'Inicia sesión antes de conectar un buzón.',
    },
    {
      key: 'messages.feedback.the_mail_server_did_not_accept_this_connection',
      locale: 'es',
      template: 'El servidor de correo no aceptó esta conexión.',
    },
    {
      key: 'messages.feedback.this_mailbox_is_already_connected_by_someone_else',
      locale: 'es',
      template: 'Otra persona ya ha conectado este buzón.',
    },
    {
      key: 'messages.feedback.this_provider_cannot_check_a_mailbox_sign_in',
      locale: 'es',
      template:
        'este proveedor no puede comprobar el inicio de sesión de un buzón',
    },
    {
      key: 'messages.folder_nav.folders',
      locale: 'es',
      template: 'Carpetas',
    },
    {
      key: 'messages.forward_form.forwarded_message_from_date_subject_to',
      locale: 'es',
      template:
        '---------- Mensaje reenviado ----------\nDe: {from}\nFecha: {date}\nAsunto: {subject}\nPara: {to}\n\n{body}',
    },
    {
      key: 'messages.forward_form.header',
      locale: 'es',
      template: 'Reenviar mensaje',
    },
    {
      key: 'messages.forward_form.note_placeholder',
      locale: 'es',
      template: 'Añade una nota (opcional)…',
    },
    {
      key: 'messages.forwardform.cancel',
      locale: 'es',
      template: 'Cancelar',
    },
    {
      key: 'messages.forwardform.could_not_forward_message',
      locale: 'es',
      template: 'No se pudo reenviar el mensaje: {message}',
    },
    {
      key: 'messages.forwardform.forward',
      locale: 'es',
      template: 'Reenviar',
    },
    {
      key: 'messages.forwardform.sending',
      locale: 'es',
      template: 'Enviando…',
    },
    {
      key: 'messages.forwardform.to',
      locale: 'es',
      template: 'Para',
    },
    {
      key: 'messages.forwardform.unknown_date',
      locale: 'es',
      template: 'fecha desconocida',
    },
    {
      key: 'messages.mailbox_demo.back',
      locale: 'es',
      template: 'Volver al buzón',
    },
    {
      key: 'messages.mailbox_demo.body',
      locale: 'es',
      template:
        'Abre este mensaje o redacta una respuesta simulada. Nada sale de este navegador.',
    },
    {
      key: 'messages.mailbox_demo.compose',
      locale: 'es',
      template: 'Redactar',
    },
    {
      key: 'messages.mailbox_demo.disclaimer',
      locale: 'es',
      template:
        'Buzón de demostración. Los envíos son simulados; no se contacta con ningún servidor de correo.',
    },
    {
      key: 'messages.mailbox_demo.inbox',
      locale: 'es',
      template: 'Bandeja de entrada de demostración',
    },
    {
      key: 'messages.mailbox_demo.sender',
      locale: 'es',
      template: 'Colega de demostración',
    },
    {
      key: 'messages.mailbox_demo.sent',
      locale: 'es',
      template:
        'Envío simulado completado: {subject}. No se entregó ningún correo.',
    },
    {
      key: 'messages.mailbox_demo.subject',
      locale: 'es',
      template: 'Te damos la bienvenida a tu buzón',
    },
    {
      key: 'messages.message_card.select_message',
      locale: 'es',
      template: 'Seleccionar mensaje',
    },
    {
      key: 'messages.message_filters.all_accounts',
      locale: 'es',
      template: 'Todas las cuentas',
    },
    {
      key: 'messages.message_filters.all_types',
      locale: 'es',
      template: 'Todos los tipos',
    },
    {
      key: 'messages.message_filters.clear_filters',
      locale: 'es',
      template: 'Borrar filtros',
    },
    {
      key: 'messages.message_filters.filter_by_account',
      locale: 'es',
      template: 'Filtrar por cuenta',
    },
    {
      key: 'messages.message_filters.filter_by_read_status',
      locale: 'es',
      template: 'Filtrar por estado de lectura',
    },
    {
      key: 'messages.message_filters.filter_by_type',
      locale: 'es',
      template: 'Filtrar por tipo',
    },
    {
      key: 'messages.message_filters.filters_label',
      locale: 'es',
      template: 'Filtros de mensajes',
    },
    {
      key: 'messages.message_filters.read_only',
      locale: 'es',
      template: 'Solo leídos',
    },
    {
      key: 'messages.message_filters.search_label',
      locale: 'es',
      template: 'Buscar mensajes',
    },
    {
      key: 'messages.message_filters.search_placeholder',
      locale: 'es',
      template: 'Buscar mensajes…',
    },
    {
      key: 'messages.message_filters.unread_only',
      locale: 'es',
      template: 'Solo sin leer',
    },
    {
      key: 'messages.message_list.loading',
      locale: 'es',
      template: 'Cargando mensajes…',
    },
    {
      key: 'messages.message_list.messages_label',
      locale: 'es',
      template: 'Mensajes',
    },
    {
      key: 'messages.message_status_indicator.draft',
      locale: 'es',
      template: 'Borrador',
    },
    {
      key: 'messages.message_status_indicator.flagged',
      locale: 'es',
      template: 'Destacado',
    },
    {
      key: 'messages.message_status_indicator.has_attachments',
      locale: 'es',
      template: 'Con archivos adjuntos',
    },
    {
      key: 'messages.message_status_indicator.replied',
      locale: 'es',
      template: 'Respondido',
    },
    {
      key: 'messages.message_status_indicator.status',
      locale: 'es',
      template: 'Estado del mensaje',
    },
    {
      key: 'messages.message_status_indicator.unread',
      locale: 'es',
      template: 'Sin leer',
    },
    {
      key: 'messages.message_toolbar.actions_label',
      locale: 'es',
      template: 'Acciones del mensaje',
    },
    {
      key: 'messages.message_toolbar.count_selected',
      locale: 'es',
      template: '{selectedCount} de {totalCount} seleccionados',
    },
    {
      key: 'messages.message_toolbar.mark_read',
      locale: 'es',
      template: 'Marcar como leído',
    },
    {
      key: 'messages.message_toolbar.mark_unread',
      locale: 'es',
      template: 'Marcar como no leído',
    },
    {
      key: 'messages.message_toolbar.select_all',
      locale: 'es',
      template: 'Seleccionar todo',
    },
    {
      key: 'messages.messagecard.flag',
      locale: 'es',
      template: 'Destacar',
    },
    {
      key: 'messages.messagecard.no_subject',
      locale: 'es',
      template: '(sin asunto)',
    },
    {
      key: 'messages.messagecard.unflag',
      locale: 'es',
      template: 'Quitar destacado',
    },
    {
      key: 'messages.messagedetail.account',
      locale: 'es',
      template: 'Cuenta',
    },
    {
      key: 'messages.messagedetail.cc',
      locale: 'es',
      template: 'Cc',
    },
    {
      key: 'messages.messagedetail.date',
      locale: 'es',
      template: 'Fecha',
    },
    {
      key: 'messages.messagedetail.delete',
      locale: 'es',
      template: '🗑 Eliminar',
    },
    {
      key: 'messages.messagedetail.forward',
      locale: 'es',
      template: '↪ Reenviar',
    },
    {
      key: 'messages.messagedetail.from',
      locale: 'es',
      template: 'De',
    },
    {
      key: 'messages.messagedetail.no_subject',
      locale: 'es',
      template: '(sin asunto)',
    },
    {
      key: 'messages.messagedetail.reply',
      locale: 'es',
      template: '↩ Responder',
    },
    {
      key: 'messages.messagedetail.to',
      locale: 'es',
      template: 'Para',
    },
    {
      key: 'messages.messagefilters.email',
      locale: 'es',
      template: 'Correo electrónico',
    },
    {
      key: 'messages.messagefilters.flagged',
      locale: 'es',
      template: 'Destacado',
    },
    {
      key: 'messages.messagefilters.read_unread',
      locale: 'es',
      template: 'Leídos y sin leer',
    },
    {
      key: 'messages.messagefilters.search',
      locale: 'es',
      template: 'Buscar',
    },
    {
      key: 'messages.messagefilters.slack',
      locale: 'es',
      template: 'Slack',
    },
    {
      key: 'messages.messagefilters.tweet',
      locale: 'es',
      template: 'Publicación',
    },
    {
      key: 'messages.messagelist.no_messages_found',
      locale: 'es',
      template: 'No se encontraron mensajes.',
    },
    {
      key: 'messages.messagetoolbar.clear',
      locale: 'es',
      template: 'Borrar',
    },
    {
      key: 'messages.messagetoolbar.delete',
      locale: 'es',
      template: 'Eliminar',
    },
    {
      key: 'messages.messagetoolbar.flag',
      locale: 'es',
      template: 'Destacar',
    },
    {
      key: 'messages.messagetoolbar.unflag',
      locale: 'es',
      template: 'Quitar destacado',
    },
    {
      key: 'messages.messagetypebadge.email',
      locale: 'es',
      template: 'Correo electrónico',
    },
    {
      key: 'messages.messagetypebadge.slack',
      locale: 'es',
      template: 'Slack',
    },
    {
      key: 'messages.messagetypebadge.tweet',
      locale: 'es',
      template: 'Publicación',
    },
    {
      key: 'messages.messaging_settings.account_active',
      locale: 'es',
      template: 'Cuenta activa',
    },
    {
      key: 'messages.messaging_settings.accounts_description',
      locale: 'es',
      template: 'Credenciales del proveedor que utiliza esta organización.',
    },
    {
      key: 'messages.messaging_settings.accounts_title',
      locale: 'es',
      template: 'Cuentas de envío',
    },
    {
      key: 'messages.messaging_settings.add_account',
      locale: 'es',
      template: 'Añadir cuenta',
    },
    {
      key: 'messages.messaging_settings.add_account_title',
      locale: 'es',
      template: 'Añadir cuenta de envío',
    },
    {
      key: 'messages.messaging_settings.add_destination',
      locale: 'es',
      template: 'Añadir destino',
    },
    {
      key: 'messages.messaging_settings.add_destination_title',
      locale: 'es',
      template: 'Añadir destino',
    },
    {
      key: 'messages.messaging_settings.add_route',
      locale: 'es',
      template: 'Añadir ruta',
    },
    {
      key: 'messages.messaging_settings.add_route_title',
      locale: 'es',
      template: 'Añadir ruta de la persona',
    },
    {
      key: 'messages.messaging_settings.cancel',
      locale: 'es',
      template: 'Cancelar',
    },
    {
      key: 'messages.messaging_settings.credentials',
      locale: 'es',
      template: 'Credenciales',
    },
    {
      key: 'messages.messaging_settings.credentials_missing',
      locale: 'es',
      template: 'Faltan credenciales',
    },
    {
      key: 'messages.messaging_settings.credentials_note',
      locale: 'es',
      template:
        'Las credenciales guardadas nunca se muestran. Deja estos campos en blanco para conservarlas.',
    },
    {
      key: 'messages.messaging_settings.credentials_stored',
      locale: 'es',
      template: 'Credenciales guardadas',
    },
    {
      key: 'messages.messaging_settings.destination',
      locale: 'es',
      template: 'Destino',
    },
    {
      key: 'messages.messaging_settings.destination_active',
      locale: 'es',
      template: 'Destino activo',
    },
    {
      key: 'messages.messaging_settings.destination_note',
      locale: 'es',
      template:
        'La dirección actual no se puede leer. Al guardar se reemplaza por los valores siguientes.',
    },
    {
      key: 'messages.messaging_settings.destinations_description',
      locale: 'es',
      template:
        'Direcciones de solo escritura donde esta persona puede contactarte.',
    },
    {
      key: 'messages.messaging_settings.destinations_title',
      locale: 'es',
      template: 'Destinos',
    },
    {
      key: 'messages.messaging_settings.edit_account_title',
      locale: 'es',
      template: 'Editar cuenta de envío',
    },
    {
      key: 'messages.messaging_settings.edit_route_title',
      locale: 'es',
      template: 'Editar ruta de la persona',
    },
    {
      key: 'messages.messaging_settings.label',
      locale: 'es',
      template: 'Etiqueta',
    },
    {
      key: 'messages.messaging_settings.missing_account',
      locale: 'es',
      template: 'Falta la cuenta',
    },
    {
      key: 'messages.messaging_settings.missing_destination',
      locale: 'es',
      template: 'Falta el destino',
    },
    {
      key: 'messages.messaging_settings.name',
      locale: 'es',
      template: 'Nombre',
    },
    {
      key: 'messages.messaging_settings.no_accounts',
      locale: 'es',
      template: 'No hay cuentas de envío configuradas.',
    },
    {
      key: 'messages.messaging_settings.no_destinations',
      locale: 'es',
      template: 'No hay destinos configurados.',
    },
    {
      key: 'messages.messaging_settings.no_routes',
      locale: 'es',
      template: 'No hay rutas configuradas para esta persona.',
    },
    {
      key: 'messages.messaging_settings.priority',
      locale: 'es',
      template: 'Prioridad',
    },
    {
      key: 'messages.messaging_settings.priority_value',
      locale: 'es',
      template: 'Prioridad {priority}',
    },
    {
      key: 'messages.messaging_settings.provider',
      locale: 'es',
      template: 'Proveedor',
    },
    {
      key: 'messages.messaging_settings.purpose',
      locale: 'es',
      template: 'Propósito',
    },
    {
      key: 'messages.messaging_settings.replace_destination_title',
      locale: 'es',
      template: 'Reemplazar destino',
    },
    {
      key: 'messages.messaging_settings.route_enabled',
      locale: 'es',
      template: 'Ruta habilitada',
    },
    {
      key: 'messages.messaging_settings.routes_description',
      locale: 'es',
      template: 'Vincula esta persona a una cuenta y un destino.',
    },
    {
      key: 'messages.messaging_settings.routes_title',
      locale: 'es',
      template: 'Rutas de la persona',
    },
    {
      key: 'messages.messaging_settings.save_account',
      locale: 'es',
      template: 'Guardar cuenta',
    },
    {
      key: 'messages.messaging_settings.save_destination',
      locale: 'es',
      template: 'Guardar destino',
    },
    {
      key: 'messages.messaging_settings.save_route',
      locale: 'es',
      template: 'Guardar ruta',
    },
    {
      key: 'messages.messaging_settings.select',
      locale: 'es',
      template: 'Seleccionar…',
    },
    {
      key: 'messages.messaging_settings.sending_account',
      locale: 'es',
      template: 'Cuenta de envío',
    },
    {
      key: 'messages.messagingsettingspanel.could_not_save_messaging_settings',
      locale: 'es',
      template: 'No se pudo guardar la configuración de mensajería: {message}',
    },
    {
      key: 'messages.metadata.account_list',
      locale: 'es',
      template: 'Lista de cuentas',
    },
    {
      key: 'messages.metadata.account_management_list_with_sync_status',
      locale: 'es',
      template: 'Lista de gestión de cuentas con estado de sincronización',
    },
    {
      key: 'messages.metadata.channel_aware_compose_experience_for_email_slack_and_short_form_posts',
      locale: 'es',
      template:
        'Redacción adaptada al canal para correo, Slack y publicaciones breves.',
    },
    {
      key: 'messages.metadata.compose_form',
      locale: 'es',
      template: 'Formulario de redacción',
    },
    {
      key: 'messages.metadata.connected_messaging_accounts_with_sync_state_and_unread_counts',
      locale: 'es',
      template:
        'Cuentas de mensajería conectadas con estado de sincronización y recuentos sin leer.',
    },
    {
      key: 'messages.metadata.conversation_thread_with_collapsible_messages',
      locale: 'es',
      template: 'Hilo de conversación con mensajes que se pueden contraer',
    },
    {
      key: 'messages.metadata.filter_and_sort_controls_for_message_lists',
      locale: 'es',
      template: 'Controles de filtrado y ordenación para listas de mensajes',
    },
    {
      key: 'messages.metadata.full_message_compose_form_with_type_adaptive_fields',
      locale: 'es',
      template:
        'Formulario completo de redacción con campos adaptados al tipo de mensaje',
    },
    {
      key: 'messages.metadata.full_message_view_for_reading_attachments_and_follow_up_actions',
      locale: 'es',
      template:
        'Vista completa del mensaje para lectura, archivos adjuntos y acciones posteriores.',
    },
    {
      key: 'messages.metadata.full_message_view_with_type_adaptive_sections',
      locale: 'es',
      template: 'Vista completa del mensaje con secciones adaptadas al tipo',
    },
    {
      key: 'messages.metadata.inbox_style_message_listing_with_selection_account_context_and_type_aware_c',
      locale: 'es',
      template:
        'Lista de mensajes al estilo de una bandeja de entrada con selección, contexto de cuenta y tarjetas adaptadas al tipo.',
    },
    {
      key: 'messages.metadata.inline_reply_form_with_quoted_original',
      locale: 'es',
      template: 'Formulario de respuesta integrado con cita del original',
    },
    {
      key: 'messages.metadata.interactive_fictional_inbox_compose_and_send_are_mocked_no_mail_is_delivere',
      locale: 'es',
      template:
        'Bandeja de entrada ficticia e interactiva. La redacción y el envío son simulados; no se entrega correo.',
    },
    {
      key: 'messages.metadata.mailbox',
      locale: 'es',
      template: 'Buzón',
    },
    {
      key: 'messages.metadata.message_card',
      locale: 'es',
      template: 'Tarjeta de mensaje',
    },
    {
      key: 'messages.metadata.message_detail',
      locale: 'es',
      template: 'Detalle del mensaje',
    },
    {
      key: 'messages.metadata.message_filters',
      locale: 'es',
      template: 'Filtros de mensajes',
    },
    {
      key: 'messages.metadata.message_list',
      locale: 'es',
      template: 'Lista de mensajes',
    },
    {
      key: 'messages.metadata.messages',
      locale: 'es',
      template: 'Mensajes',
    },
    {
      key: 'messages.metadata.messaging_settings',
      locale: 'es',
      template: 'Configuración de mensajería',
    },
    {
      key: 'messages.metadata.mock',
      locale: 'es',
      template: 'Simulado',
    },
    {
      key: 'messages.metadata.mock_sending',
      locale: 'es',
      template: 'Envío simulado',
    },
    {
      key: 'messages.metadata.reply_form',
      locale: 'es',
      template: 'Formulario de respuesta',
    },
    {
      key: 'messages.metadata.schema_driven_accounts_destinations_and_persona_routes',
      locale: 'es',
      template: 'Cuentas, destinos y rutas de personas definidos por esquemas',
    },
    {
      key: 'messages.metadata.single_message_row_with_type_adaptive_rendering',
      locale: 'es',
      template: 'Fila de mensaje con presentación adaptada al tipo',
    },
    {
      key: 'messages.metadata.thread_view',
      locale: 'es',
      template: 'Vista de hilo',
    },
    {
      key: 'messages.metadata.unified_message_list_with_selection_and_filtering',
      locale: 'es',
      template: 'Lista unificada de mensajes con selección y filtrado',
    },
    {
      key: 'messages.metadata.unified_multi_channel_messaging_email_slack_twitter_and_more',
      locale: 'es',
      template:
        'Mensajería unificada en varios canales: correo, Slack, Twitter y más',
    },
    {
      key: 'messages.provider.access_token',
      locale: 'es',
      template: 'Token de acceso',
    },
    {
      key: 'messages.provider.access_token_secret',
      locale: 'es',
      template: 'Secreto del token de acceso',
    },
    {
      key: 'messages.provider.api_key',
      locale: 'es',
      template: 'Clave de API',
    },
    {
      key: 'messages.provider.api_secret',
      locale: 'es',
      template: 'Secreto de API',
    },
    {
      key: 'messages.provider.bot_api_key',
      locale: 'es',
      template: 'Clave de API del bot',
    },
    {
      key: 'messages.provider.bot_email',
      locale: 'es',
      template: 'Correo del bot',
    },
    {
      key: 'messages.provider.bot_token',
      locale: 'es',
      template: 'Token del bot',
    },
    {
      key: 'messages.provider.channel_id',
      locale: 'es',
      template: 'ID del canal',
    },
    {
      key: 'messages.provider.chat_id',
      locale: 'es',
      template: 'ID del chat',
    },
    {
      key: 'messages.provider.destination_type',
      locale: 'es',
      template: 'Tipo de destino',
    },
    {
      key: 'messages.provider.email_address',
      locale: 'es',
      template: 'Dirección de correo',
    },
    {
      key: 'messages.provider.from_address',
      locale: 'es',
      template: 'Dirección del remitente',
    },
    {
      key: 'messages.provider.gmail',
      locale: 'es',
      template: 'Gmail',
    },
    {
      key: 'messages.provider.jmap',
      locale: 'es',
      template: 'JMAP',
    },
    {
      key: 'messages.provider.mail_server',
      locale: 'es',
      template: 'Servidor de correo',
    },
    {
      key: 'messages.provider.mail_server_url',
      locale: 'es',
      template: 'URL del servidor de correo',
    },
    {
      key: 'messages.provider.mailbox_address',
      locale: 'es',
      template: 'Dirección del buzón',
    },
    {
      key: 'messages.provider.no',
      locale: 'es',
      template: 'No',
    },
    {
      key: 'messages.provider.oauth_access_token',
      locale: 'es',
      template: 'Token de acceso de OAuth',
    },
    {
      key: 'messages.provider.oauth_client_id',
      locale: 'es',
      template: 'ID de cliente de OAuth',
    },
    {
      key: 'messages.provider.oauth_client_secret',
      locale: 'es',
      template: 'Secreto de cliente de OAuth',
    },
    {
      key: 'messages.provider.oauth_refresh_token',
      locale: 'es',
      template: 'Token de actualización de OAuth',
    },
    {
      key: 'messages.provider.password',
      locale: 'es',
      template: 'Contraseña',
    },
    {
      key: 'messages.provider.phone_number',
      locale: 'es',
      template: 'Número de teléfono',
    },
    {
      key: 'messages.provider.port',
      locale: 'es',
      template: 'Puerto',
    },
    {
      key: 'messages.provider.private_message',
      locale: 'es',
      template: 'Mensaje privado',
    },
    {
      key: 'messages.provider.slack',
      locale: 'es',
      template: 'Slack',
    },
    {
      key: 'messages.provider.sms_provider_required',
      locale: 'es',
      template: 'SMS (requiere proveedor)',
    },
    {
      key: 'messages.provider.stream',
      locale: 'es',
      template: 'Canal',
    },
    {
      key: 'messages.provider.stream_or_recipient',
      locale: 'es',
      template: 'Canal o destinatario',
    },
    {
      key: 'messages.provider.telegram',
      locale: 'es',
      template: 'Telegram',
    },
    {
      key: 'messages.provider.topic',
      locale: 'es',
      template: 'Tema',
    },
    {
      key: 'messages.provider.topic_thread_id',
      locale: 'es',
      template: 'ID del tema o hilo',
    },
    {
      key: 'messages.provider.twitter_x',
      locale: 'es',
      template: 'Twitter / X',
    },
    {
      key: 'messages.provider.use_tls',
      locale: 'es',
      template: 'Usar TLS',
    },
    {
      key: 'messages.provider.username',
      locale: 'es',
      template: 'Nombre de usuario',
    },
    {
      key: 'messages.provider.yes',
      locale: 'es',
      template: 'Sí',
    },
    {
      key: 'messages.provider.zulip',
      locale: 'es',
      template: 'Zulip',
    },
    {
      key: 'messages.provider.zulip_site_url',
      locale: 'es',
      template: 'URL del sitio de Zulip',
    },
    {
      key: 'messages.recipe.bot_user',
      locale: 'es',
      template: 'Usuario del bot',
    },
    {
      key: 'messages.recipe.channel',
      locale: 'es',
      template: 'Canal',
    },
    {
      key: 'messages.recipe.choose_email_and_personal_updates_independently',
      locale: 'es',
      template:
        'Elige el correo y las actualizaciones personales de forma independiente.',
    },
    {
      key: 'messages.recipe.edited',
      locale: 'es',
      template: 'Editado',
    },
    {
      key: 'messages.recipe.email',
      locale: 'es',
      template: 'correo electrónico',
    },
    {
      key: 'messages.recipe.enabled',
      locale: 'es',
      template: 'Habilitado',
    },
    {
      key: 'messages.recipe.failed_sends',
      locale: 'es',
      template: 'Envíos fallidos',
    },
    {
      key: 'messages.recipe.from',
      locale: 'es',
      template: 'De',
    },
    {
      key: 'messages.recipe.last_checked',
      locale: 'es',
      template: 'Última comprobación',
    },
    {
      key: 'messages.recipe.mailbox',
      locale: 'es',
      template: 'Buzón',
    },
    {
      key: 'messages.recipe.mailbox_with_mocked_sending',
      locale: 'es',
      template: 'Buzón con envío simulado',
    },
    {
      key: 'messages.recipe.message',
      locale: 'es',
      template: 'mensaje',
    },
    {
      key: 'messages.recipe.message_2',
      locale: 'es',
      template: 'Mensaje',
    },
    {
      key: 'messages.recipe.message_kind',
      locale: 'es',
      template: 'Tipo de mensaje',
    },
    {
      key: 'messages.recipe.messaging',
      locale: 'es',
      template: 'Mensajería',
    },
    {
      key: 'messages.recipe.notifications',
      locale: 'es',
      template: 'Notificaciones',
    },
    {
      key: 'messages.recipe.read_and_compose_email_from_your_connected_accounts',
      locale: 'es',
      template: 'Lee y redacta correo desde tus cuentas conectadas.',
    },
    {
      key: 'messages.recipe.read_email_and_keep_up_with_updates_addressed_to_you',
      locale: 'es',
      template: 'Lee el correo y sigue las actualizaciones dirigidas a ti.',
    },
    {
      key: 'messages.recipe.read_email_from_your_connected_accounts',
      locale: 'es',
      template: 'Lee el correo de tus cuentas conectadas.',
    },
    {
      key: 'messages.recipe.read_messages_from_your_connected_workspaces_by_channel',
      locale: 'es',
      template:
        'Lee por canal los mensajes de tus espacios de trabajo conectados.',
    },
    {
      key: 'messages.recipe.read_slack_messages_from_your_connected_workspaces',
      locale: 'es',
      template:
        'Lee los mensajes de Slack de tus espacios de trabajo conectados.',
    },
    {
      key: 'messages.recipe.replying_to',
      locale: 'es',
      template: 'Respondiendo a',
    },
    {
      key: 'messages.recipe.review_email_whose_last_send_attempt_failed',
      locale: 'es',
      template: 'Revisa los correos cuyo último intento de envío falló.',
    },
    {
      key: 'messages.recipe.see_updates_addressed_to_you_and_mark_them_read',
      locale: 'es',
      template:
        'Consulta las actualizaciones dirigidas a ti y márcalas como leídas.',
    },
    {
      key: 'messages.recipe.sent_status',
      locale: 'es',
      template: 'Estado de envío',
    },
    {
      key: 'messages.recipe.slack',
      locale: 'es',
      template: 'Slack',
    },
    {
      key: 'messages.recipe.slack_messages',
      locale: 'es',
      template: 'Mensajes de Slack',
    },
    {
      key: 'messages.recipe.slack_workspaces',
      locale: 'es',
      template: 'Espacios de trabajo de Slack',
    },
    {
      key: 'messages.recipe.the_workspaces_your_application_is_connected_to',
      locale: 'es',
      template:
        'Los espacios de trabajo a los que está conectada tu aplicación.',
    },
    {
      key: 'messages.recipe.thread',
      locale: 'es',
      template: 'Hilo',
    },
    {
      key: 'messages.recipe.when_this_email_record_was_last_changed',
      locale: 'es',
      template: 'Cuándo se modificó por última vez este registro de correo.',
    },
    {
      key: 'messages.recipe.when_this_email_was_first_recorded',
      locale: 'es',
      template: 'Cuándo se registró este correo por primera vez.',
    },
    {
      key: 'messages.recipe.when_this_mailbox_connection_was_first_recorded',
      locale: 'es',
      template: 'Cuándo se registró esta conexión de buzón por primera vez.',
    },
    {
      key: 'messages.recipe.when_this_mailbox_connection_was_last_changed',
      locale: 'es',
      template: 'Cuándo se modificó por última vez esta conexión de buzón.',
    },
    {
      key: 'messages.recipe.when_this_message_record_was_last_changed',
      locale: 'es',
      template: 'Cuándo se modificó por última vez este registro de mensaje.',
    },
    {
      key: 'messages.recipe.when_this_message_was_first_recorded',
      locale: 'es',
      template: 'Cuándo se registró este mensaje por primera vez.',
    },
    {
      key: 'messages.recipe.when_this_workspace_connection_was_first_recorded',
      locale: 'es',
      template:
        'Cuándo se registró esta conexión de espacio de trabajo por primera vez.',
    },
    {
      key: 'messages.recipe.when_this_workspace_connection_was_last_changed',
      locale: 'es',
      template:
        'Cuándo se modificó por última vez esta conexión de espacio de trabajo.',
    },
    {
      key: 'messages.recipe.workspace',
      locale: 'es',
      template: 'espacio de trabajo',
    },
    {
      key: 'messages.recipe.workspace_2',
      locale: 'es',
      template: 'Espacio de trabajo',
    },
    {
      key: 'messages.recipient_input.remove',
      locale: 'es',
      template: 'Eliminar {name}',
    },
    {
      key: 'messages.recipientinput.add_recipient',
      locale: 'es',
      template: 'Añade un destinatario…',
    },
    {
      key: 'messages.recipientinput.to',
      locale: 'es',
      template: 'Para',
    },
    {
      key: 'messages.reply_form.body_placeholder',
      locale: 'es',
      template: 'Escribe tu respuesta…',
    },
    {
      key: 'messages.reply_form.on_wrote',
      locale: 'es',
      template: 'El {date}, {name} escribió:\n{body}',
    },
    {
      key: 'messages.reply_form.reply_all_to',
      locale: 'es',
      template: 'Responder a todos, a {name}',
    },
    {
      key: 'messages.reply_form.reply_to',
      locale: 'es',
      template: 'Responder a {name}',
    },
    {
      key: 'messages.replyform.cancel',
      locale: 'es',
      template: 'Cancelar',
    },
    {
      key: 'messages.replyform.could_not_send_reply',
      locale: 'es',
      template: 'No se pudo enviar la respuesta: {message}',
    },
    {
      key: 'messages.replyform.send_reply',
      locale: 'es',
      template: 'Enviar respuesta',
    },
    {
      key: 'messages.replyform.sending',
      locale: 'es',
      template: 'Enviando…',
    },
    {
      key: 'messages.replyform.unknown_date',
      locale: 'es',
      template: 'fecha desconocida',
    },
    {
      key: 'messages.send_status.unknown_status',
      locale: 'es',
      template: 'Estado desconocido',
    },
    {
      key: 'messages.sendstatusbadge.draft',
      locale: 'es',
      template: 'Borrador',
    },
    {
      key: 'messages.sendstatusbadge.failed',
      locale: 'es',
      template: 'Falló',
    },
    {
      key: 'messages.sendstatusbadge.pending',
      locale: 'es',
      template: 'Pendiente',
    },
    {
      key: 'messages.sendstatusbadge.scheduled',
      locale: 'es',
      template: 'Programado',
    },
    {
      key: 'messages.sendstatusbadge.sending',
      locale: 'es',
      template: 'Enviando',
    },
    {
      key: 'messages.sendstatusbadge.sent',
      locale: 'es',
      template: 'Enviado',
    },
    {
      key: 'messages.thread_view.collapse',
      locale: 'es',
      template: 'Contraer',
    },
    {
      key: 'messages.thread_view.collapse_message',
      locale: 'es',
      template: 'Contraer mensaje',
    },
    {
      key: 'messages.thread_view.conversation_thread',
      locale: 'es',
      template: 'Hilo de conversación',
    },
    {
      key: 'messages.threadview.no_content',
      locale: 'es',
      template: '(sin contenido)',
    },
    {
      key: 'messages.toolbar.messages_one',
      locale: 'es',
      template: '{count} mensaje',
    },
    {
      key: 'messages.toolbar.messages_other',
      locale: 'es',
      template: '{count} mensajes',
    },
    {
      key: 'messages.type.other',
      locale: 'es',
      template: 'Otro mensaje',
    },
  ],
};
