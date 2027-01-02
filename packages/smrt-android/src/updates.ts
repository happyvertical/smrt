import { NativeDeviceError, type NativeRequest } from './media.js';

export type NativeUpdateCheckResult =
  | {
      readonly status: 'current';
      readonly build: number;
      readonly versionName?: string;
    }
  | {
      readonly status: 'available';
      readonly build: number;
      readonly versionName: string;
    };

export type NativeUpdateInstallResult =
  | {
      readonly status: 'current';
      readonly build: number;
      readonly versionName?: string;
    }
  | {
      readonly status: 'permissionRequired' | 'installerOpened';
    };

const unavailableRequest: NativeRequest = async () => {
  throw new NativeDeviceError('unsupported', 'Device bridge unavailable');
};

function record(value: unknown, message: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new NativeDeviceError('invalid_response', message);
  }
  return value as Record<string, unknown>;
}

function parseBuildResult(
  value: Record<string, unknown>,
  message: string,
): NativeUpdateCheckResult {
  if (
    typeof value.build !== 'number' ||
    !Number.isSafeInteger(value.build) ||
    value.build < 0
  ) {
    throw new NativeDeviceError('invalid_response', message);
  }
  if (value.status === 'available') {
    if (typeof value.versionName !== 'string' || !value.versionName) {
      throw new NativeDeviceError('invalid_response', message);
    }
    return {
      status: 'available',
      build: value.build,
      versionName: value.versionName,
    };
  }
  if (value.status === 'current') {
    if (
      value.versionName !== undefined &&
      typeof value.versionName !== 'string'
    ) {
      throw new NativeDeviceError('invalid_response', message);
    }
    return {
      status: 'current',
      build: value.build,
      ...(value.versionName === undefined
        ? {}
        : { versionName: value.versionName }),
    };
  }
  throw new NativeDeviceError('invalid_response', message);
}

/** Adapt the trusted native message port to `updates.check` and `updates.install`. */
export function createNativeUpdates(
  request: NativeRequest = unavailableRequest,
) {
  return {
    async check(): Promise<NativeUpdateCheckResult> {
      const result = record(
        await request('updates.check'),
        'Invalid update check response',
      );
      return parseBuildResult(result, 'Invalid update check response');
    },
    async install(): Promise<NativeUpdateInstallResult> {
      const result = record(
        await request('updates.install'),
        'Invalid update install response',
      );
      if (
        result.status === 'permissionRequired' ||
        result.status === 'installerOpened'
      ) {
        return { status: result.status };
      }
      if (result.status === 'current') {
        const parsed = parseBuildResult(
          result,
          'Invalid update install response',
        );
        if (parsed.status === 'current') return parsed;
      }
      throw new NativeDeviceError(
        'invalid_response',
        'Invalid update install response',
      );
    },
  };
}
