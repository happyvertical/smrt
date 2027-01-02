import { validateViewLinks } from './view-dependencies.js';

const policies = ['protected', 'public'] as const;
const statuses = ['idle', 'loading', 'ready', 'error', 'denied'] as const;
const sources = ['seed', 'cache', 'network', 'unchanged', 'offline'] as const;
const reasons = [
  'activation',
  'refresh',
  'write',
  'resume',
  'invalidate',
  'live',
  'recheck',
  'unavailable',
] as const;

const failures = ['load', 'invalid', 'capacity'] as const;

interface ViewDiagnostic {
  /** Static declaration labels supplied by the host, never request identities. */
  readonly name: string;
  readonly dependencies: readonly string[];
  readonly policy: (typeof policies)[number];
  readonly status: (typeof statuses)[number];
  readonly subscribers: number;
  readonly inFlight: boolean;
  readonly updatedAt?: number;
  readonly ageMs?: number;
  readonly hits?: number;
  readonly misses?: number;
  readonly lastRefreshAt?: number;
  readonly failure?: (typeof failures)[number];
  readonly source?: (typeof sources)[number];
  readonly reason?: (typeof reasons)[number];
}

export interface ApplicationDataDiagnostics {
  /** Total entries before the 64-entry snapshot limit. */
  readonly total: number;
  readonly views: readonly ViewDiagnostic[];
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function viewDiagnostics(
  views: readonly ViewDiagnostic[],
): ApplicationDataDiagnostics {
  const now = Date.now();
  const snapshot = views.slice(0, 64).map((view): ViewDiagnostic => {
    const {
      name,
      dependencies,
      policy,
      status,
      subscribers,
      inFlight,
      updatedAt,
      hits,
      misses,
      lastRefreshAt,
      failure,
      source,
      reason,
    } = view;
    validateViewLinks(name, dependencies);
    if (
      !policies.includes(policy) ||
      !statuses.includes(status) ||
      !isNonnegativeInteger(subscribers) ||
      typeof inFlight !== 'boolean'
    ) {
      throw new Error('Invalid view diagnostic');
    }
    return {
      name,
      dependencies: [...dependencies],
      policy,
      status,
      subscribers,
      inFlight,
      ...(isNonnegativeInteger(updatedAt) && {
        updatedAt,
        ageMs: Math.max(0, now - updatedAt),
      }),
      ...(isNonnegativeInteger(hits) && { hits }),
      ...(isNonnegativeInteger(misses) && { misses }),
      ...(isNonnegativeInteger(lastRefreshAt) && { lastRefreshAt }),
      ...(failure && failures.includes(failure) && { failure }),
      ...(source && sources.includes(source) && { source }),
      ...(reason && reasons.includes(reason) && { reason }),
    };
  });
  return { total: views.length, views: snapshot };
}
