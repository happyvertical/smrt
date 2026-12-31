import { validateViewLinks } from './view-dependencies.js';

const policies = ['protected', 'public'] as const;
const statuses = ['idle', 'loading', 'ready', 'error', 'denied'] as const;
const sources = ['seed', 'cache', 'network', 'unchanged'] as const;
const reasons = [
  'activation',
  'refresh',
  'write',
  'resume',
  'invalidate',
] as const;

interface ViewDiagnostic {
  /** Static declaration labels supplied by the host, never request identities. */
  readonly name: string;
  readonly dependencies: readonly string[];
  readonly policy: (typeof policies)[number];
  readonly status: (typeof statuses)[number];
  readonly subscribers: number;
  readonly inFlight: boolean;
  readonly updatedAt?: number;
  readonly source?: (typeof sources)[number];
  readonly reason?: (typeof reasons)[number];
}

export interface ApplicationDataDiagnostics {
  /** Total entries before the 64-entry snapshot limit. */
  readonly total: number;
  readonly views: readonly ViewDiagnostic[];
}

export function viewDiagnostics(
  views: readonly ViewDiagnostic[],
): ApplicationDataDiagnostics {
  const snapshot = views.slice(0, 64).map((view): ViewDiagnostic => {
    const {
      name,
      dependencies,
      policy,
      status,
      subscribers,
      inFlight,
      updatedAt,
      source,
      reason,
    } = view;
    validateViewLinks(name, dependencies);
    if (
      !policies.includes(policy) ||
      !statuses.includes(status) ||
      !Number.isSafeInteger(subscribers) ||
      subscribers < 0 ||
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
      ...(Number.isSafeInteger(updatedAt) && { updatedAt }),
      ...(source && sources.includes(source) && { source }),
      ...(reason && reasons.includes(reason) && { reason }),
    };
  });
  return { total: views.length, views: snapshot };
}
