/** Exact Spanish field labels; stored values and protocol IDs are never translated. */
export const fieldSpanishMessages: Readonly<Record<string, string>> = {
  'timesheets.fields.AttendanceCorrection.subjectProfileId.label':
    'Perfil del sujeto',
  'timesheets.fields.AttendanceCorrection.actorProfileId.label':
    'Perfil del actor',
  'timesheets.fields.AttendanceCorrection.kind.label': 'Tipo',
  'timesheets.fields.AttendanceCorrection.punchId.label': 'Fichaje',
  'timesheets.fields.AttendanceCorrection.targetId.label': 'ID de destino',
  'timesheets.fields.AttendanceCorrection.beforeState.label': 'Estado anterior',
  'timesheets.fields.AttendanceCorrection.afterState.label': 'Estado posterior',
  'timesheets.fields.AttendanceCorrection.reason.label': 'Motivo',
  'timesheets.fields.AttendanceCorrection.acknowledgementRequired.label':
    'Acuse requerido',
  'timesheets.fields.AttendanceCorrection.acknowledgedAt.label':
    'Fecha de acuse',
  'timesheets.fields.AttendanceCorrection.acknowledgedByProfileId.label':
    'Perfil que acusó recibo',
  'timesheets.fields.AttendancePunch.profileId.label': 'Perfil',
  'timesheets.fields.AttendancePunch.startedAt.label': 'Iniciado el',
  'timesheets.fields.AttendancePunch.endedAt.label': 'Fecha de finalización',
  'timesheets.fields.AttendancePunch.durationSeconds.label':
    'Duración en segundos',
  'timesheets.fields.AttendancePunch.unpaidBreakSeconds.label':
    'Segundos de pausa no remunerada',
  'timesheets.fields.AttendancePunch.reviewRequired.label':
    'Revisión requerida',
  'timesheets.fields.AttendancePunch.autoCloseReason.label':
    'Motivo de cierre automático',
  'timesheets.fields.AttendancePunch.recordedOffline.label':
    'Registrado sin conexión',
  'timesheets.fields.AttendancePunch.source.label': 'Origen',
  'timesheets.fields.AttendancePunch.deviceRefType.label':
    'Tipo de referencia de dispositivo',
  'timesheets.fields.AttendancePunch.deviceRefId.label':
    'ID de referencia de dispositivo',
  'timesheets.fields.AttendancePunch.serviceTimeEntryId.label':
    'Registro de tiempo de servicio',
  'timesheets.fields.AttendancePunch.openSlot.label': 'Plaza abierta',
  'timesheets.fields.AttendanceBreak.punchId.label': 'Fichaje',
  'timesheets.fields.AttendanceBreak.startedAt.label': 'Iniciado el',
  'timesheets.fields.AttendanceBreak.endedAt.label': 'Fecha de finalización',
  'timesheets.fields.AttendanceBreak.paid.label': 'Pagado',
  'timesheets.fields.AttendanceBreak.kind.label': 'Tipo',
  'timesheets.fields.AttendanceBreak.openSlot.label': 'Plaza abierta',
  'timesheets.fields.AttendanceSegment.punchId.label': 'Fichaje',
  'timesheets.fields.AttendanceSegment.profileId.label': 'Perfil',
  'timesheets.fields.AttendanceSegment.workRefType.label':
    'Tipo de referencia de trabajo',
  'timesheets.fields.AttendanceSegment.workRefId.label':
    'ID de referencia de trabajo',
  'timesheets.fields.AttendanceSegment.taskRefType.label':
    'Tipo de referencia de tarea',
  'timesheets.fields.AttendanceSegment.taskRefId.label':
    'ID de referencia de tarea',
  'timesheets.fields.AttendanceSegment.kind.label': 'Tipo',
  'timesheets.fields.AttendanceSegment.description.label': 'Descripción',
  'timesheets.fields.AttendanceSegment.startedAt.label': 'Iniciado el',
  'timesheets.fields.AttendanceSegment.endedAt.label': 'Fecha de finalización',
  'timesheets.fields.AttendanceSegment.durationSeconds.label':
    'Duración en segundos',
  'timesheets.fields.AttendanceSegment.closedReason.label': 'Motivo de cierre',
  'timesheets.fields.AttendanceSegment.reviewRequired.label':
    'Revisión requerida',
  'timesheets.fields.AttendanceSegment.openSlot.label': 'Plaza abierta',
  'timesheets.fields.AttendanceReplay.replayKey.label': 'Clave de repetición',
  'timesheets.fields.AttendanceReplay.content.label': 'Contenido',
  'timesheets.fields.AttendanceReplay.outcome.label': 'Resultado',
  'timesheets.fields.ServiceChargeSnapshot.timeEntryId.label':
    'Registro de tiempo',
  'timesheets.fields.ServiceChargeSnapshot.amount.label': 'Importe',
  'timesheets.fields.ServiceChargeSnapshot.currency.label': 'Moneda',
  'timesheets.fields.ServiceChargeSnapshot.pricingVersion.label':
    'Versión de precios',
  'timesheets.fields.ServiceChargeSnapshot.strategy.label': 'Estrategia',
  'timesheets.fields.ServiceChargeSnapshot.rateSnapshot.label':
    'Instantánea de tasa',
  'timesheets.fields.ServiceChargeSnapshot.sourceChargeRef.label':
    'Referencia de cargo de origen',
  'timesheets.fields.ServiceCompensationSnapshot.timeEntryId.label':
    'Registro de tiempo',
  'timesheets.fields.ServiceCompensationSnapshot.amount.label': 'Importe',
  'timesheets.fields.ServiceCompensationSnapshot.currency.label': 'Moneda',
  'timesheets.fields.ServiceCompensationSnapshot.termsVersion.label':
    'Versión de condiciones',
  'timesheets.fields.ServiceCompensationSnapshot.rateSnapshot.label':
    'Instantánea de tasa',
  'timesheets.fields.ServiceTimeEntry.workRefType.label':
    'Tipo de referencia de trabajo',
  'timesheets.fields.ServiceTimeEntry.workRefId.label':
    'ID de referencia de trabajo',
  'timesheets.fields.ServiceTimeEntry.participantKind.label':
    'Tipo de participante',
  'timesheets.fields.ServiceTimeEntry.participantProfileId.label':
    'Perfil del participante',
  'timesheets.fields.ServiceTimeEntry.agentRef.label': 'Referencia del agente',
  'timesheets.fields.ServiceTimeEntry.source.label': 'Origen',
  'timesheets.fields.ServiceTimeEntry.description.label': 'Descripción',
  'timesheets.fields.ServiceTimeEntry.startedAt.label': 'Iniciado el',
  'timesheets.fields.ServiceTimeEntry.endedAt.label': 'Fecha de finalización',
  'timesheets.fields.ServiceTimeEntry.durationSeconds.label':
    'Duración en segundos',
  'timesheets.fields.ServiceTimeEntry.evidence.label': 'Pruebas',
  'timesheets.fields.ServiceTimeEntry.status.label': 'Estado',
  'timesheets.fields.ServiceTimeEntry.submittedAt.label':
    'Fecha de envío para revisión',
  'timesheets.fields.ServiceTimeEntry.submittedByProfileId.label':
    'Perfil que envió',
  'timesheets.fields.ServiceTimeEntry.approvedAt.label': 'Fecha de aprobación',
  'timesheets.fields.ServiceTimeEntry.approvedByProfileId.label':
    'Perfil que aprobó',
  'timesheets.fields.ServiceTimeEntry.approvalPath.label': 'Ruta de aprobación',
  'timesheets.fields.ServiceTimeEntry.rejectedAt.label': 'Fecha de rechazo',
  'timesheets.fields.ServiceTimeEntry.rejectedByProfileId.label':
    'Perfil que rechazó',
  'timesheets.fields.ServiceTimeEntry.rejectionReason.label':
    'Motivo de rechazo',
  'timesheets.fields.ServiceTimeEntry.correctionOfId.label':
    'Registro corregido',
  'timesheets.fields.ServiceTimeEntry.metadata.label': 'Metadatos',
  'timesheets.fields.PeriodTimecard.profileId.label': 'Perfil',
  'timesheets.fields.PeriodTimecard.startsAt.label': 'Comienza el',
  'timesheets.fields.PeriodTimecard.endsAt.label': 'Finaliza el',
  'timesheets.fields.PeriodTimecard.timezone.label': 'Zona horaria',
  'timesheets.fields.PeriodTimecard.rulesVersion.label': 'Versión de reglas',
  'timesheets.fields.PeriodTimecard.rulesSnapshot.label':
    'Instantánea de reglas',
  'timesheets.fields.PeriodTimecard.sourceSnapshot.label':
    'Instantánea de origen',
  'timesheets.fields.PeriodTimecard.regularSeconds.label':
    'Segundos ordinarios',
  'timesheets.fields.PeriodTimecard.overtimeSeconds.label':
    'Segundos de horas extra',
  'timesheets.fields.PeriodTimecard.totalSeconds.label': 'Segundos totales',
  'timesheets.fields.PeriodTimecard.status.label': 'Estado',
  'timesheets.fields.PeriodTimecard.submittedAt.label':
    'Fecha de envío para revisión',
  'timesheets.fields.PeriodTimecard.submittedByProfileId.label':
    'Perfil que envió',
  'timesheets.fields.PeriodTimecard.confirmedAt.label': 'Fecha de confirmación',
  'timesheets.fields.PeriodTimecard.confirmedByProfileId.label':
    'Perfil que confirmó',
  'timesheets.fields.TimecardAdjustment.timecardId.label': 'Parte de horas',
  'timesheets.fields.TimecardAdjustment.profileId.label': 'Perfil',
  'timesheets.fields.TimecardAdjustment.actorProfileId.label':
    'Perfil del actor',
  'timesheets.fields.TimecardAdjustment.operationId.label': 'ID de operación',
  'timesheets.fields.TimecardAdjustment.regularSeconds.label':
    'Segundos ordinarios',
  'timesheets.fields.TimecardAdjustment.overtimeSeconds.label':
    'Segundos de horas extra',
  'timesheets.fields.TimecardAdjustment.reason.label': 'Motivo',
  'timesheets.fields.TimecardReopening.timecardId.label': 'Parte de horas',
  'timesheets.fields.TimecardReopening.profileId.label': 'Perfil',
  'timesheets.fields.TimecardReopening.actorProfileId.label':
    'Perfil del actor',
  'timesheets.fields.TimecardReopening.operationId.label': 'ID de operación',
  'timesheets.fields.TimecardReopening.fromStatus.label': 'Estado anterior',
  'timesheets.fields.TimecardReopening.reason.label': 'Motivo',
  'timesheets.fields.TimecardReopening.previousState.label': 'Estado anterior',
};
