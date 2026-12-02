/** Spanish labels and authored help for stock field-policy controls. */
export const fieldSpanishMessages = {
  'secrets.fields.ConnectState.kind.label': 'Clase',
  'secrets.fields.ConnectState.kind.description':
    'El proveedor o flujo al que pertenece esta conexión.',
  'secrets.fields.ConnectState.state.label': 'Estado',
  'secrets.fields.ConnectState.state.description':
    'El valor CSRF enviado al proveedor.',
  'secrets.fields.ConnectState.redirectUri.label': 'URI de redirección',
  'secrets.fields.ConnectState.redirectUri.description':
    'La URL de retorno a la que vuelve el proveedor.',
  'secrets.fields.ConnectState.scopes.label': 'Ámbitos',
  'secrets.fields.ConnectState.scopes.description':
    'Los ámbitos OAuth solicitados.',
  'secrets.fields.ConnectState.initiatedByUserId.label': 'Iniciado por',
  'secrets.fields.ConnectState.returnTo.label': 'Ruta de regreso',
  'secrets.fields.ConnectState.returnTo.description':
    'La ruta del mismo origen a la que se vuelve después.',
  'secrets.fields.ConnectState.expiresAt.label': 'Fecha de caducidad',
  'secrets.fields.ConnectState.expiresAt.description':
    'Cuándo deja de funcionar este enlace de conexión.',
  'secrets.fields.Secret.name.label': 'Nombre',
  'secrets.fields.Secret.description.label': 'Descripción',
  'secrets.fields.Secret.category.label': 'Categoría',
  'secrets.fields.Secret.encryptedValue.label': 'Valor cifrado',
  'secrets.fields.Secret.keyVersion.label': 'Versión de clave',
  'secrets.fields.Secret.status.label': 'Estado',
  'secrets.fields.Secret.expiresAt.label': 'Fecha de caducidad',
  'secrets.fields.Secret.lastAccessedAt.label': 'Último acceso',
  'secrets.fields.Secret.accessCount.label': 'Número de accesos',
  'secrets.fields.Secret.metadata.label': 'Metadatos',
  'secrets.fields.SecretAuditLog.secretId.label': 'Secreto',
  'secrets.fields.SecretAuditLog.secretName.label': 'Nombre del secreto',
  'secrets.fields.SecretAuditLog.userId.label': 'Usuario',
  'secrets.fields.SecretAuditLog.action.label': 'Acción',
  'secrets.fields.SecretAuditLog.result.label': 'Resultado',
  'secrets.fields.SecretAuditLog.ipAddress.label': 'Dirección IP',
  'secrets.fields.SecretAuditLog.userAgent.label': 'Agente de usuario',
  'secrets.fields.SecretAuditLog.details.label': 'Detalles',
  'secrets.fields.TenantKey.wrappedKey.label': 'Clave protegida',
  'secrets.fields.TenantKey.amkKeyId.label':
    'ID de clave maestra de la aplicación',
  'secrets.fields.TenantKey.status.label': 'Estado',
  'secrets.fields.TenantKey.version.label': 'Versión',
  'secrets.fields.TenantKey.rotateAfter.label': 'Rotar después de',
  'secrets.fields.TenantKey.retiredAt.label': 'Fecha de retirada',
} as const;
