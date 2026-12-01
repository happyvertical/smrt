import { sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keyPair } from '../../test-support/runner/client.ts';
import {
  KIND_CHECK,
  KIND_RUN,
  ReplyFrame,
  replyHead,
  requestHead,
} from './frame.ts';
import {
  CHECK_PATH,
  isAuthentic,
  MAX_REPLY_BYTES,
  MAX_REQUEST_BYTES,
  parsePublicKeys,
  publicKeyFromRaw,
  RUN_PATH,
  type RunnerRequest,
  readRequest,
  runBody,
  signedBytes,
  signRequest,
} from './wire.ts';

const key = keyPair();
const NOW = 1_800_000_000_000;
const body = Buffer.from('{"code":"return 1","record":null}');
const signed = (o: Partial<Parameters<typeof signRequest>[0]> = {}) =>
  signRequest({
    audience: 'a',
    keyId: key.id,
    privateKey: key.privateKey,
    path: RUN_PATH,
    body,
    now: NOW,
    ...o,
  });
const distinct = (h: Record<string, string>) =>
  Object.fromEntries(Object.entries(h).map(([k, v]) => [k, [v]]));
const read = (h: Record<string, string>, path: string = RUN_PATH) =>
  readRequest('POST', path, distinct(h));
const keys = new Map([[key.id, key.publicKey]]);
const ok = (r: RunnerRequest | number, now = NOW, audience = 'a') =>
  typeof r !== 'number' && isAuthentic(r, keys, audience, now);

describe('runner wire', () => {
  it('signs exactly the documented bytes', () => {
    expect(
      signedBytes({
        audience: 'a',
        path: RUN_PATH,
        id: '0'.repeat(32),
        expires: 5,
        length: 6,
        digest: 'f'.repeat(64),
      }).toString(),
    ).toBe(
      `smrt-method-runner\n1\na\n/v1/run\n${'0'.repeat(32)}\n5\n6\n${'f'.repeat(64)}\n`,
    );
  });

  it('accepts a request it signed, again while it lives, and not after', () => {
    const r = read(signed());
    expect(ok(r)).toBe(true);
    // Replay inside its life is allowed: a run is a pure function of its body.
    expect(ok(r)).toBe(true);
    expect(ok(r, NOW + 11_999)).toBe(true);
    expect(ok(r, NOW + 12_000)).toBe(false);
  });

  it('refuses a request signed for longer than its longest life', () => {
    const r = read(signed({ now: NOW + 2_000 }));
    expect(ok(r)).toBe(true);
    expect(ok(read(signed({ now: NOW + 2_001 })))).toBe(false);
    expect(() => signed({ lifetimeMs: 10_001 })).toThrow(RangeError);
  });

  it.each([
    ['x-runner-digest', 'a'.repeat(64)],
    ['x-runner-id', 'b'.repeat(32)],
    ['x-runner-expires', String(NOW + 9_000)],
    ['content-length', String(body.length + 1)],
    ['x-runner-key', 'other'],
    ['x-runner-signature', 'A'.repeat(86)],
  ])('refuses a changed %s', (name, value) => {
    expect(ok(read({ ...signed(), [name]: value }))).toBe(false);
  });

  it('refuses another path, another audience and another key', () => {
    expect(ok(read(signed(), CHECK_PATH))).toBe(false);
    expect(ok(read(signed()), NOW, 'b')).toBe(false);
    const other = keyPair();
    expect(ok(read(signed({ privateKey: other.privateKey })))).toBe(false);
  });

  it('rotates keys: two at once, then only the new one', () => {
    const next = keyPair('k2');
    const both = parsePublicKeys(`k1:${key.raw},k2:${next.raw}`);
    const old = read(signed()) as RunnerRequest;
    const fresh = read(
      signed({ keyId: 'k2', privateKey: next.privateKey }),
    ) as RunnerRequest;
    expect(isAuthentic(old, both, 'a', NOW)).toBe(true);
    expect(isAuthentic(fresh, both, 'a', NOW)).toBe(true);
    const only = parsePublicKeys(`k2:${next.raw}`);
    expect(isAuthentic(old, only, 'a', NOW)).toBe(false);
    expect(isAuthentic(fresh, only, 'a', NOW)).toBe(true);
    // A key under another's id is not that key.
    const swapped = parsePublicKeys(`k1:${next.raw}`);
    expect(isAuthentic(old, swapped, 'a', NOW)).toBe(false);
  });

  it('reads public keys strictly', () => {
    expect(() => parsePublicKeys('')).toThrow();
    expect(() => parsePublicKeys(key.raw)).toThrow();
    expect(() => parsePublicKeys(`k:${key.raw}x`)).toThrow();
    expect(() => parsePublicKeys(`k:${key.raw},k:${key.raw}`)).toThrow();
    expect(() =>
      parsePublicKeys(`a:${key.raw},b:${key.raw},c:${key.raw}`),
    ).toThrow(/at most 2/);
    expect(publicKeyFromRaw(key.raw).asymmetricKeyType).toBe('ed25519');
  });

  it('signs with Ed25519 private keys only', () => {
    expect(() => signed({ privateKey: key.publicKey })).toThrow(/private/);
    expect(() => signed({ audience: 'a\nb' })).toThrow();
    expect(() => signed({ keyId: 'a b' })).toThrow();
    expect(() => signed({ body: Buffer.alloc(0) })).toThrow();
    expect(() =>
      signed({ body: Buffer.alloc(MAX_REQUEST_BYTES + 1) }),
    ).toThrow();
  });

  it.each<[string, number, Record<string, string | undefined>, string?]>([
    ['an unknown path', 404, {}, '/v1/run?x=1'],
    ['no protocol', 426, { 'x-runner-protocol': undefined }],
    ['another protocol', 426, { 'x-runner-protocol': '2' }],
    ['a transfer encoding', 400, { 'transfer-encoding': 'chunked' }],
    ['a content encoding', 400, { 'content-encoding': 'gzip' }],
    ['an expectation', 400, { expect: '100-continue' }],
    ['another content type', 400, { 'content-type': 'text/plain' }],
    ['no length', 400, { 'content-length': undefined }],
    ['a zero length', 400, { 'content-length': '0' }],
    ['a signed length', 400, { 'content-length': '+5' }],
    ['a hex length', 400, { 'content-length': '0x5' }],
    [
      'an oversized length',
      413,
      { 'content-length': String(MAX_REQUEST_BYTES + 1) },
    ],
    ['a short id', 400, { 'x-runner-id': 'ab' }],
    ['an upper-case digest', 400, { 'x-runner-digest': 'A'.repeat(64) }],
    ['a fractional expiry', 400, { 'x-runner-expires': '1.5' }],
    [
      'a padded signature',
      400,
      { 'x-runner-signature': `${'A'.repeat(86)}==` },
    ],
    ['an odd key id', 400, { 'x-runner-key': '../k' }],
  ])('refuses %s with %i', (_what, status, change, path = RUN_PATH) => {
    const h: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...signed(), ...change }))
      if (v !== undefined) h[k] = v;
    expect(read(h, path)).toBe(status);
  });

  it('refuses a repeated header and another method', () => {
    const h = distinct(signed());
    expect(
      readRequest('POST', RUN_PATH, { ...h, 'x-runner-id': ['a', 'b'] }),
    ).toBe(400);
    expect(readRequest('GET', RUN_PATH, h)).toBe(400);
  });

  it('cannot be confused by newlines: no signed part can hold one', () => {
    for (const name of ['x-runner-id', 'x-runner-digest', 'x-runner-key'])
      expect(read({ ...signed(), [name]: `${signed()[name]}\n` })).toBe(400);
    // The signature really covers the bytes: one signed by hand verifies.
    const r = read(signed()) as RunnerRequest;
    r.signature = sign(
      null,
      signedBytes({ ...r, audience: 'a' }),
      key.privateKey,
    ).toString('base64url');
    expect(ok(r)).toBe(true);
  });

  it('builds run bodies with the code first', () => {
    expect(
      JSON.parse(
        runBody('a"\\b', '{"record":null,"params":{},"data":{}}').toString(),
      ),
    ).toEqual({ code: 'a"\\b', record: null, params: {}, data: {} });
    expect(() => runBody('x', '[]')).toThrow(TypeError);
  });
});

