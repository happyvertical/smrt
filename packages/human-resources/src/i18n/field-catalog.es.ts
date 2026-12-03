/** Spanish labels and authored help for stock field-policy controls. */
export const fieldSpanishMessages = {
  'human_resources.fields.Employment.profileId.label': 'Perfil',
  'human_resources.fields.Employment.profileId.description':
    'La persona que trabaja para usted.',
  'human_resources.fields.Employment.userId.label': 'Usuario',
  'human_resources.fields.Employment.employerProfileId.label':
    'Perfil del empleador',
  'human_resources.fields.Employment.employeeNumber.label':
    'Número de empleado',
  'human_resources.fields.Employment.employeeNumber.description':
    'Su referencia para esta persona, por ejemplo un número de empleado.',
  'human_resources.fields.Employment.workerType.label': 'Tipo de trabajador',
  'human_resources.fields.Employment.workerType.description':
    'Si es empleado, contratista u otro tipo de trabajador.',
  'human_resources.fields.Employment.position.label': 'Puesto u oficio',
  'human_resources.fields.Employment.position.description':
    'Su función u oficio.',
  'human_resources.fields.Employment.status.label': 'Estado',
  'human_resources.fields.Employment.status.description':
    'Si trabaja actualmente para usted.',
  'human_resources.fields.EmploymentTerm.employmentId.label':
    'Relación laboral',
  'human_resources.fields.EmploymentTerm.employmentId.description':
    'La persona a la que pertenece este período de trabajo.',
  'human_resources.fields.EmploymentTerm.startedOn.label': 'Fecha de inicio',
  'human_resources.fields.EmploymentTerm.startedOn.description':
    'El primer día de este período de trabajo.',
  'human_resources.fields.EmploymentTerm.endedOn.label':
    'Fecha de finalización',
  'human_resources.fields.EmploymentTerm.endedOn.description':
    'El último día de este período de trabajo. Vacío mientras continúe.',
  'human_resources.fields.EmploymentTerm.endReason.label':
    'Motivo de finalización',
  'human_resources.fields.EmploymentTerm.endReason.description':
    'Por qué terminó el período de trabajo.',
  'human_resources.fields.EmploymentChange.employmentId.label':
    'Relación laboral',
  'human_resources.fields.EmploymentChange.kind.label': 'Clase',
  'human_resources.fields.EmploymentChange.effectiveOn.label':
    'Fecha de vigencia',
  'human_resources.fields.EmploymentChange.fromValue.label': 'Valor anterior',
  'human_resources.fields.EmploymentChange.toValue.label': 'Valor nuevo',
  'human_resources.fields.EmploymentChange.note.label': 'Nota',
  'human_resources.fields.EmploymentChange.actorProfileId.label':
    'Perfil del responsable',
  'human_resources.fields.Qualification.key.label': 'Clave',
  'human_resources.fields.Qualification.name.label': 'Nombre',
  'human_resources.fields.Qualification.name.description':
    'Cómo se llama la cualificación, por ejemplo Primeros auxilios.',
  'human_resources.fields.Qualification.kind.label': 'Clase',
  'human_resources.fields.Qualification.kind.description':
    'El tipo de cualificación, por ejemplo un certificado o una licencia.',
  'human_resources.fields.Qualification.issuingBody.label': 'Entidad emisora',
  'human_resources.fields.Qualification.issuingBody.description':
    'Quién la expide.',
  'human_resources.fields.Qualification.expires.label': 'Caduca',
  'human_resources.fields.Qualification.expires.description':
    'Si debe renovarse.',
  'human_resources.fields.Qualification.validityMonths.label':
    'Vigencia (meses)',
  'human_resources.fields.Qualification.validityMonths.description':
    'Cuántos meses dura desde su expedición.',
  'human_resources.fields.Qualification.scope.label': 'Ámbito',
  'human_resources.fields.Qualification.isActive.label': 'Activo',
  'human_resources.fields.HeldQualification.qualificationId.label':
    'Cualificación',
  'human_resources.fields.HeldQualification.qualificationId.description':
    'La cualificación que posee esta persona.',
  'human_resources.fields.HeldQualification.profileId.label': 'Perfil',
  'human_resources.fields.HeldQualification.profileId.description':
    'La persona que la posee.',
  'human_resources.fields.HeldQualification.employmentId.label':
    'Relación laboral',
  'human_resources.fields.HeldQualification.issuedOn.label': 'Fecha de emisión',
  'human_resources.fields.HeldQualification.issuedOn.description':
    'El día en que se expidió.',
  'human_resources.fields.HeldQualification.expiresOn.label':
    'Fecha de caducidad',
  'human_resources.fields.HeldQualification.expiresOn.description':
    'El día en que caduca. Vacío si no caduca.',
  'human_resources.fields.HeldQualification.certificateNumber.label':
    'Número de certificado',
  'human_resources.fields.HeldQualification.certificateNumber.description':
    'El número impreso en el certificado.',
  'human_resources.fields.HeldQualification.status.label': 'Estado',
  'human_resources.fields.HeldQualification.status.description':
    'Si es valid (válida), expired (caducada), suspended (suspendida) o revoked (revocada).',
  'human_resources.fields.HeldQualification.verifiedByProfileId.label':
    'Verificado por',
  'human_resources.fields.HeldQualification.verifiedAt.label':
    'Fecha de verificación',
  'human_resources.fields.HeldQualification.documentAssetId.label': 'Documento',
  'human_resources.fields.HeldQualification.renewalOfId.label': 'Renovación de',
  'human_resources.fields.HeldQualificationChange.heldQualificationId.label':
    'Cualificación obtenida',
  'human_resources.fields.HeldQualificationChange.kind.label': 'Clase',
  'human_resources.fields.HeldQualificationChange.effectiveOn.label':
    'Fecha de vigencia',
  'human_resources.fields.HeldQualificationChange.reason.label': 'Motivo',
  'human_resources.fields.HeldQualificationChange.actorProfileId.label':
    'Perfil del responsable',
} as const;
