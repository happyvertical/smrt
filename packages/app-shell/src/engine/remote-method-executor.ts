// The remote method executor (S3, refs #5597, #5183): method code runs in a
// method runner outside this process (agents/method-runner.md), which holds
// no secret and no database login. This is the engine's side of that wire.
//
// Rules this file keeps:
//   - Every request is signed (Ed25519, runner protocol 1) with a fresh id,
//     one request per connection (`Connection: close`).
//   - The runner is treated as compromised. Its reply must be status 200 with
//     the protocol, the request id and the request digest echoed and the exact
//     content type; it is read as a stream and cut off at 2 MiB BEFORE any
//     parse; then the caller reads the text with `parseMethodReply`. Anything
//     else is `method_runner_unavailable`, thrown before any snapshot or write.
//   - Only 429 ("no free slot, nothing ran") is retried, with jitter, inside
//     the call's total budget, and it never counts toward the breaker.
//   - Slots (`MethodSlots`, S2) are the host's to reserve BEFORE a worker call.
//     This executor owns the pool, the breaker, the deadlines and the drain.
//   - There is no in-process fallback, ever: a failure is a refusal.

import type { KeyObject } from 'node:crypto';
import { randomInt } from 'node:crypto';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { AppError, EngineError } from './errors.ts';
import { safeSandboxText } from './method-bounds.ts';
import { type BreakerState, CircuitBreaker } from './method-breaker.ts';
import {
  type MethodExecutor,
  MethodRunnerBusyError,
  type MethodRunRequest,
  methodRunnerUnavailable,
} from './method-executor.ts';
import { type MethodSlotOptions, MethodSlots } from './method-slots.ts';
import {
  CHECK_PATH,
  checkBody,
  MAX_REPLY_BYTES,
  MAX_REQUEST_BYTES,
  RUN_PATH,
  RUNNER_PROTOCOL,
  type RunnerPath,
  runBody,
  signRequest,
} from './method-wire.ts';

/** Longest one request to the runner may take (ms). */
export const DEFAULT_CALL_TIMEOUT_MS = 1500;
/** Longest a call may take in all, retries included, from its slot (ms). */
export const DEFAULT_TOTAL_MS = 4000;
/** The most codes, and characters, one check may carry (the import cap). */
export const MAX_CHECK_CODES = 200;
export const MAX_CHECK_CHARS = 200_000;
/** The first retry waits 50-100 ms; each next one doubles, to at most 400-800 ms. */
const RETRY_FIRST_MS = 100;
const RETRY_CAP_MS = 800;

/**
 * How long to wait before retry number `attempt` (0 first) after a 429: capped
 * exponential backoff with jitter between half the step and the step, so a
 * runner that stays full is asked about eight times in a 4 s budget, not
 * dozens, and engine processes do not retry in step.
 */
export function retryDelay(
  attempt: number,
  random: (min: number, max: number) => number = randomInt,
): number {
  const step = Math.min(
    RETRY_CAP_MS,
    RETRY_FIRST_MS * 2 ** Math.min(attempt, 8),
  );
  return random(Math.ceil(step / 2), step + 1);
}

export interface RemoteMethodExecutorOptions {
  /** The runner's base URL: `http(s)://host[:port]`. */
  url: string;
  /** The runner's configured name; part of every signature. */
  audience: string;
  /** Ed25519 private keys by key id (one signs, a second is staged for rotation). */
  keys: ReadonlyMap<string, KeyObject>;
  /** The key id that signs. Default: the first. */
  keyId?: string;
  /** Slot pool: an instance, or its options (default 2 in all, 1 per tenant). */
  slots?: MethodSlots | MethodSlotOptions;
  callTimeoutMs?: number;
  totalMs?: number;
  breaker?: { threshold?: number; openMs?: number };
  /** Test seams. */
  now?: () => number;
  retryDelayMs?: (attempt: number) => number;
  /** Told when the breaker changes state (logs, metrics). */
  onBreaker?: (state: BreakerState) => void;
}

export interface RemoteExecutorMetrics {
  /** Calls started (`run` and `check`). */
  calls: number;
  /** Calls answered by the runner with a reply that passed the transport checks. */
  answered: number;
  /** Calls that ended `method_runner_unavailable`. */
  unavailable: number;
  /** Calls refused busy: every runner slot taken for the whole budget. */
  busy: number;
  /** 429s met and retried. */
  retries: number;
  /** Replies refused: wrong status, echo, type, size or truncated. */
  rejectedReplies: number;
  /** Calls refused at once by an open circuit. */
  shortCircuited: number;
  breakerState: BreakerState;
  breakerOpened: number;
  inFlight: number;
  /** Time to answer, answered calls only: counts below 50 ms, 250 ms, 1 s, and above. */
  latency: [number, number, number, number];
}

