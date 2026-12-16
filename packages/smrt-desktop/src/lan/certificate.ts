/**
 * A self-signed X.509 certificate for the desktop's LAN listener.
 *
 * Clients trust the listener by the pin of its key (smrt-connection-ticket),
 * never by a chain or a name, so the certificate only has to be well formed:
 * version 3, ECDSA P-256 over SHA-256, a fixed subject, no extensions, and
 * RFC 5280's "no well-defined expiration" end date. It names no address,
 * because a desktop's LAN addresses change.
 */
import {
  createPublicKey,
  type KeyObject,
  randomBytes,
  sign,
  X509Certificate,
} from 'node:crypto';

/** The subject and issuer common name. */
export const LAN_CERTIFICATE_NAME = 'smrt-desktop-lan';

// ---------------------------------------------------------------------------
// DER
// ---------------------------------------------------------------------------

function length(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let rest = n; rest > 0; rest = Math.floor(rest / 256)) {
    bytes.unshift(rest & 0xff);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, ...contents: Buffer[]): Buffer {
  const body = Buffer.concat(contents);
  return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
}

const sequence = (...items: Buffer[]) => tlv(0x30, ...items);
const set = (...items: Buffer[]) => tlv(0x31, ...items);

function oid(dotted: string): Buffer {
  const parts = dotted.split('.').map(Number);
  const bytes = [40 * parts[0] + parts[1]];
  for (const part of parts.slice(2)) {
    const chunk = [part & 0x7f];
    for (let rest = Math.floor(part / 128); rest > 0; rest >>>= 7) {
      chunk.unshift(0x80 | (rest & 0x7f));
    }
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

function time(date: Date): Buffer {
  const iso = date.toISOString();
  const digits =
    iso.slice(0, 4) +
    iso.slice(5, 7) +
    iso.slice(8, 10) +
    iso.slice(11, 13) +
    iso.slice(14, 16) +
    iso.slice(17, 19);
  // RFC 5280 4.1.2.5: UTCTime through 2049, GeneralizedTime from 2050.
  const year = date.getUTCFullYear();
  return year < 2050
    ? tlv(0x17, Buffer.from(`${digits.slice(2)}Z`, 'ascii'))
    : tlv(0x18, Buffer.from(`${digits}Z`, 'ascii'));
}

const ECDSA_WITH_SHA256 = sequence(oid('1.2.840.10045.4.3.2'));
const COMMON_NAME = '2.5.4.3';
/** RFC 5280 4.1.2.5: no well-defined expiration date. */
const NO_EXPIRY = new Date(Date.UTC(9999, 11, 31, 23, 59, 59));

function name(commonName: string): Buffer {
  return sequence(
    set(sequence(oid(COMMON_NAME), tlv(0x0c, Buffer.from(commonName, 'utf8')))),
  );
}

/** A positive 16-byte serial with no leading zero octet. */
function serial(): Buffer {
  const bytes = randomBytes(16);
  bytes[0] = (bytes[0] & 0x7f) | 0x40;
  return tlv(0x02, bytes);
}

// ---------------------------------------------------------------------------
// Certificate
// ---------------------------------------------------------------------------

/**
 * Issue a self-signed certificate for an ECDSA P-256 private key. Valid from
 * a day before `now` (to tolerate a client's clock running behind) with no
 * expiry. Returns PEM.
 */
export function createLanCertificate(
  privateKey: KeyObject,
  now: Date = new Date(),
): string {
  if (
    privateKey.type !== 'private' ||
    privateKey.asymmetricKeyType !== 'ec' ||
    privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
  ) {
    throw new TypeError('the LAN certificate needs an ECDSA P-256 private key');
  }
  const spki = createPublicKey(privateKey).export({
    type: 'spki',
    format: 'der',
  });
  const subject = name(LAN_CERTIFICATE_NAME);
  const tbs = sequence(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), // [0] EXPLICIT version v3
    serial(),
    ECDSA_WITH_SHA256,
    subject,
    sequence(time(new Date(now.getTime() - 86_400_000)), time(NO_EXPIRY)),
    subject,
    spki,
  );
  const signature = sign('sha256', tbs, {
    key: privateKey,
    dsaEncoding: 'der',
  });
  const der = sequence(
    tbs,
    ECDSA_WITH_SHA256,
    tlv(0x03, Buffer.from([0]), signature),
  );
  // Parse what was built, so a malformed encoding never leaves this module.
  const certificate = new X509Certificate(der);
  if (!certificate.verify(certificate.publicKey)) {
    throw new Error('the LAN certificate does not verify');
  }
  return certificate.toString();
}
