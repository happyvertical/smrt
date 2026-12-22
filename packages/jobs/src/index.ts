/**
 * @happyvertical/smrt-jobs
 *
 * Background job execution for SMRT objects.
 * Provides persistence, retries, and scheduling for any SmrtObject method.
 *
 * @example
 * ```typescript
 * import { withBackgroundJobs, TaskRunner } from '@happyvertical/smrt-jobs';
 *
 * // Add background capabilities to your class
 * const BackgroundDocument = withBackgroundJobs(Document);
 * const doc = new BackgroundDocument({ ... });
 *
 * // Simple background execution
 * const handle = await doc.bg('generateSummary', { format: 'md' });
 *
 * // Fluent builder for advanced options
 * const handle = await doc.background('generateSummary', { format: 'md' })
 *   .delay('5m')
 *   .retries(5)
 *   .priority('high')
 *   .enqueue();
 *
 * // Wait for result
 * const result = await handle.wait();
 *
 * // Start a task runner to process jobs
 * const runner = new TaskRunner({ concurrency: 5 });
 * await runner.initialize(db);
 * await runner.start();
 * ```
 */

// Self-register this package's manifest before any @smrt() decorator fires
// downstream. Must come first so the side effect runs ahead of the class
// module loads below. See __smrt-register__.ts for issue #1132 context.
import './__smrt-register__.js';
// Contribute `_smrt_jobs`/`_smrt_job_events` retention to the framework sweep
// as soon as this package is loaded (#2375), so `smrt db:prune` and any host
// process see the tasks without an app-level wiring step. Registering is not
// scheduling: nothing deletes until something runs a sweep, and the policy can
// still disable either task by name.
import { registerJobRetentionTasks } from './retention.js';

registerJobRetentionTasks();

