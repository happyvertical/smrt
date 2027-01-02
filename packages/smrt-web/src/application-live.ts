import {
  createEventSubscriber,
  type SmrtWebEventSubscriberConfig,
} from './sse-client.js';
import { validateViewLinks } from './view-dependencies.js';

export interface ApplicationLiveOptions extends SmrtWebEventSubscriberConfig {
  /** Physical table to static dependency names, including every shared STI name. */
  tables: Readonly<Record<string, readonly string[]>>;
  /** Full recheck independent of the feed, in milliseconds. Defaults to 30s. */
  recheckMs?: number;
}

export function createApplicationLive(
  options: ApplicationLiveOptions,
  invalidate: (
    sources: readonly string[] | undefined,
    reason: 'live' | 'recheck' | 'unavailable',
  ) => void,
  onDenied: () => void,
): { close(): void } {
  const { tables, recheckMs = 30_000 } = options;
  if (
    options.pollIntervalMs !== undefined &&
    (!Number.isSafeInteger(options.pollIntervalMs) ||
      options.pollIntervalMs < 1 ||
      options.pollIntervalMs > 2_147_483_647)
  )
    throw new RangeError('Invalid polling interval');
  if (!Number.isInteger(recheckMs) || recheckMs < 1000 || recheckMs > 60_000) {
    throw new RangeError('Expected a recheck interval of 1000 to 60000 ms');
  }
  const mappings = Object.entries(tables);
  for (const [table, sources] of mappings) {
    // A physical table may serve more dependencies than any one view.
    if (!Array.isArray(sources) || !sources.length) {
      throw new TypeError('Expected dependencies for each live table');
    }
    for (const source of sources) validateViewLinks(table, [source]);
  }

  let closed = false;
  const subscriber = createEventSubscriber(options, {
    invalidateAll: () => invalidate(undefined, 'live'),
    onUnavailable: () => invalidate(undefined, 'unavailable'),
    onDenied() {
      close();
      onDenied();
    },
  });
  for (const [table, sources] of mappings) {
    const dependencies = Object.freeze([...new Set(sources)]);
    subscriber.registerTable(table, () => invalidate(dependencies, 'live'));
  }

  const timer = setInterval(() => {
    if (!closed) invalidate(undefined, 'recheck');
  }, recheckMs);
  (timer as { unref?: () => void }).unref?.();

  function close(): void {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    subscriber.close();
  }
  return { close };
}
