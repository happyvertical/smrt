import type { DatabaseInterface } from '@happyvertical/sql';
import type { ChangeFeedEntry } from '../change-feed.js';
import type {
  CategoryUnavailable,
  DispatchHealthOptions,
  DispatchHealthResult,
  DispatchHealthRow,
  DispatchHealthSummary,
  DispatchSubscriptionHealthRow,
  JobHealthOptions,
  JobHealthResult,
  JobHealthRow,
  JobHealthSummary,
  MigrationStatusOptions,
  MigrationStatusResult,
  MigrationStatusRow,
  MigrationStatusSummary,
  RecentChangesOptions,
  RecentChangesResult,
  RegistryDriftResult,
  ScheduleHealthOptions,
  ScheduleHealthResult,
  ScheduleHealthRow,
  ScheduleHealthSummary,
  SchemaBehind,
  SystemDiagnosticsOptions,
  SystemDiagnosticsResult,
  WorkerHealthRow,
} from './diagnostics-impl.js';

export type {
  CategoryUnavailable,
  ChangeFeedEntry,
  DispatchHealthOptions,
  DispatchHealthResult,
  DispatchHealthRow,
  DispatchHealthSummary,
  DispatchSubscriptionHealthRow,
  JobHealthOptions,
  JobHealthResult,
  JobHealthRow,
  JobHealthSummary,
  MigrationStatusOptions,
  MigrationStatusResult,
  MigrationStatusRow,
  MigrationStatusSummary,
  RecentChangesOptions,
  RecentChangesResult,
  RegistryDriftResult,
  ScheduleHealthOptions,
  ScheduleHealthResult,
  ScheduleHealthRow,
  ScheduleHealthSummary,
  SchemaBehind,
  SystemDiagnosticsOptions,
  SystemDiagnosticsResult,
  WorkerHealthRow,
};

export const SYSTEM_DIAGNOSTICS_TABLES = {
  migrations: '_smrt_schema_migrations',
  dispatch: '_smrt_dispatch',
  dispatchSubscriptions: '_smrt_dispatch_subscriptions',
  changes: '_smrt_changes',
  jobs: '_smrt_jobs',
  jobEvents: '_smrt_job_events',
  workers: '_smrt_workers',
  schedules: '_smrt_agent_schedules',
  registry: '_smrt_registry',
} as const;

export const DIAGNOSTICS_DEFAULT_LIMIT = 50;

export async function readMigrationStatus(
  db: DatabaseInterface,
  options: MigrationStatusOptions = {},
): Promise<MigrationStatusResult> {
  return (await import('./diagnostics-impl.js')).readMigrationStatus(
    db,
    options,
  );
}

export async function readJobHealth(
  db: DatabaseInterface,
  options: JobHealthOptions = {},
): Promise<JobHealthResult> {
  return (await import('./diagnostics-impl.js')).readJobHealth(db, options);
}

export async function readScheduleHealth(
  db: DatabaseInterface,
  options: ScheduleHealthOptions = {},
): Promise<ScheduleHealthResult> {
  return (await import('./diagnostics-impl.js')).readScheduleHealth(
    db,
    options,
  );
}

export async function readDispatchHealth(
  db: DatabaseInterface,
  options: DispatchHealthOptions = {},
): Promise<DispatchHealthResult> {
  return (await import('./diagnostics-impl.js')).readDispatchHealth(
    db,
    options,
  );
}

export async function readRecentChanges(
  db: DatabaseInterface,
  options: RecentChangesOptions = {},
): Promise<RecentChangesResult> {
  return (await import('./diagnostics-impl.js')).readRecentChanges(db, options);
}

export async function readRegistryDrift(
  db: DatabaseInterface,
): Promise<RegistryDriftResult> {
  return (await import('./diagnostics-impl.js')).readRegistryDrift(db);
}

export async function readSystemDiagnostics(
  db: DatabaseInterface,
  options: SystemDiagnosticsOptions = {},
): Promise<SystemDiagnosticsResult> {
  return (await import('./diagnostics-impl.js')).readSystemDiagnostics(
    db,
    options,
  );
}
