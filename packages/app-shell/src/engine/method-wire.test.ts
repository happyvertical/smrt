// The engine's request builder and the runner's verifier agree (the two halves
// of the wire live apart because the engine imports nothing outside engine/).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signingKey } from '../../test-support/runner/fake-runner.ts';
import * as runner from '../runner/wire.ts';
import * as engine from './method-wire.ts';

describe('engine and runner wire code agree', () => {
  it('constants and bodies are identical', () => {
    expect(engine.RUNNER_PROTOCOL).toBe(runner.RUNNER_PROTOCOL);
    expect(engine.RUN_PATH).toBe(runner.RUN_PATH);
    expect(engine.CHECK_PATH).toBe(runner.CHECK_PATH);
    expect(engine.MAX_REQUEST_BYTES).toBe(runner.MAX_REQUEST_BYTES);
    expect(engine.MAX_REPLY_BYTES).toBe(runner.MAX_REPLY_BYTES);
    expect(engine.MAX_LIFETIME_MS).toBe(runner.MAX_LIFETIME_MS);
    const input = '{"record":null,"params":{},"data":{}}';
    expect(
      engine
        .runBody('return "é";', input)
        .equals(runner.runBody('return "é";', input)),
    ).toBe(true);
    expect(
      engine.checkBody(['a', 'b']).equals(runner.checkBody(['a', 'b'])),
    ).toBe(true);
  });

  for (const path of [engine.RUN_PATH, engine.CHECK_PATH] as const)
    it(`a request signed here verifies there (${path})`, () => {
      const k = signingKey('k');
      const body = Buffer.from('{"code":"x"}');
      const headers = engine.signRequest({
        audience: 'a.b',
        keyId: 'k',
        privateKey: k.privateKey,
        path,
        body,
      });
      const lists = Object.fromEntries(
        Object.entries(headers).map(([n, v]) => [n, [v]]),
      );
      const parsed = runner.readRequest('POST', path, lists);
      expect(typeof parsed).not.toBe('number');
      if (typeof parsed === 'number') return;
      expect(parsed.digest).toBe(
        createHash('sha256').update(body).digest('hex'),
      );
      const keys = new Map([['k', k.publicKey]]);
      expect(runner.isAuthentic(parsed, keys, 'a.b', Date.now())).toBe(true);
      expect(runner.isAuthentic(parsed, keys, 'other', Date.now())).toBe(false);
      expect(runner.isAuthentic(parsed, keys, 'a.b', Date.now() + 60_000)).toBe(
        false,
      );
    });

  it('refuses what the runner would refuse', () => {
    const k = signingKey('k');
    const base = {
      audience: 'a',
      keyId: 'k',
      privateKey: k.privateKey,
      path: engine.RUN_PATH,
    } as const;
    expect(() =>
      engine.signRequest({ ...base, body: new Uint8Array() }),
    ).toThrow(RangeError);
    expect(() =>
      engine.signRequest({ ...base, audience: 'a b', body: Buffer.from('x') }),
    ).toThrow(TypeError);
    expect(() =>
      engine.signRequest({
        ...base,
        privateKey: k.publicKey,
        body: Buffer.from('x'),
      }),
    ).toThrow(TypeError);
  });
});
