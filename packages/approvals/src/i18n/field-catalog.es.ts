/** Spanish labels and authored help for stock field-policy controls. */
export const fieldSpanishMessages = {
  'approvals.fields.ApprovalEvent.requestId.label': 'Solicitud',
  'approvals.fields.ApprovalEvent.requestId.description':
    'La solicitud a la que pertenece esta entrada.',
  'approvals.fields.ApprovalEvent.type.label': 'Tipo',
  'approvals.fields.ApprovalEvent.type.description':
    'Qué ocurrió: creación, aprobación, rechazo, petición de cambios, cancelación, caducidad o uso.',
  'approvals.fields.ApprovalEvent.actorId.label': 'Responsable',
  'approvals.fields.ApprovalEvent.actorId.description': 'Quién lo hizo.',
  'approvals.fields.ApprovalEvent.actorType.label': 'Tipo de responsable',
  'approvals.fields.ApprovalEvent.actorType.description':
    'Si lo hizo una persona, un asistente o un proceso automatizado.',
  'approvals.fields.ApprovalEvent.reason.label': 'Motivo',
  'approvals.fields.ApprovalEvent.reason.description':
    'El motivo indicado, por ejemplo por qué se rechazó o canceló una solicitud.',
  'approvals.fields.ApprovalEvent.subjectRevisionHash.label':
    'Huella de la revisión del objeto',
  'approvals.fields.ApprovalEvent.sequence.label': 'Secuencia',
  'approvals.fields.ApprovalEvent.voteKey.label': 'Clave del voto',
  'approvals.fields.ApprovalEvent.occurredAt.label': 'Fecha del evento',
  'approvals.fields.ApprovalEvent.occurredAt.description': 'Cuándo ocurrió.',
  'approvals.fields.ApprovalEvent.selfApproved.label':
    'Aprobado por el solicitante',
  'approvals.fields.ApprovalEvent.selfApproved.description':
    'Si la persona que lo solicitó también tomó la decisión, cuando esté permitido.',
  'approvals.fields.ApprovalEvent.selfApprovalPermission.label':
    'Permiso de aprobación propia',
  'approvals.fields.ApprovalPolicy.kind.label': 'Clase',
  'approvals.fields.ApprovalPolicy.kind.description':
    'El tipo de aprobación al que se aplican estas reglas.',
  'approvals.fields.ApprovalPolicy.requiredApprovals.label':
    'Aprobaciones requeridas',
  'approvals.fields.ApprovalPolicy.requiredApprovals.description':
    'Cuántas personas distintas deben dar su conformidad. Cero mantiene el número habitual.',
  'approvals.fields.ApprovalPolicy.ttlMs.label':
    'Tiempo de vigencia (milisegundos)',
  'approvals.fields.ApprovalPolicy.ttlMs.description':
    'Cuánto tiempo permanece abierta una solicitud, en milisegundos. Cero mantiene el tiempo habitual.',
  'approvals.fields.ApprovalPolicy.requiredPermission.label':
    'Permiso requerido',
  'approvals.fields.ApprovalPolicy.requiredPermission.description':
    'Un permiso adicional que debe tener quien decide. Déjelo vacío si no se requiere ninguno.',
  'approvals.fields.ApprovalPolicy.updatedBy.label': 'Actualizado por',
  'approvals.fields.ApprovalPolicy.updatedBy.description':
    'Quién cambió estas reglas por última vez.',
  'approvals.fields.ApprovalRequest.kind.label': 'Clase',
  'approvals.fields.ApprovalRequest.kind.description':
    'El tipo de aprobación, por ejemplo publicar una entrada.',
  'approvals.fields.ApprovalRequest.subjectType.label': 'Tipo de objeto',
  'approvals.fields.ApprovalRequest.subjectType.description':
    'El tipo de objeto al que se refiere la solicitud.',
  'approvals.fields.ApprovalRequest.subjectId.label': 'Objeto',
  'approvals.fields.ApprovalRequest.subjectId.description':
    'El objeto al que se refiere la solicitud.',
  'approvals.fields.ApprovalRequest.subjectRevisionHash.label':
    'Huella de la revisión del objeto',
  'approvals.fields.ApprovalRequest.subjectRevisionHash.description':
    'Una huella de la versión exacta presentada para aprobación. Si el objeto cambia, la aprobación deja de ser válida.',
  'approvals.fields.ApprovalRequest.requestKey.label': 'Clave de solicitud',
  'approvals.fields.ApprovalRequest.requestKey.description':
    'La referencia con la que se registra la solicitud, para que solicitarla dos veces no la abra dos veces.',
  'approvals.fields.ApprovalRequest.requestedBy.label': 'Solicitado por',
  'approvals.fields.ApprovalRequest.requestedBy.description':
    'Quién solicitó la aprobación.',
  'approvals.fields.ApprovalRequest.requestedByType.label':
    'Tipo de solicitante',
  'approvals.fields.ApprovalRequest.requestedByType.description':
    'Si lo solicitó una persona, un asistente o un proceso automatizado.',
  'approvals.fields.ApprovalRequest.summary.label': 'Resumen',
  'approvals.fields.ApprovalRequest.summary.description':
    'Una breve descripción de lo que necesita aprobación.',
  'approvals.fields.ApprovalRequest.status.label': 'Estado',
  'approvals.fields.ApprovalRequest.status.description':
    'El estado de la solicitud: pendiente, aprobada, rechazada, con cambios solicitados, cancelada o caducada.',
  'approvals.fields.ApprovalRequest.requiredApprovals.label':
    'Aprobaciones requeridas',
  'approvals.fields.ApprovalRequest.requiredApprovals.description':
    'Cuántas personas distintas deben dar su conformidad.',
  'approvals.fields.ApprovalRequest.approvalCount.label':
    'Número de aprobaciones',
  'approvals.fields.ApprovalRequest.approvalCount.description':
    'Cuántas personas han dado su conformidad hasta ahora.',
  'approvals.fields.ApprovalRequest.requiredPermissions.label':
    'Permisos requeridos',
  'approvals.fields.ApprovalRequest.version.label': 'Versión',
  'approvals.fields.ApprovalRequest.expiresAt.label': 'Fecha de caducidad',
  'approvals.fields.ApprovalRequest.expiresAt.description':
    'La fecha límite. Después ya no se puede decidir sobre la solicitud.',
  'approvals.fields.ApprovalRequest.decidedAt.label': 'Fecha de decisión',
  'approvals.fields.ApprovalRequest.decidedAt.description':
    'Cuándo se decidió sobre la solicitud.',
  'approvals.fields.ApprovalRequest.consumedAt.label': 'Fecha de uso',
  'approvals.fields.ApprovalRequest.consumedAt.description':
    'Cuándo se utilizó la aprobación para permitir la acción.',
  'approvals.fields.ApprovalRequest.consumedBy.label': 'Utilizado por',
  'approvals.fields.ApprovalRequest.consumedBy.description':
    'Quién utilizó la aprobación.',
} as const;
