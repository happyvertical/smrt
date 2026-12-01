import { type ProductEnv, processEnv, readEnvValue } from '../env.js';
import {
  dropBreadcrumb,
  dropTransaction,
  sanitizeErrorEvent,
} from './redaction.js';
import type { ErrorReportingOptions } from './sdk.js';

/** The variable the `errors` binding provides for the server. */
export const SERVER_DSN_VARIABLE = 'GLITCHTIP_DSN';

export interface ServerErrorReportingOptions extends ErrorReportingOptions {
  /** Defaults to the process environment. */
  env?: ProductEnv;
}

export interface ErrorReporter {
  /** True when a DSN was configured and the SDK was initialised. */
  readonly enabled: boolean;
  /** Report an exception. A complete no-op when not enabled. */
  captureException(error: unknown, tags?: Record<string, string>): void;
}

const NOOP_REPORTER: ErrorReporter = {
  enabled: false,
  captureException() {},
};

/**
 * Initialise server error reporting. Reads `GLITCHTIP_DSN`; when it is unset
 * this does nothing at all (the SDK is never initialised). When set, reports
 * carry only the redacted exception: no request data, user identity,
 * breadcrumbs or traces. Product privacy terms must match this.
 */
export function initServerErrorReporting(
  options: ServerErrorReportingOptions,
): ErrorReporter {
  const env = options.env ?? processEnv();
  const dsn = readEnvValue(env, SERVER_DSN_VARIABLE);
  if (!dsn) return NOOP_REPORTER;

  const { sdk } = options;
  sdk.init({
    dsn,
    environment:
      options.environment ??
      readEnvValue(env, 'SENTRY_ENVIRONMENT') ??
      readEnvValue(env, 'NODE_ENV') ??
      'development',
    release: options.release ?? readEnvValue(env, 'SENTRY_RELEASE'),
    sendDefaultPii: false,
    beforeSend: sanitizeErrorEvent,
    beforeSendTransaction: dropTransaction,
    beforeBreadcrumb: dropBreadcrumb,
    // Request bodies can contain credentials and visitor-authored content.
    integrations: (defaults: Array<{ name: string }>) =>
      defaults.map((integration) =>
        integration.name === 'Http' && sdk.httpIntegration
          ? sdk.httpIntegration({ maxIncomingRequestBodySize: 'none' })
          : integration,
      ),
    ...(options.transport ? { transport: options.transport } : {}),
  });

  return {
    enabled: true,
    captureException(error, tags) {
      sdk.captureException(error, tags ? { tags } : undefined);
    },
  };
}

/** The shape of SvelteKit's `HandleServerError` input, kept structural. */
export interface HandleErrorInput {
  error: unknown;
  event: { request: { method: string }; route: { id: string | null } };
  message: string;
  status: number;
}

/**
 * A `handleError` for the server hooks: reports 5xx errors only, tagged with
 * the route template, method and status (never the URL), and answers with the
 * framework's own message.
 */
export function createHandleServerError(reporter: ErrorReporter) {
  return ({ error, event, message, status }: HandleErrorInput) => {
    if (status >= 500) {
      reporter.captureException(error, {
        method: event.request.method,
        route: event.route.id || 'unknown',
        status: String(status),
      });
    }
    return { message };
  };
}
