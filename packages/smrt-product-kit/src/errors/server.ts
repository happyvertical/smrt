import { type ProductEnv, processEnv, readEnvValue } from '../env.js';
import {
  dropBreadcrumb,
  dropTransaction,
  sanitizeErrorEvent,
} from './redaction.js';
import type { ErrorReportingOptions, ErrorReportingSdk } from './sdk.js';

/** The variable the `errors` binding provides for the server. */
export const SERVER_DSN_VARIABLE = 'GLITCHTIP_DSN';

export interface ServerErrorReportingOptions extends ErrorReportingOptions {
  /** Defaults to the process environment. */
  env?: ProductEnv;
  /**
   * Names of SDK default integrations to leave out (for example the SDK's own
   * `OnUncaughtException` and `OnUnhandledRejection`, when the host owns the
   * crash path).
   */
  excludeIntegrations?: readonly string[];
}

export interface ErrorReporter {
  /** True when a DSN was configured and the SDK was initialised. */
  readonly enabled: boolean;
  /** Report an exception. A complete no-op when not enabled. */
  captureException(error: unknown, tags?: Record<string, string>): void;
  /**
   * Send queued reports, waiting at most `timeoutMs` (default
   * `DEFAULT_FLUSH_TIMEOUT_MS`). Never rejects; resolves `false` when the
   * wait ran out or the SDK failed, `true` when not enabled.
   */
  flush?(timeoutMs?: number): Promise<boolean>;
}

/** How long a crash waits for its report to be sent before exiting. */
export const DEFAULT_FLUSH_TIMEOUT_MS = 2000;

const REPORTER_SLOT = Symbol.for(
  '@happyvertical/smrt-product-kit/server-reporter',
);
type SlotHost = { [REPORTER_SLOT]?: ErrorReporter };

/**
 * The reporter a previous `initServerErrorReporting` call created in this
 * process, if any. Lets a host (such as `smrt-app-shell`) and the product
 * share one initialisation instead of initialising the SDK twice.
 */
export function getServerErrorReporter(): ErrorReporter | undefined {
  return (globalThis as SlotHost)[REPORTER_SLOT];
}

/** Forget the process-wide reporter. For tests only. */
export function resetServerErrorReporting(): void {
  delete (globalThis as SlotHost)[REPORTER_SLOT];
}

const NOOP_REPORTER: ErrorReporter = {
  enabled: false,
  captureException() {},
  flush: async () => true,
};

/**
 * Initialise server error reporting. Reads `GLITCHTIP_DSN`; when it is unset
 * this does nothing at all (the SDK is never initialised). When set, reports
 * carry only the redacted exception: no request data, user identity,
 * breadcrumbs or traces. Product privacy terms must match this.
 *
 * Initialises at most once per process: a later call (the product's own after
 * `smrt-app-shell` already did it, or the reverse) returns the first reporter
 * and leaves the SDK alone, so its options are the first caller's.
 */
export function initServerErrorReporting(
  options: ServerErrorReportingOptions,
): ErrorReporter {
  const env = options.env ?? processEnv();
  const dsn = readEnvValue(env, SERVER_DSN_VARIABLE);
  if (!dsn) return NOOP_REPORTER;

  const existing = getServerErrorReporter();
  if (existing) return existing;

  const { sdk } = options;
  const excluded = new Set(options.excludeIntegrations ?? []);
  sdk.init({
    dsn,
    environment: options.environment ?? 'production',
    release: options.release,
    sendDefaultPii: false,
    beforeSend: sanitizeErrorEvent,
    beforeSendTransaction: dropTransaction,
    beforeBreadcrumb: dropBreadcrumb,
    // Request bodies can contain credentials and visitor-authored content.
    integrations: (defaults: Array<{ name: string }>) =>
      defaults
        .filter((integration) => !excluded.has(integration.name))
        .map((integration) =>
          integration.name === 'Http' && sdk.httpIntegration
            ? sdk.httpIntegration({ maxIncomingRequestBodySize: 'none' })
            : integration,
        ),
    ...(options.transport ? { transport: options.transport } : {}),
  });

  const reporter: ErrorReporter = {
    enabled: true,
    captureException(error, tags) {
      sdk.captureException(error, tags ? { tags } : undefined);
    },
    flush: (timeoutMs = DEFAULT_FLUSH_TIMEOUT_MS) =>
      boundedFlush(sdk, timeoutMs),
  };
  (globalThis as SlotHost)[REPORTER_SLOT] = reporter;
  return reporter;
}

/**
 * Bounded by an outer timer too, so a stuck SDK cannot hold an exit. The timer
 * stays referenced: on the crash path it keeps the loop alive until the
 * deadline, so the exit is always `exit(1)`, never Node's natural exit 0.
 */
async function boundedFlush(
  sdk: ErrorReportingSdk,
  timeoutMs: number,
): Promise<boolean> {
  if (!sdk.flush) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    const sent = Promise.resolve(sdk.flush(timeoutMs)).then(
      (result) => result !== false,
      () => false,
    );
    return await Promise.race([sent, expired]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface FatalErrorFlushOptions {
  /** Defaults to `DEFAULT_FLUSH_TIMEOUT_MS`. */
  flushTimeoutMs?: number;
  /** Defaults to `process.exit`. */
  exit?: (code: number) => void;
  /** Defaults to `process`. */
  process?: Pick<NodeJS.Process, 'on' | 'off'>;
  /** Where the error is printed, as Node would. Defaults to stderr. */
  log?: (text: string) => void;
}

/**
 * Report an uncaught exception (or an unhandled rejection Node turns into
 * one), wait up to the flush timeout, then exit 1: what Node does without a
 * handler, after the report had its chance to leave. Call it only where you own
 * the process exit (any `uncaughtException` listener stops Node's own). An
 * SDK's own crash handler may also be installed; both exit 1. Does nothing for
 * a reporter that is not enabled. Returns an uninstall function.
 */
export function installFatalErrorFlush(
  reporter: ErrorReporter,
  options: FatalErrorFlushOptions = {},
): () => void {
  if (!reporter.enabled) return () => {};
  const proc = options.process ?? process;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const log =
    options.log ?? ((text: string) => void process.stderr.write(text));
  let handling = false;
  const handler = (error: unknown) => {
    if (handling) return;
    handling = true;
    log(
      `Uncaught ${error instanceof Error ? (error.stack ?? String(error)) : String(error)}\n`,
    );
    try {
      reporter.captureException(error);
    } catch {}
    const flushed = reporter.flush?.(options.flushTimeoutMs) ?? true;
    void Promise.resolve(flushed)
      .catch(() => false)
      .then(() => exit(1));
  };
  proc.on('uncaughtException', handler);
  return () => proc.off('uncaughtException', handler);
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
