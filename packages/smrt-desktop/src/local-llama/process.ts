import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';

export interface RuntimeRelease {
  executable: string;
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
  for (const [name, digest] of Object.entries(pin.files)) {
    signal.throwIfAborted();
    const source = await realpath(join(root, name));
    const info = await lstat(source);
    // Upstream loader aliases may resolve to other files in the release only.
    if (
      dirname(source) !== root ||
      !info.isFile() ||
      info.size > 16 * 1024 ** 2
    ) {
      throw new Error('Invalid local inference runtime files.');
    }
    const bytes = await readFile(source, { signal });
    if (createHash('sha256').update(bytes).digest('hex') !== digest) {
      throw new Error('Invalid local inference runtime files.');
    }
    if (destination) {
      const path = join(destination, name);
      await writeFile(path, bytes, {
        mode: name === pin.executable ? 0o500 : 0o400,
        flag: 'wx',
        signal,
      });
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
