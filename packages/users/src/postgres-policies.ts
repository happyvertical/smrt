/**
 * PostgreSQL row-level-security policies and durable OAuth authority epochs.
 * @packageDocumentation
 */

export {
  buildPostgresOAuthAuthorityEpochMigration,
  bumpPostgresOAuthAuthorityEpoch,
  type PostgresOAuthAuthorityDimension,
  type PostgresOAuthAuthorityEpochMigrationOptions,
  type PostgresOAuthAuthorityEpochSource,
  readPostgresOAuthAuthorityVersion,
} from '@happyvertical/smrt-core/migrations';
export {
  applyScopedPostgresPermissionPolicies,
  type GeneratePostgresPermissionSqlResult,
  generatePostgresPermissionSql,
  type PostgresPolicyScope,
} from './services/PostgresPermissionPolicies.js';
