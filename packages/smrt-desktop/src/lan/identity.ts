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
  X509Certificate,
} from 'node:crypto';
import { rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { spkiPin } from '@happyvertical/smrt-connection-ticket';
import { publishFile } from '../internal/publish-file.js';
import { createLanCertificate } from './certificate.js';
import {
  ensureOwnerDirectory,
  hasCode,
  readOwnerFile,
  writeOwnerTemporary,
} from './owner-file.js';

/** The identity file's name inside the directory given to {@link loadLanIdentity}. */
export const LAN_IDENTITY_FILENAME = 'lan-identity.json';

const MAX_IDENTITY_BYTES = 16_384;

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

const unusable = (reason: string) => new LanIdentityError(reason);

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
 * Write the file under a temporary name, owner-only and synced, then publish
 * it. Publishing fails if another process got there first, so concurrent
 * first starts agree on one identity instead of each keeping its own.
 */
async function publish(path: string, text: string): Promise<boolean> {
  const temporary = await writeOwnerTemporary(path, text);
  try {
    await publishFile(temporary, path);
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
  // Someone else who can write here could remove the file and so make the
  // next start mint a new key, silently breaking every pairing.
  await ensureOwnerDirectory(options.directory, unusable);
  const path = join(options.directory, LAN_IDENTITY_FILENAME);

  const existing = await readOwnerFile(path, MAX_IDENTITY_BYTES, unusable);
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
  const winner = await readOwnerFile(path, MAX_IDENTITY_BYTES, unusable);
  if (winner === undefined) {
    throw new LanIdentityError('the file disappeared while it was created');
  }
  return { ...(await parseIdentity(winner)), created: false };
}
