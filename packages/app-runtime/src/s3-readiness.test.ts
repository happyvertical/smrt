import type { FilesystemInterface } from '@happyvertical/files';
import { describe, expect, it, vi } from 'vitest';
import { createProviderReadinessProbe } from './provider-readiness.js';
import { checkS3Readiness, S3_READINESS_PREFIX } from './s3-readiness.js';

const SECRET = 'super-secret-access-key';
const environment = {
  S3_ENDPOINT: 'https://s3.example.test',
  S3_BUCKET: 'assets',
  S3_REGION: 'auto',
  S3_ACCESS_KEY_ID: 'key-id',
  S3_SECRET_ACCESS_KEY: SECRET,
};

function memoryFilesystem(overrides: Partial<FilesystemInterface> = {}) {
  const objects = new Map<string, Buffer>();
  const filesystem = {
    write: vi.fn(async (key: string, content: string | Buffer) => {
      objects.set(key, Buffer.from(content));
    }),
    read: vi.fn(async (key: string) => {
      const value = objects.get(key);
      if (!value) throw new Error('missing');
      return value;
    }),
    delete: vi.fn(async (key: string) => {
      objects.delete(key);
    }),
    ...overrides,
  } as unknown as FilesystemInterface;
  return { filesystem, objects };
}

describe('S3-compatible readiness (default for s3-compatible and managed-object-storage)', () => {
  it('puts, reads and deletes a probe object under the reserved prefix', async () => {
    const { filesystem, objects } = memoryFilesystem();
    const open = vi.fn(async () => filesystem);
    await expect(
      checkS3Readiness(environment, { openFilesystem: open }),
    ).resolves.toBeUndefined();
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        bucket: 'assets',
        endpoint: 'https://s3.example.test',
        region: 'auto',
        accessKeyId: 'key-id',
        secretAccessKey: SECRET,
      }),
    );
    const key = vi.mocked(filesystem.write).mock.calls[0][0];
    expect(key.startsWith(S3_READINESS_PREFIX)).toBe(true);
    expect(filesystem.delete).toHaveBeenCalledWith(key);
    expect(objects.size).toBe(0);
  });

  it('refuses naming each missing setting, never the values', async () => {
    const open = vi.fn();
    const error = await checkS3Readiness(
      { S3_ENDPOINT: 'https://s3.example.test', S3_ACCESS_KEY_ID: 'key-id' },
      { openFilesystem: open },
    ).catch((e: Error) => e);
    expect((error as Error).message).toBe(
      'assets provider readiness check failed: S3_BUCKET, S3_REGION, S3_SECRET_ACCESS_KEY must be set.',
    );
    expect(open).not.toHaveBeenCalled();
  });

  it('accepts AWS_* credential names and refuses a non-http endpoint', async () => {
    const { filesystem } = memoryFilesystem();
    const {
      S3_ACCESS_KEY_ID: _a,
      S3_SECRET_ACCESS_KEY: _s,
      ...rest
    } = environment;
    await expect(
      checkS3Readiness(
        { ...rest, AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b' },
        { openFilesystem: async () => filesystem },
      ),
    ).resolves.toBeUndefined();
    await expect(
      checkS3Readiness({ ...environment, S3_ENDPOINT: 'ftp://x' }),
    ).rejects.toThrow('S3_ENDPOINT must be an http(s) URL');
  });

  it('names the failing step without leaking credentials', async () => {
    const { filesystem } = memoryFilesystem({
      write: vi.fn(async () => {
        throw new Error(`denied for ${SECRET}`);
      }),
    });
    const error = await checkS3Readiness(environment, {
      openFilesystem: async () => filesystem,
    }).catch((e: Error) => e);
    expect((error as Error).message).toBe(
      'assets provider readiness check failed: S3 put step failed.',
    );
    expect((error as Error).message).not.toContain(SECRET);
  });

  it('fails when the object read back differs, and still deletes the probe', async () => {
    const { filesystem } = memoryFilesystem({
      read: vi.fn(async () => Buffer.from('other')),
    });
    await expect(
      checkS3Readiness(environment, { openFilesystem: async () => filesystem }),
    ).rejects.toThrow('S3 get step failed');
    expect(filesystem.delete).toHaveBeenCalledTimes(1);
  });

  it('fails when delete is refused', async () => {
    const { filesystem } = memoryFilesystem({
      delete: vi.fn(async () => {
        throw new Error('forbidden');
      }),
    });
    await expect(
      checkS3Readiness(environment, { openFilesystem: async () => filesystem }),
    ).rejects.toThrow('S3 delete step failed');
  });

  it('fails when the store does not answer within the timeout', async () => {
    const { filesystem } = memoryFilesystem({
      write: vi.fn(() => new Promise<void>(() => {})),
    });
    await expect(
      checkS3Readiness(environment, {
        timeoutMs: 20,
        openFilesystem: async () => filesystem,
      }),
    ).rejects.toThrow('S3 put (timed out) step failed');
    // A write that lands late must not be left behind.
    expect(filesystem.delete).toHaveBeenCalledTimes(1);
  });

  it.each([
    's3-compatible',
    'managed-object-storage',
  ])('is the default for the %s provider', async (provider) => {
    const probe = createProviderReadinessProbe(
      'assets',
      { profile: 'cloud', provider },
      { environment: {} },
    );
    await expect(probe()).rejects.toThrow('S3_ENDPOINT, S3_BUCKET');
  });
});
