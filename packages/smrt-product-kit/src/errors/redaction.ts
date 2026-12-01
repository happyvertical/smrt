/**
 * Event redaction for error reports. Lifted from the verified error reporting
 * of the first hosted product: an error report carries only the redacted
 * exception, never request data, user identity or breadcrumbs.
 */
const REDACTED = '[redacted]';
const SAFE_TAGS = new Set(['route', 'method', 'status']);

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as RecordValue)
    : null;
}

function sanitizeException(value: unknown) {
  const exception = record(value);
  if (!exception) return;
  exception.value = REDACTED;
  delete exception.raw_stacktrace;

  const mechanism = record(exception.mechanism);
  if (mechanism) delete mechanism.data;

  const stacktrace = record(exception.stacktrace);
  if (!stacktrace || !Array.isArray(stacktrace.frames)) return;
  stacktrace.frames = stacktrace.frames.map((frame) => {
    const source = record(frame);
    if (!source) return {};
    const safe: RecordValue = {};
    for (const key of ['function', 'lineno', 'colno', 'in_app']) {
      if (source[key] !== undefined) safe[key] = source[key];
    }
    // Frame URLs may carry query strings or fragments (tokens, ids).
    if (typeof source.filename === 'string') {
      safe.filename = source.filename.split(/[?#]/)[0];
    } else if (source.filename !== undefined) {
      safe.filename = source.filename;
    }
    return safe;
  });
}

/**
 * Keep only non-visitor event data. Route templates, method and status are
 * attached explicitly by the kit's error handlers; incoming requests, SDK
 * breadcrumbs, user identity and arbitrary error text must not leave the
 * process.
 */
export function sanitizeErrorEvent<T>(event: T): T {
  const value = record(event);
  if (!value) return event;

  for (const key of [
    'breadcrumbs',
    'contexts',
    'extra',
    'fingerprint',
    'logentry',
    'message',
    'measurements',
    'modules',
    'request',
    'sdkProcessingMetadata',
    'server_name',
    'spans',
    'transaction',
    'transaction_info',
    'user',
  ]) {
    delete value[key];
  }

  const tags = record(value.tags);
  if (tags) {
    for (const key of Object.keys(tags)) {
      if (!SAFE_TAGS.has(key)) delete tags[key];
    }
  }

  const exception = record(value.exception);
  if (exception && Array.isArray(exception.values)) {
    exception.values.forEach(sanitizeException);
  }

  return event;
}

/** Drop every SDK breadcrumb before an envelope is built. */
export function dropBreadcrumb(): null {
  return null;
}

/** Transactions are never sent: error reports are exceptions only. */
export function dropTransaction(): null {
  return null;
}
