/**
 * The collection segment of a model's operation permission slugs
 * (`<collection>.<action>`).
 *
 * One source for every path that checks an operation permission: the
 * generated SvelteKit CRUD, action and sync-apply routes, runtime REST, and
 * the Users permission catalog.
 */

import type { SmartObjectDefinition } from './scanner/types.js';

/** The parts of a model definition the permission collection is read from. */
export type PermissionCollectionSource = Pick<
  SmartObjectDefinition,
  'collection' | 'permissionCollection'
> & { decoratorConfig?: unknown };

/**
 * Resolve the permission prefix independently of the physical collection.
 * The manifest override preserves hosted STI behavior (#3770). A static
 * decorator override can also retain existing grants when a route moves.
 */
export function resolvePermissionCollection(
  objectDef: PermissionCollectionSource,
): string {
  if (objectDef.permissionCollection) return objectDef.permissionCollection;
  const config = objectDef.decoratorConfig as
    | { collection?: unknown; permissionCollection?: unknown }
    | undefined;
  if (config?.permissionCollection !== undefined) {
    const override = config.permissionCollection;
    if (typeof override !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(override)) {
      throw new Error('permissionCollection must be a collection slug');
    }
    return override;
  }
  const configured = config?.collection;
  return typeof configured === 'string' && configured.length > 0
    ? configured
    : objectDef.collection;
}