/**
 * A request that failed. `runner`: the runner or the path to it misbehaved
 * (counts toward the breaker). `child`: one call's own child failed (502,
 * 504), which says nothing of the runner's health. `cancelled`: we gave up.
 */
class Failure extends Error {
  readonly kind: 'runner' | 'child' | 'cancelled';
  constructor(
    message: string,
    kind: 'runner' | 'child' | 'cancelled' = 'runner',
  ) {
    super(message);
    this.kind = kind;
  }
}

type Outcome = { busy: true } | { busy: false; text: string };

/** Ed25519 key objects from `id:pkcs8` pairs (base64url DER), at most two. */
export function parsePrivateKeys(
  text: string,
  createKey: (der: Buffer) => KeyObject,
): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>();
  for (const part of text.split(',')) {
    const at = part.indexOf(':');
    const id = part.slice(0, Math.max(at, 0));
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(id) || keys.has(id))
      throw new TypeError('method runner keys are id:key pairs');
    const b64 = part.slice(at + 1);
    if (!/^[A-Za-z0-9_-]{40,200}$/.test(b64))
      throw new TypeError('a method runner key is base64url PKCS#8');
    keys.set(id, createKey(Buffer.from(b64, 'base64url')));
  }
  if (keys.size > 2)
    throw new TypeError('at most two method runner keys can be set');
  return keys;
}

export class RemoteMethodExecutor implements MethodExecutor {
  readonly kind = 'remote' as const;
  readonly slots: MethodSlots;
  readonly totalMs: number;
  private readonly callTimeoutMs: number;
  private readonly target: URL;
  private readonly audience: string;
  private readonly keyId: string;
  private readonly privateKey: KeyObject;
  private readonly breaker: CircuitBreaker;
  /** Checks share one runner slot's worth of this process's attention. */
  private readonly checks = new MethodSlots({
    total: 1,
    perTenant: 1,
    queuePerTenant: 4,
    waitMs: 2000,
  });
  private readonly now: () => number;
  private readonly retryDelay: (attempt: number) => number;
  private draining = false;
  private readonly active = new Set<AbortController>();
  private idle: (() => void)[] = [];
  private readonly counters = {
    calls: 0,
    answered: 0,
    unavailable: 0,
    busy: 0,
    retries: 0,
    rejectedReplies: 0,
    shortCircuited: 0,
  };
  private readonly latency: [number, number, number, number] = [0, 0, 0, 0];

  constructor(o: RemoteMethodExecutorOptions) {
    let target: URL;
    try {
      target = new URL(o.url);
    } catch {
      throw new TypeError('the method runner URL is not a URL');
    }
    if (
      (target.protocol !== 'http:' && target.protocol !== 'https:') ||
      target.username ||
      target.password ||
      target.search ||
      target.hash ||
      target.pathname !== '/'
    )
      throw new TypeError(
        'the method runner URL must be http(s)://host[:port] with nothing else',
      );
    this.target = target;
    this.audience = o.audience;
    const keyId = o.keyId ?? [...o.keys.keys()][0];
    const privateKey = keyId === undefined ? undefined : o.keys.get(keyId);
    if (!keyId || !privateKey)
      throw new TypeError('the method runner has no signing key');
    this.keyId = keyId;
    this.privateKey = privateKey;
    // A signature that cannot be made is found now, not on the first call.
    signRequest({
      audience: o.audience,
      keyId,
      privateKey,
      path: RUN_PATH,
      body: Buffer.from('{}'),
    });
    this.callTimeoutMs = o.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
    this.totalMs = o.totalMs ?? DEFAULT_TOTAL_MS;
    for (const [k, v] of Object.entries({
      callTimeoutMs: this.callTimeoutMs,
      totalMs: this.totalMs,
    }))
      if (!Number.isInteger(v) || v < 1)
        throw new RangeError(
          `method runner option ${k} must be a whole number`,
        );
    this.slots =
      o.slots instanceof MethodSlots ? o.slots : new MethodSlots(o.slots);
    this.now = o.now ?? Date.now;
    this.retryDelay = o.retryDelayMs ?? ((attempt) => retryDelay(attempt));
    this.breaker = new CircuitBreaker({
      ...o.breaker,
      now: this.now,
      onChange: o.onBreaker,
    });
  }

  metrics(): RemoteExecutorMetrics {
    return {
      ...this.counters,
      breakerState: this.breaker.state,
      breakerOpened: this.breaker.opened,
      inFlight: this.active.size,
      latency: [...this.latency],
    };
  }

