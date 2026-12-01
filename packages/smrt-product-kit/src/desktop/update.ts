/**
 * Update awareness. The kit does not choose where "latest" comes from (that is
 * an open decision); the product injects a source and the helper compares.
 */
export type UpdateStatus =
  | 'up_to_date'
  | 'update_available'
  | 'unknown'
  | 'not_checked';

export interface UpdateSnapshot {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion?: string;
}

export interface UpdateAwarenessOptions {
  /** The running app's version (semver-like, e.g. `1.4.2`). */
  currentVersion: string;
  /** `process.platform`, `navigator.platform` or the shell's own name. */
  platform: string;
  /**
   * Resolves the latest published version, or null when unknown. Injected: the
   * kit has no update server. A throw or null yields status `unknown`.
   */
  getLatestVersion: () => Promise<string | null | undefined>;
}

export interface UpdateAwareness {
  /** Ask the source and remember the answer. Never throws. */
  check(): Promise<UpdateSnapshot>;
  /** The last answer, `not_checked` before the first `check()`. */
  snapshot(): UpdateSnapshot;
  /** Version, platform and update status for a problem report's diagnostics. */
  diagnostics(): {
    appVersion: string;
    platform: string;
    updateStatus: UpdateStatus;
    latestVersion?: string;
  };
  readonly platform: string;
}

interface ParsedVersion {
  core: number[];
  pre: string[];
}

function parseVersion(input: string): ParsedVersion | null {
  const match = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(
    input.trim(),
  );
  if (!match) return null;
  return {
    core: match[1].split('.').map(Number),
    pre: match[2] ? match[2].split('.') : [],
  };
}

/**
 * Compare two semver-like versions: negative when a < b, 0 equal, positive
 * when a > b, and null when either does not parse. A release outranks its own
 * prerelease; build metadata is ignored.
 */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  const length = Math.max(left.core.length, right.core.length);
  for (let i = 0; i < length; i++) {
    const diff = (left.core[i] ?? 0) - (right.core[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0;
  if (left.pre.length === 0) return 1;
  if (right.pre.length === 0) return -1;
  const preLength = Math.max(left.pre.length, right.pre.length);
  for (let i = 0; i < preLength; i++) {
    const l = left.pre[i];
    const r = right.pre[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    const ln = /^\d+$/.test(l) ? Number(l) : null;
    const rn = /^\d+$/.test(r) ? Number(r) : null;
    if (ln !== null && rn !== null) {
      if (ln !== rn) return ln - rn;
    } else if (ln !== null) {
      return -1;
    } else if (rn !== null) {
      return 1;
    } else if (l !== r) {
      return l < r ? -1 : 1;
    }
  }
  return 0;
}

export function createUpdateAwareness(
  options: UpdateAwarenessOptions,
): UpdateAwareness {
  let last: UpdateSnapshot = {
    status: 'not_checked',
    currentVersion: options.currentVersion,
  };

  return {
    platform: options.platform,
    async check() {
      let latest: string | null | undefined;
      try {
        latest = await options.getLatestVersion();
      } catch {
        latest = null;
      }
      const order = latest
        ? compareVersions(options.currentVersion, latest)
        : null;
      last =
        order === null || !latest
          ? { status: 'unknown', currentVersion: options.currentVersion }
          : {
              status: order < 0 ? 'update_available' : 'up_to_date',
              currentVersion: options.currentVersion,
              latestVersion: latest,
            };
      return last;
    },
    snapshot: () => last,
    diagnostics() {
      return {
        appVersion: options.currentVersion,
        platform: options.platform,
        updateStatus: last.status,
        ...(last.latestVersion ? { latestVersion: last.latestVersion } : {}),
      };
    },
  };
}
