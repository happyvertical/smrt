/**
 * The slice of core an app-shell app worker needs at run time (#6350).
 *
 * The package root re-exports every subsystem, including build-time code
 * (manifest generation, the REST/MCP generators, migration planners, the
 * Vite plugin's web projection). A worker that imports the root loads all of
 * it at boot. This leaf re-exports only what the worker's engine uses, from
 * the modules that define it, and must not grow imports of those subsystems.
 * Every name here is the same binding the root exports.
 */

export { registerChangeStreamContextGuard } from './change-stream-context-guards.js';
export {
  invalidateCollectionCache,
  resolveDbCacheKey,
} from './collection-cache.js';
export { classifyDatabaseError } from './db-errors.js';
export {
  isEmbeddedDatabase,
  withCallerOwnedDatabaseTransaction,
  withEmbeddedWriteTransaction,
} from './embedded-write-queue.js';
export { ValidationError } from './errors.js';
export { operationPermissionOf } from './generators/request-principal.js';
export { defineGuestCreate, guestRowDefaults } from './guest-create.js';
export { GlobalInterceptors } from './interceptors.js';
export {
  declarePermissionIndependentScan,
  permissionIndependentScanFor,
} from './migrations/permission-independent-scan.js';
export { declareRuntimeManagedDatabase } from './migrations/runtime-managed-database.js';
export { SmrtObject } from './object.js';
export { ObjectRegistry } from './registry.js';
export {
  planRuntimeModelDDL,
  registerRuntimeModel,
  runtimeModelEntry,
} from './runtime-model.js';
