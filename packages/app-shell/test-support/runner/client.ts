import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { request } from 'node:http';
import type { RunnerPath, SignOptions } from '../../src/runner/wire.ts';
import { RUN_PATH, signRequest } from '../../src/runner/wire.ts';

export const AUDIENCE = 'runner.test';

export function keyPair(id = 'k1') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'jwk' }).x as string;
  return { id, publicKey, privateKey, raw };
}

export interface Reply {
  status: number;
  headers: NodeJS.Dict<string | string[]>;
  body: string;
}

/** Send exactly these headers and bytes; `end` false leaves the body open. */
export function send(
  port: number,
  path: string,
  headers: Record<string, string>,
  body: Uint8Array | null,
  o: { method?: string; end?: boolean } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: o.method ?? 'POST',
        headers,
        agent: false,
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on('data', (b) => parts.push(b));
        res.on('error', reject);
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(parts).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    if (body) req.write(body);
    if (o.end !== false) req.end();
    else req.flushHeaders();
  });
}

export class Client {
  readonly port: number;
  readonly keyId: string;
  readonly privateKey: KeyObject;
  readonly audience: string;

  constructor(
    port: number,
    key: { id: string; privateKey: KeyObject },
    audience = AUDIENCE,
  ) {
    this.port = port;
    this.keyId = key.id;
    this.privateKey = key.privateKey;
    this.audience = audience;
  }

  sign(
    body: Uint8Array,
    path: RunnerPath = RUN_PATH,
    o: Partial<SignOptions> = {},
  ) {
    return signRequest({
      audience: this.audience,
      keyId: this.keyId,
      privateKey: this.privateKey,
      path,
      body,
      ...o,
    });
  }

  call(body: Uint8Array | string, path: RunnerPath = RUN_PATH): Promise<Reply> {
    const bytes = typeof body === 'string' ? Buffer.from(body) : body;
    return send(this.port, path, this.sign(bytes, path), bytes);
  }

  /**
   * Call, and again while no child is free (429) or ready (503): nothing ran.
   * A child whose own check takes too long on a loaded machine is replaced.
   */
  async patiently(body: Uint8Array | string, path: RunnerPath = RUN_PATH) {
    const end = Date.now() + 40_000;
    for (;;) {
      const reply = await this.call(body, path);
      if (![429, 503].includes(reply.status) || Date.now() > end) return reply;
      await new Promise((r) => setTimeout(r, 15));
    }
  }
}

export async function until(what: string, ok: () => boolean, ms = 20_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
