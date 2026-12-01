// One slot: at most one live child, kept ready, used for one request, then
// killed and replaced. Everything a child writes is bytes to count. A slot is
// free again only once the launcher has confirmed that nothing of the old
// child is left.
import type { ChildProcess } from 'node:child_process';
import { READY, ReplyFrame, requestHead } from './frame.ts';
import { BOOT_MS, CALL_MS, EXIT_MS, MAX_BACKOFF_MS } from './limits.ts';
import type { RunnerPath } from './wire.ts';

export interface LaunchedChild {
  process: ChildProcess;
  /** The uid the child runs as; null in development mode. */
  uid: number | null;
}

/** How children are started, and how the last trace of one is removed. */
export interface Launcher {
  launch(): LaunchedChild;
  /**
   * The child itself is gone. Remove every process and file it may have left
   * and confirm it; throw when that cannot be confirmed (the runner then
   * stops). `'survivors'` means something had to be removed.
   */
  reap(child: LaunchedChild): Promise<'clean' | 'survivors'>;
}

export type Outcome =
  | { status: 200; body: Buffer[] }
  | { status: 502 }
  | { status: 504 };

export interface SlotEvents {
  /** A child died by a signal that was not ours, or left something behind. */
  crash(kind: string): void;
  /** Isolation can no longer be confirmed, or no child can ever start again. */
  fatal(kind: string): void;
}

export interface SlotTimes {
  bootMs?: number;
  callMs?: number;
  exitMs?: number;
  firstBackoffMs?: number;
}

type State = 'stopped' | 'starting' | 'idle' | 'reserved' | 'busy' | 'dying';

export interface Life {
  child: LaunchedChild;
  exited: Promise<void>;
  /** Bytes from the child while it has no request, and after the ready byte. */
  onData: (chunk: Buffer) => void;
  onExit: () => void;
}

/** The one child a request was promised; never a later one of the same slot. */
export interface Reservation {
  readonly life: Life;
}

/** Kill a child's whole process group, then the child itself. */
export function killChild(child: ChildProcess): void {
  if (!child.pid) return;
  for (const target of [-child.pid, child.pid])
    try {
      process.kill(target, 'SIGKILL');
    } catch {
      // Already gone.
    }
}

export class Slot {
  state: State = 'stopped';
  /** Consecutive children that never became ready. */
  failures = 0;
  private life: Life | undefined;
  private retry: NodeJS.Timeout | undefined;
  private stopping = false;
  private readonly launcher: Launcher;
  private readonly events: SlotEvents;
  private readonly times: Required<SlotTimes>;
  private closing: Promise<void> = Promise.resolve();

  constructor(launcher: Launcher, events: SlotEvents, times: SlotTimes = {}) {
    this.launcher = launcher;
    this.events = events;
    this.times = {
      bootMs: times.bootMs ?? BOOT_MS,
      callMs: times.callMs ?? CALL_MS,
      exitMs: times.exitMs ?? EXIT_MS,
      firstBackoffMs: times.firstBackoffMs ?? 100,
    };
  }

  /** Not serving and not about to: its last child never became ready. */
  get failing(): boolean {
    return this.failures > 0 || this.state === 'stopped';
  }

  start(): void {
    if (this.stopping || this.state !== 'stopped') return;
    this.state = 'starting';
    let child: LaunchedChild;
    try {
      child = this.launcher.launch();
    } catch (e) {
      this.state = 'stopped';
      if ((e as Error).name === 'UidsExhausted')
        this.events.fatal('uids_exhausted');
      else {
        this.failures++;
        this.again();
      }
      return;
    }
    const proc = child.process;
    const life: Life = {
      child,
      exited: new Promise<void>((resolve) => {
        // 'error' without a pid: it never started. 'exit' otherwise.
        proc.once('error', () => {
          if (proc.pid === undefined) resolve();
        });
        proc.once('exit', () => resolve());
      }),
      onData: () => {},
      onExit: () => {},
    };
    this.life = life;
    // A broken pipe to or from a dead child is expected, never an error here.
    proc.on('error', () => {});
    proc.stdin?.on('error', () => {});
    proc.stdout?.on('error', () => {});

    const boot = setTimeout(() => fail('boot_timeout'), this.times.bootMs);
    const fail = (_why: string) => {
      clearTimeout(boot);
      if (this.life !== life || this.state === 'dying') return;
      // Any end without a request counts, so a broken child is not respawned
      // in a tight loop.
      this.failures++;
      void this.retire(life);
    };
    life.onData = (chunk) => {
      // Exactly one ready byte, once; anything else is a broken child.
      if (
        this.state === 'starting' &&
        chunk.length === 1 &&
        chunk[0] === READY
      ) {
        clearTimeout(boot);
        this.failures = 0;
        this.state = 'idle';
        return;
      }
      fail('junk');
    };
    life.onExit = () => fail('exit');
    proc.stdout?.on('data', (chunk: Buffer) => life.onData(chunk));
    void life.exited.then(() => life.onExit());
  }

