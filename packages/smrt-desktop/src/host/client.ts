/**
 * The sidecar's end of the private channel to the desktop wrapper
 * (`wrapper/src/host.rs` documents the frames).
 *
 * Keep this file free of imports other than `node:` modules and types: the
 * wrapper's Rust tests run it directly from source.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { isMainThread } from 'node:worker_threads';
import type { AcquireIdleSleepInhibition } from '../local-llama/idle-sleep.js';

const CHANNEL_ENV = 'SMRT_DESKTOP_HOST_CHANNEL';
const CHANNEL_VERSION = 'stdio-1';
const FRAME_PREFIX = '@smrt-desktop-host ';
/** One host per process, even when a build bundles this module twice. */
const SLOT = Symbol.for('@happyvertical/smrt-desktop/host');
const REPLY_TIMEOUT_MS = 15_000;
/** What the wrapper itself allows between its stop request and its kill. */
const FORCE_AFTER_MS = 10_000;

/**
 * - `host-unavailable`: not started by a wrapper that has this channel.
 * - `host-gone`: the wrapper process ended.
 * - `unsupported`: this system or window cannot provide the feature.
 * - `failed`: the operating system refused.
 * - `timeout`: the wrapper did not answer.
 * - `expired`: a folder pick was withdrawn or pushed out by newer ones.
 * - `invalid-request`: the wrapper did not accept the request.
 */
export type DesktopHostErrorCode =
  | 'host-unavailable'
  | 'host-gone'
  | 'unsupported'
  | 'failed'
  | 'timeout'
  | 'expired'
  | 'invalid-request';

export class DesktopHostError extends Error {
  readonly code: DesktopHostErrorCode;
  constructor(code: DesktopHostErrorCode, message: string) {
    super(message);
    this.name = 'DesktopHostError';
    this.code = code;
  }
}

/** Closing the dialog is a normal result. */
export type FolderPickResult =
  | { status: 'picked'; path: string }
  | { status: 'cancelled' };

export interface FolderPickOffer {
  /**
   * `href` of the link the owner clicks in the app's window. It works for one
   * click and only as a real click on an `<a>`; it grants nothing by itself.
   */
  href: string;
  /** Resolves when the owner chose or cancelled. Rejects `host-gone`, `expired` or `failed`. */
  result: Promise<FolderPickResult>;
  /** Drop an unused offer. `result` then rejects with `expired`. */
  withdraw(): void;
}

export interface DesktopHost {
  /** False when no wrapper is there, such as in development or a server deployment. */
  readonly available: boolean;
  /**
   * Keep the computer from idle-sleeping until the returned release runs. The
   * display may still turn off. Rejects with a `DesktopHostError` when the
   * system cannot do it; never resolves without an inhibitor held.
   */
  readonly acquireIdleSleep: AcquireIdleSleepInhibition;
  /** Prepare a native folder dialog for one click in the window. */
  offerFolderPick(options?: { title?: string }): Promise<FolderPickOffer>;
}

export interface DesktopHostOptions {
  /**
   * Stop the sidecar the way SIGTERM does. Runs once if the wrapper process
   * disappears. Default: run the registered SIGTERM listeners, or exit when
   * there are none.
   */
  onHostExit?: () => void | Promise<void>;
}

interface Frame {
  type?: string;
  token?: string;
  id?: string;
  ok?: boolean;
  code?: DesktopHostErrorCode;
  message?: string;
  ticket?: string;
  status?: string;
  path?: string;
}

interface Slot {
  host: DesktopHost;
  options: DesktopHostOptions;
}

const newName = () => randomBytes(16).toString('hex');
const unavailable = () =>
  new DesktopHostError(
    'host-unavailable',
    'This process was not started by a desktop wrapper with a host channel.',
  );
const hostGone = () =>
  new DesktopHostError('host-gone', 'The desktop wrapper has ended.');

/**
 * Connect to the wrapper that started this process. Call it first in the
 * sidecar's entry, on the main thread, before removing environment variables
 * and before starting work: from then on the sidecar also stops when the
 * wrapper is force-killed. Later calls return the same host.
 */
export function connectDesktopHost(
  options: DesktopHostOptions = {},
): DesktopHost {
  const slots = globalThis as { [SLOT]?: Slot };
  const existing = slots[SLOT];
  if (existing) {
    existing.options.onHostExit ??= options.onHostExit;
    return existing.host;
  }
  const slot: Slot = {
    options: { ...options },
    host: {
      available: false,
      acquireIdleSleep: async () => {
        throw unavailable();
      },
      offerFolderPick: async () => {
        throw unavailable();
      },
    },
  };
  if (isMainThread && process.env[CHANNEL_ENV] === CHANNEL_VERSION) {
    slot.host = connect(slot.options);
  }
  // A child process has other pipes: it must not believe it has this channel.
  if (isMainThread) delete process.env[CHANNEL_ENV];
  slots[SLOT] = slot;
  return slot.host;
}

