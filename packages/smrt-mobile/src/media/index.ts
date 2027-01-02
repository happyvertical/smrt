/** A native file after copy-in. The ID survives app restarts. */
export interface DeviceFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly lastModified: number | null;
  readonly relativePath?: string;
}

export type NativeRequest = (
  method: string,
  params?: object,
) => Promise<unknown>;

export type DeviceLocation =
  | { state: 'denied' | 'unavailable' }
  | {
      state: 'granted' | 'approximate';
      fix: {
        latitude: number;
        longitude: number;
        accuracy: number | null;
        timestamp: number;
      };
    };

export interface NativeMessagePort {
  postMessage(data: string): void;
  addEventListener(type: 'message', listener: EventListener): void;
  removeEventListener(type: 'message', listener: EventListener): void;
}

export class NativeDeviceError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'NativeDeviceError';
    this.code = code;
  }
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new NativeDeviceError('invalid_response', 'Invalid device response');
  }
  return value as Record<string, unknown>;
}

const fileId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function parseDeviceFile(value: unknown): DeviceFile {
  const { id, name, mimeType, size, lastModified, relativePath } =
    record(value);
  if (
    typeof id !== 'string' ||
    !fileId.test(id) ||
    typeof name !== 'string' ||
    !name ||
    typeof mimeType !== 'string' ||
    !mimeType ||
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    (lastModified !== null &&
      (typeof lastModified !== 'number' ||
        !Number.isSafeInteger(lastModified) ||
        lastModified < 0)) ||
    (relativePath !== undefined &&
      (typeof relativePath !== 'string' ||
        relativePath
          .split('/')
          .some(
            (part) =>
              !part ||
              part === '.' ||
              part === '..' ||
              /[\\\p{Cc}]/u.test(part),
          )))
  ) {
    throw new NativeDeviceError('invalid_response', 'Invalid device file');
  }
  return {
    id,
    name,
    mimeType,
    size,
    lastModified,
    ...(relativePath === undefined ? {} : { relativePath }),
  };
}

// Packaged WebKit pages can expose getRandomValues without randomUUID.
function requestPrefix(): string {
  const source = globalThis.crypto;
  if (typeof source?.getRandomValues !== 'function')
    throw new NativeDeviceError('unsupported', 'Secure randomness unavailable');
  return Array.from(source.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Adapter for the in-page native message port. Absent features throw unsupported. */
export function connectNativeDevice(port?: NativeMessagePort) {
  const pending = new Map<
    string,
    {
      resolve(value: unknown): void;
      reject(error: NativeDeviceError): void;
    }
  >();
  let closed = false;
  let nextId = 0;
  const prefix = port ? requestPrefix() : '';

  function message(event: Event) {
    const data = (event as MessageEvent<unknown>).data;
    if (typeof data !== 'string') return;
    let reply: Record<string, unknown>;
    try {
      reply = record(JSON.parse(data));
    } catch {
      return;
    }
    if (typeof reply.id !== 'string') return;
    const call = pending.get(reply.id);
    if (!call) return;
    pending.delete(reply.id);
    if ('result' in reply) {
      call.resolve(reply.result);
      return;
    }
    try {
      const error = record(reply.error);
      if (typeof error.code === 'string' && typeof error.message === 'string') {
        call.reject(new NativeDeviceError(error.code, error.message));
        return;
      }
    } catch {
      // Fall through to the malformed-response error.
    }
    call.reject(
      new NativeDeviceError('invalid_response', 'Invalid device response'),
    );
  }

  port?.addEventListener('message', message);
  const request: NativeRequest = async (method, params) => {
    if (closed || !port)
      throw new NativeDeviceError('unsupported', 'Device bridge unavailable');
    const id = `${prefix}:${++nextId}`;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try {
        port.postMessage(payload);
      } catch (error) {
        pending.delete(id);
        reject(error);
      }
    });
  };

  return {
    request,
    close() {
      closed = true;
      port?.removeEventListener('message', message);
      for (const call of pending.values()) {
        call.reject(new NativeDeviceError('closed', 'Device bridge closed'));
      }
      pending.clear();
    },
  };
}

