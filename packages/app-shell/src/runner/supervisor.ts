// The runner's HTTP side. It authenticates a request from its headers, holds
// the body as bytes, checks their digest, hands them to a child and returns
// the child's bytes. It never parses, decodes or logs a body, in either
// direction: no JSON.parse, no toString, no method code anywhere in this
// process (the bundle test enforces it).
import { createHash, type KeyObject } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import {
  BODY_MS,
  DRAIN_MS,
  MAX_CONNECTIONS,
  RECYCLE_AGE_MS,
  RECYCLE_CALLS,
  REPLY_MS,
  SLOTS,
} from './limits.ts';
import { type Launcher, Slot, type SlotTimes } from './slot.ts';
import {
  assertAudience,
  isAuthentic,
  RUNNER_PROTOCOL,
  type RunnerRequest,
  readRequest,
} from './wire.ts';

export type RunnerLog = (
  event: string,
  fields?: Record<string, string | number>,
) => void;

export interface SupervisorOptions {
  audience: string;
  keys: ReadonlyMap<string, KeyObject>;
  launcher: Launcher;
  /** Proves the isolation before anything is served; throws when it cannot. */
  selfTest: () => Promise<void>;
  /** The runner stopped: the process should end with this code. */
  onStop: (code: 0 | 1, reason: string) => void;
  log?: RunnerLog;
  /** Reported for alerting only. */
  version?: string;
  build?: string;
  slots?: number;
  now?: () => number;
  readyDelayMs?: number;
  bodyMs?: number;
  replyMs?: number;
  drainMs?: number;
  recycleCalls?: number;
  recycleAgeMs?: number;
  /** Keep serving after a child crash. Tests and development only. */
  keepAfterCrash?: boolean;
  times?: SlotTimes;
}

export class Supervisor {
  readonly server: Server;
  readonly slots: Slot[];
  private readonly o: SupervisorOptions;
  private readonly log: RunnerLog;
  private proven = false;
  private booted = false;
  private draining = false;
  private stopped = false;
  private inFlight = 0;
  private calls = 0;
  private crashes = 0;
  /** A child crashed: whatever ends the runner, it ends with 1. */
  private suspect = false;
  private readonly seen = new WeakSet<Socket>();
  private readonly sockets = new Set<Socket>();
  private age: NodeJS.Timeout | undefined;
  private idleWaiters: (() => void)[] = [];