describe('runner frames', () => {
  const framed = (text: string) =>
    Buffer.concat([replyHead(Buffer.byteLength(text)), Buffer.from(text)]);

  it('collects one reply however it is cut', () => {
    const bytes = framed('hello');
    for (let cut = 0; cut <= bytes.length; cut++) {
      const f = new ReplyFrame();
      f.push(bytes.subarray(0, cut));
      f.push(bytes.subarray(cut));
      expect(f.state).toBe('done');
      expect(Buffer.concat(f.body()).toString()).toBe('hello');
    }
    const f = new ReplyFrame();
    for (const b of bytes) f.push(Buffer.from([b]));
    expect(f.state).toBe('done');
  });

  it('is bad on an empty, oversized or overlong reply, and stays bad', () => {
    const over = Buffer.alloc(4);
    over.writeUInt32BE(MAX_REPLY_BYTES + 1);
    for (const bytes of [
      Buffer.alloc(4),
      over,
      Buffer.from([255, 255, 255, 255]),
      Buffer.concat([framed('ok'), Buffer.from('x')]),
    ]) {
      const f = new ReplyFrame().push(bytes);
      expect(f.state).toBe('bad');
      expect(f.push(framed('ok')).state).toBe('bad');
      expect(() => f.body()).toThrow();
    }
    const late = new ReplyFrame().push(framed('ok'));
    expect(late.state).toBe('done');
    expect(late.push(Buffer.from('x')).state).toBe('bad');
  });

  it('says which kind of request it is', () => {
    expect([...requestHead(RUN_PATH, 258)]).toEqual([KIND_RUN, 0, 0, 1, 2]);
    expect([...requestHead(CHECK_PATH, 1)]).toEqual([KIND_CHECK, 0, 0, 0, 1]);
  });
});
