/**
 * Test vectors other implementations check against (test-vectors/v1.json).
 * Ed25519 signatures are deterministic, so the file is rebuilt here from
 * fixed TEST keys and must match byte for byte. Regenerate after a deliberate
 * format change with UPDATE_TICKET_VECTORS=1.
 */
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { encodeBase64url, utf8 } from './base64url.js';
import { TicketError } from './errors.js';
import { type TicketIssuerKey, ticketIssuerKey } from './keys.js';
import { spkiPin } from './pin.js';
import { issueTicket, verifyTicket } from './ticket.js';

const VECTORS = fileURLToPath(
  new URL('../test-vectors/v1.json', import.meta.url),
);

/** An Ed25519 key from a fixed 32-byte seed. TEST ONLY. */
async function seededKey(fill: number) {
  const seed = Buffer.alloc(32, fill);
  // PKCS#8 prefix for an Ed25519 private key (RFC 8410).
  const der = Buffer.concat([
    Buffer.from('302e020100300506032b657004220420', 'hex'),
    seed,
  ]);
  const jwk = createPrivateKey({
    key: der,
    format: 'der',
    type: 'pkcs8',
  }).export({ format: 'jwk' });
  const spki = createPublicKey(
    createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }),
  ).export({ type: 'spki', format: 'der' });
  return { key: await ticketIssuerKey(jwk), spki: new Uint8Array(spki) };
}

async function signRaw(
  key: TicketIssuerKey,
  header: string,
  payload: string,
  encode: (bytes: Uint8Array) => string = encodeBase64url,
): Promise<string> {
  const signingInput = `${encode(utf8(header))}.${encode(utf8(payload))}`;
  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    key.privateKey,
    { name: 'Ed25519' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    { name: 'Ed25519' },
    cryptoKey,
    utf8(signingInput),
  );
  return `${signingInput}.${encodeBase64url(new Uint8Array(signature))}`;
}

const NOW = 1_800_000_000;

interface VerifyCase {
  name: string;
  ticket: string;
  verify: {
    issuer: string;
    audience: string;
    keys: Array<'issuer' | 'other'>;
    requiredScopes: string[];
    now: number;
    clockSkewSeconds?: number;
    maxLifetimeSeconds?: number;
  };
  expect: { ok: true; claims: unknown } | { ok: false; error: string };
}

