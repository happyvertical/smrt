/** Canonical local identity APIs for a trusted single-dataset WebView host. */
import './__smrt-register__.js';

export { MembershipCollection } from './collections/MembershipCollection.js';
export { RoleCollection } from './collections/RoleCollection.js';
export { SessionCollection } from './collections/SessionCollection.js';
export { TenantCollection } from './collections/TenantCollection.js';
export { UserCollection } from './collections/UserCollection.js';
export * from './services/LocalIdentityService.js';
export { LoginRateLimitError } from './services/LoginAttemptLimiter.js';
export {
  PasswordCredentialError,
  PasswordCredentialService,
  type PasswordPolicyOptions,
} from './services/PasswordCredentialService.js';
export { PermissionResolver } from './services/PermissionResolver.js';
export {
  type SessionContext,
  SessionService,
} from './services/SessionService.js';
export { MembershipStatus, TenantStatus, UserStatus } from './types/index.js';
