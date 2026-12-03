/**
 * The slice of a Sentry-compatible SDK (`@sentry/sveltekit`, `@sentry/node`,
 * `@sentry/browser`) the kit drives. The product imports the SDK and passes
 * it in, so the kit adds no SDK dependency and works with whichever the
 * product already ships. GlitchTip accepts the Sentry protocol.
 */
export interface ErrorReportingSdk {
  init(options: Record<string, unknown>): unknown;
  captureException(
    error: unknown,
    hint?: { tags?: Record<string, string> },
  ): unknown;
  /** Present on server SDKs; used to stop request bodies being serialised. */
  httpIntegration?(options: { maxIncomingRequestBodySize: 'none' }): unknown;
  /**
   * Wait for queued events to be sent, up to `timeoutMs`. Every
   * Sentry-compatible SDK has it; without it the reporter's `flush` is a no-op.
   */
  flush?(timeoutMs?: number): PromiseLike<unknown> | unknown;
}

/** Options common to server and browser setup. */
export interface ErrorReportingOptions {
  sdk: ErrorReportingSdk;
  /** Environment name; defaults to `production`. Never read from variables. */
  environment?: string;
  /** Release identifier; unset by default. Never read from variables. */
  release?: string;
  /**
   * Replaces the SDK transport. For tests only: lets a fake capture envelopes
   * so no request leaves the process.
   */
  transport?: unknown;
}
