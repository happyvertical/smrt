/** English labels and authored help for stock field-policy controls. */
export const fieldEnglishMessages = {
  'users.fields.MemberClass.key.label': 'Key',
  'users.fields.MemberClass.name.label': 'Name',
  'users.fields.MemberClass.description.label': 'Description',
  'users.fields.MemberClass.policyMetadata.label': 'Policy metadata',
  'users.fields.LegalMember.memberClassId.label': 'Member class',
  'users.fields.LegalMember.kind.label': 'Kind',
  'users.fields.LegalMember.displayName.label': 'Display name',
  'users.fields.LegalMember.userId.label': 'User',
  'users.fields.LegalMember.profileId.label': 'Profile',
  'users.fields.LegalMember.externalPartyRef.label': 'External party reference',
  'users.fields.LegalMember.joinedOn.label': 'Join date',
  'users.fields.LegalMember.leftOn.label': 'Departure date',
  'users.fields.LegalMember.status.label': 'Status',
  'users.fields.LegalMemberStatusHistory.memberId.label': 'Member',
  'users.fields.LegalMemberStatusHistory.status.label': 'Status',
  'users.fields.LegalMemberStatusHistory.effectiveOn.label': 'Effective date',
  'users.fields.LegalMemberStatusHistory.sequence.label': 'Sequence',
  'users.fields.LegalMemberStatusHistory.reason.label': 'Reason',
  'users.fields.LegalMemberStatusHistory.actorRef.label': 'Actor reference',
  'users.fields.LegalMemberReference.memberId.label': 'Member',
  'users.fields.LegalMemberReference.kind.label': 'Kind',
  'users.fields.LegalMemberReference.sourceType.label': 'Source type',
  'users.fields.LegalMemberReference.sourceId.label': 'Source',
  'users.fields.LegalMemberReference.authoritative.label': 'Authoritative',
  'users.fields.LegalMemberReference.effectiveFrom.label': 'Effective from',
  'users.fields.LegalMemberReference.effectiveTo.label': 'Effective to',
  'users.fields.LegalMemberReference.revokesId.label': 'Revokes',
  'users.fields.MemberOfficerAppointment.memberId.label': 'Member',
  'users.fields.MemberOfficerAppointment.role.label': 'Role',
  'users.fields.MemberOfficerAppointment.effectiveFrom.label': 'Effective from',
  'users.fields.MemberOfficerAppointment.effectiveTo.label': 'Effective to',
  'users.fields.MemberOfficerAppointment.authority.label': 'Authority',
  'users.fields.MemberEligibilitySnapshot.memberId.label': 'Member',
  'users.fields.MemberEligibilitySnapshot.recordDate.label': 'Record date',
  'users.fields.MemberEligibilitySnapshot.eligible.label': 'Eligible',
  'users.fields.MemberEligibilitySnapshot.reason.label': 'Reason',
  'users.fields.MemberEligibilitySnapshot.evidence.label': 'Evidence',
  'users.fields.AccessRequest.email.label': 'Email',
  'users.fields.AccessRequest.name.label': 'Name',
  'users.fields.AccessRequest.status.label': 'Status',
  'users.fields.AccessRequest.source.label': 'Source',
  'users.fields.AccessRequest.requestContext.label': 'Request context',
  'users.fields.AccessRequest.note.label': 'Note',
  'users.fields.AccessRequest.requestedAt.label': 'Requested at',
  'users.fields.AccessRequest.decidedAt.label': 'Decided at',
  'users.fields.AccessRequest.decidedBy.label': 'Decided by',
  'users.fields.AccessRequest.resultingUserId.label': 'Resulting user',
  'users.fields.AccessRequest.graduationReceipt.label': 'Graduation receipt',
  'users.fields.AccessRequest.tenantHint.label': 'Organization hint',
  'users.fields.UsersCliAuthApproveLimit.userId.label': 'User',
  'users.fields.UsersCliAuthApproveLimit.attemptCount.label': 'Attempt count',
  'users.fields.UsersCliAuthApproveLimit.windowStartedAt.label':
    'Window started at',
  'users.fields.UsersCliAuthRequest.userCode.label': 'User code',
  'users.fields.UsersCliAuthRequest.deviceCodeHash.label': 'Device code hash',
  'users.fields.UsersCliAuthRequest.status.label': 'Status',
  'users.fields.UsersCliAuthRequest.userId.label': 'User',
  'users.fields.UsersCliAuthRequest.sessionId.label': 'Session',
  'users.fields.UsersCliAuthRequest.expiresAt.label': 'Expires at',
  'users.fields.UsersCliAuthRequest.approvedAt.label': 'Approved at',
  'users.fields.CredentialDelegationBinding.issuerUserId.label': 'Issuer user',
  'users.fields.CredentialDelegationBinding.approvingHumanUserId.label':
    'Approving person (user)',
  'users.fields.CredentialDelegationBinding.approvingHumanProfileId.label':
    'Approving person (profile)',
  'users.fields.CredentialDelegationBinding.appointmentId.label': 'Appointment',
  'users.fields.CredentialDelegationBinding.appointmentRevision.label':
    'Appointment revision',
  'users.fields.CredentialDelegationBinding.appointmentRevision.description':
    'Immutable authority revision.',
  'users.fields.CredentialDelegationBinding.parentCredentialId.label':
    'Parent credential',
  'users.fields.CredentialDelegationBinding.parentCredentialId.description':
    'Opaque host authority parent credential.',
  'users.fields.CredentialDelegationBinding.childCredentialId.label':
    'Child credential',
  'users.fields.CredentialDelegationBinding.childCredentialId.description':
    'Opaque host child credential.',
  'users.fields.CredentialDelegationBinding.executionCredentialId.label':
    'Execution credential',
  'users.fields.CredentialDelegationBinding.executionCredentialId.description':
    'Actual issuer credential.',
  'users.fields.CredentialDelegationBinding.childUserId.label': 'Child user',
  'users.fields.CredentialDelegationBinding.childProfileId.label':
    'Child profile',
  'users.fields.CredentialDelegationBinding.boundsJson.label':
    'Authorized bounds',
  'users.fields.CredentialDelegationBinding.boundsJson.description':
    'Canonical authorized bounds.',
  'users.fields.CredentialDelegationBinding.boundsDigest.label':
    'Bounds fingerprint',
  'users.fields.CredentialDelegationBinding.boundsDigest.description':
    'Immutable bounds digest.',
  'users.fields.CredentialDelegationBinding.requestDigest.label':
    'Request fingerprint',
  'users.fields.CredentialDelegationBinding.requestDigest.description':
    'Canonical retry request digest.',
  'users.fields.CredentialDelegationBinding.idempotencyKey.label':
    'Idempotency key',
  'users.fields.CredentialDelegationBinding.idempotencyKey.description':
    'Tenant-scoped issuance retry key.',
  'users.fields.CredentialDelegationBinding.revokedAt.label': 'Revoked at',
  'users.fields.CredentialDelegationBinding.revokedAt.description':
    'Terminal trusted lifecycle reconciliation timestamp.',
  'users.fields.CredentialIssuerAppointment.issuerUserId.label': 'Issuer user',
  'users.fields.CredentialIssuerAppointment.approvingHumanUserId.label':
    'Approving person (user)',
  'users.fields.CredentialIssuerAppointment.approvingHumanProfileId.label':
    'Approving person (profile)',
  'users.fields.CredentialIssuerAppointment.revision.label': 'Revision',
  'users.fields.CredentialIssuerAppointment.revision.description':
    'Immutable appointment revision.',
  'users.fields.CredentialIssuerAppointment.policyVersion.label':
    'Policy version',
  'users.fields.CredentialIssuerAppointment.policyVersion.description':
    'Host authorization policy version.',
  'users.fields.CredentialIssuerAppointment.boundsJson.label':
    'Authorized bounds',
  'users.fields.CredentialIssuerAppointment.boundsJson.description':
    'Canonical validated capability and resource bounds.',
  'users.fields.CredentialIssuerAppointment.custodyPolicyId.label':
    'Custody policy',
  'users.fields.CredentialIssuerAppointment.custodyPolicyId.description':
    'Required host custody policy.',
  'users.fields.CredentialIssuerAppointment.requestDigest.label':
    'Request fingerprint',
  'users.fields.CredentialIssuerAppointment.requestDigest.description':
    'Canonical idempotent request digest.',
  'users.fields.CredentialIssuerAppointment.idempotencyKey.label':
    'Idempotency key',
  'users.fields.CredentialIssuerAppointment.idempotencyKey.description':
    'Tenant-scoped retry key.',
  'users.fields.CredentialIssuerAppointment.revokedAt.label': 'Revoked at',
  'users.fields.CredentialIssuerAppointment.revokedAt.description':
    'Terminal revocation timestamp.',
  'users.fields.CredentialIssuerAppointment.revokedReason.label':
    'Revocation reason',
  'users.fields.CredentialIssuerAppointment.revokedReason.description':
    'Terminal revocation reason.',
  'users.fields.CredentialIssuerAppointment.expiresAt.label': 'Expires at',
  'users.fields.CredentialIssuerAppointment.expiresAt.description':
    'Required appointment authority expiry.',
  'users.fields.CredentialIssuerAppointment.maxLeaseSeconds.label':
    'Maximum lease (seconds)',
  'users.fields.CredentialIssuerAppointment.maxLeaseSeconds.description':
    'Maximum child credential lease in seconds.',
  'users.fields.Group.name.label': 'Name',
  'users.fields.Group.description.label': 'Description',
  'users.fields.GroupMember.groupId.label': 'Group',
  'users.fields.GroupMember.userId.label': 'User',
  'users.fields.GroupRole.groupId.label': 'Group',
  'users.fields.GroupRole.roleId.label': 'Role',
  'users.fields.UsersLoginAttempt.limiterKey.label': 'Limiter key',
  'users.fields.UsersLoginAttempt.scope.label': 'Scope',
  'users.fields.UsersLoginAttempt.attemptCount.label': 'Attempt count',
  'users.fields.UsersLoginAttempt.windowStartedAt.label': 'Window started at',
  'users.fields.UsersLoginAttempt.failureStreak.label': 'Consecutive failures',
  'users.fields.UsersLoginAttempt.lockedUntil.label': 'Locked until',
  'users.fields.UsersLoginAttempt.lastFailedAt.label': 'Last failed at',
  'users.fields.UsersLoginAttempt.retainUntil.label': 'Retain until',
  'users.fields.UsersLoginAuditEvent.kind.label': 'Kind',
  'users.fields.UsersLoginAuditEvent.outcome.label': 'Outcome',
  'users.fields.UsersLoginAuditEvent.subjectKeyHash.label': 'Subject key hash',
  'users.fields.UsersLoginAuditEvent.sourceKeyHash.label': 'Source key hash',
  'users.fields.UsersLoginAuditEvent.retryAfterSeconds.label':
    'Retry delay (seconds)',
  'users.fields.UsersLoginAuditEvent.occurredAt.label': 'Occurred at',
  'users.fields.UsersLoginAuditEvent.metadata.label': 'Metadata',
  'users.fields.UsersMagicLinkToken.nonce.label': 'Nonce',
  'users.fields.UsersMagicLinkToken.email.label': 'Email',
  'users.fields.UsersMagicLinkToken.used.label': 'Used',
  'users.fields.UsersMagicLinkToken.expiresAt.label': 'Expires at',
  'users.fields.Membership.userId.label': 'User',
  'users.fields.Membership.userId.description':
    'The person who belongs to this organization.',
  'users.fields.Membership.roleId.label': 'Role',
  'users.fields.Membership.roleId.description':
    "The role that determines this member's permissions.",
  'users.fields.Membership.status.label': 'Status',
  'users.fields.Membership.status.description':
    'Whether this membership is active, pending, or inactive.',
  'users.fields.Membership.lastSelectedAt.label': 'Last selected at',
  'users.fields.Membership.lastSelectedAt.description':
    'When this person last switched into this organization, used to resume it at sign-in.',
  'users.fields.MembershipOverride.membershipId.label': 'Membership',
  'users.fields.MembershipOverride.permissionId.label': 'Permission',
  'users.fields.MembershipOverride.effect.label': 'Effect',
  'users.fields.UsersOAuthClient.clientId.label': 'Client ID',
  'users.fields.UsersOAuthClient.redirectUris.label': 'Redirect URIs',
  'users.fields.UsersOAuthClient.allowedScopes.label': 'Allowed scopes',
  'users.fields.UsersOAuthClient.tokenEndpointAuthMethod.label':
    'Token endpoint authentication method',
  'users.fields.UsersOAuthClient.allowedResources.label': 'Allowed resources',
  'users.fields.UsersOAuthAuthorizationCode.authorizationId.label':
    'Authorization',
  'users.fields.UsersOAuthAuthorizationCode.clientId.label': 'Client ID',
  'users.fields.UsersOAuthAuthorizationCode.subject.label': 'Subject',
  'users.fields.UsersOAuthAuthorizationCode.claims.label': 'Claims',
  'users.fields.UsersOAuthAuthorizationCode.redirectUri.label': 'Redirect URI',
  'users.fields.UsersOAuthAuthorizationCode.scopes.label': 'Scopes',
  'users.fields.UsersOAuthAuthorizationCode.resource.label': 'Resource',
  'users.fields.UsersOAuthAuthorizationCode.codeChallenge.label':
    'Code challenge',
  'users.fields.UsersOAuthAuthorizationCode.expiresAt.label': 'Expires at',
  'users.fields.UsersOAuthAuthorizationCode.consumedAt.label': 'Used at',
  'users.fields.UsersOAuthRefreshGrant.authorizationId.label': 'Authorization',
  'users.fields.UsersOAuthRefreshGrant.familyId.label': 'Token family',
  'users.fields.UsersOAuthRefreshGrant.clientId.label': 'Client ID',
  'users.fields.UsersOAuthRefreshGrant.subject.label': 'Subject',
  'users.fields.UsersOAuthRefreshGrant.claims.label': 'Claims',
  'users.fields.UsersOAuthRefreshGrant.scopes.label': 'Scopes',
  'users.fields.UsersOAuthRefreshGrant.resource.label': 'Resource',
  'users.fields.UsersOAuthRefreshGrant.expiresAt.label': 'Expires at',
  'users.fields.UsersOAuthRefreshGrant.consumedAt.label': 'Used at',
  'users.fields.UsersOAuthRefreshGrant.revokedAt.label': 'Revoked at',
  'users.fields.UsersOAuthAccessTokenRevocation.expiresAt.label': 'Expires at',
  'users.fields.UsersOAuthAuthorization.subject.label': 'Subject',
  'users.fields.UsersOAuthAuthorization.clientId.label': 'Client ID',
  'users.fields.UsersOAuthAuthorization.scopes.label': 'Scopes',
  'users.fields.UsersOAuthAuthorization.permissionCeiling.label':
    'Permission ceiling',
  'users.fields.UsersOAuthAuthorization.resource.label': 'Resource',
  'users.fields.UsersOAuthAuthorization.revokedAt.label': 'Revoked at',
  'users.fields.UsersOAuthRefreshFamily.authorizationId.label': 'Authorization',
  'users.fields.UsersOAuthRefreshFamily.revokedAt.label': 'Revoked at',
  'users.fields.UsersPasskeyChallenge.challengeHash.label': 'Challenge hash',
  'users.fields.UsersPasskeyChallenge.purpose.label': 'Purpose',
  'users.fields.UsersPasskeyChallenge.expiresAt.label': 'Expires at',
  'users.fields.UsersPasskeyCredential.userId.label': 'User',
  'users.fields.UsersPasskeyCredential.signCount.label': 'Signature count',
  'users.fields.UsersPasskeyCredential.transports.label': 'Transports',
  'users.fields.UsersPasskeyCredential.name.label': 'Name',
  'users.fields.UsersPasskeyCredential.aaguid.label': 'Authenticator AAGUID',
  'users.fields.UsersPasskeyCredential.backedUp.label': 'Backed up',
  'users.fields.UsersPasskeyCredential.deviceType.label': 'Device type',
  'users.fields.UsersPasskeyCredential.lastUsedAt.label': 'Last used at',
  'users.fields.UsersPasskeyCredential.createdBy.label': 'Created by',
  'users.fields.UsersPasswordCredential.userId.label': 'User',
  'users.fields.UsersPasswordCredential.version.label': 'Version',
  'users.fields.UsersPasswordCredential.mustChange.label': 'Must change',
  'users.fields.UsersPasswordCredential.rotatedAt.label': 'Rotated at',
  'users.fields.UsersPasswordCredential.rotatedBy.label': 'Rotated by',
  'users.fields.Permission.name.label': 'Name',
  'users.fields.Permission.name.description':
    'The name of an action people can be allowed to perform.',
  'users.fields.Permission.description.label': 'Description',
  'users.fields.Permission.description.description':
    'What this permission allows someone to do.',
  'users.fields.Permission.category.label': 'Category',
  'users.fields.Permission.category.description':
    'The area of the application this permission belongs to.',
  'users.fields.UsersPinCredential.userId.label': 'User',
  'users.fields.UsersPinCredential.version.label': 'Version',
  'users.fields.UsersPinCredential.mustReset.label': 'Must reset',
  'users.fields.UsersPinCredential.rotatedAt.label': 'Rotated at',
  'users.fields.UsersPinCredential.rotatedBy.label': 'Rotated by',
  'users.fields.ResourceGrant.userId.label': 'User',
  'users.fields.ResourceGrant.userId.description':
    'The person receiving this record-specific access rule.',
  'users.fields.ResourceGrant.resourceType.label': 'Resource type',
  'users.fields.ResourceGrant.resourceType.description':
    'The kind of record this access rule applies to.',
  'users.fields.ResourceGrant.resourceId.label': 'Resource',
  'users.fields.ResourceGrant.resourceId.description':
    'The specific record covered by this access rule.',
  'users.fields.ResourceGrant.permission.label': 'Permission',
  'users.fields.ResourceGrant.permission.description':
    'The action this rule allows or denies for the record.',
  'users.fields.ResourceGrant.effect.label': 'Effect',
  'users.fields.ResourceGrant.effect.description':
    'Whether this rule grants access or denies it. Denies take precedence.',
  'users.fields.ResourceGrant.canDelegate.label': 'Can delegate',
  'users.fields.ResourceGrant.canDelegate.description':
    'Whether the recipient may pass this grant on to another person.',
  'users.fields.ResourceGrant.parentGrantId.label': 'Parent grant',
  'users.fields.ResourceGrant.parentGrantId.description':
    'The earlier grant from which this access was delegated.',
  'users.fields.ResourceGrant.revokedAt.label': 'Revoked at',
  'users.fields.ResourceGrant.revokedAt.description':
    'When this access rule was revoked, if it has ended.',
  'users.fields.Role.name.label': 'Name',
  'users.fields.Role.name.description': 'The name of this set of permissions.',
  'users.fields.Role.description.label': 'Description',
  'users.fields.Role.description.description':
    'What this role allows and who should receive it.',
  'users.fields.Role.isSystem.label': 'System role',
  'users.fields.Role.isSystem.description':
    'Whether this is a built-in role protected from deletion.',
  'users.fields.Role.inheritsToDescendants.label': 'Inherited by descendants',
  'users.fields.Role.inheritsToDescendants.description':
    'Whether this role can give members access to organizations below theirs.',
  'users.fields.RolePermission.roleId.label': 'Role',
  'users.fields.RolePermission.permissionId.label': 'Permission',
  'users.fields.Session.userId.label': 'User',
  'users.fields.Session.userId.description':
    'The person signed in through this session.',
  'users.fields.Session.status.label': 'Status',
  'users.fields.Session.status.description':
    'Whether this sign-in session is active or has ended.',
  'users.fields.Session.expiresAt.label': 'Expires at',
  'users.fields.Session.expiresAt.description':
    'When this session expires unless renewed within its allowed limits.',
  'users.fields.Session.userAgent.label': 'User agent',
  'users.fields.Session.userAgent.description':
    'The browser or device reported when this session was created.',
  'users.fields.Session.ipAddress.label': 'IP address',
  'users.fields.Session.ipAddress.description':
    'The network address reported for this session.',
  'users.fields.Session.lastAccessedAt.label': 'Last accessed at',
  'users.fields.Session.lastAccessedAt.description':
    'When this session was last used.',
  'users.fields.Session.data.label': 'Data',
  'users.fields.Session.data.description':
    'Additional session details maintained by your application.',
  'users.fields.Session.authMethod.label': 'Authentication method',
  'users.fields.Session.authMethod.description':
    'The sign-in method used to establish this session.',
  'users.fields.Tenant.name.label': 'Name',
  'users.fields.Tenant.status.label': 'Status',
  'users.fields.Tenant.description.label': 'Description',
  'users.fields.Tenant.parentTenantId.label': 'Parent organization',
  'users.fields.Tenant.hierarchyLevel.label': 'Hierarchy level',
  'users.fields.Tenant.hierarchyPath.label': 'Hierarchy path',
  'users.fields.Tenant.cascadePermissions.label': 'Cascade permissions',
  'users.fields.Tenant.inheritPermissions.label': 'Inherit permissions',
  'users.fields.TenantGuestGrant.permissionSlug.label': 'Permission slug',
  'users.fields.TenantGuestGrant.grantedBy.label': 'Granted by',
  'users.fields.TenantIntegration.provider.label': 'Provider',
  'users.fields.TenantIntegration.externalIds.label': 'External IDs',
  'users.fields.TenantIntegration.status.label': 'Status',
  'users.fields.TenantIntegration.lastCheckedAt.label': 'Last checked at',
  'users.fields.TenantIntegration.lastCheckSummary.label': 'Last check summary',
  'users.fields.TenantIntegration.lastError.label': 'Last error',
  'users.fields.TenantPermissionOverride.permissionId.label': 'Permission',
  'users.fields.TenantPermissionOverride.effect.label': 'Effect',
  'users.fields.User.profileId.label': 'Profile',
  'users.fields.User.profileId.description':
    'The personal profile linked to this account.',
  'users.fields.User.email.label': 'Email',
  'users.fields.User.email.description':
    'The email address used for this account.',
  'users.fields.User.emailKey.label': 'Normalized email',
  'users.fields.User.emailKey.description':
    'The standardized email address used to recognize this account; maintained automatically.',
  'users.fields.User.username.label': 'Username',
  'users.fields.User.username.description':
    'Optional username used to sign in; lowercase and globally unique.',
  'users.fields.User.usernameKey.label': 'Normalized username',
  'users.fields.User.usernameKey.description':
    'The standardized username used to recognize this account; maintained automatically.',
  'users.fields.User.status.label': 'Status',
  'users.fields.User.status.description':
    'Whether this account is active, inactive, pending, or suspended.',
  'users.fields.User.lastLoginAt.label': 'Last signed in at',
  'users.fields.User.lastLoginAt.description':
    'When this person most recently signed in.',
  'users.fields.User.principalKind.label': 'Principal kind',
  'users.fields.User.principalKind.description':
    'Empty for a person; "service" for an automated account that can never sign in.',
  'users.fields.User.servicePrincipalTenantId.label':
    'Service account organization',
  'users.fields.User.servicePrincipalTenantId.description':
    'For an automated account, the organization it belongs to; empty for a person.',
  'users.fields.User.servicePrincipalKey.label': 'Service account key',
  'users.fields.User.servicePrincipalKey.description':
    'For an automated account, the key its creator gave it; empty for a person.',
  'users.fields.User.retiredAt.label': 'Retired at',
  'users.fields.User.retiredAt.description':
    'When this automated account was permanently retired; empty while in use.',
} as const;
