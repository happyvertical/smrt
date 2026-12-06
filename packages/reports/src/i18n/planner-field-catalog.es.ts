/** Spanish captions for stock fields selectable by generated Planner screens. */
export const plannerFieldSpanishMessages = {
  'reports.fields.SmrtPrincipalReportRefreshTask.reportClass.label':
    'Clase de informe',
  'reports.fields.SmrtPrincipalReportRefreshTask.mode.label': 'Modo',
  'reports.fields.SmrtPrincipalReportRefreshTask.trigger.label':
    'Desencadenante',
  'reports.fields.SmrtPrincipalReportRefreshTask.args.label': 'Argumentos',
  'reports.fields.SmrtReportLock.scopeKey.label': 'Clave del ámbito',
  'reports.fields.SmrtReportLock.reportClass.label': 'Clase de informe',
  'reports.fields.SmrtReportLock.ownerId.label': 'Propietario',
  'reports.fields.SmrtReportLock.acquiredAt.label': 'Fecha de adquisición',
  'reports.fields.SmrtReportLock.heartbeatAt.label':
    'Última señal de actividad',
  'reports.fields.SmrtReportLock.expiresAt.label': 'Fecha de caducidad',
  'reports.fields.SmrtReportRefreshTask.reportClass.label': 'Clase de informe',
  'reports.fields.SmrtReportRefreshTask.mode.label': 'Modo',
  'reports.fields.SmrtReportRefreshTask.trigger.label': 'Desencadenante',
  'reports.fields.SmrtReportRefreshTask.args.label': 'Argumentos',
  'reports.fields.SmrtReportRun.scopeKey.label': 'Clave del ámbito',
  'reports.fields.SmrtReportRun.reportClass.label': 'Clase de informe',
  'reports.fields.SmrtReportRun.sourceClass.label': 'Clase de origen',
  'reports.fields.SmrtReportRun.mode.label': 'Modo',
  'reports.fields.SmrtReportRun.trigger.label': 'Desencadenante',
  'reports.fields.SmrtReportRun.status.label': 'Estado',
  'reports.fields.SmrtReportRun.status.description':
    'El estado de la actualización: running (en curso), terminada, failed (fallida) o skipped (omitida).',
  'reports.fields.SmrtReportRun.startedAt.label': 'Fecha de inicio',
  'reports.fields.SmrtReportRun.startedAt.description':
    'Cuándo comenzó la actualización.',
  'reports.fields.SmrtReportRun.completedAt.label': 'Fecha de finalización',
  'reports.fields.SmrtReportRun.completedAt.description':
    'Cuándo terminó la actualización. Vacío mientras sigue en curso.',
  'reports.fields.SmrtReportRun.rowCount.label': 'Número de filas',
  'reports.fields.SmrtReportRun.rowCount.description':
    'Cuántas filas contenía el informe después de la actualización.',
  'reports.fields.SmrtReportRun.changedGroupCount.label':
    'Número de grupos modificados',
  'reports.fields.SmrtReportRun.watermarkBefore.label':
    'Marca de progreso anterior',
  'reports.fields.SmrtReportRun.watermarkAfter.label':
    'Marca de progreso posterior',
  'reports.fields.SmrtReportRun.error.label': 'Error',
  'reports.fields.SmrtReportRun.error.description':
    'Por qué falló la actualización. Vacío si funcionó.',
  'reports.fields.SmrtReportRun.metadata.label': 'Metadatos',
  'reports.fields.SmrtReportSchedule.scopeKey.label': 'Clave del ámbito',
  'reports.fields.SmrtReportSchedule.reportClass.label': 'Clase de informe',
  'reports.fields.SmrtReportSchedule.cron.label': 'Programación cron',
  'reports.fields.SmrtReportSchedule.cron.description':
    'Cuándo se actualiza el informe, mediante una programación cron como 0 6 * * * para las 6 de la mañana todos los días.',
  'reports.fields.SmrtReportSchedule.trigger.label': 'Desencadenante',
  'reports.fields.SmrtReportSchedule.mode.label': 'Modo',
  'reports.fields.SmrtReportSchedule.mode.description':
    'El modo rebuild (reconstrucción) recalcula todo el informe. El modo incremental solo actualiza lo que ha cambiado.',
  'reports.fields.SmrtReportSchedule.enabled.label': 'Habilitado',
  'reports.fields.SmrtReportSchedule.enabled.description':
    'Desactívelo para detener las actualizaciones sin eliminar la programación.',
  'reports.fields.SmrtReportSchedule.status.label': 'Estado',
  'reports.fields.SmrtReportSchedule.status.description':
    'Si la programación está active (activa), paused (pausada), disabled (deshabilitada) o en error.',
  'reports.fields.SmrtReportSchedule.nextRun.label': 'Próxima ejecución',
  'reports.fields.SmrtReportSchedule.nextRun.description':
    'Cuándo está prevista la próxima actualización del informe.',
  'reports.fields.SmrtReportSchedule.lastRun.label': 'Última ejecución',
  'reports.fields.SmrtReportSchedule.lastRun.description':
    'Cuándo comenzó la última actualización programada del informe.',
  'reports.fields.SmrtReportSchedule.lastStatus.label': 'Último estado',
  'reports.fields.SmrtReportSchedule.lastStatus.description':
    'Si la última actualización programada funcionó o falló.',
  'reports.fields.SmrtReportSchedule.lastError.label': 'Último error',
  'reports.fields.SmrtReportSchedule.lastError.description':
    'Por qué falló la última actualización programada. Vacío si funcionó.',
  'reports.fields.SmrtReportSchedule.runCount.label': 'Número de ejecuciones',
  'reports.fields.SmrtReportSchedule.successCount.label': 'Número de éxitos',
  'reports.fields.SmrtReportSchedule.failureCount.label': 'Número de fallos',
  'reports.fields.SmrtReportSchedule.runningCount.label':
    'Número de ejecuciones en curso',
  'reports.fields.SmrtReportSchedule.maxConcurrent.label':
    'Máximo de ejecuciones simultáneas',
  'reports.fields.SmrtReportSchedule.queue.label': 'Cola',
  'reports.fields.SmrtReportSchedule.priority.label': 'Prioridad',
  'reports.fields.SmrtReportSchedule.timeout.label': 'Tiempo límite',
  'reports.fields.SmrtReportWatermark.scopeKey.label': 'Clave del ámbito',
  'reports.fields.SmrtReportWatermark.reportClass.label': 'Clase de informe',
  'reports.fields.SmrtReportWatermark.sourceClass.label': 'Clase de origen',
  'reports.fields.SmrtReportWatermark.watermarkColumn.label':
    'Columna de la marca de progreso',
  'reports.fields.SmrtReportWatermark.watermarkValue.label':
    'Valor de la marca de progreso',
  'reports.fields.SmrtReportWatermark.lastRunId.label': 'Última ejecución',
} as const;
