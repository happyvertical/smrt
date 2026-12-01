export type { BrowserErrorReportingOptions } from './browser.js';
export {
  browserDsnVariable,
  createHandleClientError,
  initBrowserErrorReporting,
} from './browser.js';
export {
  dropBreadcrumb,
  dropTransaction,
  sanitizeErrorEvent,
} from './redaction.js';
export type {
  ErrorReportingOptions,
  ErrorReportingSdk,
} from './sdk.js';
export type { ErrorReporter } from './server.js';
