export type {
  DesktopErrorFrame,
  DesktopErrorReport,
  DesktopErrorReporter,
  DesktopErrorReporterOptions,
  ErrorOptInStore,
  MutableErrorOptInStore,
} from './reporter.js';
export {
  createDesktopErrorReporter,
  createMemoryOptInStore,
} from './reporter.js';
export type {
  DesktopReportInput,
  DesktopSupport,
  DesktopSupportOptions,
} from './support.js';
export { createDesktopSupport, normalizeRelayUrl } from './support.js';
export type {
  UpdateAwareness,
  UpdateAwarenessOptions,
  UpdateSnapshot,
  UpdateStatus,
} from './update.js';
export { compareVersions, createUpdateAwareness } from './update.js';
