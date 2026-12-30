/**
 * Model exports for smrt-users
 * @packageDocumentation
 */

// Access requests (request access / waitlist)
export { AccessRequest, type AccessRequestOptions } from './AccessRequest.js';
// CLI / terminal auth (device code grant)
export { UsersCliAuthApproveLimit } from './CliAuthApproveLimit.js';
export {
  CliAuthRequest,
  type CliAuthRequestStatus,
  UsersCliAuthRequest,
} from './CliAuthRequest.js';
export { CredentialDelegationBinding } from './CredentialDelegationBinding.js';
export { CredentialIssuerAppointment } from './CredentialIssuerAppointment.js';
// Groups
export { Group } from './Group.js';
export { GroupMember } from './GroupMember.js';
export { GroupRole } from './GroupRole.js';
// Login rate limiting, lockout and audit (#3273)
export { type LoginAttemptScope, UsersLoginAttempt } from './LoginAttempt.js';
export {
  type LoginAuditOutcome,
  UsersLoginAuditEvent,
} from './LoginAuditEvent.js';
// Magic Link
export {
  DEFAULT_TOKEN_EXPIRY_SECONDS,
  MagicLinkToken,
  UsersMagicLinkToken,
} from './MagicLinkToken.js';
// Membership
export { Membership } from './Membership.js';
export { MembershipOverride } from './MembershipOverride.js';
export {
  type OAuthTokenClaims,
  UsersOAuthAccessTokenRevocation,
  UsersOAuthAuthorization,
  UsersOAuthAuthorizationCode,
  UsersOAuthClient,
  UsersOAuthRefreshFamily,
  UsersOAuthRefreshGrant,
} from './OAuthAuthorization.js';
// Passkey credentials and consumed ceremony challenges (#3275)
export {
  type PasskeyChallengePurpose,
  UsersPasskeyChallenge,
} from './PasskeyChallenge.js';
export {
  type PasskeyDeviceType,
  UsersPasskeyCredential,
} from './PasskeyCredential.js';
// Password credential (#3274)
export { UsersPasswordCredential } from './PasswordCredential.js';
export {
  isValidPermissionSlug,
  type ParsedPermissionSlug,
  Permission,
  parsePermissionSlug,
} from './Permission.js';
// Per-person PIN on an enrolled device (#3276)
export { UsersPinCredential } from './PinCredential.js';
export { UsersRecipientActionLink } from './RecipientActionLink.js';
export {
  ResourceGrant,
  type ResourceGrantEffect,
  type ResourceGrantOptions,
} from './ResourceGrant.js';
export { Role } from './Role.js';
// Roles and permissions
export { RolePermission } from './RolePermission.js';
// Sessions
export {
  DEFAULT_BEARER_ONLY_AUTH_METHODS,
  DEFAULT_SESSION_TTL,
  generateSessionId,
  MAX_SESSION_COOKIE_MAX_AGE,
  MAX_SESSION_TTL_SECONDS,
  SESSION_DATA_KEYS,
  SESSION_NEVER_EXPIRES,
  SESSION_NEVER_EXPIRES_AT,
  Session,
  type SessionAuthMethod,
  type SessionTtl,
  STEP_UP_SIGN_IN_AUTH_METHODS,
} from './Session.js';
export { MAX_TENANT_HIERARCHY_DEPTH, Tenant } from './Tenant.js';
export {
  TenantGuestGrant,
  type TenantGuestGrantOptions,
} from './TenantGuestGrant.js';
export {
  TenantIntegration,
  type TenantIntegrationCheckSummary,
  type TenantIntegrationOptions,
  type TenantIntegrationProvider,
  type TenantIntegrationStatus,
} from './TenantIntegration.js';
export { TenantPermissionOverride } from './TenantPermissionOverride.js';
// Core entities
export {
  isServicePrincipalKind,
  isValidEmail,
  normalizeEmail,
  SERVICE_PRINCIPAL_KIND,
  ServicePrincipalError,
  User,
  type UserPrincipalKind,
} from './User.js';
