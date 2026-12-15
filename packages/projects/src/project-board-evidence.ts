interface TrackerEvidence {
  providerProjectId?: unknown;
  projectNumber?: unknown;
  providerType?: unknown;
  tokenConfigKey?: unknown;
  statuses?: unknown;
  fields?: unknown;
  statusFieldId?: unknown;
  statusOptions?: unknown;
  lastSyncedAt?: unknown;
}

/** Distinguish legacy tracker configuration from defaults on canonical rows. */
export function hasTrackerEvidence(record: TrackerEvidence): boolean {
  return (
    nonblank(record.providerProjectId) ||
    nonblank(record.statusFieldId) ||
    Boolean(Number(record.projectNumber)) ||
    record.lastSyncedAt != null ||
    nondefault(record.providerType, 'github') ||
    nondefault(record.tokenConfigKey, 'GITHUB_TOKEN') ||
    nonemptyJson(record.statuses) ||
    nonemptyJson(record.fields) ||
    nonemptyJson(record.statusOptions)
  );
}

function nonblank(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function nondefault(value: unknown, defaultValue: string): boolean {
  return nonblank(value) && value !== defaultValue;
}

function nonemptyJson(value: unknown): boolean {
  if (typeof value === 'string') {
    if (!value.trim()) return false;
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return true;
    }
  }
  return (
    value != null &&
    (typeof value !== 'object' || Object.keys(value).length > 0)
  );
}
