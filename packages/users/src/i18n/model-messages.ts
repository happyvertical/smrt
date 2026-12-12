/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'users.models.AccessRequest.label': 'Access Request',
  'users.models.AccessRequest.description':
    "A prospective user's request for access, captured before they become a User.",
  'users.models.CredentialDelegationBinding.label':
    'Credential Delegation Binding',
  'users.models.CredentialIssuerAppointment.label':
    'Credential Issuer Appointment',
  'users.models.Group.label': 'Group',
  'users.models.Group.description':
    'Group represents a team or department within a tenant.',
  'users.models.GroupMember.label': 'Group Member',
  'users.models.GroupMember.description':
    'GroupMember is a join table linking Users to Groups.',
  'users.models.GroupRole.label': 'Group Role',
  'users.models.GroupRole.description':
    'GroupRole is a join table linking Groups to Roles.',
  'users.models.LegalMember.label': 'Legal Member',
  'users.models.LegalMember.description':
    'The legal register entry, deliberately separate from RBAC Membership.',
  'users.models.LegalMemberReference.label': 'Legal Member Reference',
  'users.models.LegalMemberReference.description':
    'A link to authoritative share/dues/subscription/agreement/ledger evidence.',
  'users.models.LegalMemberStatusHistory.label': 'Legal Member Status History',
  'users.models.LegalMemberStatusHistory.description':
    'Append-only effective history; current status never erases it.',
  'users.models.MemberClass.label': 'Member Class',
  'users.models.MemberClass.description':
    'A tenant-configured legal class; it has no authority or entitlement effect.',
  'users.models.MemberEligibilitySnapshot.label': 'Member Eligibility Snapshot',
  'users.models.MemberOfficerAppointment.label': 'Member Officer Appointment',
  'users.models.MemberOfficerAppointment.description':
    'A dated register of board/officer appointments; it does not implement elections.',
  'users.models.Membership.label': 'Membership',
  'users.models.Membership.description':
    "Membership represents a user's membership in a tenant with an assigned role.",
  'users.models.MembershipOverride.label': 'Membership Override',
  'users.models.MembershipOverride.description':
    'MembershipOverride allows granting or denying specific permissions to a user beyond what their role and groups provide.',
  'users.models.Permission.label': 'Permission',
  'users.models.Permission.description':
    'Permission represents a named capability in the system.',
  'users.models.ResourceGrant.label': 'Resource Grant',
  'users.models.ResourceGrant.description':
    'An exact tenant/resource/user/permission decision.',
  'users.models.Role.label': 'Role',
  'users.models.Role.description':
    'Role represents a permission template that can be assigned to users.',
  'users.models.RolePermission.label': 'Role Permission',
  'users.models.RolePermission.description':
    'RolePermission is a join table linking Roles to Permissions.',
  'users.models.Session.label': 'Session',
  'users.models.Session.description':
    'Session represents an authenticated user session.',
  'users.models.Tenant.label': 'Tenant',
  'users.models.Tenant.description':
    'Tenant represents an organizational boundary in the multi-tenant system.',
  'users.models.TenantGuestGrant.label': 'Tenant Guest Grant',
  'users.models.TenantGuestGrant.description':
    'One permission slug (for example products.read) a tenant grants to guest callers. Deliberately separate from TenantPermissionOverride so existing tenant grants are never reinterpreted as guest grants.',
  'users.models.TenantIntegration.label': 'Tenant Integration',
  'users.models.TenantPermissionOverride.label': 'Tenant Permission Override',
  'users.models.TenantPermissionOverride.description':
    'TenantPermissionOverride allows setting explicit permission values at the tenant level.',
  'users.models.User.label': 'User',
  'users.models.User.description':
    'User represents an authenticated identity in the system.',
  'users.models.UsersCliAuthRequest.label': 'Users Cli Auth Request',
  'users.models.UsersMagicLinkToken.label': 'Users Magic Link Token',
  'users.models.UsersOAuthAccessTokenRevocation.label':
    'Users OAuth Access Token Revocation',
  'users.models.UsersOAuthAuthorization.label': 'Users OAuth Authorization',
  'users.models.UsersOAuthAuthorization.description':
    'OAuth consent tied to a server session or a durable tenant grant. Session credentials stay private.',
  'users.models.UsersOAuthAuthorizationCode.label':
    'Users OAuth Authorization Code',
  'users.models.UsersOAuthClient.label': 'Users OAuth Client',
  'users.models.UsersOAuthRefreshFamily.label': 'Users OAuth Refresh Family',
  'users.models.UsersOAuthRefreshFamily.description':
    'Stable lock row: rotation and revocation always serialize on this family.',
  'users.models.UsersOAuthRefreshGrant.label': 'Users OAuth Refresh Grant',
} as const;