async function buildVectors() {
  const issuer = await seededKey(0x01);
  const other = await seededKey(0x02);
  const endpointPin = await spkiPin(issuer.spki);
  const base = {
    issuer: 'desktop:4f2c',
    subject: 'person:7a91',
    audience: 'endpoint:lan-1',
    endpoint: 'https://192.168.1.20:8443/',
    pin: endpointPin,
    scopes: ['pair', 'sync.read'],
    lifetimeSeconds: 300,
    now: NOW * 1000,
    ticketId: 'AAECAwQFBgcICQoLDA0ODw',
  };
  const good = await issueTicket(base, issuer.key);
  const verify = {
    issuer: base.issuer,
    audience: base.audience,
    keys: ['issuer'] as Array<'issuer' | 'other'>,
    requiredScopes: ['pair'],
    now: NOW + 10,
  };
  const goodClaims = {
    v: 1,
    iss: base.issuer,
    sub: base.subject,
    aud: base.audience,
    ep: base.endpoint,
    pin: base.pin,
    scope: base.scopes,
    iat: NOW,
    exp: NOW + 300,
    jti: base.ticketId,
  };
  const header = `{"alg":"EdDSA","kid":"${issuer.key.kid}","typ":"smrt-connection-ticket+jwt"}`;
  const payload = `{"v":1,"iss":"desktop:4f2c","sub":"person:7a91","aud":"endpoint:lan-1","ep":"https://192.168.1.20:8443/","pin":"${endpointPin}","scope":"pair sync.read","iat":${NOW},"exp":${NOW + 300},"jti":"AAECAwQFBgcICQoLDA0ODw"}`;
  const [goodHeader, goodPayload, goodSignature] = good.split('.') as [
    string,
    string,
    string,
  ];
  const flipped =
    (goodSignature[0] === 'A' ? 'B' : 'A') + goodSignature.slice(1);
  const otherSigned = await issueTicket(base, other.key);
  const [, , otherSignature] = otherSigned.split('.') as [
    string,
    string,
    string,
  ];

  const cases: VerifyCase[] = [
    {
      name: 'valid',
      ticket: good,
      verify,
      expect: { ok: true, claims: goodClaims },
    },
    {
      name: 'valid during key rotation',
      ticket: good,
      verify: { ...verify, keys: ['other', 'issuer'] },
      expect: { ok: true, claims: goodClaims },
    },
    {
      name: 'valid within clock skew before iat',
      ticket: good,
      verify: { ...verify, now: NOW - 60 },
      expect: { ok: true, claims: goodClaims },
    },
    {
      name: 'not yet valid beyond clock skew',
      ticket: good,
      verify: { ...verify, now: NOW - 61 },
      expect: { ok: false, error: 'not_yet_valid' },
    },
    {
      name: 'still valid within clock skew after exp',
      ticket: good,
      verify: { ...verify, now: NOW + 300 + 59 },
      expect: { ok: true, claims: goodClaims },
    },
    {
      name: 'expired',
      ticket: good,
      verify: { ...verify, now: NOW + 300 + 60 },
      expect: { ok: false, error: 'expired' },
    },
    {
      name: 'expired with zero skew',
      ticket: good,
      verify: { ...verify, now: NOW + 300, clockSkewSeconds: 0 },
      expect: { ok: false, error: 'expired' },
    },
    {
      name: 'another endpoint',
      ticket: good,
      verify: { ...verify, audience: 'endpoint:lan-2' },
      expect: { ok: false, error: 'wrong_audience' },
    },
    {
      name: 'another issuer',
      ticket: good,
      verify: { ...verify, issuer: 'desktop:9999' },
      expect: { ok: false, error: 'wrong_issuer' },
    },
    {
      name: 'missing scope',
      ticket: good,
      verify: { ...verify, requiredScopes: ['pair', 'sync.write'] },
      expect: { ok: false, error: 'missing_scope' },
    },
    {
      name: 'lifetime longer than the verifier allows',
      ticket: good,
      verify: { ...verify, maxLifetimeSeconds: 299 },
      expect: { ok: false, error: 'lifetime_too_long' },
    },
    {
      name: 'key the verifier does not hold',
      ticket: good,
      verify: { ...verify, keys: ['other'] },
      expect: { ok: false, error: 'unknown_key' },
    },
    {
      name: 'altered signature',
      ticket: `${goodHeader}.${goodPayload}.${flipped}`,
      verify,
      expect: { ok: false, error: 'bad_signature' },
    },
    {
      name: "another key's signature under the issuer's key id",
      ticket: `${goodHeader}.${goodPayload}.${otherSignature}`,
      verify,
      expect: { ok: false, error: 'bad_signature' },
    },
    {
      name: 'altered payload',
      ticket: `${goodHeader}.${encodeBase64url(utf8(payload.replace('"scope":"pair sync.read"', '"scope":"pair sync.write"')))}.${goodSignature}`,
      verify,
      expect: { ok: false, error: 'bad_signature' },
    },
    {
      name: 'algorithm none',
      ticket: `${encodeBase64url(utf8(header.replace('EdDSA', 'none')))}.${goodPayload}.`,
      verify,
      expect: { ok: false, error: 'unsupported_algorithm' },
    },
    {
      name: 'algorithm HS256',
      ticket: await signRaw(
        issuer.key,
        header.replace('EdDSA', 'HS256'),
        payload,
      ),
      verify,
      expect: { ok: false, error: 'unsupported_algorithm' },
    },
    {
      name: 'another type',
      ticket: await signRaw(
        issuer.key,
        header.replace('smrt-connection-ticket+jwt', 'JWT'),
        payload,
      ),
      verify,
      expect: { ok: false, error: 'unsupported_type' },
    },
    {
      name: 'extra header member',
      ticket: await signRaw(
        issuer.key,
        header.replace('{', '{"crit":["x"],'),
        payload,
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'header members out of order',
      ticket: await signRaw(
        issuer.key,
        `{"typ":"smrt-connection-ticket+jwt","alg":"EdDSA","kid":"${issuer.key.kid}"}`,
        payload,
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'whitespace in the payload',
      ticket: await signRaw(
        issuer.key,
        header,
        payload.replace(',"sub"', ', "sub"'),
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'duplicate claim',
      ticket: await signRaw(
        issuer.key,
        header,
        payload.replace('{"v":1,', '{"v":1,"aud":"endpoint:lan-2",'),
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'unknown claim',
      ticket: await signRaw(
        issuer.key,
        header,
        payload.replace('}', ',"admin":true}'),
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'version 2',
      ticket: await signRaw(
        issuer.key,
        header,
        payload.replace('"v":1', '"v":2'),
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'fractional time',
      ticket: await signRaw(
        issuer.key,
        header,
        payload.replace(`"iat":${NOW}`, `"iat":${NOW}.0`),
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'endpoint not in serialized form',
      ticket: await signRaw(
        issuer.key,
        header,
        payload.replace(
          'https://192.168.1.20:8443/',
          'HTTPS://192.168.1.20:8443',
        ),
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'byte-order mark before the header',
      ticket: await signRaw(issuer.key, `\ufeff${header}`, payload),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'byte-order mark before the payload',
      ticket: await signRaw(issuer.key, header, `\ufeff${payload}`),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'endpoint with an empty fragment',
      ticket: await signRaw(
        issuer.key,
        header,
        payload.replace(
          'https://192.168.1.20:8443/',
          'https://192.168.1.20:8443/#',
        ),
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'padded base64',
      ticket: await signRaw(issuer.key, header, payload, (bytes) =>
        Buffer.from(bytes)
          .toString('base64url')
          .padEnd(Math.ceil(bytes.length / 3) * 4, '='),
      ),
      verify,
      expect: { ok: false, error: 'malformed' },
    },
    {
      name: 'two parts',
      ticket: `${goodHeader}.${goodPayload}`,
      verify,
      expect: { ok: false, error: 'malformed' },
    },
  ];

  return {
    format: 'smrt-connection-ticket v1 (FORMAT.md)',
    warning: 'TEST KEYS. Never use them for anything but these vectors.',
    keys: {
      issuer: { privateJwk: issuer.key.privateKey, kid: issuer.key.kid },
      other: { privateJwk: other.key.privateKey, kid: other.key.kid },
    },
    pin: {
      description: 'SHA-256 of the DER SubjectPublicKeyInfo, base64url',
      spkiDerHex: Buffer.from(issuer.spki).toString('hex'),
      pin: endpointPin,
    },
    issue: {
      input: base,
      key: 'issuer',
      ticket: good,
      header,
      payload,
    },
    verify: cases,
  };
}

describe('test vectors (test-vectors/v1.json)', () => {
  it('are reproduced byte for byte from the fixed test keys', async () => {
    const text = `${JSON.stringify(await buildVectors(), null, 2)}\n`;
    if (process.env.UPDATE_TICKET_VECTORS === '1') writeFileSync(VECTORS, text);
    expect(readFileSync(VECTORS, 'utf8')).toBe(text);
  });

  it('every verify case gives the expected result', async () => {
    const vectors = JSON.parse(readFileSync(VECTORS, 'utf8'));
    const publicKey = (name: 'issuer' | 'other') => {
      const { kty, crv, x } = vectors.keys[name].privateJwk;
      return { kty, crv, x };
    };
    for (const testCase of vectors.verify as VerifyCase[]) {
      const { keys, ...options } = testCase.verify;
      const outcome = await verifyTicket(testCase.ticket, {
        ...options,
        keys: keys.map(publicKey),
        now: options.now * 1000,
      }).then(
        (verified) => ({ ok: true as const, claims: verified.claims }),
        (error: unknown) => {
          if (!(error instanceof TicketError)) throw error;
          return { ok: false as const, error: error.code };
        },
      );
      expect(outcome, testCase.name).toEqual(testCase.expect);
    }
  });
});
