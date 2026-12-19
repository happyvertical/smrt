/** Private digest-only ledger for narrowly scoped existing-recipient actions. */
import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';

/** Storage for recipient action capabilities and their single mutation receipt. */
@smrt({
  tableName: 'users_recipient_action_links',
  sensitive: true,
  api: false,
  mcp: false,
  cli: false,
  conflictColumns: ['id'],
})
export class UsersRecipientActionLink extends SmrtObject {
  /** SHA-256 of the bearer proof; never contains the delivered token. */
  @field({ required: true, requiredFor: 'identity', unique: true })
  tokenDigest = '';

  /** Host issuer principal identifier. */
  issuerId = '';

  /** Exact destination tenant identifier. */
  @foreignKey('Tenant')
  tenantId = '';

  /** Existing canonical user and owned Person identifiers. */
  @foreignKey('User', { onDelete: 'CASCADE' })
  userId = '';
  @crossPackageRef('@happyvertical/smrt-profiles:Profile', {
    onDelete: 'CASCADE',
  })
  profileId = '';

  /** Snapshot of the canonical mailbox at issue. */
  email = '';

  /** Host resource type and immutable identifier. */
  resourceType = '';
  resourceId = '';

  /** Host share/context identifier and action version. */
  contextKey = '';
  version = '';

  /** JSON-encoded action-to-mode bindings. */
  actionsJson = '';

  @field({ type: 'datetime', indexed: true })
  expiresAt = new Date();

  @field({ type: 'datetime', nullable: true })
  revokedAt: Date | null = null;

  @field({ type: 'datetime', nullable: true })
  redeemedAt: Date | null = null;

  /** Committed mutation action and digest of the host's stable request ID. */
  receiptAction = '';
  receiptRequestDigest = '';
}