  preflight(): void {
    if (this.draining) throw methodRunnerUnavailable('the server is stopping');
    if (this.breaker.isOpen()) {
      this.counters.shortCircuited++;
      throw methodRunnerUnavailable('the method runner is not answering');
    }
  }

  async check(codes: string[], signal?: AbortSignal) {
    if (!Array.isArray(codes) || !codes.length) return [];
    let chars = 0;
    for (const c of codes) {
      if (typeof c !== 'string') throw new TypeError('method code is text');
      chars += c.length;
    }
    if (codes.length > MAX_CHECK_CODES || chars > MAX_CHECK_CHARS)
      throw new EngineError(
        `too much method code to check at once (at most ${MAX_CHECK_CODES} methods and ${MAX_CHECK_CHARS} characters)`,
        'refused',
      );
    const lease = await this.checks.reserve('check', signal);
    try {
      const text = await this.call(CHECK_PATH, checkBody(codes), signal);
      return this.readProblems(text, codes.length);
    } finally {
      lease.release();
    }
  }

  async run(call: MethodRunRequest, signal?: AbortSignal): Promise<string> {
    let body: Buffer;
    try {
      body = runBody(call.code, call.inputJson);
    } catch {
      throw new AppError('method input could not be sent');
    }
    if (body.byteLength > MAX_REQUEST_BYTES)
      throw new AppError('there is too much data for a method to read');
    return this.call(RUN_PATH, body, signal);
  }

  /**
   * Stop taking calls, wait up to `ms` for those in flight, then cancel the
   * rest. Resolves with how many had to be cancelled.
   */
  async drain(ms = 5000): Promise<number> {
    this.draining = true;
    const end = this.now() + ms;
    while (this.active.size && this.now() < end)
      await new Promise<void>((r) => {
        this.idle.push(r);
        setTimeout(r, 25).unref?.();
      });
    const cut = this.active.size;
    for (const a of [...this.active]) a.abort();
    return cut;
  }

  // ---------- one call: attempts inside one budget ----------

  private async call(
    path: RunnerPath,
    body: Buffer,
    signal?: AbortSignal,
  ): Promise<string> {
    this.counters.calls++;
    if (this.draining)
      throw this.fail(methodRunnerUnavailable('the server is stopping'));
    const started = this.now();
    const deadline = started + this.totalMs;
    const own = new AbortController();
    this.active.add(own);
    const onAbort = () => own.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) own.abort();
    let saw429 = false;
    try {
      for (let attempt = 0; ; attempt++) {
        const left = deadline - this.now();
        if (own.signal.aborted || left <= 0)
          throw saw429
            ? this.busy()
            : this.fail(
                methodRunnerUnavailable(
                  signal?.aborted || own.signal.aborted
                    ? 'the call was cancelled or ran out of time'
                    : 'the call ran out of time',
                ),
              );
        if (!this.breaker.admit()) {
          this.counters.shortCircuited++;
          throw this.fail(
            methodRunnerUnavailable('the method runner is not answering'),
          );
        }
        let out: Outcome;
        try {
          out = await this.exchange(
            path,
            body,
            own.signal,
            Math.min(this.callTimeoutMs, left),
            left < this.callTimeoutMs,
          );
        } catch (e) {
          const kind = e instanceof Failure ? e.kind : 'runner';
          if (kind === 'runner') {
            this.breaker.failure();
            this.counters.rejectedReplies++;
          } else this.breaker.neutral();
          // Gave up (the budget or the caller) after only ever being told
          // "busy": that is busy, not an outage.
          throw saw429 && kind === 'cancelled'
            ? this.busy()
            : this.fail(methodRunnerUnavailable());
        }
        if (out.busy) {
          // Nothing ran. The runner is alive, so this proves nothing about it.
          this.breaker.neutral();
          saw429 = true;
          this.counters.retries++;
          await this.sleep(
            Math.min(
              this.retryDelay(attempt),
              Math.max(0, deadline - this.now()),
            ),
            own.signal,
          );
          continue;
        }
        this.breaker.success();
        this.counters.answered++;
        const took = this.now() - started;
        this.latency[took < 50 ? 0 : took < 250 ? 1 : took < 1000 ? 2 : 3]++;
        return out.text;
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      this.active.delete(own);
      if (!this.active.size) {
        const waiting = this.idle;
        this.idle = [];
        for (const w of waiting) w();
      }
    }
  }

  private fail(e: EngineError): EngineError {
    this.counters.unavailable++;
    return e;
  }

