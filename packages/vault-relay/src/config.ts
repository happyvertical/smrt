/**
 * Relay policy: per-account quotas, retention, and request bounds.
 *
 * Quotas and retention are owner decisions and have no defaults. The request
 * bounds are technical limits with defaults that match the snapshot format.
 */

/** Hard ceiling on one chunk, whatever the configuration says. */
export const MAX_CHUNK_BYTES_CEILING = 64 * 1024 * 1024;
/** Default chunk bound: one 8 MiB v1 vault envelope plus framing headroom. */
export const DEFAULT_MAX_CHUNK_BYTES = 8 * 1024 * 1024 + 64 * 1024;
/** Object keys allow at most six decimal digits for the chunk index. */
export const MAX_CHUNKS_PER_SNAPSHOT = 999_999;
export const DEFAULT_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
/**
 * How far above the account's sequence high-water mark one upload may begin
 * or commit. Sequences are chosen by the device, and a commit raises the mark
 * permanently, so an unbounded jump (one commit at 2^53-1) would make every
 * later upload `stale_sequence`. A device that makes a backup every few
 * minutes needs a few thousand sequences in a decade; 1000 per step leaves
 * room for a device that skipped sequences while offline. An owner decision
 * may raise it with `VAULT_RELAY_MAX_SEQUENCE_JUMP`.
 */
export const DEFAULT_MAX_SEQUENCE_JUMP = 1000;
/** Default primary-writer lease lifetime (#4805). */
export const DEFAULT_LEASE_TTL_MS = 5 * 60 * 1000;
/** Bounds of the configured lease lifetime. */
export const MIN_CONFIGURED_LEASE_TTL_MS = 30 * 1000;
export const MAX_CONFIGURED_LEASE_TTL_MS = 60 * 60 * 1000;
/**
 * Default time a lapsed account's snapshots stay restorable, measured from the
 * moment the relay first observed the `backup.vault` entitlement as lapsed
 * (#4819). An owner decision (90 days), configurable per deployment.
 */
export const DEFAULT_LAPSE_RETENTION_DAYS = 90;
/** Upper bound of the configured lapse window (ten years). */
export const MAX_LAPSE_RETENTION_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Requests the device API handles at once, per process. */
export const DEFAULT_MAX_CONCURRENT_REQUESTS = 64;
/** Requests of one authenticated account handled at once, per process. */
export const DEFAULT_MAX_CONCURRENT_REQUESTS_PER_ACCOUNT = 8;
/**
 * Requests one account may make in any 60 seconds, per process. A backup or restore costs one request per 8 MiB chunk plus a
 * few, so this allows about 9 GiB a minute.
 */
export const DEFAULT_REQUESTS_PER_MINUTE_PER_ACCOUNT = 1200;
/** How long one `/readyz` result is reused. */
export const DEFAULT_READINESS_CACHE_MS = 5000;
/** Shortest account handle secret accepted, in UTF-8 bytes. */
export const MIN_HANDLE_SECRET_BYTES = 32;
/** Fewest distinct characters, so a padded or repeated filler is refused. */
export const MIN_HANDLE_SECRET_DISTINCT_CHARACTERS = 8;
/** Upper bound of a JSON request body (begin upload, device registration). */
export const MAX_JSON_BODY_BYTES = 4096;

export interface VaultRelayQuota {
  /** Bytes per account, counting committed snapshots and pending uploads. */
  maxBytes: number;
  /** Snapshots per account, counting pending uploads. */
  maxSnapshots: number;
}

export interface VaultRelayRetention {
  /** Always keep this many newest committed snapshots (at least 1). */
  keepLast: number;
  /** Also keep committed snapshots younger than this many milliseconds. */
  keepWithinMs: number;
  /**
   * Days a lapsed account stays restorable (list, latest, download, abort)
   * after the lapse is first observed; afterwards the operator sweep may
   * delete its snapshots. Default 90.
   */
  lapseRetentionDays: number;
  /** `lapseRetentionDays` in milliseconds. */
  lapseRetentionMs: number;
}

export interface VaultRelayLimits {
  maxChunkBytes: number;
  uploadTtlMs: number;
  maxClockSkewMs: number;
  /** Largest `sequence - highWaterSequence` a begin or commit may carry. */
  maxSequenceJump: number;
  /** Primary-writer lease lifetime; holders renew before it lapses. */
  leaseTtlMs: number;
  maxConcurrentRequests: number;
  maxConcurrentRequestsPerAccount: number;
  requestsPerMinutePerAccount: number;
  /** `0` checks the dependencies on every `/readyz`. */
  readinessCacheMs: number;
}

export interface VaultRelayPolicy {
  quota: VaultRelayQuota;
  retention: VaultRelayRetention;
  limits: VaultRelayLimits;
}

export interface VaultRelayPolicyInput {
  quota: VaultRelayQuota;
  retention: Omit<
    VaultRelayRetention,
    'lapseRetentionDays' | 'lapseRetentionMs'
  > & { lapseRetentionDays?: number };
  limits?: Partial<VaultRelayLimits>;
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`vault relay: ${name} must be a positive integer`);
  }
  return value;
}

function nonNegativeInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`vault relay: ${name} must be a non-negative integer`);
  }
  return value;
}

function lapseRetention(days: number | undefined): {
  lapseRetentionDays: number;
  lapseRetentionMs: number;
} {
  const lapseRetentionDays = positiveInteger(
    days ?? DEFAULT_LAPSE_RETENTION_DAYS,
    'retention.lapseRetentionDays',
  );
  if (lapseRetentionDays > MAX_LAPSE_RETENTION_DAYS) {
    throw new Error(
      `vault relay: retention.lapseRetentionDays may not exceed ${MAX_LAPSE_RETENTION_DAYS}`,
    );
  }
  return { lapseRetentionDays, lapseRetentionMs: lapseRetentionDays * DAY_MS };
}

/**
 * Validate and complete a policy. Retention must leave room for one upload
 * under the snapshot quota, or steady-state accounts could never back up.
 */
export function resolvePolicy(input: VaultRelayPolicyInput): VaultRelayPolicy {
  const quota = {
    maxBytes: positiveInteger(input.quota.maxBytes, 'quota.maxBytes'),
    maxSnapshots: positiveInteger(
      input.quota.maxSnapshots,
      'quota.maxSnapshots',
    ),
  };
  const retention = {
    keepLast: positiveInteger(input.retention.keepLast, 'retention.keepLast'),
    keepWithinMs: nonNegativeInteger(
      input.retention.keepWithinMs,
      'retention.keepWithinMs',
    ),
    ...lapseRetention(input.retention.lapseRetentionDays),
  };
  if (retention.keepLast >= quota.maxSnapshots) {
    throw new Error(
      'vault relay: retention.keepLast must be below quota.maxSnapshots so a new upload fits',
    );
  }
  const limits = {
    maxChunkBytes: positiveInteger(
      input.limits?.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES,
      'limits.maxChunkBytes',
    ),
    uploadTtlMs: positiveInteger(
      input.limits?.uploadTtlMs ?? DEFAULT_UPLOAD_TTL_MS,
      'limits.uploadTtlMs',
    ),
    maxClockSkewMs: positiveInteger(
      input.limits?.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS,
      'limits.maxClockSkewMs',
    ),
    maxSequenceJump: positiveInteger(
      input.limits?.maxSequenceJump ?? DEFAULT_MAX_SEQUENCE_JUMP,
      'limits.maxSequenceJump',
    ),
    leaseTtlMs: positiveInteger(
      input.limits?.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS,
      'limits.leaseTtlMs',
    ),
    maxConcurrentRequests: positiveInteger(
      input.limits?.maxConcurrentRequests ?? DEFAULT_MAX_CONCURRENT_REQUESTS,
      'limits.maxConcurrentRequests',
    ),
    maxConcurrentRequestsPerAccount: positiveInteger(
      input.limits?.maxConcurrentRequestsPerAccount ??
        DEFAULT_MAX_CONCURRENT_REQUESTS_PER_ACCOUNT,
      'limits.maxConcurrentRequestsPerAccount',
    ),
    requestsPerMinutePerAccount: positiveInteger(
      input.limits?.requestsPerMinutePerAccount ??
        DEFAULT_REQUESTS_PER_MINUTE_PER_ACCOUNT,
      'limits.requestsPerMinutePerAccount',
    ),
    readinessCacheMs: nonNegativeInteger(
      input.limits?.readinessCacheMs ?? DEFAULT_READINESS_CACHE_MS,
      'limits.readinessCacheMs',
    ),
  };
  if (
    limits.leaseTtlMs < MIN_CONFIGURED_LEASE_TTL_MS ||
    limits.leaseTtlMs > MAX_CONFIGURED_LEASE_TTL_MS
  ) {
    throw new Error(
      'vault relay: limits.leaseTtlMs must be between 30 seconds and 1 hour',
    );
  }
  if (limits.maxChunkBytes > MAX_CHUNK_BYTES_CEILING) {
    throw new Error(
      `vault relay: limits.maxChunkBytes may not exceed ${MAX_CHUNK_BYTES_CEILING}`,
    );
  }
  return { quota, retention, limits };
}

/**
 * Validate the account handle secret and return it without surrounding
 * whitespace. Configuration and library callers share this, so both derive the
 * same handle from the same value. The error never carries the value.
 */
export function resolveHandleSecret(value: unknown): string {
  const secret = typeof value === 'string' ? value.trim() : '';
  if (
    Buffer.byteLength(secret) < MIN_HANDLE_SECRET_BYTES ||
    new Set(secret).size < MIN_HANDLE_SECRET_DISTINCT_CHARACTERS
  ) {
    throw new Error(
      `vault relay: the account handle secret must be at least ${MIN_HANDLE_SECRET_BYTES} bytes with at least ${MIN_HANDLE_SECRET_DISTINCT_CHARACTERS} distinct characters (for example \`openssl rand -hex 32\`)`,
    );
  }
  return secret;
}
