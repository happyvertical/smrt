/** Canonical identity models and collections without external sign-in providers. */
import './__smrt-register__.js';

export { normalizeIdentityEmail } from './auth/normalizeIdentityEmail.js';
export {
  AmbiguousOidcIdentityError,
  OidcIdentityCollection,
} from './collections/OidcIdentityCollection.js';
export {
  CanonicalPersonProfileError,
  ProfileCollection,
} from './collections/ProfileCollection.js';
export { ProfileRelationshipCollection } from './collections/ProfileRelationshipCollection.js';
export { ProfileRelationshipTypeCollection } from './collections/ProfileRelationshipTypeCollection.js';
export { ProfileTypeCollection } from './collections/ProfileTypeCollection.js';
export { OidcIdentity } from './models/OidcIdentity.js';
export { Profile, type ProfileOptions } from './models/Profile.js';
export { ProfileRelationship } from './models/ProfileRelationship.js';
export { Person } from './models/ProfileTypes.js';