function connect(options: DesktopHostOptions): DesktopHost {
  let gone = false;
  let welcome: (token: string) => void = () => {};
  const token = new Promise<string>((resolve) => {
    welcome = resolve;
  });
  const calls = new Map<
    string,
    { resolve(): void; reject(error: Error): void }
  >();
  const picks = new Map<
    string,
    { resolve(result: FolderPickResult): void; reject(error: Error): void }
  >();

  const call = (method: string, fields: Record<string, string>) =>
    new Promise<void>((resolve, reject) => {
      if (gone) return reject(hostGone());
      const id = newName();
      const timer = setTimeout(
        () =>
          settle.reject(
            new DesktopHostError(
              'timeout',
              'The desktop wrapper did not answer.',
            ),
          ),
        REPLY_TIMEOUT_MS,
      );
      const settle = {
        resolve() {
          clearTimeout(timer);
          calls.delete(id);
          resolve();
        },
        reject(error: Error) {
          clearTimeout(timer);
          calls.delete(id);
          reject(error);
        },
      };
      calls.set(id, settle);
      void token.then((value) => {
        const frame = JSON.stringify({ ...fields, token: value, id, method });
        // One write of one line: other output cannot land inside it.
        if (!gone) process.stdout.write(`${FRAME_PREFIX}${frame}\n`);
      });
    });

  const receive = (line: string) => {
    let frame: Frame;
    try {
      frame = JSON.parse(line) as Frame;
    } catch {
      return;
    }
    if (frame.type === 'hello' && frame.token) welcome(frame.token);
    else if (frame.type === 'reply' && frame.id) {
      const pending = calls.get(frame.id);
      if (frame.ok) pending?.resolve();
      else
        pending?.reject(
          new DesktopHostError(
            frame.code ?? 'failed',
            frame.message ?? 'The desktop wrapper refused the request.',
          ),
        );
    } else if (frame.type === 'folder-pick' && frame.ticket) {
      const pick = picks.get(frame.ticket);
      picks.delete(frame.ticket);
      if (frame.status === 'picked' && frame.path)
        pick?.resolve({ status: 'picked', path: frame.path });
      else if (frame.status === 'cancelled')
        pick?.resolve({ status: 'cancelled' });
      else if (frame.status === 'expired') pick?.reject(offerExpired());
      else
        pick?.reject(
          new DesktopHostError('failed', 'The chosen folder cannot be used.'),
        );
    }
  };

  const onGone = () => {
    if (gone) return;
    gone = true;
    for (const pending of [...calls.values(), ...picks.values()])
      pending.reject(hostGone());
    picks.clear();
    // The wrapper would kill the group after its grace period, and whatever is
    // left of it once the sidecar has exited. Nobody else is there to do it.
    process.once('exit', killProcessTree);
    setTimeout(() => {
      killProcessTree();
      process.exit(1);
    }, FORCE_AFTER_MS).unref();
    const stop =
      options.onHostExit ??
      (() => {
        if (!process.emit('SIGTERM', 'SIGTERM')) process.exit(0);
      });
    void (async () => stop())().catch((error) => {
      process.stderr.write(`${(error as Error)?.stack ?? error}\n`);
      process.exit(1);
    });
  };

  // Output pipes break with the wrapper. That must not crash an orderly stop.
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE' && error.code !== 'EOF') throw error;
    });
  }
  let buffered = '';
  const { stdin } = process;
  stdin.setEncoding('utf8');
  stdin.on('data', (chunk: string) => {
    const lines = (buffered + chunk).split('\n');
    buffered = lines.pop() ?? '';
    lines.forEach(receive);
  });
  for (const event of ['end', 'close', 'error']) stdin.once(event, onGone);
  // Watching the wrapper must not keep a finished sidecar alive.
  (stdin as { unref?: () => void }).unref?.();

  return {
    available: true,
    async acquireIdleSleep() {
      const lease = newName();
      const release = () => call('idle-sleep.release', { lease });
      try {
        await call('idle-sleep.acquire', { lease });
      } catch (error) {
        // The wrapper may still take it after a timeout.
        if ((error as DesktopHostError).code === 'timeout')
          release().catch(() => {});
        throw error;
      }
      let released: Promise<void> | undefined;
      return () => {
        // The job's own outcome matters more than a late answer here. The
        // lease also ends with this process.
        released ??= release().catch((error: DesktopHostError) => {
          if (error.code !== 'host-gone')
            process.emitWarning(
              `The idle-sleep lease was not released: ${error.message}`,
            );
        });
        return released;
      };
    },
    async offerFolderPick({ title } = {}) {
      const ticket = newName();
      const result = new Promise<FolderPickResult>((resolve, reject) => {
        picks.set(ticket, { resolve, reject });
      });
      // The caller may never await it.
      result.catch(() => {});
      try {
        await call('folder.offer', { ticket, ...(title ? { title } : {}) });
      } catch (error) {
        picks.delete(ticket);
        throw error;
      }
      return {
        href: `smrt-desktop-action://pick-folder/?ticket=${ticket}`,
        result,
        withdraw() {
          const pick = picks.get(ticket);
          if (!pick) return;
          picks.delete(ticket);
          pick.reject(offerExpired());
          call('folder.withdraw', { ticket }).catch(() => {});
        },
      };
    },
  };
}

const offerExpired = () =>
  new DesktopHostError('expired', 'The folder pick is no longer offered.');

/** Force-kill this process and everything it started. Synchronous. */
function killProcessTree(): void {
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot ?? 'C:\\Windows';
    spawnSync(
      join(root, 'System32', 'taskkill.exe'),
      ['/PID', String(process.pid), '/T', '/F'],
      { stdio: 'ignore', timeout: 5_000, windowsHide: true },
    );
    return;
  }
  try {
    // Fails unless this process leads its own group, as the wrapper starts it.
    process.kill(-process.pid, 'SIGKILL');
  } catch {
    // Not a group leader: there is no group that is ours to end.
  }
}