export function createDeviceMedia(
  request: NativeRequest,
  options: { origin: string; fetch?: typeof globalThis.fetch },
) {
  async function files(method: string, params?: object): Promise<DeviceFile[]> {
    const value = record(await request(method, params)).files;
    if (!Array.isArray(value))
      throw new NativeDeviceError('invalid_response', 'Invalid file selection');
    return value.map(parseDeviceFile);
  }

  return {
    async capturePhoto() {
      return (await files('media.capturePhoto'))[0];
    },
    async captureVideo() {
      return (await files('media.captureVideo'))[0];
    },
    pickPhotos(params?: { multiple?: boolean }) {
      return files('media.pickPhotos', params);
    },
    pickFiles(params?: { accept?: readonly string[]; multiple?: boolean }) {
      return files('files.pick', params);
    },
    pickFolder(params?: { accept?: readonly string[]; recursive?: boolean }) {
      return files('files.pickTree', params);
    },
    /** Resolves when the system chooser opens. Delivery belongs to the recipient. */
    async share(params: {
      title?: string;
      text?: string;
      url?: string;
      fileId?: string;
    }): Promise<void> {
      if (
        (!params.text?.trim() && !params.url && !params.fileId) ||
        (params.fileId !== undefined && !fileId.test(params.fileId)) ||
        JSON.stringify(params).length > 16_000
      ) {
        throw new NativeDeviceError('invalid', 'Invalid share request');
      }
      if ((await request('share', params)) !== true) {
        throw new NativeDeviceError('invalid_response', 'Invalid share result');
      }
    },
    async metadata(id: string) {
      const value = await request('files.metadata', { id });
      return value === null ? null : parseDeviceFile(value);
    },
    async delete(id: string) {
      return (await request('files.delete', { id })) === true;
    },
    async open(
      id: string,
      signal?: AbortSignal,
    ): Promise<ReadableStream<Uint8Array>> {
      const result = record(await request('files.open', { id }));
      if (typeof result.url !== 'string')
        throw new NativeDeviceError('invalid_response', 'Invalid file stream');
      const address = new URL(result.url, options.origin);
      if (
        address.origin !== options.origin ||
        address.username ||
        address.password ||
        address.search ||
        address.hash ||
        !address.pathname.startsWith('/__smrt/device-file/') ||
        !fileId.test(address.pathname.slice('/__smrt/device-file/'.length))
      )
        throw new NativeDeviceError('invalid_response', 'Invalid file stream');

      const response = await (options.fetch ?? globalThis.fetch)(address, {
        signal,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      });
      if (!response.ok || !response.body)
        throw new NativeDeviceError('io', 'Could not open device file');
      return response.body;
    },
    async location(params?: {
      requestPermission?: boolean;
      timeoutMs?: number;
    }): Promise<DeviceLocation> {
      const value = record(await request('location.get', params));
      if (value.state === 'denied' || value.state === 'unavailable')
        return { state: value.state };
      if (value.state === 'granted' || value.state === 'approximate') {
        const { latitude, longitude, accuracy, timestamp } = record(value.fix);
        if (
          typeof latitude === 'number' &&
          Number.isFinite(latitude) &&
          Math.abs(latitude) <= 90 &&
          typeof longitude === 'number' &&
          Number.isFinite(longitude) &&
          Math.abs(longitude) <= 180 &&
          (accuracy === null ||
            (typeof accuracy === 'number' &&
              Number.isFinite(accuracy) &&
              accuracy >= 0)) &&
          typeof timestamp === 'number' &&
          Number.isSafeInteger(timestamp) &&
          timestamp > 0
        ) {
          return {
            state: value.state,
            fix: { latitude, longitude, accuracy, timestamp },
          };
        }
      }
      throw new NativeDeviceError(
        'invalid_response',
        'Invalid location result',
      );
    },
  };
}
