import { IMPORT_MAX_BYTES } from '../import-limits.ts';

const XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const OCTETS = 'application/octet-stream';
const ZIP = 'application/zip';
const TRANSFER_TIMEOUT_MS = 15_000;

const boundedString = (maxLength: number) => ({
  type: 'string',
  minLength: 1,
  maxLength,
});

export const REMOTE_WORKBOOK_FILE_SCHEMA = {
  type: 'object',
  properties: {
    file_id: boundedString(256),
    download_url: boundedString(8192),
    mime_type: boundedString(256),
    file_name: boundedString(255),
  },
  required: ['file_id', 'download_url'],
  additionalProperties: false,
};

export function remoteInputObject(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  )
    return false;
  return Reflect.ownKeys(value).every(
    (key) =>
      typeof key === 'string' &&
      keys.includes(key) &&
      Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
  );
}

export function remoteInputString(
  value: unknown,
  maxLength: number,
): value is string {
  return (
    typeof value === 'string' &&
    value.length <= maxLength &&
    value.trim().length > 0
  );
}

export type RemoteWorkbookErrorCode =
  | 'invalid_file'
  | 'download_failed'
  | 'workbook_too_large';

export class RemoteWorkbookError extends Error {
  constructor(readonly code: RemoteWorkbookErrorCode) {
    super(code);
  }
}

export function remoteWorkbookOrigins(
  origins: readonly string[],
): ReadonlySet<string> {
  return new Set(
    origins.map((origin) => {
      const url = URL.parse(origin);
      if (url?.protocol !== 'https:' || url.origin !== origin)
        throw new Error('Supply exact HTTPS workbook download origins.');
      return url.origin;
    }),
  );
}

function supportedMime(value: string): boolean {
  return [XLSX, OCTETS, ZIP].includes(
    value.split(';', 1)[0].trim().toLowerCase(),
  );
}

export function remoteWorkbookUrl(
  input: unknown,
  origins: ReadonlySet<string>,
): URL {
  if (
    !remoteInputObject(
      input,
      Object.keys(REMOTE_WORKBOOK_FILE_SCHEMA.properties),
    ) ||
    !Object.hasOwn(input, 'file_id') ||
    !remoteInputString(input.file_id, 256) ||
    !Object.hasOwn(input, 'download_url') ||
    !remoteInputString(input.download_url, 8192) ||
    (Object.hasOwn(input, 'file_name') &&
      !remoteInputString(input.file_name, 255)) ||
    (Object.hasOwn(input, 'mime_type') &&
      (!remoteInputString(input.mime_type, 256) ||
        !supportedMime(input.mime_type)))
  )
    throw new RemoteWorkbookError('invalid_file');

  const url = URL.parse(input.download_url);
  if (
    url?.protocol !== 'https:' ||
    !origins.has(url.origin) ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new RemoteWorkbookError('invalid_file');
  return url;
}

export async function downloadRemoteWorkbook(
  url: URL,
  maxBytes: number,
  callerSignal?: AbortSignal,
): Promise<Uint8Array> {
  maxBytes = Math.min(maxBytes, IMPORT_MAX_BYTES);
  const deadline = AbortSignal.timeout(TRANSFER_TIMEOUT_MS);
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, deadline])
    : deadline;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let body: ReadableStream<Uint8Array> | null | undefined;
  let consumed = false;
  try {
    const response = await fetch(url, {
      redirect: 'error',
      credentials: 'omit',
      headers: { 'accept-encoding': 'identity' },
      signal,
    });
    body = response.body;
    const encoding = response.headers.get('content-encoding');
    if (
      response.status !== 200 ||
      !body ||
      (encoding && encoding !== 'identity')
    )
      throw new RemoteWorkbookError('download_failed');

    const mime = response.headers.get('content-type');
    if (mime && !supportedMime(mime))
      throw new RemoteWorkbookError('invalid_file');

    const declaredLength = response.headers.get('content-length');
    if (declaredLength !== null && Number(declaredLength) > maxBytes)
      throw new RemoteWorkbookError('workbook_too_large');

    reader = body.getReader();
    let buffer = new Uint8Array(0);
    let used = 0;
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      const size = used + value.byteLength;
      if (size > maxBytes) throw new RemoteWorkbookError('workbook_too_large');
      if (size > buffer.length) {
        const next = new Uint8Array(
          Math.min(maxBytes, Math.max(65536, size, buffer.length * 2)),
        );
        next.set(buffer);
        buffer = next;
      }
      buffer.set(value, used);
      used = size;
    }
    consumed = true;
    signal.throwIfAborted();

    // Local file signature only. The import adapter validates the complete
    // XLSX structure and enforces the existing spreadsheet parser limits.
    if (
      used < 4 ||
      buffer[0] !== 0x50 ||
      buffer[1] !== 0x4b ||
      buffer[2] !== 0x03 ||
      buffer[3] !== 0x04
    )
      throw new RemoteWorkbookError('invalid_file');

    return buffer.subarray(0, used);
  } catch (error) {
    if (error instanceof RemoteWorkbookError) throw error;
    // Fetch and stream exceptions can include the signed input URL.
    throw new RemoteWorkbookError('download_failed');
  } finally {
    if (!consumed)
      void (reader ? reader.cancel() : body?.cancel())?.catch(() => {});
    reader?.releaseLock();
  }
}
