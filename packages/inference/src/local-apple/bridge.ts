import { spawn } from 'node:child_process';
import { isAbsolute } from 'node:path';
import {
  type AppleBridge,
  AppleFoundationModelsError,
  type AppleFoundationModelsErrorCode,
  MAX_TEXT_BYTES,
} from './provider.js';

const MAX_REPLY_BYTES = MAX_TEXT_BYTES * 6 + 1024;

export function privateAppleBridge(
  executable: string,
  deadlines = {
    status: 5_000,
    complete: 30_000,
  },
): AppleBridge {
  return async (request, signal) => {
    if (signal?.aborted) throw new AppleFoundationModelsError('cancelled');
    if (!isAbsolute(executable))
      throw new AppleFoundationModelsError('runtime-unavailable');
    return new Promise<unknown>((resolve, reject) => {
      // The supervisor supplies the absolute path. Request data goes only to stdin.
      const child = spawn(executable, [], {
        env: {},
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const chunks: Buffer[] = [];
      let length = 0;
      let failure: AppleFoundationModelsErrorCode | undefined;
      const stop = (code: AppleFoundationModelsErrorCode) => {
        failure ??= code;
        child.kill('SIGKILL');
      };
      const abort = () => stop('cancelled');
      const timer = setTimeout(
        () => stop('timeout'),
        deadlines[request.operation],
      );
      signal?.addEventListener('abort', abort, { once: true });
      child.on('error', () => {
        failure ??= 'runtime-unavailable';
      });
      child.stdin.on('error', () => stop('runtime-unavailable'));
      child.stdout.on('error', () => stop('runtime-unavailable'));
      child.stdout.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > MAX_REPLY_BYTES) stop('runtime-unavailable');
        else chunks.push(chunk);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (failure || code !== 0) {
          reject(
            new AppleFoundationModelsError(failure ?? 'runtime-unavailable'),
          );
          return;
        }
        try {
          const json = new TextDecoder('utf-8', { fatal: true }).decode(
            Buffer.concat(chunks),
          );
          resolve(JSON.parse(json));
        } catch {
          reject(new AppleFoundationModelsError('runtime-unavailable'));
        }
      });
      child.stdin.end(JSON.stringify(request));
    });
  };
}
