/** Spanish captions and sourced help for exposed stock Cookbook models. */
export const modelSpanishMessages = {
  'users.models.AccessRequest.label': 'Solicitud de acceso',
  'users.models.AccessRequest.description':
    'La solicitud de acceso de un posible usuario, registrada antes de convertirse en User.',
  'users.models.CredentialDelegationBinding.label':
    'Vinculación de delegación de credenciales',
  'users.models.CredentialIssuerAppointment.label':
    'Designación de emisor de credenciales',
  'users.models.Group.label': 'Grupo',
  'users.models.Group.description':
    'Group representa un equipo o departamento dentro de una organización.',
  'users.models.GroupMember.label': 'Miembro de grupo',
  'users.models.GroupMember.description':
    'GroupMember es una tabla de unión que vincula Users con Groups.',
  'users.models.GroupRole.label': 'Rol de grupo',
  'users.models.GroupRole.description':
    'GroupRole es una tabla de unión que vincula Groups con Roles.',
  'users.models.LegalMember.label': 'Miembro del registro legal',
  'users.models.LegalMember.description':
    'La entrada del registro legal, separada deliberadamente de Membership de RBAC.',
  'users.models.LegalMemberReference.label':
    'Referencia de miembro del registro legal',
  'users.models.LegalMemberReference.description':
    'Un enlace a evidencia oficial de participaciones, cuotas, suscripciones, acuerdos o libros contables.',
  'users.models.LegalMemberStatusHistory.label':
    'Historial de estado de miembro del registro legal',
  'users.models.LegalMemberStatusHistory.description':
    'Historial de vigencia de solo adición; el estado actual nunca lo borra.',
  'users.models.MemberClass.label': 'Clase de miembro',
  'users.models.MemberClass.description':
    'Una clase legal configurada por la organización; no tiene efectos sobre la autoridad ni los derechos.',
  'users.models.MemberEligibilitySnapshot.label':
    'Instantánea de elegibilidad de miembro',
  'users.models.MemberOfficerAppointment.label':
    'Designación de cargo de miembro',
  'users.models.MemberOfficerAppointment.description':
    'Un registro fechado de designaciones de directivos o cargos; no implementa elecciones.',
  'users.models.Membership.label': 'Afiliación',
  'users.models.Membership.description':
    'Membership representa la afiliación de un usuario a una organización con un rol asignado.',
  'users.models.MembershipOverride.label': 'Excepción de afiliación',
  'users.models.MembershipOverride.description':
    'MembershipOverride permite conceder o denegar permisos específicos a un usuario más allá de los que le proporcionan su rol y sus grupos.',
  'users.models.Permission.label': 'Permiso',
  'users.models.Permission.description':
    'Permission representa una capacidad del sistema con nombre.',
  'users.models.ResourceGrant.label': 'Concesión de recurso',
  'users.models.ResourceGrant.description':
    'Una decisión exacta sobre organización, recurso, usuario y permiso.',
  'users.models.Role.label': 'Rol',
  'users.models.Role.description':
    'Role representa una plantilla de permisos que se puede asignar a usuarios.',
  'users.models.RolePermission.label': 'Permiso de rol',
  'users.models.RolePermission.description':
    'RolePermission es una tabla de unión que vincula Roles con Permissions.',
  'users.models.Session.label': 'Sesión',
  'users.models.Session.description':
    'Session representa una sesión de usuario autenticada.',
  'users.models.Tenant.label': 'Organización',
  'users.models.Tenant.description':
    'Tenant representa un límite organizativo en el sistema multiorganización.',
  'users.models.TenantGuestGrant.label':
    'Concesión a invitados de organización',
  'users.models.TenantGuestGrant.description':
    'Un identificador de permiso (por ejemplo products.read) que una organización concede a quienes acceden como invitados. Separado deliberadamente de TenantPermissionOverride para que las concesiones existentes de la organización nunca se reinterpreten como concesiones a invitados.',
  'users.models.TenantIntegration.label': 'Integración de organización',
  'users.models.TenantPermissionOverride.label':
    'Excepción de permisos de organización',
  'users.models.TenantPermissionOverride.description':
    'TenantPermissionOverride permite establecer valores explícitos de permisos en una organización.',
  'users.models.User.label': 'Usuario',
  'users.models.User.description':
    'User representa una identidad autenticada en el sistema.',
  'users.models.UsersCliAuthRequest.label':
    'Solicitud de autenticación CLI de usuarios',
  'users.models.UsersMagicLinkToken.label':
    'Token de enlace de acceso de usuarios',
  'users.models.UsersOAuthAccessTokenRevocation.label':
    'Revocación de token de acceso OAuth de usuarios',
  'users.models.UsersOAuthAuthorization.label':
    'Autorización OAuth de usuarios',
  'users.models.UsersOAuthAuthorization.description':
    'Consentimiento OAuth vinculado a una sesión del servidor o a una autorización duradera para una organización. Las credenciales de sesión se mantienen privadas.',
  'users.models.UsersOAuthAuthorizationCode.label':
    'Código de autorización OAuth de usuarios',
  'users.models.UsersOAuthClient.label': 'Cliente OAuth de usuarios',
  'users.models.UsersOAuthRefreshFamily.label':
    'Familia de renovación OAuth de usuarios',
  'users.models.UsersOAuthRefreshFamily.description':
    'Fila estable de bloqueo: la rotación y la revocación siempre se serializan sobre esta familia.',
  'users.models.UsersOAuthRefreshGrant.label':
    'Concesión de renovación OAuth de usuarios',
} as const;
