// A stand-in method runner for the engine's remote executor tests: a real HTTP
// server that verifies every request exactly as the real supervisor does (the
// shared `wire.ts`) and then does whatever a test scripts. It runs no method
// code and loads no sandbox. It can also misbehave: wrong echo, slow drip,
// endless stream, reset, truncation.
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  isAuthentic,
  MAX_REQUEST_BYTES,
  RUNNER_PROTOCOL,
  readRequest,
  type RunnerRequest,
} from '../../src/runner/wire.ts';

export const AUDIENCE = 'runner.test';

export function signingKey(id = 'k1') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { id, publicKey, privateKey };
}

/** What a scripted handler sees of an authenticated request. */
export interface Seen {
  path: string;
  id: string;
  digest: string;
  keyId: string;
  body: string;
  /** The parsed body when it is JSON (a test's own code, not the engine's). */
  json: Record<string, unknown> | null;
}

export type Action =
  | {
      reply: string | Buffer;
      status?: number;
      headers?: Record<string, string>;
    }
  | { status: number; headers?: Record<string, string> }
  /** This status with an endless body (a hostile 429, say). */
  | { status: number; endlessBody: true }
  /** Close the connection with no reply at all. */
  | { destroy: true }
  /** Send headers and part of a body, then reset. */
  | { truncate: string }
  /** Reply 200 with the echo, one byte every `ms`, forever. */
  | { drip: number }
  /** Reply 200 with the echo and an endless body of `{`, as fast as it is read. */
  | { endless: true }
  /** Accept the request and never answer. */
  | { hang: true };

export type Script = (seen: Seen, n: number) => Action | Promise<Action>;

/** Poll until `ok`, or fail after `ms`: tests wait for a state, never for a time. */
export async function eventually(
  what: string,
  ok: () => boolean,
  ms = 15_000,
) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** `{"ok":true,"result":...,"writes":[...]}` */
export const okReply = (result: unknown = 1, writes: unknown[] = []) =>
  JSON.stringify({ ok: true, result, writes });

export class FakeRunner {
  readonly server: Server;
  readonly keys: Map<string, KeyObject>;
  readonly audience: string;
  /** Authenticated requests, in order. */
  readonly seen: Seen[] = [];
  /** Requests refused before the script (401 and the like), by status. */
  readonly refused: number[] = [];
  /** Open sockets, to cut. */
  private readonly sockets = new Set<import('node:net').Socket>();
  /** Bytes written by an `endless` action. */
  bytesSent = 0;
  /** Bytes the server had written on each endless response's socket when it closed. */
  readonly perResponse: number[] = [];
  script: Script = () => ({ reply: okReply() });
  /** The first N authenticated requests answer 429 (nothing ran). */
  busyFirst = 0;
  /** More than this many requests at once answer 429, as the runner's slots do. */
  maxConcurrent = Infinity;
  running = 0;
  /** This runner's clock is this far ahead of the engine's (ms). */
  clockSkewMs = 0;
  private count = 0;
  port = 0;

  /** The next `n` authenticated requests answer 429. */
  busyNext(n: number) {
    this.busyFirst = this.count + n;
  }

  constructor(publicKeys: Map<string, KeyObject>, audience = AUDIENCE) {
    this.keys = publicKeys;
    this.audience = audience;
    this.server = createServer((req, res) => void this.handle(req, res));
    this.server.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = (this.server.address() as AddressInfo).port;
    return this.url;
  }

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  /** Cut every open connection (the runner was killed). */
  kill() {
    for (const s of this.sockets) s.destroy();
  }

  async stop() {
    this.kill();
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  private status(res: ServerResponse, status: number) {
    this.refused.push(status);
    res.writeHead(status, {
      'x-runner-protocol': RUNNER_PROTOCOL,
      'content-length': 0,
    });
    res.end();
  }

  /** Write spaces for as long as the other side reads. */
  private pump(res: ServerResponse) {
    const socket = res.socket;
    res.on('close', () => this.perResponse.push(socket?.bytesWritten ?? 0));
    const chunk = Buffer.alloc(64 * 1024, 0x20);
    const go = () => {
      while (!res.destroyed) {
        this.bytesSent += chunk.length;
        if (!res.write(chunk)) return void res.once('drain', go);
      }
    };
    go();
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const parsed: RunnerRequest | number = readRequest(
      req.method,
      req.url,
      Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [
          k,
          v === undefined ? undefined : Array.isArray(v) ? v : [v],
        ]),
      ),
    );
    if (typeof parsed === 'number') {
      req.resume();
      return this.status(res, parsed);
    }
    if (!isAuthentic(
        parsed,
        this.keys,
        this.audience,
        Date.now() + this.clockSkewMs,
      )) {
      req.resume();
      return this.status(res, 401);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_REQUEST_BYTES) return this.status(res, 413);
      chunks.push(c as Buffer);
    }
    const bytes = Buffer.concat(chunks);
    if (createHash('sha256').update(bytes).digest('hex') !== parsed.digest)
      return this.status(res, 401);
    const body = bytes.toString('utf8');
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(body);
    } catch {
      /* a test's body */
    }
    const seen: Seen = {
      path: parsed.path,
      id: parsed.id,
      digest: parsed.digest,
      keyId: parsed.keyId,
      body,
      json,
    };
    this.seen.push(seen);
    const n = this.count++;
    if (n < this.busyFirst || this.running >= this.maxConcurrent)
      return this.status(res, 429);
    this.running++;
    res.on('close', () => this.running--);
    const action = await this.script(seen, n);
    const echo = {
      'x-runner-protocol': RUNNER_PROTOCOL,
      'x-runner-id': seen.id,
      'x-runner-digest': seen.digest,
      'content-type': 'application/json',
    };
    if ('endlessBody' in action) {
      res.writeHead(action.status, { 'x-runner-protocol': RUNNER_PROTOCOL });
      return this.pump(res);
    }
    if ('destroy' in action) return res.socket?.destroy();
    if ('hang' in action) return;
    if ('truncate' in action) {
      res.writeHead(200, {
        ...echo,
        'content-length': action.truncate.length + 100,
      });
      res.write(action.truncate);
      // Let the bytes out before the reset.
      return void setTimeout(() => res.socket?.destroy(), 20);
    }
    if ('drip' in action) {
      res.writeHead(200, echo);
      const t = setInterval(() => res.write(' '), action.drip);
      res.on('close', () => clearInterval(t));
      return;
    }
    if ('endless' in action) {
      res.writeHead(200, echo);
      return this.pump(res);
    }
    const headers =
      'reply' in action
        ? { ...echo, ...action.headers }
        : { 'x-runner-protocol': RUNNER_PROTOCOL, ...action.headers };
    res.writeHead(action.status ?? 200, headers);
    res.end('reply' in action ? action.reply : '');
  }
}
