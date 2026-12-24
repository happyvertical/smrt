import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import type { ModelBankDownload } from '../model-bank/index.js';

const MAX_WAIT_MS = 60_000;
/** Before any new byte: a computer that is offline is told so promptly. */
const FIRST_TRIES = 4;
/** Tries without a new byte once the transfer has worked: about a day. */
const LATER_TRIES = 24 * 60;

/** A dropped connection or a busy server, never a bad file, URL or disk. */
function isInterruption(error: unknown): boolean {
  const { code, message } = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
  };
  if (code === 'network') return true;
  return (
    code === 'http' && /\bHTTP (?:408|429|5\d\d)\b/.test(String(message ?? ''))
  );
}

/**
 * Lets a download of many hours outlive sleep and lost connections: the
 * adapter keeps the bytes it has and resumes them, so an interruption is tried
 * again until the file is complete or the owner cancels. Only a byte beyond
 * the furthest one reached counts as progress, so a server that always starts
 * over cannot keep this going for ever.
 */
export function untilComplete(
  download: (input: ModelBankDownload) => Promise<unknown>,
  wait: (ms: number, signal: AbortSignal) => Promise<unknown> = (ms, signal) =>
    delay(ms, undefined, { signal }),
): (input: ModelBankDownload) => Promise<unknown> {
  return async (input) => {
    // Bytes kept from an earlier attempt are reported with the first new one.
    let furthest = 0;
    let working = false;
    let tries = 0;
    for (;;) {
      try {
        return await download({
          ...input,
          onProgress(progress) {
            if (progress.bytesWritten > furthest) {
              furthest = progress.bytesWritten;
              working = true;
              tries = 0;
            }
            input.onProgress(progress);
          },
        });
      } catch (error) {
        input.signal.throwIfAborted();
        tries += 1;
        if (
          !isInterruption(error) ||
          tries >= (working ? LATER_TRIES : FIRST_TRIES)
        )
          throw error;
        await wait(
          Math.min(1000 * 2 ** (tries - 1), MAX_WAIT_MS),
          input.signal,
        );
      }
    }
  };
}

/**
 * Keeps a plugged-in Mac from sleeping until released. On battery macOS
 * ignores it, and the download resumes when the computer wakes. The helper
 * ends with this process, so a crash cannot leave the Mac awake.
 */
export function keepAwake(): () => void {
  if (process.platform !== 'darwin') return () => {};
  try {
    const child = spawn(
      '/usr/bin/caffeinate',
      ['-s', '-w', String(process.pid)],
      { stdio: 'ignore', env: {} },
    );
    child.on('error', () => {});
    child.unref();
    return () => {
      child.kill();
    };
  } catch {
    return () => {};
  }
}