// Background-job policy controls (retry ceiling, per-tenant cap, opt-in
// method allowlist). Shared with the agents package (S5 audit #1402).
export {
  assertWithinTenantCreationCap,
  type BackgroundEligibleClass,
  BackgroundMethodNotEligibleError,
  backgroundEligible,
  clampRetries,
  DEFAULT_TENANT_JOB_CAP,
  getBackgroundEligibleMethods,
  isBackgroundEligibleMethod,
  MAX_JOB_RETRIES,
  markBackgroundEligible,
  TenantJobCapExceededError,
} from './background-policy.js';
export {
  type DeviceExecutionAcknowledgement,
  type DeviceExecutionLease,
  type DeviceExecutionLeaseRef,
  type DeviceExecutionOptions,
  type DeviceExecutionState,
  type DeviceExecutionStatus,
  DeviceExecutionStore,
  type DeviceExecutionTarget,
  type DeviceScheduleOccurrenceAdmission,
  type DeviceScheduleOccurrenceInput,
  type EnqueueDeviceExecutionInput,
  SmrtDeviceExecution,
  SmrtDeviceScheduleSlot,
} from './device-execution-lease.js';
export {
  createHmacDurableJobPayloadSigner,
  type DurableJobPayloadIntegrity,
  type DurableJobPayloadSigner,
} from './durable-payload-integrity.js';
// Error-message redaction for durable job error persistence.
export {
  redactErrorForPersistence,
  redactErrorMessage,
} from './error-redaction.js';
// Durable provider-neutral forge delivery inbox and projection runtime.
export {
  type AcceptedForgeDelivery,
  type AcceptForgeDeliveryInput,
  type ClaimForgeDeliveryOptions,
  ForgeDelivery,
  ForgeDeliveryCollection,
  type ForgeDeliveryStatus,
  type ForgeObservation,
  type ForgeProjectionAuditEvent,
  type ForgeProjectionAuditHook,
  ForgeProjectionCheckpoint,
  type ForgeProjectionContext,
  ForgeProjectionRuntime,
  type ForgeProjectionRuntimeOptions,
  type ForgeProjector,
} from './forge-projection.js';
// Fluent job builder and utilities
export {
  JobBuilder,
  type Priority,
  parseDelay,
  priorityToNumber,
} from './job-builder.js';
// Job handle for tracking
export {
  assertAbandonedJobClaim,
  assertFailedJobDispatch,
  assertJobClaim,
  assertJobClaimForRelease,
  type JobClaim,
  JobClaimLostError,
  type JobDispatch,
} from './job-claim.js';
export {
  JobHandle,
  type JobResult,
  type WaitOptions,
} from './job-handle.js';
// Named job handlers: a job targets a model method or a registered handler.
export {
  assertJobHandlerName,
  isJobHandlerName,
  isJobHandlerTarget,
  JOB_HANDLER_METHOD,
  JOB_HANDLER_TARGET_PREFIX,
  type JobHandler,
  JobHandlerAlreadyRegisteredError,
  JobHandlerLimitError,
  JobHandlerNameError,
  type JobHandlerPayload,
  JobHandlerRegistrationClosedError,
  type JobHandlerTarget,
  JobHandlerTargetError,
  JobHandlerUnregisteredError,
  jobHandlerName,
  jobHandlerTarget,
  listJobHandlers,
  MAX_JOB_HANDLERS,
  registerJobHandler,
  unregisterJobHandler,
} from './job-handlers.js';
// Logger extension
export {
  type JobContext,
  JobContextLogger,
  type JobEventInput,
  type JobExecutionContext,
  type JobProgressInput,
} from './logger-extension.js';
// Durable MCP Tasks extension adapter.
export {
  type CreateMcpTaskInput,
  createMcpTaskResult,
  getMcpTaskMarker,
  MCP_TASKS_EXTENSION,
  type McpTask,
  type McpTaskAuthority,
  McpTaskCancelledError,
  type McpTaskContinuation,
  type McpTaskJobMarker,
  McpTaskNotFoundError,
  type McpTaskStatus,
  McpTaskStore,
  McpTaskSuspendedError,
  requestMcpTaskContinuation,
  requestMcpTaskInput,
  taskFromJob,
} from './mcp-task.js';
// Object extension (mixin)
export {
  type BackgroundCapable,
  type BgOptions,
  withBackgroundJobs,
} from './object-extension.js';
// Job retention — bounded growth for _smrt_jobs / _smrt_job_events (#2375)
export {
  DEFAULT_JOB_RETENTION,
  DEFAULT_RETENTION_SWEEP_INTERVAL_MS,
  JOB_EVENTS_RETENTION_TASK,
  JOBS_RETENTION_TASK,
  type JobRetentionOptions,
  type RetentionSweeper,
  type RetentionSweeperOptions,
  registerJobRetentionTasks,
  startRetentionSweeper,
  unregisterJobRetentionTasks,
} from './retention.js';
// Task runner
export {
  createTaskRunner,
  DEFAULT_HANDLER_UNCLAIMED_DEADLINE_MS,
  getActiveJobExecutionContext,
  getJobClaim,
  HANDLER_UNCLAIMED_SWEEP_LIMIT,
  isRunnerExecutionContext,
  JobCancelledError,
  JobTimeoutError,
  TaskRunner,
  type TaskRunnerConfig,
  type TaskRunnerEvents,
} from './runner.js';
export {
  getScheduleAdmissionPayload,
  getScheduleAdmissionPolicy,
  type ScheduleAdmissionPayload,
  type ScheduleAdmissionPolicy,
  verifyScheduleAdmission,
} from './schedule-admission.js';

// Schedule runner (for cron-based agent scheduling)
export {
  createScheduleRunner,
  getNextCronDate,
  SCHEDULED_JOB_QUEUE,
  type ScheduleInfo,
  ScheduleRunner,
  type ScheduleRunnerConfig,
  type ScheduleRunnerEvents,
  validateCronExpression,
} from './schedule-runner.js';
// Core job model
export {
  type ClaimReadyOptions,
  type HandlerJobData,
  type JobStatus,
  type ListReadyOptions,
  SmrtJob,
  SmrtJobCollection,
  type SmrtJobData,
  type TimeoutBehavior,
} from './smrt-job.js';
export { SmrtJobDedupeSlot } from './smrt-job-dedupe-slot.js';
// Durable job telemetry
export {
  type GetTerminalOutcomeOptions,
  type JobEventCursor,
  type ListJobEventsOptions,
  type ListTerminalOutcomesOptions,
  SmrtJobEvent,
  SmrtJobEventCollection,
  type SmrtJobEventData,
  type SmrtJobEventLevel,
  type SmrtJobEventType,
  type SmrtJobTerminalOutcome,
  type SmrtJobTerminalOutcomePage,
  type SmrtJobTerminalStatus,
} from './smrt-job-event.js';
// Worker liveness lease model
export {
  type RegisterWorkerInput,
  SmrtWorker,
  SmrtWorkerCollection,
} from './smrt-worker.js';
export {
  createWorkerKey,
  enablePgliteJobs,
  isWorkerAlive,
  registerLiveWorker,
  unregisterLiveWorker,
} from './worker-liveness.js';
