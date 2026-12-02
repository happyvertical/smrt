/** Shipped Spanish interface copy; user and provider names remain caller-owned. */
export const spanishMessages: Record<string, string> = {
  'users.management.name': 'Nombre',
  'users.management.email': 'Correo electrónico',
  'users.management.status': 'Estado',
  'users.management.role': 'Rol',
  'users.management.cancel': 'Cancelar',
  'users.management.active': 'Activo',
  'users.management.pending': 'Pendiente',
  'users.management.suspended': 'Suspendido',
  'users.management.inactive': 'Inactivo',
  'users.management.unknown_status': 'Estado desconocido',
  'users.management.email_required': 'El correo electrónico es obligatorio',
  'users.management.role_required': 'Selecciona un rol',
  'users.management.save_failed':
    'No se pudo guardar este usuario. Inténtalo de nuevo.',
  'users.management.invite_failed':
    'No se pudo invitar a este usuario. Inténtalo de nuevo.',
  'users.management.create': 'Crear usuario',
  'users.management.update': 'Actualizar usuario',
  'users.management.saving': 'Guardando...',
  'users.management.empty': 'No se encontraron usuarios',
  'users.management.load_failed':
    'No se pudieron cargar los usuarios. Inténtalo de nuevo.',
  'users.user_form.email_cannot_be_changed':
    'El correo electrónico no se puede cambiar después de crear el usuario',
  'users.user_list.loading_users': 'Cargando usuarios...',
  'users.invite_user_modal.close_invite_dialog':
    'Cerrar el diálogo de invitación',
  'users.invite_user_modal.title': 'Invitar a un usuario a {tenantName}',
  'users.invite_user_modal.close': 'Cerrar',
  'users.invite_user_modal.email_address': 'Correo electrónico',
  'users.invite_user_modal.email_placeholder': 'usuario@ejemplo.com',
  'users.invite_user_modal.send_invitation_email':
    'Enviar correo de invitación',
  'users.invite_user_modal.pending_hint':
    'El usuario se añadirá con estado pendiente. Comparte el enlace de invitación manualmente.',
  'users.invite_user_modal.sending': 'Enviando...',
  'users.invite_user_modal.send_invite': 'Enviar invitación',
  'users.auth.account_security': 'Seguridad de la cuenta',
  'users.auth.signed_in_sessions': 'Sesiones iniciadas',
  'users.auth.current_session': 'Sesión actual',
  'users.auth.last_active': 'Última actividad: {value}',
  'users.auth.sign_out': 'Cerrar sesión',
  'users.auth.no_active_sessions': 'No hay sesiones activas.',
  'users.auth.api_keys': 'Claves de API',
  'users.auth.last_used': 'Último uso: {value}',
  'users.auth.no_api_keys': 'No hay claves de API.',
  'users.auth.revoke': 'Revocar',
  'users.auth.unable_to_revoke_session': 'No se pudo revocar la sesión.',
  'users.auth.unable_to_revoke_api_key': 'No se pudo revocar la clave de API.',
  'users.auth.email_address': 'Correo electrónico',
  'users.auth.confirm_sign_in_link': 'Confirmar enlace de inicio de sesión',
  'users.auth.email_sign_in_link': 'Enviarme un enlace de inicio de sesión',
  'users.auth.confirm_sign_in': 'Confirmar inicio de sesión',
  'users.auth.send_sign_in_link': 'Enviar enlace de inicio de sesión',
  'users.auth.single_sign_on': 'Inicio de sesión único',
  'users.auth.or_continue_with': 'O continuar con',
  'users.auth.sign_in': 'Iniciar sesión',
  'users.auth.password': 'Contraseña',
  'users.auth.forgot_password': '¿Olvidaste tu contraseña?',
  'users.auth.create_account': 'Crear cuenta',
  'users.auth.confirm_password': 'Confirmar contraseña',
  'users.auth.passwords_do_not_match': 'Las contraseñas no coinciden.',
  'users.auth.unable_to_create_account': 'No se pudo crear la cuenta.',
  'users.auth.unable_to_sign_in': 'No se pudo iniciar sesión.',
  'users.auth.link_confirmed': 'Se confirmó tu enlace de inicio de sesión.',
  'users.auth.link_sent':
    'Revisa tu correo electrónico para obtener el enlace de inicio de sesión.',
  'users.auth.unable_to_continue_link':
    'No se pudo continuar con el enlace de inicio de sesión.',
  'users.auth.unable_to_start_sso':
    'No se pudo iniciar el inicio de sesión único.',
  'users.auth.passkey_sign_in': 'Iniciar sesión con una clave de acceso',
  'users.auth.passkey_not_completed':
    'No se completó el inicio de sesión con la clave de acceso.',
  'users.user_menu.sign_out': 'Cerrar sesión',
  'users.user_menu.label': 'Menú de usuario',
  'users.user_menu.user': 'Usuario',
  'users.user_menu.profile': 'Perfil',
  'users.user_menu.settings': 'Configuración',
  'users.metadata.slots.sign-in-form.label': 'Formulario de inicio de sesión',
  'users.metadata.slots.sign-in-form.description':
    'Formulario accesible de inicio de sesión con contraseña',
  'users.metadata.slots.sign-up-form.label': 'Formulario de registro',
  'users.metadata.slots.sign-up-form.description':
    'Formulario accesible de creación de cuenta',
  'users.metadata.slots.magic-link-form.label':
    'Formulario de enlace de acceso',
  'users.metadata.slots.magic-link-form.description':
    'Formulario de solicitud y confirmación del enlace de acceso',
  'users.metadata.slots.oidc-provider-buttons.label':
    'Botones de proveedores OIDC',
  'users.metadata.slots.oidc-provider-buttons.description':
    'Proveedores configurados de inicio de sesión único',
  'users.metadata.slots.passkey-sign-in-button.label':
    'Inicio de sesión con clave de acceso',
  'users.metadata.slots.passkey-sign-in-button.description':
    'Botón de inicio de sesión con clave de acceso según disponibilidad',
  'users.metadata.slots.account-security-panel.label':
    'Panel de seguridad de la cuenta',
  'users.metadata.slots.account-security-panel.description':
    'Controles de revocación de sesiones y claves de API',
  'users.metadata.slots.user-card.label': 'Tarjeta de usuario',
  'users.metadata.slots.user-card.description':
    'Vista compacta de información del usuario',
  'users.metadata.slots.user-list.label': 'Lista de usuarios',
  'users.metadata.slots.user-list.description':
    'Lista de usuarios con selección',
  'users.metadata.slots.user-form.label': 'Formulario de usuario',
  'users.metadata.slots.user-form.description':
    'Formulario para crear o editar usuarios',
  'users.metadata.slots.user-avatar.label': 'Avatar de usuario',
  'users.metadata.slots.user-avatar.description':
    'Imagen de perfil o iniciales del usuario',
  'users.metadata.slots.invite-user-modal.label':
    'Diálogo de invitación de usuarios',
  'users.metadata.slots.invite-user-modal.description':
    'Diálogo para invitar a nuevos usuarios',
  'users.metadata.slots.user-menu.label': 'Menú de usuario',
  'users.metadata.slots.user-menu.description':
    'Menú desplegable del perfil de usuario',
  'users.metadata.displayName': 'Usuarios',
  'users.metadata.description':
    'Gestión de usuarios de varias organizaciones con roles y permisos',
  'users.playground.user-list.title': 'Lista de usuarios',
  'users.playground.user-list.description':
    'Lista de usuarios con roles, selección y vista del perfil.',
  'users.playground.user-form.title': 'Formulario de usuario',
  'users.playground.user-form.description':
    'Formulario de creación y edición de usuarios y estado de la cuenta.',
  'users.playground.invite-user-modal.title':
    'Diálogo de invitación de usuarios',
  'users.playground.invite-user-modal.description':
    'Proceso de invitación para añadir un miembro a una organización con un rol asignado.',
  'users.playground.user-menu.title': 'Menú de usuario',
  'users.playground.user-menu.description':
    'Menú de cuenta autenticada con acciones de perfil, configuración y cierre de sesión.',
  'users.playground.mock': 'Datos de ejemplo',
  'users.recipes.sign_in.label': 'Iniciar sesión',
  'users.recipes.sign_in.summary':
    'Accede a una cuenta mediante un inicio de sesión autorizado por la aplicación.',
  'users.recipes.sign_in.group.label': 'Acceso a la cuenta',
  'users.recipes.sign_in.group.summary':
    'Inicia sesión y gestiona las sesiones de la cuenta.',
  'users.recipes.sign_in.section.label': 'Seguridad de la cuenta',
  'users.recipes.sign_in.section.description':
    'Revisa el acceso a la cuenta y las sesiones activas.',
  'users.recipes.sign_in.nav.0.label': 'Sesiones de seguridad',
  'users.recipes.sign_in.nav.0.description':
    'Revisa las sesiones activas y cierra las de dispositivos desconocidos.',
  'users.recipes.sign_in.nav.0.noun': 'sesión de seguridad',
  'users.recipes.sign_in.surfaces.0.label': 'Seguridad de la cuenta',
  'users.recipes.roles_permissions.label': 'Roles y permisos',
  'users.recipes.roles_permissions.summary':
    'Gestiona los roles, las membresías, los permisos y el uso compartido controlado de la organización.',
  'users.recipes.roles_permissions.group.label': 'Acceso a la cuenta',
  'users.recipes.roles_permissions.group.summary':
    'Inicia sesión y gestiona las sesiones de la cuenta.',
  'users.recipes.roles_permissions.section.label': 'Control de acceso',
  'users.recipes.roles_permissions.section.description':
    'Gestiona los roles, los permisos y el uso compartido revisado de la organización.',
  'users.recipes.roles_permissions.nav.0.label': 'Roles',
  'users.recipes.roles_permissions.nav.0.description':
    'Define conjuntos de permisos de la organización.',
  'users.recipes.roles_permissions.nav.0.noun': 'rol',
  'users.recipes.roles_permissions.nav.1.label': 'Permisos',
  'users.recipes.roles_permissions.nav.1.description':
    'Revisa las operaciones disponibles para los roles.',
  'users.recipes.roles_permissions.nav.1.noun': 'permiso',
};
