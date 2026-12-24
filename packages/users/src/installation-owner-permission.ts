/** The permission that makes somebody an owner of an installation. @packageDocumentation */
import type { PermissionDefinition } from './permission-registry.js';

/**
 * Held in the installation's main tenant, this permission makes a person an
 * owner of the installation. Held anywhere else it means nothing.
 */
export const INSTALLATION_OWNER_PERMISSION = 'installation.owner';

/** Catalog metadata for {@link INSTALLATION_OWNER_PERMISSION}. */
export const INSTALLATION_OWNER_PERMISSION_DEFINITION: PermissionDefinition = {
  slug: INSTALLATION_OWNER_PERMISSION,
  category: 'installation',
  name: 'Own the installation',
  description: 'Run this installation. Counts only in its main tenant',
};
