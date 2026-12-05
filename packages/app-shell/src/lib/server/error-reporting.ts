/**
 * Server error reporting with no per-app step (#5912). When the app has an
 * errors binding (`GLITCHTIP_DSN`, a Sentry-compatible DSN) the shell
 * initialises `@happyvertical/smrt-product-kit/errors` at startup. Unset or
 * blank: nothing happens and the SDK is never imported.
 *
 * `@sentry/node` is an OPTIONAL PEER of this package, loaded here by a
 * bundler-invisible dynamic import (the bundle-boundary pattern of core's
 * `importOptionalDependency`, #1977): it stays out of the server bundle, and an
 * app with no errors binding never pays for it. It resolves from this
 * package's own location, which is where a package manager links the peer the
 * app installed; the registry of `registerOptionalDependency('@sentry/node',
 * Sentry)` answers for fully bundled deployments.
 *
 * The kit initialises once per process, so an app that already called
 * `initServerErrorReporting` itself (before or after) is not initialised twice.
 */
import { importOptionalDependency } from '@happyvertical/smrt-core';
import {
  type ErrorReporter,
  type ErrorReportingSdk,
  getServerErrorReporter,
  initServerErrorReporting,
  SERVER_DSN_VARIABLE,
} from '@happyvertical/smrt-product-kit/errors';

export const SENTRY_SPECIFIER = '@sentry/node';

export interface InstallErrorReportingOptions {
  /** Defaults to the process environment. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Loads the SDK; tests inject one. Default: the optional `@sentry/node`. */
  loadSdk?: () => Promise<ErrorReportingSdk>;
  /** Release identifier, when the host knows one. */
  release?: string;
  warn?: (line: string) => void;
}

async function loadSentry(): Promise<ErrorReportingSdk> {
  const specifier: string = SENTRY_SPECIFIER;
  let module: unknown;
  try {
    module = await import(/* @vite-ignore */ specifier);
  } catch {
    module = await importOptionalDependency(
      specifier,
      `Install ${specifier} next to the app, or call registerOptionalDependency('${specifier}', Sentry) from a bundled entry.`,
    );
  }
  return module as ErrorReportingSdk;
}

/**
 * Initialise server error reporting if a DSN is configured. Never throws and
 * never blocks startup: a missing SDK is one warning line and no reporting.
 * Returns the reporter (disabled when unconfigured).
 */
export async function installErrorReporting(
  options: InstallErrorReportingOptions = {},
): Promise<ErrorReporter | undefined> {
  const env = options.env ?? process.env;
  if (!env[SERVER_DSN_VARIABLE]?.trim()) return getServerErrorReporter();
  // The app (or an earlier call) already initialised it: nothing to load.
  const existing = getServerErrorReporter();
  if (existing) return existing;
  try {
    const sdk = await (options.loadSdk ?? loadSentry)();
    return initServerErrorReporting({
      sdk,
      env,
      // The SDK's own crash handlers would own the exit: an unhandled
      // rejection would only warn (not Node's default), and `./embed` hosts
      // own their exit. `./start` installs the kit's crash flush instead.
      excludeIntegrations: ['OnUncaughtException', 'OnUnhandledRejection'],
      ...(options.release ? { release: options.release } : {}),
    });
  } catch (error) {
    (options.warn ?? ((line) => process.stderr.write(`${line}\n`)))(
      `[error-reporting] ${SERVER_DSN_VARIABLE} is set but reporting could not start: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return undefined;
  }
}
