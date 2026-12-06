/** English captions for stock fields selectable by generated Planner screens. */
export const plannerFieldEnglishMessages = {
  'reports.fields.SmrtPrincipalReportRefreshTask.reportClass.label':
    'Report class',
  'reports.fields.SmrtPrincipalReportRefreshTask.mode.label': 'Mode',
  'reports.fields.SmrtPrincipalReportRefreshTask.trigger.label': 'Trigger',
  'reports.fields.SmrtPrincipalReportRefreshTask.args.label': 'Args',
  'reports.fields.SmrtReportLock.scopeKey.label': 'Scope key',
  'reports.fields.SmrtReportLock.reportClass.label': 'Report class',
  'reports.fields.SmrtReportLock.ownerId.label': 'Owner id',
  'reports.fields.SmrtReportLock.acquiredAt.label': 'Acquired at',
  'reports.fields.SmrtReportLock.heartbeatAt.label': 'Heartbeat at',
  'reports.fields.SmrtReportLock.expiresAt.label': 'Expires at',
  'reports.fields.SmrtReportRefreshTask.reportClass.label': 'Report class',
  'reports.fields.SmrtReportRefreshTask.mode.label': 'Mode',
  'reports.fields.SmrtReportRefreshTask.trigger.label': 'Trigger',
  'reports.fields.SmrtReportRefreshTask.args.label': 'Args',
  'reports.fields.SmrtReportRun.scopeKey.label': 'Scope key',
  'reports.fields.SmrtReportRun.reportClass.label': 'Report class',
  'reports.fields.SmrtReportRun.sourceClass.label': 'Source class',
  'reports.fields.SmrtReportRun.mode.label': 'Mode',
  'reports.fields.SmrtReportRun.trigger.label': 'Trigger',
  'reports.fields.SmrtReportRun.status.label': 'Status',
  'reports.fields.SmrtReportRun.status.description':
    'Whether the refresh is running, finished, failed or was skipped.',
  'reports.fields.SmrtReportRun.startedAt.label': 'Started at',
  'reports.fields.SmrtReportRun.startedAt.description':
    'When the refresh began.',
  'reports.fields.SmrtReportRun.completedAt.label': 'Completed at',
  'reports.fields.SmrtReportRun.completedAt.description':
    'When the refresh finished. Empty while it is still running.',
  'reports.fields.SmrtReportRun.rowCount.label': 'Row count',
  'reports.fields.SmrtReportRun.rowCount.description':
    'How many rows the report held after the refresh.',
  'reports.fields.SmrtReportRun.changedGroupCount.label': 'Changed group count',
  'reports.fields.SmrtReportRun.watermarkBefore.label': 'Watermark before',
  'reports.fields.SmrtReportRun.watermarkAfter.label': 'Watermark after',
  'reports.fields.SmrtReportRun.error.label': 'Error',
  'reports.fields.SmrtReportRun.error.description':
    'Why the refresh failed. Empty when it worked.',
  'reports.fields.SmrtReportRun.metadata.label': 'Metadata',
  'reports.fields.SmrtReportSchedule.scopeKey.label': 'Scope key',
  'reports.fields.SmrtReportSchedule.reportClass.label': 'Report class',
  'reports.fields.SmrtReportSchedule.cron.label': 'Cron',
  'reports.fields.SmrtReportSchedule.cron.description':
    'When the report refreshes, as a cron schedule such as 0 6 * * * for 6 am daily.',
  'reports.fields.SmrtReportSchedule.trigger.label': 'Trigger',
  'reports.fields.SmrtReportSchedule.mode.label': 'Mode',
  'reports.fields.SmrtReportSchedule.mode.description':
    'Rebuild recomputes the whole report. Incremental updates only what changed.',
  'reports.fields.SmrtReportSchedule.enabled.label': 'Enabled',
  'reports.fields.SmrtReportSchedule.enabled.description':
    'Turn off to stop refreshing without deleting the schedule.',
  'reports.fields.SmrtReportSchedule.status.label': 'Status',
  'reports.fields.SmrtReportSchedule.status.description':
    'Whether the schedule is active, paused, disabled or in error.',
  'reports.fields.SmrtReportSchedule.nextRun.label': 'Next run',
  'reports.fields.SmrtReportSchedule.nextRun.description':
    'When the report is next due to refresh.',
  'reports.fields.SmrtReportSchedule.lastRun.label': 'Last run',
  'reports.fields.SmrtReportSchedule.lastRun.description':
    'When the report last started a scheduled refresh.',
  'reports.fields.SmrtReportSchedule.lastStatus.label': 'Last status',
  'reports.fields.SmrtReportSchedule.lastStatus.description':
    'Whether the last scheduled refresh worked or failed.',
  'reports.fields.SmrtReportSchedule.lastError.label': 'Last error',
  'reports.fields.SmrtReportSchedule.lastError.description':
    'Why the last scheduled refresh failed. Empty when it worked.',
  'reports.fields.SmrtReportSchedule.runCount.label': 'Run count',
  'reports.fields.SmrtReportSchedule.successCount.label': 'Success count',
  'reports.fields.SmrtReportSchedule.failureCount.label': 'Failure count',
  'reports.fields.SmrtReportSchedule.runningCount.label': 'Running count',
  'reports.fields.SmrtReportSchedule.maxConcurrent.label': 'Max concurrent',
  'reports.fields.SmrtReportSchedule.queue.label': 'Queue',
  'reports.fields.SmrtReportSchedule.priority.label': 'Priority',
  'reports.fields.SmrtReportSchedule.timeout.label': 'Timeout',
  'reports.fields.SmrtReportWatermark.scopeKey.label': 'Scope key',
  'reports.fields.SmrtReportWatermark.reportClass.label': 'Report class',
  'reports.fields.SmrtReportWatermark.sourceClass.label': 'Source class',
  'reports.fields.SmrtReportWatermark.watermarkColumn.label':
    'Watermark column',
  'reports.fields.SmrtReportWatermark.watermarkValue.label': 'Watermark value',
  'reports.fields.SmrtReportWatermark.lastRunId.label': 'Last run id',
} as const;
