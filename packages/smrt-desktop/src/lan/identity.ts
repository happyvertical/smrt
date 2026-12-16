/**
 * The desktop's LAN TLS identity: one ECDSA P-256 key and its self-signed
 * certificate, kept in one owner-only file and created once. Its pin is the
 * `pin` a connection ticket carries (smrt-connection-ticket), so paired
 * clients keep trusting the desktop for as long as the file is unchanged.
 */

import {
  createPrivateKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  X509Certificate,
} from 'node:crypto';
import { constants } from 'node:fs';
import {
  type FileHandle,
  link,
  lstat,
  mkdir,
  open,
  rm,
} from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { spkiPin } from '@happyvertical/smrt-connection-ticket';
import { createLanCertificate } from './certificate.js';

/** The identity file's name inside the directory given to {@link loadLanIdentity}. */
export const LAN_IDENTITY_FILENAME = 'lan-identity.json';

const MAX_IDENTITY_BYTES = 16_384;
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

export interface LanIdentity {
  /** PEM, PKCS#8. Never log or send it. */
  readonly key: string;
  /** PEM. */
  readonly certificate: string;
  /** base64url SHA-256 of the certificate's SPKI: a ticket's `pin`. */
  readonly pin: string;
  /** True when this call created the identity. */
  readonly created: boolean;
}

export interface LoadLanIdentityOptions {
  /** An absolute directory the app owns, e.g. under `SMRT_DATA_DIR`. */
  readonly directory: string;
}

/** The identity file exists but cannot be used. Nothing is replaced. */
export class LanIdentityError extends Error {
  readonly code = 'lan_identity_unusable';

  constructor(reason: string, options?: { cause?: unknown }) {
    super(`The LAN identity cannot be used: ${reason}.`, options);
    this.name = 'LanIdentityError';
  }
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

async function readIdentityFile(path: string): Promise<string | undefined> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | NO_FOLLOW);
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined;
    if (hasCode(error, 'ELOOP')) {
      throw new LanIdentityError('the file is a symbolic link');
    }
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new LanIdentityError('it is not a regular file');
    if (
      process.platform !== 'win32' &&
      (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
    ) {
      throw new LanIdentityError(
        'the file must be owned by this user and readable by no one else',
      );
    }
    if (stat.size > MAX_IDENTITY_BYTES) {
      throw new LanIdentityError('the file is too large');
    }
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

async function parseIdentity(
  text: string,
): Promise<Omit<LanIdentity, 'created'>> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new LanIdentityError('the file is not JSON', { cause: error });
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    (value as { v?: unknown }).v !== 1 ||
    typeof (value as { key?: unknown }).key !== 'string' ||
    typeof (value as { certificate?: unknown }).certificate !== 'string'
  ) {
    throw new LanIdentityError('the file is not a version 1 identity');
  }
  const { key, certificate } = value as { key: string; certificate: string };
  let privateKey: KeyObject;
  let parsed: X509Certificate;
  try {
    privateKey = createPrivateKey(key);
    parsed = new X509Certificate(certificate);
  } catch (error) {
    throw new LanIdentityError('the key or certificate does not parse', {
      cause: error,
    });
  }
  if (
    privateKey.asymmetricKeyType !== 'ec' ||
    privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
  ) {
    throw new LanIdentityError('the key is not ECDSA P-256');
  }
  if (!parsed.checkPrivateKey(privateKey)) {
    throw new LanIdentityError('the certificate is not for the key');
  }
  const pin = await spkiPin(
    new Uint8Array(parsed.publicKey.export({ type: 'spki', format: 'der' })),
  );
  return { key, certificate, pin };
}

/**
 * Write the file under a temporary name, owner-only and synced, then link it
 * into place. `link` fails if another process got there first, so concurrent
 * first starts agree on one identity instead of each keeping its own.
 */
async function publish(path: string, text: string): Promise<boolean> {
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`;
  const handle = await open(
    temporary,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
    0o600,
  );
  try {
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await link(temporary, path);
    return true;
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false;
    throw error;
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Load the LAN identity from `directory`, creating it on first use. An
 * existing file that is unreadable, malformed, not owner-only, or whose
 * certificate does not match its key throws {@link LanIdentityError}: it is
 * never replaced, because a new key would silently break every pairing.
 */
export async function loadLanIdentity(
  options: LoadLanIdentityOptions,
): Promise<LanIdentity> {
  if (!isAbsolute(options.directory)) {
    throw new TypeError('the LAN identity directory must be absolute');
  }
  await mkdir(options.directory, { recursive: true, mode: 0o700 });
  const directory = await lstat(options.directory);
  if (!directory.isDirectory()) {
    throw new LanIdentityError('its directory is not a directory');
  }
  // Someone else who can write here could remove the file and so make the
  // next start mint a new key, silently breaking every pairing.
  if (
    process.platform !== 'win32' &&
    (directory.uid !== process.getuid?.() || (directory.mode & 0o022) !== 0)
  ) {
    throw new LanIdentityError(
      'its directory must be owned by this user and writable by no one else',
    );
  }
  const path = join(options.directory, LAN_IDENTITY_FILENAME);

  const existing = await readIdentityFile(path);
  if (existing !== undefined) {
    return { ...(await parseIdentity(existing)), created: false };
  }

  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const certificate = createLanCertificate(privateKey);
  const text = `${JSON.stringify({ v: 1, key, certificate })}\n`;
  if (await publish(path, text)) {
    return { ...(await parseIdentity(text)), created: true };
  }
  const winner = await readIdentityFile(path);
  if (winner === undefined) {
    throw new LanIdentityError('the file disappeared while it was created');
  }
  return { ...(await parseIdentity(winner)), created: false };
}
