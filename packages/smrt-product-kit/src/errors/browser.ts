import { type ProductEnv, readEnvValue } from '../env.js';
import {
  dropBreadcrumb,
  dropTransaction,
  sanitizeErrorEvent,
} from './redaction.js';
import type { ErrorReportingOptions } from './sdk.js';
import type { ErrorReporter } from './server.js';

export interface BrowserErrorReportingOptions extends ErrorReportingOptions {
  /**
   * The public environment the product's bundler exposes (SvelteKit
   * `$env/dynamic/public`, or `import.meta.env`). The kit has no ambient
   * browser environment.
   */
  env: ProductEnv;
  /** The binding's `envPrefix`; the variable is `PUBLIC_<envPrefix>GLITCHTIP_DSN`. */
  envPrefix?: string;
}

/** The browser variable name the `errors` binding provides for a prefix. */
export function browserDsnVariable(envPrefix = ''): string {
  return `PUBLIC_${envPrefix}GLITCHTIP_DSN`;
}

const NOOP_REPORTER: ErrorReporter = {
  enabled: false,
  captureException() {},
};

/**
 * Initialise browser error reporting. Reads `PUBLIC_<envPrefix>GLITCHTIP_DSN`;
 * unset means the SDK is never initialised. Reports carry only the redacted
 * exception: no request data, user identity, breadcrumbs or traces. There is
 * no separate consent flag for web: a configured DSN turns reporting on, so
 * the product's privacy terms must say so.
 */
export function initBrowserErrorReporting(
  options: BrowserErrorReportingOptions,
): ErrorReporter & { captureWithId(error: unknown): string | undefined } {
  const dsn = readEnvValue(options.env, browserDsnVariable(options.envPrefix));
  if (!dsn) return { ...NOOP_REPORTER, captureWithId: () => undefined };

  const { sdk } = options;
  const prefix = options.envPrefix ?? '';
  sdk.init({
    dsn,
    environment:
      options.environment ??
      readEnvValue(options.env, `PUBLIC_${prefix}SENTRY_ENVIRONMENT`) ??
      'production',
    release:
      options.release ??
      readEnvValue(options.env, `PUBLIC_${prefix}SENTRY_RELEASE`),
    sendDefaultPii: false,
    beforeSend: sanitizeErrorEvent,
    beforeSendTransaction: dropTransaction,
    beforeBreadcrumb: dropBreadcrumb,
    ...(options.transport ? { transport: options.transport } : {}),
  });

  const captureWithId = (error: unknown) => {
    const id = sdk.captureException(error);
    return typeof id === 'string' ? id : undefined;
  };
  return {
    enabled: true,
    captureException: (error) => {
      sdk.captureException(error);
    },
    captureWithId,
  };
}

/**
 * A `handleError` for the client hooks. 404s are not reported; anything else
 * is, and the error id is returned so a page can quote it.
 */
export function createHandleClientError(
  reporter: Pick<ReturnType<typeof initBrowserErrorReporting>, 'captureWithId'>,
) {
  return ({
    error,
    status,
    message,
  }: {
    error: unknown;
    status: number;
    message: string;
  }) => {
    if (status === 404) return { message: 'Not found' };
    const errorId = reporter.captureWithId(error);
    return { message: message || 'An unexpected error occurred', errorId };
  };
}
