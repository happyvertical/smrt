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
   * `import * as env from '$app/env/public'`, or `import.meta.env`). For Kit 3,
   * first declare optional public DSN variables using `defineEnvVars` in
   * `src/env.ts` (`public: true`, `schema: (value) => value`); see the README.
   * The kit has no ambient browser environment.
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
  sdk.init({
    dsn,
    environment: options.environment ?? 'production',
    release: options.release,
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

const interfaceEnglishMessages = {
  'product_kit.browser_error.not_found': 'Not found',
  'product_kit.browser_error.unexpected': 'An unexpected error occurred',
} as const;

/**
 * A client error hook that reports non-404 errors and returns their event ID.
 * The optional translator resolves stock captions for the current locale.
 * It can return undefined to use the English default. Supplied non-404
 * display messages are returned verbatim, while 404s always use stock copy.
 */
export function createHandleClientError(
  reporter: Pick<ReturnType<typeof initBrowserErrorReporting>, 'captureWithId'>,
  translate?: (
    key: keyof typeof interfaceEnglishMessages,
  ) => string | undefined,
) {
  const stockMessage = (key: keyof typeof interfaceEnglishMessages) =>
    translate?.(key) ?? interfaceEnglishMessages[key];
  return ({
    error,
    status,
    message,
  }: {
    error: unknown;
    status: number;
    message: string;
  }) => {
    if (status === 404)
      return { message: stockMessage('product_kit.browser_error.not_found') };
    const errorId = reporter.captureWithId(error);
    return {
      message: message || stockMessage('product_kit.browser_error.unexpected'),
      errorId,
    };
  };
}
