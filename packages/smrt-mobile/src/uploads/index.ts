// The queued upload vocabulary was adapted from happyvertical/smrt#6667
// by Will Griffin (d7dda245ab). The application owns its server protocol.

import {
  type DeviceFile,
  NativeDeviceError,
  type NativeRequest,
} from '../media/index.js';

export type UploadState =
  | 'queued'
  | 'sending'
  | 'verifying'
  | 'waiting'
  | 'needs-sign-in'
  | 'done'
  | 'failed'
  | 'cancelled';

/** The native queue publishes progress without paths, tokens, or signed URLs. */
export interface QueuedUpload {
  readonly id: string;
  readonly fileId: DeviceFile['id'];
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly state: UploadState;
  readonly bytesSent: number;
  readonly partCount: number;
  readonly partsDone: number;
  readonly message?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface EnqueueUpload {
  readonly fileId: DeviceFile['id'];
  /** Optional deduplication key. Use the same ID and file for a retry. */
  readonly captureId?: string;
  readonly capturedAt?: string;
}

/** Native hosts implement this capability only when the app enables uploads. */
export interface NativeUploadOperations {
  'uploads.enqueue': {
    params: EnqueueUpload;
    result: { upload: QueuedUpload };
  };
  'uploads.list': {
    params: Record<string, never>;
    result: { uploads: QueuedUpload[] };
  };
  'uploads.resume': {
    params: Record<string, never>;
    result: null;
  };
  'uploads.retry': {
    params: { id: string };
    result: null;
  };
  'uploads.cancel': {
    params: { id: string };
    result: null;
  };
  'uploads.remove': {
    params: { id: string };
    result: null;
  };
}

export type NativeUploadRequest = <Method extends keyof NativeUploadOperations>(
  method: Method,
  params: NativeUploadOperations[Method]['params'],
) => Promise<NativeUploadOperations[Method]['result']>;

/** Fraction transferred. Await the `done` state for server verification. */
export function uploadProgress(upload: QueuedUpload): number {
  if (upload.state === 'done') return 1;
  if (
    !Number.isFinite(upload.sizeBytes) ||
    upload.sizeBytes <= 0 ||
    !Number.isFinite(upload.bytesSent)
  ) {
    return 0;
  }
  return Math.min(1, Math.max(0, upload.bytesSent / upload.sizeBytes));
}

/** Adapt the trusted platform message port to the opted-in upload queue. */
export function createNativeUploads(request: NativeRequest) {
  return {
    async enqueue(input: EnqueueUpload) {
      const result = await request('uploads.enqueue', input);
      return uploadRecord(result, 'upload');
    },
    async list() {
      const result = await request('uploads.list');
      if (
        !result ||
        typeof result !== 'object' ||
        !('uploads' in result) ||
        !Array.isArray(result.uploads)
      )
        throw new NativeDeviceError('invalid_response', 'Invalid upload list');
      return result.uploads.map(parseUpload);
    },
    async resume() {
      await request('uploads.resume');
    },
    async retry(id: string) {
      await request('uploads.retry', { id });
    },
    async cancel(id: string) {
      await request('uploads.cancel', { id });
    },
    async remove(id: string) {
      await request('uploads.remove', { id });
    },
  };
}

function uploadRecord(value: unknown, key: 'upload') {
  if (!value || typeof value !== 'object' || !(key in value)) {
    throw new NativeDeviceError('invalid_response', 'Invalid upload result');
  }
  return parseUpload(value[key]);
}

const states = new Set([
  'queued',
  'sending',
  'verifying',
  'waiting',
  'needs-sign-in',
  'done',
  'failed',
  'cancelled',
]);

function parseUpload(value: unknown): QueuedUpload {
  if (!value || typeof value !== 'object') {
    throw new NativeDeviceError('invalid_response', 'Invalid upload state');
  }
  const entry = value as Partial<QueuedUpload>;
  if (
    !entry.state ||
    !states.has(entry.state) ||
    ![
      entry.id,
      entry.fileId,
      entry.fileName,
      entry.createdAt,
      entry.updatedAt,
    ].every((field) => typeof field === 'string') ||
    ![entry.sizeBytes, entry.bytesSent, entry.partCount, entry.partsDone].every(
      (field) =>
        typeof field === 'number' && Number.isSafeInteger(field) && field >= 0,
    ) ||
    (entry.message !== undefined && typeof entry.message !== 'string')
  )
    throw new NativeDeviceError('invalid_response', 'Invalid upload state');

  return entry as QueuedUpload;
}
