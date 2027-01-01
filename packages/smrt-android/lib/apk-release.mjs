import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parseReleaseApkUrl } from './native-session-config.mjs';

const runTool = promisify(execFile);
const APPLICATION_ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const SIGNER = /^Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})$/im;
const KEYSTORE_CERT = /^\s*SHA256: ([0-9a-f:]+)\s*$/im;
const MAX_APK_BYTES = 512 * 1024 * 1024;

async function run(command, args, env, message) {
  try {
    return (await runTool(command, args, { env, maxBuffer: 128 * 1024 })).stdout;
  } catch {
    // Tool output and exec errors can echo arguments and credentials.
    throw new Error(message);
  }
}

function password(env, key, optional = false) {
  if (env[`${key}_FILE`]) return `file:${env[`${key}_FILE`]}`;
  if (env[key]) return `env:${key}`;
  if (optional) return undefined;
  throw new Error(`Set ${key}_FILE or ${key}.`);
}

async function verifyScheme(apk, env, scheme, range) {
  const result = await run(env.APKSIGNER || 'apksigner', [
    'verify', '--verbose', '--print-certs', ...range, resolve(apk),
  ], env, 'APK signature verification failed.');
  const verified = `Verified using ${scheme} scheme (APK Signature Scheme ${scheme}): true`;
  if (!result.split(/\r?\n/).includes(verified) || !/^Number of signers: 1\r?$/m.test(result)) {
    throw new Error('APK must have a single signer and valid v2 and v3 signatures.');
  }
  const signer = SIGNER.exec(result)?.[1];
  if (!signer) throw new Error('APK signer certificate SHA-256 is missing.');
  return signer.toLowerCase();
}

export async function verifyApk(apk, env = process.env) {
  // Keep the manifest's full supported range. A minSdk 29 APK uses v3 there,
  // so also exercise v2 separately on the API levels that predate v3.
  const signer = await verifyScheme(apk, env, 'v3', []);
  const v2 = await verifyScheme(apk, env, 'v2', ['--min-sdk-version', '24', '--max-sdk-version', '27']);
  if (v2 !== signer) throw new Error('APK v2 and v3 signatures use different certificates.');
  return signer;
}

export async function signApk(unsignedPath, outputPath, env = process.env) {
  const unsigned = resolve(unsignedPath);
  const output = resolve(outputPath);
  if (output === unsigned || !(await stat(unsigned)).isFile()) throw new Error('Expected two distinct APK paths.');
  const { SMRT_APK_KEYSTORE: keystore, SMRT_APK_KEY_ALIAS: alias } = env;
  if (!keystore || !alias) throw new Error('Set SMRT_APK_KEYSTORE and SMRT_APK_KEY_ALIAS.');
  const storePassword = password(env, 'SMRT_APK_KEYSTORE_PASSWORD');
  const keyPassword = password(env, 'SMRT_APK_KEY_PASSWORD', true);
  const separator = storePassword.indexOf(':');
  const certificate = await run(env.KEYTOOL || 'keytool', [
    '-J-Duser.language=en', '-J-Duser.country=US', '-list', '-v', '-keystore', keystore,
    `-storepass:${storePassword.slice(0, separator)}`, storePassword.slice(separator + 1), '-alias', alias,
  ], env, 'Keystore certificate could not be read.');
  const expected = KEYSTORE_CERT.exec(certificate)?.[1]?.replaceAll(':', '').toLowerCase();
  if (!expected || !/^[0-9a-f]{64}$/.test(expected)) throw new Error('Keystore certificate SHA-256 is missing.');

  const temp = await mkdtemp(join(dirname(output), '.smrt-apk-sign-'));
  const staged = join(temp, 'app.apk');
  try {
    await run(env.APKSIGNER || 'apksigner', [
      'sign', '--ks', keystore, '--ks-pass', storePassword, '--ks-key-alias', alias,
      ...(keyPassword ? ['--key-pass', keyPassword] : []),
      '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true', '--out', staged, unsigned,
    ], env, 'APK signing failed.');
    const actual = await verifyApk(staged, env);
    if (actual !== expected) throw new Error('APK signer does not match the configured keystore alias.');
    await link(staged, output);
    return actual;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function apkDigest(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size < 1 || info.size > MAX_APK_BYTES) throw new Error('Invalid APK size.');
  const hash = createHash('sha256');
  let sizeBytes = 0;
  for await (const block of createReadStream(path)) {
    sizeBytes += block.length;
    if (sizeBytes > MAX_APK_BYTES) throw new Error('Invalid APK size.');
    hash.update(block);
  }
  if (sizeBytes !== info.size) throw new Error('APK changed while hashing.');
  return { sha256: hash.digest('hex'), sizeBytes };
}

export async function writeApkManifest({
  apkPath, manifestPath, checksumPath, appId, versionName, build, url, minSupportedBuild, env = process.env,
}) {
  const validBuild = (value) => Number.isSafeInteger(value) && value >= 1 && value <= 2_100_000_000;
  if (typeof appId !== 'string' || !APPLICATION_ID.test(appId)) throw new Error('Invalid application ID.');
  if (typeof versionName !== 'string' || !versionName.trim() || versionName.length > 100) {
    throw new Error('Invalid version name.');
  }
  if (!validBuild(build) || (minSupportedBuild !== undefined &&
      (!validBuild(minSupportedBuild) || minSupportedBuild > build))) throw new Error('Invalid APK build number.');
  const href = parseReleaseApkUrl(url);
  const path = resolve(apkPath);
  const apkFile = basename(path);
  if (!/^[a-zA-Z0-9._~-]+\.apk$/.test(apkFile)) throw new Error('Invalid APK filename.');
  const signerSha256 = await verifyApk(path, env);
  const { sha256, sizeBytes } = await apkDigest(path);
  const manifest = {
    appId, versionName: versionName.trim(), build, apkFile, url: href, sha256, sizeBytes, signerSha256,
    ...(minSupportedBuild === undefined ? {} : { minSupportedBuild }),
    releasedAt: new Date().toISOString(),
  };
  // Publish the checksum before the manifest, which is the updater's entry point.
  if (checksumPath) await writeFile(checksumPath, `${sha256}  ${apkFile}\n`, { flag: 'wx' });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  return manifest;
}