  constructor(o: SupervisorOptions) {
    assertAudience(o.audience);
    if (!o.keys.size) throw new TypeError('a runner needs a public key');
    this.o = o;
    this.log = o.log ?? (() => {});
    const count = o.slots ?? SLOTS;
    this.slots = Array.from(
      { length: count },
      () =>
        new Slot(
          o.launcher,
          {
            crash: (kind) => this.crashed(kind),
            fatal: (kind) => this.fatal(kind),
          },
          o.times,
        ),
    );
    this.server = createServer(
      {
        maxHeaderSize: 8 * 1024,
        headersTimeout: 2_000,
        requestTimeout: 4_000,
        connectionsCheckingInterval: 500,
        insecureHTTPParser: false,
        requireHostHeader: true,
      },
      (req, res) => this.onRequest(req, res),
    );
    this.server.maxConnections = MAX_CONNECTIONS;
    // `Expect` is not part of the protocol; readRequest refuses it.
    for (const event of ['checkContinue', 'checkExpectation'] as const)
      this.server.on(event, (req, res) => this.onRequest(req, res));
    this.server.on('connect', (_req, socket) => socket.destroy());
    this.server.on('clientError', (_e, socket) => {
      if (socket.writable)
        socket.end(
          'HTTP/1.1 400 Bad Request\r\nconnection: close\r\ncontent-length: 0\r\n\r\n',
        );
      else socket.destroy();
    });
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('error', () => {});
      socket.once('close', () => this.sockets.delete(socket));
    });
  }

  /** Listen, then prove the isolation, then start the children. */
  async start(port: number, host: string): Promise<AddressInfo> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        this.server.off('error', reject);
        resolve();
      });
    });
    this.server.on('error', () => this.fatal('listener'));
    void this.prove();
    return this.server.address() as AddressInfo;
  }

  private async prove(): Promise<void> {
    try {
      await this.o.selfTest();
    } catch (e) {
      // Stays up and unready: nothing is ever run without the proof. The
      // message is this runner's own text, never a request's.
      this.log('self_test_failed', { reason: (e as Error).message });
      return;
    }
    if (this.draining) return;
    this.log('self_test_passed');
    if (this.o.readyDelayMs)
      await new Promise((r) => setTimeout(r, this.o.readyDelayMs));
    if (this.draining) return;
    this.proven = true;
    for (const slot of this.slots) slot.start();
    this.age = setTimeout(
      () => void this.drain(0, 'age'),
      this.o.recycleAgeMs ?? RECYCLE_AGE_MS,
    );
    this.age.unref();
  }

  /** Serving: proven, not draining, and a child is ready or at work. */
  get ready(): boolean {
    this.booted ||= this.slots.some((s) => s.state === 'idle');
    return (
      this.proven &&
      !this.draining &&
      this.booted &&
      this.slots.some((s) => !s.failing)
    );
  }

  private onRequest(req: IncomingMessage, res: ServerResponse): void {
    const { socket } = req;
    req.on('error', () => {});
    res.on('error', () => {});
    res.shouldKeepAlive = false;
    // One request per connection: a pipelined second one is dropped.
    if (this.seen.has(socket)) {
      socket.destroy();
      return;
    }
    this.seen.add(socket);
    const request = this.admit(req);
    if (typeof request === 'number') {
      this.reply(res, request);
      return;
    }
    void this.serve(req, res, request).catch(() => {
      this.fatal('serve');
    });
  }

  /** An authentic request, or the status that answers everything else. */
  private admit(req: IncomingMessage): RunnerRequest | number {
    if (req.method === 'GET' && req.url === '/healthz') return 200;
    if (req.method === 'GET' && req.url === '/readyz')
      return this.ready ? 200 : 503;
    const request = readRequest(req.method, req.url, req.headersDistinct);
    if (typeof request === 'number') return request;
    const now = (this.o.now ?? Date.now)();
    return isAuthentic(request, this.o.keys, this.o.audience, now)
      ? request
      : 401;
  }

  /** An authenticated request. Nothing of its body has been taken yet. */
  private async serve(
    req: IncomingMessage,
    res: ServerResponse,
    request: RunnerRequest,
  ): Promise<void> {
    if (!this.ready) return this.refuse(req, res, request, 503);
    let slot: Slot | undefined;
    let held: ReturnType<Slot['reserve']>;
    for (const candidate of this.slots) {
      held = candidate.reserve();
      if (held) {
        slot = candidate;
        break;
      }
    }
    if (!slot || !held) return this.refuse(req, res, request, 429);
    this.inFlight++;
    try {
      const body = await this.read(req, request, true);
      if (body === 'gone' || body === 'late' || body === 'altered') {
        slot.release(held);
        if (body !== 'gone') this.reply(res, body === 'late' ? 400 : 401);
        return;
      }
      this.calls++;
      const outcome = await slot.run(held, request.path, body);
      if (this.stopped) return;
      if (outcome.status === 200) this.deliver(res, request, outcome.body);
      else this.reply(res, outcome.status);
    } finally {
      this.inFlight--;
      if (this.calls >= (this.o.recycleCalls ?? RECYCLE_CALLS))
        void this.drain(0, 'calls');
      if (!this.inFlight) for (const w of this.idleWaiters.splice(0)) w();
    }
  }

  /**
   * Read exactly the declared bytes within the deadline, hashing them, and
   * compare the digest the signature covers. `keep` false only discards.
   */
  private read(
    req: IncomingMessage,
    request: RunnerRequest,
    keep: boolean,
  ): Promise<Buffer[] | 'gone' | 'late' | 'altered'> {
    return new Promise((resolve) => {
      const hash = createHash('sha256');
      const parts: Buffer[] = [];
      let received = 0;
      const timer = setTimeout(() => done('late'), this.o.bodyMs ?? BODY_MS);
      const done = (result: Buffer[] | 'gone' | 'late' | 'altered') => {
        clearTimeout(timer);
        req.off('data', onData);
        req.pause();
        resolve(result);
      };
      const onData = (chunk: Buffer) => {
        received += chunk.length;
        if (received > request.length) return done('altered');
        if (!keep) return;
        hash.update(chunk);
        parts.push(chunk);
      };
      req.on('data', onData);
      req.once('end', () => {
        if (!req.complete || received !== request.length) return done('gone');
        if (keep && hash.digest('hex') !== request.digest)
          return done('altered');
        done(parts);
      });
      req.once('close', () => {
        if (!req.complete) done('gone');
      });
    });
  }

  /**
   * Refuse an authenticated request. Its body is let go by first, so the
   * client reads the status instead of a reset connection.
   */
  private async refuse(
    req: IncomingMessage,
    res: ServerResponse,
    request: RunnerRequest,
    status: 429 | 503,
  ): Promise<void> {
    if ((await this.read(req, request, false)) !== 'gone')
      this.reply(res, status);
  }

  private about(): Record<string, string> {
    return {
      'x-runner-protocol': RUNNER_PROTOCOL,
      ...(this.o.version ? { 'x-runner-version': this.o.version } : {}),
      ...(this.o.build ? { 'x-runner-build': this.o.build } : {}),
    };
  }

  /** A status with an empty body. The connection ends with it. */
  private reply(res: ServerResponse, status: number): void {
    if (res.headersSent || res.destroyed) return;
    this.bound(res);
    res.writeHead(status, { ...this.about(), 'content-length': 0 });
    res.end(() => res.socket?.destroySoon());
  }

  /** The child's bytes, as they are. Every header is this process's own. */
  private deliver(
    res: ServerResponse,
    request: RunnerRequest,
    body: readonly Buffer[],
  ): void {
    if (res.headersSent || res.destroyed) return;
    this.bound(res);
    res.writeHead(200, {
      ...this.about(),
      'content-type': 'application/json',
      'x-content-type-options': 'nosniff',
      'x-runner-id': request.id,
      'x-runner-digest': request.digest,
      'content-length': body.reduce((n, b) => n + b.length, 0),
    });
    for (const part of body) res.write(part);
    res.end(() => res.socket?.destroySoon());
  }

  /** A client that does not take its reply is cut off. */
  private bound(res: ServerResponse): void {
    const { socket } = res;
    const timer = setTimeout(
      () => socket?.destroy(),
      this.o.replyMs ?? REPLY_MS,
    );
    timer.unref();
    res.once('close', () => clearTimeout(timer));
  }

  private crashed(kind: string): void {
    this.crashes++;
    this.log('runner_child_crash', { kind, count: this.crashes });
    if (this.o.keepAfterCrash) return;
    this.suspect = true;
    void this.drain(1, 'child_crash');
  }

  /** Isolation is in doubt: end at once, answering nothing more. */
  private fatal(reason: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.draining = true;
    clearTimeout(this.age);
    this.log('fatal', { reason });
    // The listener lasts as long as the process (see `drain`), which `onStop`
    // ends now: the container's teardown, not this process, ends any child
    // that SIGKILL did not.
    for (const socket of this.sockets) socket.destroy();
    for (const slot of this.slots) slot.kill();
    this.o.onStop(1, reason);
  }

  /** Take nothing new, finish what is running, then stop. */
  async drain(code: 0 | 1 = 0, reason = 'signal'): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    clearTimeout(this.age);
    this.log('draining', { reason });
    // The listener stays (it answers 503) until no child is left: a port that
    // is free while one lives could be taken by it, and the requests meant for
    // this runner with it.
    if (this.inFlight) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        new Promise<void>((resolve) => this.idleWaiters.push(resolve)),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, this.o.drainMs ?? DRAIN_MS);
        }),
      ]);
      clearTimeout(timer);
    }
    await Promise.all(this.slots.map((s) => s.stop()));
    if (this.stopped) return;
    this.server.close();
    // Replies already handed over get their time; nothing else keeps us.
    await Promise.all(
      [...this.sockets].map(
        (socket) =>
          new Promise<void>((resolve) => {
            socket.once('close', () => resolve());
            if (socket.destroyed || !socket.writableLength) {
              socket.destroySoon();
              resolve();
            }
          }),
      ),
    );
    if (this.stopped) return;
    this.stopped = true;
    const why = this.suspect ? 'child_crash' : reason;
    this.log('stopped', { reason: why });
    this.o.onStop(this.suspect ? 1 : code, why);
  }
}
