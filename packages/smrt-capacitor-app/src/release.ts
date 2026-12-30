/**
 * Signed APK release helpers (#6569, slice U7).
 *
 * Computes streaming SHA-256 checksums, writes version manifest JSON matching
 * `@happyvertical/smrt-capacitor-session`'s `InstallUpdateOptions` contract,
 * and invokes `scripts/sign-apk.sh` without ever logging signing secrets.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidAppId } from './config.js';

/** Version manifest JSON published alongside a signed APK. */
export interface ApkReleaseManifest {
  appId: string;
  versionName: string;
  build: number;
  apkFile: string;
  url?: string;
  sha256: string;
  sizeBytes: number;
  signerSha256?: string;
  minSupportedBuild?: number;
  releasedAt: string;
}

/** Update options accepted by `Capacitor.Plugins.SmrtSession.installUpdate`. */
export interface InstallUpdateOptions {
  url: string;
  sha256: string;
  build: number;
}

/** Input options for {@link buildApkReleaseManifest}. */
export interface BuildApkReleaseManifestOptions {
  apkPath: string;
  appId: string;
  versionName: string;
  build: number;
  url?: string;
  signerSha256?: string;
  minSupportedBuild?: number;
  releasedAt?: string;
}

/** Input options for {@link writeApkReleaseArtifacts}. */
export interface WriteApkReleaseArtifactsOptions
  extends BuildApkReleaseManifestOptions {
  manifestPath: string;
  checksumPath?: string;
}

/** Input options for {@link signApk}. */
export interface SignApkOptions {
  unsignedApkPath: string;
  signedApkPath: string;
  checksumPath?: string;
  env?: NodeJS.ProcessEnv;
  scriptPath?: string;
}

const SHA256_HEX = /^[0-9a-f]{64}$/iu;

