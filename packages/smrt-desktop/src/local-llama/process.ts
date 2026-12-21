import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, open, realpath, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';

export interface RuntimeRelease {
  executable: string;
  maxFileBytes?: number;
  verificationTimeoutMs?: number;
  files: Readonly<Record<string, string>>;
}

export async function verifyRuntimeFiles(
  binaryDirectory: string,
  pin: RuntimeRelease,
  signal: AbortSignal,
  destination?: string,
): Promise<void> {
  if (!isAbsolute(binaryDirectory))
    throw new Error('Invalid runtime directory.');
  const root = await realpath(binaryDirectory);
  const maxFileBytes = pin.maxFileBytes ?? 16 * 1024 ** 2;
  for (const [name, digest] of Object.entries(pin.files)) {
    signal.throwIfAborted();
    const source = await realpath(join(root, name));
    const info = await lstat(source);
    // Upstream loader aliases may resolve to other files in the release only.
    if (
      dirname(source) !== root ||
      !info.isFile() ||
      info.size > maxFileBytes
    ) {
      throw new Error('Invalid local inference runtime files.');
    }
    const path = destination && join(destination, name);
    const output = path ? await open(path, 'wx', 0o400) : undefined;
    try {
      const hash = createHash('sha256');
      let bytes = 0;
      // CUDA libraries can be hundreds of MiB. The private staged copy is
      // produced from the same bounded byte stream that is hashed.
      for await (const chunk of createReadStream(source, { signal })) {
        bytes += chunk.length;
        if (bytes > info.size || bytes > maxFileBytes) {
          throw new Error('Invalid local inference runtime files.');
        }
        hash.update(chunk);
        await output?.writeFile(chunk, { signal });
      }
      signal.throwIfAborted();
      if (bytes !== info.size || hash.digest('hex') !== digest) {
        throw new Error('Invalid local inference runtime files.');
      }
      if (name === pin.executable) await output?.chmod(0o500);
      await output?.close();
    } catch (error) {
      await output?.close().catch(() => {});
      if (output && path) await rm(path, { force: true });
      throw error;
    }
  }
}

export async function verifiedFirstShard(
  paths: readonly string[],
  names: readonly string[],
): Promise<string | undefined> {
  const first = paths[0];
  if (!first || paths.length !== names.length) return undefined;
  const directory = dirname(first);
  for (const [index, path] of paths.entries()) {
    if (
      !isAbsolute(path) ||
      dirname(path) !== directory ||
      basename(path) !== names[index] ||
      (await realpath(path)) !== path ||
      !(await lstat(path)).isFile()
    ) {
      return undefined;
    }
  }
  return first;
}

// A dedicated host Node process owns llama-server. The anonymous stdin pipe
// closes even if the sidecar is killed, so the watchdog can reap its child and
// clean the private socket without relying on a parent exit handler.
const WATCHDOG = `
const { spawn } = require('node:child_process');
const { rm } = require('node:fs/promises');
const [directory, executable, ...args] = process.argv.slice(1);
const server = spawn(executable, args, {
  cwd: directory,
  env: { HOME: directory, TMPDIR: directory },
  stdio: 'ignore',
});
let killTimer;
function stop() {
  if (killTimer) return;
  server.kill('SIGTERM');
  killTimer = setTimeout(() => server.kill('SIGKILL'), 1500);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.stdin.on('end', stop);
process.stdin.on('error', stop);
process.stdin.resume();
server.on('error', () => { process.exitCode = 1; });
server.on('close', async () => {
  process.stdin.destroy();
  clearTimeout(killTimer);
  try {
    await rm(directory, { recursive: true, force: true });
  } catch {
    process.exitCode = 1;
  }
});
`;

export function supervise(
  directory: string,
  executable: string,
  args: string[],
): ChildProcess {
  const child = spawn(
    process.execPath,
    [
      '--input-type=commonjs',
      '-e',
      WATCHDOG,
      '--',
      directory,
      executable,
      ...args,
    ],
    {
      cwd: directory,
      env: {},
      stdio: ['pipe', 'ignore', 'ignore'],
    },
  );
  child.stdin?.on('error', () => {});
  return child;
}
