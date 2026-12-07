/**
 * Built-in readiness probe for the `s3-compatible` and `managed-object-storage`
 * asset providers (`builtin:s3-compatible-storage`).
 *
 * Reads the standard S3 settings from the environment and proves the bucket
 * works end to end: it puts, reads back and deletes a small probe object under
 * a reserved prefix. Failures name the missing setting or the failing step and
 * never include credentials or the underlying client error.
 */

import { randomUUID } from 'node:crypto';
import type { FilesystemInterface } from '@happyvertical/files';
import { importOptionalDependency } from '@happyvertical/smrt-core';

/** Reserved key prefix for readiness probe objects. */
export const S3_READINESS_PREFIX = '.smrt-readiness/';

/** Upper bound for the whole probe (put, get and delete). */
export const S3_READINESS_TIMEOUT_MS = 10_000;

const FAILURE = 'assets provider readiness check failed';

type Environment = Record<string, string | undefined>;

/** Options for {@link checkS3Readiness}; the seams exist for tests. */
export interface S3ReadinessOptions {
  /** Overall timeout in milliseconds. Defaults to {@link S3_READINESS_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** Open the filesystem; defaults to the files SDK's S3 provider. */
  openFilesystem?: (settings: S3Settings) => Promise<FilesystemInterface>;
}

/** Resolved S3 settings. Secrets live only in this object, never in errors. */
export interface S3Settings {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function readSettings(environment: Environment): S3Settings {
  const pick = (...names: string[]) =>
    names.map((name) => environment[name]).find((value) => !!value);
  const missing: string[] = [];
  const need = (label: string, value: string | undefined): string => {
    if (!value) missing.push(label);
    return value ?? '';
  };
  const settings: S3Settings = {
    endpoint: need('S3_ENDPOINT', pick('S3_ENDPOINT')),
    bucket: need('S3_BUCKET', pick('S3_BUCKET')),
    region: need('S3_REGION', pick('S3_REGION')),
    accessKeyId: need(
      'S3_ACCESS_KEY_ID',
      pick('S3_ACCESS_KEY_ID', 'AWS_ACCESS_KEY_ID'),
    ),
    secretAccessKey: need(
      'S3_SECRET_ACCESS_KEY',
      pick('S3_SECRET_ACCESS_KEY', 'AWS_SECRET_ACCESS_KEY'),
    ),
  };
  if (missing.length) {
    throw new Error(`${FAILURE}: ${missing.join(', ')} must be set.`);
  }
  try {
    const url = new URL(settings.endpoint);
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
      throw new Error();
  } catch {
    throw new Error(`${FAILURE}: S3_ENDPOINT must be an http(s) URL.`);
  }
  return settings;
}

async function openS3(settings: S3Settings): Promise<FilesystemInterface> {
  // Loaded through the optional-dependency boundary so desktop and SSR bundles
  // never follow the files SDK (it reaches googleapis); a cloud deployment
  // with S3 assets already has it installed.
  const files = (await importOptionalDependency(
    '@happyvertical/files',
    'Install @happyvertical/files to use the built-in S3 readiness check.',
  )) as typeof import('@happyvertical/files');
  return files.getFilesystem({
    type: 's3',
    bucket: settings.bucket,
    region: settings.region,
    endpoint: settings.endpoint,
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
    forcePathStyle: true,
  });
}

/** Prove the configured S3-compatible bucket accepts put, get and delete. */
export async function checkS3Readiness(
  environment: Environment,
  options: S3ReadinessOptions = {},
): Promise<void> {
  const settings = readSettings(environment);
  const open = options.openFilesystem ?? openS3;
  const timeoutMs = options.timeoutMs ?? S3_READINESS_TIMEOUT_MS;
  const key = `${S3_READINESS_PREFIX}${randomUUID()}`;
  const payload = randomUUID();
  let step = 'connect';
  let opened: FilesystemInterface | undefined;
  let removed = false;
  let timer: NodeJS.Timeout | undefined;
  const run = async (): Promise<void> => {
    const filesystem = await open(settings);
    opened = filesystem;
    step = 'put';
    await filesystem.write(key, Buffer.from(payload));
    try {
      step = 'get';
      const stored = await filesystem.read(key, { raw: true });
      if (Buffer.from(stored).toString('utf8') !== payload) {
        throw new Error('mismatch');
      }
    } finally {
      // Always try to remove the probe, but never mask the original failure.
      const previous = step;
      step = 'delete';
      await filesystem.delete(key);
      removed = true;
      step = previous;
    }
    step = 'done';
  };
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      step = `${step} (timed out)`;
      reject(new Error('timeout'));
    }, timeoutMs);
  });
  try {
    await Promise.race([run(), timeout]);
  } catch {
    // A timed-out or failed write may still land; remove it best-effort.
    if (!removed) void Promise.resolve(opened?.delete(key)).catch(() => {});
    throw new Error(`${FAILURE}: S3 ${step} step failed.`);
  } finally {
    clearTimeout(timer);
  }
}