function validateHttpsUrl(raw: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new TypeError(`${label} must be a valid URL: ${raw}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new TypeError(`${label} must use https: ${raw}`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new TypeError(
      `${label} must not include credentials, query, or hash.`,
    );
  }
  return parsed.toString();
}

/** Stream a file and return its lower-case hex SHA-256 digest + byte length. */
export async function computeFileSha256(
  filePath: string,
): Promise<{ sha256: string; sizeBytes: number }> {
  const abs = resolve(filePath);
  const info = await stat(abs);
  if (!info.isFile()) {
    throw new Error(`APK path is not a regular file: ${abs}`);
  }
  const hash = createHash('sha256');
  await new Promise<void>((res, rej) => {
    const stream = createReadStream(abs);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => res());
    stream.on('error', rej);
  });
  return { sha256: hash.digest('hex'), sizeBytes: info.size };
}

/** Build a validated {@link ApkReleaseManifest} from a signed APK on disk. */
export async function buildApkReleaseManifest(
  options: BuildApkReleaseManifestOptions,
): Promise<ApkReleaseManifest> {
  if (!isValidAppId(options.appId)) {
    throw new TypeError(`Invalid appId: ${JSON.stringify(options.appId)}`);
  }
  const versionName = options.versionName.trim();
  if (!versionName) {
    throw new TypeError('versionName must be a non-empty string.');
  }
  if (!Number.isSafeInteger(options.build) || options.build < 1) {
    throw new TypeError('build must be a positive integer.');
  }
  if (
    options.minSupportedBuild !== undefined &&
    (!Number.isSafeInteger(options.minSupportedBuild) ||
      options.minSupportedBuild < 1 ||
      options.minSupportedBuild > options.build)
  ) {
    throw new TypeError(
      'minSupportedBuild must be a positive integer <= build.',
    );
  }
  const url =
    options.url !== undefined
      ? validateHttpsUrl(options.url, 'url')
      : undefined;
  const signerSha256 =
    options.signerSha256 !== undefined
      ? options.signerSha256.trim().toLowerCase()
      : undefined;
  if (signerSha256 !== undefined && !SHA256_HEX.test(signerSha256)) {
    throw new TypeError('signerSha256 must be 64 hex characters.');
  }
  const releasedAt = options.releasedAt ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(releasedAt))) {
    throw new TypeError('releasedAt must be a valid ISO-8601 timestamp.');
  }

  const { sha256, sizeBytes } = await computeFileSha256(options.apkPath);
  return {
    appId: options.appId,
    versionName,
    build: options.build,
    apkFile: basename(options.apkPath),
    ...(url ? { url } : {}),
    sha256,
    sizeBytes,
    ...(signerSha256 ? { signerSha256 } : {}),
    ...(options.minSupportedBuild !== undefined
      ? { minSupportedBuild: options.minSupportedBuild }
      : {}),
    releasedAt,
  };
}

/** Write the release manifest JSON and optional `.sha256` checksum sidecar. */
export async function writeApkReleaseArtifacts(
  options: WriteApkReleaseArtifactsOptions,
): Promise<ApkReleaseManifest> {
  const manifest = await buildApkReleaseManifest(options);
  const manifestPath = resolve(options.manifestPath);
  await mkdir(dirname(manifestPath), { recursive: true });
  await writeFile(
    manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  if (options.checksumPath) {
    const checksumPath = resolve(options.checksumPath);
    await mkdir(dirname(checksumPath), { recursive: true });
    await writeFile(
      checksumPath,
      `${manifest.sha256}  ${manifest.apkFile}\n`,
      'utf8',
    );
  }
  return manifest;
}

/** Return `true` when `manifest.build` is newer than `installedBuild`. */
export function isUpdateAvailable(
  installedBuild: number,
  manifest: Pick<ApkReleaseManifest, 'build'>,
): boolean {
  return (
    Number.isSafeInteger(installedBuild) &&
    Number.isSafeInteger(manifest.build) &&
    manifest.build > installedBuild
  );
}

/** Convert a release manifest into `SmrtSession.installUpdate` options. */
export function toInstallUpdateOptions(
  manifest: Pick<ApkReleaseManifest, 'url' | 'sha256' | 'build'>,
): InstallUpdateOptions {
  if (!manifest.url) {
    throw new TypeError('Release manifest is missing an HTTPS apk url.');
  }
  const url = validateHttpsUrl(manifest.url, 'manifest.url');
  const sha256 = manifest.sha256.trim().toLowerCase();
  if (!SHA256_HEX.test(sha256)) {
    throw new TypeError('Release manifest sha256 must be 64 hex characters.');
  }
  if (!Number.isSafeInteger(manifest.build) || manifest.build < 1) {
    throw new TypeError('Release manifest build must be a positive integer.');
  }
  return { url, sha256, build: manifest.build };
}

function redactSecrets(text: string, env: NodeJS.ProcessEnv): string {
  let redacted = text;
  for (const key of ['SMRT_APK_KEYSTORE_PASSWORD', 'SMRT_APK_KEY_PASSWORD']) {
    const secret = env[key];
    if (secret && secret.length > 0) {
      redacted = redacted.split(secret).join('[REDACTED]');
    }
  }
  return redacted;
}

/** Locate the packaged `scripts/sign-apk.sh` helper. */
export function defaultSignApkScriptPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '../scripts/sign-apk.sh');
}

/**
 * Execute `scripts/sign-apk.sh` without shell interpolation or leaking secret
 * environment variable values in thrown errors.
 */
export function signApk(options: SignApkOptions): string {
  const scriptPath = options.scriptPath ?? defaultSignApkScriptPath();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...options.env,
    ...(options.checksumPath
      ? { SMRT_APK_CHECKSUM_OUT: resolve(options.checksumPath) }
      : {}),
  };
  try {
    const output = execFileSync(
      'bash',
      [
        scriptPath,
        resolve(options.unsignedApkPath),
        resolve(options.signedApkPath),
      ],
      { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return redactSecrets(output.trim(), env);
  } catch (error) {
    const raw =
      error instanceof Error && 'stderr' in error
        ? String((error as { stderr?: unknown }).stderr ?? error.message)
        : error instanceof Error
          ? error.message
          : String(error);
    throw new Error(redactSecrets(raw.trim() || 'APK signing failed.', env));
  }
}
