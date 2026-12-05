/** English labels and authored help for stock field-policy controls. */
export const fieldEnglishMessages = {
  'secrets.fields.ConnectState.kind.label': 'Kind',
  'secrets.fields.ConnectState.kind.description':
    'The provider or flow this connect belongs to.',
  'secrets.fields.ConnectState.state.label': 'State',
  'secrets.fields.ConnectState.state.description':
    'The CSRF value sent to the provider.',
  'secrets.fields.ConnectState.redirectUri.label': 'Redirect URI',
  'secrets.fields.ConnectState.redirectUri.description':
    'The callback URL the provider returns to.',
  'secrets.fields.ConnectState.scopes.label': 'Scopes',
  'secrets.fields.ConnectState.scopes.description':
    'The OAuth scopes requested.',
  'secrets.fields.ConnectState.initiatedByUserId.label': 'Initiated by',
  'secrets.fields.ConnectState.returnTo.label': 'Return path',
  'secrets.fields.ConnectState.returnTo.description':
    'The same-origin path to return to afterwards.',
  'secrets.fields.ConnectState.expiresAt.label': 'Expires at',
  'secrets.fields.ConnectState.expiresAt.description':
    'When this connect link stops working.',
  'secrets.fields.Secret.name.label': 'Name',
  'secrets.fields.Secret.description.label': 'Description',
  'secrets.fields.Secret.category.label': 'Category',
  'secrets.fields.Secret.encryptedValue.label': 'Encrypted value',
  'secrets.fields.Secret.keyVersion.label': 'Key version',
  'secrets.fields.Secret.status.label': 'Status',
  'secrets.fields.Secret.expiresAt.label': 'Expires at',
  'secrets.fields.Secret.lastAccessedAt.label': 'Last accessed at',
  'secrets.fields.Secret.accessCount.label': 'Access count',
  'secrets.fields.Secret.metadata.label': 'Metadata',
  'secrets.fields.SecretAuditLog.secretId.label': 'Secret',
  'secrets.fields.SecretAuditLog.secretName.label': 'Secret name',
  'secrets.fields.SecretAuditLog.userId.label': 'User',
  'secrets.fields.SecretAuditLog.action.label': 'Action',
  'secrets.fields.SecretAuditLog.result.label': 'Result',
  'secrets.fields.SecretAuditLog.ipAddress.label': 'IP address',
  'secrets.fields.SecretAuditLog.userAgent.label': 'User agent',
  'secrets.fields.SecretAuditLog.details.label': 'Details',
  'secrets.fields.TenantKey.wrappedKey.label': 'Wrapped key',
  'secrets.fields.TenantKey.amkKeyId.label': 'Application master key ID',
  'secrets.fields.TenantKey.status.label': 'Status',
  'secrets.fields.TenantKey.version.label': 'Version',
  'secrets.fields.TenantKey.rotateAfter.label': 'Rotate after',
  'secrets.fields.TenantKey.retiredAt.label': 'Retired at',
} as const;