  private busy(): MethodRunnerBusyError {
    this.counters.busy++;
    return new MethodRunnerBusyError();
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted || ms <= 0) return resolve();
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        signal.removeEventListener('abort', done);
        resolve();
      }
      signal.addEventListener('abort', done, { once: true });
    });
  }

  // ---------- one request ----------

  private exchange(
    path: RunnerPath,
    body: Buffer,
    signal: AbortSignal,
    timeoutMs: number,
    budgetCut: boolean,
  ): Promise<Outcome> {
    const headers = signRequest({
      audience: this.audience,
      keyId: this.keyId,
      privateKey: this.privateKey,
      path,
      body,
    });
    const id = headers['x-runner-id'];
    const digest = headers['x-runner-digest'];
    const lib = this.target.protocol === 'https:' ? https : http;
    return new Promise<Outcome>((resolve, reject) => {
      let over = false;
      let req: ReturnType<typeof lib.request> | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const end = (err: Failure | null, out?: Outcome) => {
        if (over) return;
        over = true;
        if (timer) clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        if (err) {
          req?.destroy();
          reject(err);
        } else resolve(out as Outcome);
      };
      const onAbort = () => end(new Failure('cancelled', 'cancelled'));
      if (signal.aborted) return end(new Failure('cancelled', 'cancelled'));
      signal.addEventListener('abort', onAbort, { once: true });
      // Out of budget is the call's end, not proof the runner is slow.
      timer = setTimeout(
        () => end(new Failure('timed out', budgetCut ? 'cancelled' : 'runner')),
        timeoutMs,
      );
      try {
        req = lib.request(
          {
            protocol: this.target.protocol,
            hostname: this.target.hostname.replace(/^\[|\]$/g, ''),
            port: this.target.port || undefined,
            path,
            method: 'POST',
            agent: false,
            headers: { ...headers, connection: 'close' },
          },
          (res) => this.readReply(res, id, digest, req, end),
        );
      } catch {
        return end(new Failure('could not connect'));
      }
      req.on('error', () => end(new Failure('connection failed')));
      req.end(body);
    });
  }

  private readReply(
    res: IncomingMessage,
    id: string,
    digest: string,
    req: { destroy(): void } | undefined,
    end: (err: Failure | null, out?: Outcome) => void,
  ) {
    const status = res.statusCode ?? 0;
    // 429 is the one status that says "nothing ran, try again".
    if (status === 429) {
      // Whatever body it has is not read: close, so a hostile one cannot keep
      // a socket reading after the call has moved on.
      res.destroy();
      req?.destroy();
      return end(null, { busy: true });
    }
    const one = (name: string) => {
      const v = res.headers[name];
      return typeof v === 'string' ? v : '';
    };
    const clean =
      status === 200 &&
      one('x-runner-protocol') === RUNNER_PROTOCOL &&
      one('x-runner-id') === id &&
      one('x-runner-digest') === digest &&
      one('content-type') === 'application/json' &&
      !res.headers['content-encoding'] &&
      !res.headers.location;
    if (!clean) {
      res.destroy();
      req?.destroy();
      // A child's own failure (502, 504) says nothing of the runner's health;
      // one tenant's code must never open the circuit for the others.
      return end(
        new Failure(
          `status ${status}`,
          status === 502 || status === 504 ? 'child' : 'runner',
        ),
      );
    }
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (c: Buffer) => {
      size += c.length;
      // Ignores content-length: the stream itself is what is counted.
      if (size > MAX_REPLY_BYTES) {
        end(new Failure('the reply is too large'));
        res.destroy();
        req?.destroy();
      } else chunks.push(c);
    });
    res.on('error', () => end(new Failure('the reply broke off')));
    res.on('close', () => {
      if (!res.complete) return end(new Failure('the reply broke off'));
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(
          Buffer.concat(chunks),
        );
      } catch {
        return end(new Failure('the reply is not text'));
      }
      if (!text) return end(new Failure('the reply is empty'));
      end(null, { busy: false, text });
    });
  }

  /** The reply to a check: `{ok:true,problems:[string|null,...]}`, one per code. */
  private readProblems(text: string, n: number): (string | null)[] {
    let v: unknown;
    try {
      v = JSON.parse(text);
    } catch {
      throw this.fail(methodRunnerUnavailable('unreadable reply'));
    }
    const o = v as { ok?: unknown; problems?: unknown };
    if (
      !v ||
      typeof v !== 'object' ||
      Array.isArray(v) ||
      Object.keys(v).sort().join(',') !== 'ok,problems' ||
      o.ok !== true ||
      !Array.isArray(o.problems) ||
      o.problems.length !== n ||
      !o.problems.every((p) => p === null || typeof p === 'string')
    )
      throw this.fail(methodRunnerUnavailable('unexpected reply'));
    return (o.problems as (string | null)[]).map((p) =>
      p === null ? null : safeSandboxText(p),
    );
  }
}