  /** Take the slot's ready child, or say that there is none. */
  reserve(): Reservation | undefined {
    if (this.state !== 'idle' || !this.life) return undefined;
    this.state = 'reserved';
    return { life: this.life };
  }

  /** Give back a reserved child that has seen no request byte. */
  release(held: Reservation): void {
    if (this.state === 'reserved' && this.life === held.life)
      this.state = 'idle';
  }

  /** Send the one request of the reserved child's life. */
  async run(
    held: Reservation,
    path: RunnerPath,
    body: readonly Buffer[],
  ): Promise<Outcome> {
    const { life } = held;
    // The child died while the body was on its way (a later one is not ours).
    if (this.state !== 'reserved' || this.life !== life) return { status: 502 };
    this.state = 'busy';
    const proc = life.child.process;
    const frame = new ReplyFrame();
    let timer: NodeJS.Timeout | undefined;
    const ended = await new Promise<'frame' | 'exit' | 'timeout'>((resolve) => {
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => resolve('timeout'), this.times.callMs);
      };
      life.onExit = () => resolve('exit');
      life.onData = (chunk) => {
        if (frame.push(chunk).state !== 'more') resolve('frame');
      };
      // One budget to take the input, the same again from its last byte.
      arm();
      const stdin = proc.stdin;
      if (!stdin?.writable) return resolve('exit');
      stdin.write(
        requestHead(
          path,
          body.reduce((n, b) => n + b.length, 0),
        ),
      );
      for (const part of body) stdin.write(part);
      stdin.write('', (e) => {
        if (!e && this.state === 'busy' && this.life === life) arm();
      });
    });
    clearTimeout(timer);
    // `exit` can be seen before the last bytes of the pipe are.
    if (ended === 'exit') await drained(proc);
    const settled = this.retire(life);
    // Bytes after the frame make it bad: keep counting until it is gone.
    life.onData = (chunk) => void frame.push(chunk);
    await settled;
    if (ended === 'timeout') return { status: 504 };
    return frame.state === 'done'
      ? { status: 200, body: frame.body() }
      : { status: 502 };
  }

  /** Kill the child, confirm nothing is left, then start the next one. */
  private retire(life: Life): Promise<void> {
    this.state = 'dying';
    this.closing = this.remove(life);
    return this.closing;
  }

  private async remove(life: Life): Promise<void> {
    const proc = life.child.process;
    life.onExit = () => {};
    life.onData = () => {};
    const already = proc.exitCode !== null || proc.signalCode !== null;
    if (!already) killChild(proc);
    const gone = await within(life.exited, this.times.exitMs);
    if (!gone) {
      this.events.fatal('child_not_killable');
      return;
    }
    await drained(proc);
    proc.stdin?.destroy();
    proc.stdout?.destroy();
    let left: 'clean' | 'survivors';
    try {
      left = await this.launcher.reap(life.child);
    } catch {
      this.events.fatal('reap');
      return;
    }
    if (left === 'survivors') this.events.crash('survivors');
    const signal = proc.signalCode;
    // SIGKILL is ours, unless the child was dead before we sent it.
    if (signal && (signal !== 'SIGKILL' || already)) this.events.crash(signal);
    this.life = undefined;
    this.state = 'stopped';
    if (this.failures > 0) this.again();
    else this.start();
  }

  private again(): void {
    if (this.stopping || this.retry) return;
    const wait = Math.min(
      this.times.firstBackoffMs * 2 ** Math.max(0, this.failures - 1),
      MAX_BACKOFF_MS,
    );
    this.retry = setTimeout(() => {
      this.retry = undefined;
      this.start();
    }, wait);
  }

  /** Kill the child at once, start nothing more and confirm nothing. */
  kill(): void {
    this.stopping = true;
    clearTimeout(this.retry);
    if (this.life) killChild(this.life.child.process);
  }

  /** Stop for good: kill what is left, start nothing more. */
  async stop(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.retry);
    if (this.life && this.state !== 'dying') await this.retire(this.life);
    else await this.closing;
  }
}

/** The child's output pipe has ended, or has had a short while to. */
async function drained(proc: ChildProcess): Promise<void> {
  const out = proc.stdout;
  if (!out || out.readableEnded || out.destroyed) return;
  await within(
    new Promise<void>((resolve) => {
      out.once('end', resolve);
      out.once('close', resolve);
    }),
    50,
  );
}

async function within(p: Promise<void>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([p.then(() => true as const), late]);
  } finally {
    clearTimeout(timer);
  }
}
