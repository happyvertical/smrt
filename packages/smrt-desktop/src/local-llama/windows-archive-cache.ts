import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, open, readdir, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, win32 } from 'node:path';
import type { ModelBank, ModelPackManifest } from '../model-bank/index.js';
import { inspect } from '../model-bank/storage.js';
import { verifiedFirstShard, verifyRuntimeFiles } from './process.js';
import {
  type LlamaAccelerator,
  selectLlamaRuntimeArchive,
} from './runtime-archives.js';
import {
  WINDOWS_LLAMA_RUNTIME_MEMBERS,
  type WindowsRuntimeMember,
} from './windows-pins.js';

type MemberSource = (
  archive: string,
  member: string,
  signal: AbortSignal,
) => AsyncIterable<Buffer>;

class ArchiveCacheError extends Error {}

class ArchiveCacheCancelledError extends ArchiveCacheError {
  override name = 'AbortError';
  constructor() {
    super('Windows runtime archive extraction cancelled.');
  }
}

/** bsdtar writes only one exact compiled ZIP member to stdout. It receives no
 * extraction directory and never determines a destination filesystem path. */
export function tarMemberSource(
  executable: string,
  env: NodeJS.ProcessEnv,
): MemberSource {
  if (!isAbsolute(executable))
    throw new ArchiveCacheError('Invalid archive extraction executable.');
  return async function* (archive, member, signal) {
    const child = spawn(executable, ['-xOf', archive, '--', member], {
      cwd: dirname(executable),
      env,
      signal,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const completed = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => {
        if (code === 0) resolve();
        else
          reject(
            new ArchiveCacheError('Runtime archive member extraction failed.'),
          );
      });
    });
    // The process can fail before its stdout async iterator completes.
    void completed.catch(() => {});
    try {
      for await (const chunk of child.stdout) yield chunk;
      await completed;
    } finally {
      if (child.exitCode === null) child.kill();
      await completed.catch(() => {});
    }
  };
}

async function matchesCache(
  directory: string,
  members: readonly WindowsRuntimeMember[],
  signal: AbortSignal,
): Promise<boolean> {
  try {
    const entries = await readdir(directory);
    if (entries.length !== members.length) return false;
    for (const member of members) {
      const info = await lstat(join(directory, member.name));
      if (!info.isFile() || info.nlink !== 1 || info.size !== member.bytes)
        return false;
    }
    await verifyRuntimeFiles(
      directory,
      {
        executable: 'llama-server.exe',
        maxFileBytes: Math.max(...members.map((member) => member.bytes)),
        files: Object.fromEntries(
          members.map((member) => [member.name, member.sha256]),
        ),
      },
      signal,
    );
    return true;
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

async function extractMember(
  directory: string,
  archive: string,
  member: WindowsRuntimeMember,
  source: MemberSource,
  signal: AbortSignal,
): Promise<void> {
  const output = await open(join(directory, member.name), 'wx', 0o600);
  try {
    let bytes = 0;
    const hash = createHash('sha256');
    for await (const chunk of source(archive, member.name, signal)) {
      signal.throwIfAborted();
      bytes += chunk.length;
      if (bytes > member.bytes)
        throw new ArchiveCacheError('Invalid runtime archive member size.');
      hash.update(chunk);
      await output.writeFile(chunk, { signal });
    }
    signal.throwIfAborted();
    if (bytes !== member.bytes || hash.digest('hex') !== member.sha256) {
      throw new ArchiveCacheError('Invalid runtime archive member integrity.');
    }
  } finally {
    await output.close();
  }
}

// A private installed archive binding already has a single sidecar owner.
// Concurrent requests for the same derived cache share the first attempt.
const preparing = new Map<string, Promise<string>>();
const CACHE_NAME = 'runtime-cache-v1';
const STAGE_PREFIX = 'runtime-cache-stage-';
// Match app-runtime's Windows path budget; do not rely on OS long-path policy.
const WINDOWS_PATH_BUDGET = 240;

export function windowsRuntimePathsFit(
  root: string,
  archives: readonly string[],
  members: readonly WindowsRuntimeMember[],
): boolean {
  const stage = win32.join(root, `${STAGE_PREFIX}XXXXXX`);
  const cache = win32.join(root, CACHE_NAME);
  return [
    ...archives,
    ...members.flatMap(({ name }) => [
      win32.join(cache, name),
      win32.join(stage, name),
    ]),
  ].every((path) => path.length <= WINDOWS_PATH_BUDGET);
}

async function prepareCache(
  bank: Pick<ModelBank, 'resolveInstalled'>,
  pack: ModelPackManifest,
  members: readonly WindowsRuntimeMember[],
  source: MemberSource,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  const archives = await bank.resolveInstalled(pack.target.id, {
    expected: pack,
    signal,
  });
  const first =
    archives &&
    (await verifiedFirstShard(
      archives,
      pack.files.map((file) => file.name),
    ));
  if (!first || !archives)
    throw new ArchiveCacheError('Verified runtime archives are unavailable.');
  // The enclosing installed directory is already keyed to the exact archive
  // binding. A second digest directory only lengthens Windows loader paths.
  const root = dirname(first);
  if (
    process.platform === 'win32' &&
    !windowsRuntimePathsFit(root, archives, members)
  ) {
    throw new ArchiveCacheError(
      'Windows runtime archive path exceeds the supported limit.',
    );
  }
  const cache = join(root, CACHE_NAME);
  const active = preparing.get(cache);
  if (active) return active;
  const operation = (async () => {
    const current = await inspect(cache);
    if (current && !current.isDirectory())
      throw new ArchiveCacheError('Invalid runtime archive cache.');
    if (current && (await matchesCache(cache, members, signal))) return cache;
    // A prior sidecar may have exited before promotion. Retire only abandoned
    // staging directories for this exact cache binding, then start fresh.
    for (const entry of await readdir(root)) {
      if (entry.startsWith(STAGE_PREFIX)) {
        await rm(join(root, entry), { recursive: true, force: true });
      }
    }
    const stage = await mkdtemp(join(root, STAGE_PREFIX));
    try {
      for (const member of members) {
        signal.throwIfAborted();
        await extractMember(
          stage,
          archives[member.archiveIndex],
          member,
          source,
          signal,
        );
      }
      if (!(await matchesCache(stage, members, signal)))
        throw new ArchiveCacheError('Invalid runtime archive cache.');
      const stillInstalled = await bank.resolveInstalled(pack.target.id, {
        expected: pack,
        signal,
      });
      if (
        !stillInstalled ||
        stillInstalled.length !== archives.length ||
        stillInstalled.some((path, index) => path !== archives[index])
      ) {
        throw new ArchiveCacheError(
          'Verified runtime archives are unavailable.',
        );
      }
      signal.throwIfAborted();
      if (current) await rm(cache, { recursive: true, force: true });
      await rename(stage, cache);
      return cache;
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  })();
  preparing.set(cache, operation);
  try {
    return await operation;
  } finally {
    preparing.delete(cache);
  }
}

/** Keep filesystem, subprocess and caller abort details outside public errors. */
export async function prepareRuntimeArchiveCache(
  bank: Pick<ModelBank, 'resolveInstalled'>,
  pack: ModelPackManifest,
  members: readonly WindowsRuntimeMember[],
  source: MemberSource,
  signal: AbortSignal,
): Promise<string> {
  try {
    return await prepareCache(bank, pack, members, source, signal);
  } catch (error) {
    if (signal.aborted) throw new ArchiveCacheCancelledError();
    if (error instanceof ArchiveCacheError) throw error;
    throw new ArchiveCacheError('Windows runtime archive extraction failed.');
  }
}

/** Derive an exact verified Windows runtime directory from the installed archive
 * pack. The owner sidecar has initialized the bank's private app data custody.
 * Cache readiness grants no execution authority. */
export async function prepareWindowsLlamaRuntime(
  bank: Pick<ModelBank, 'resolveInstalled'>,
  accelerator: LlamaAccelerator,
  signal?: AbortSignal,
): Promise<string> {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('Unsupported Windows runtime archive target.');
  const pack = selectLlamaRuntimeArchive(
    process.platform,
    process.arch,
    accelerator,
  );
  const root = process.env.SystemRoot;
  if (
    !pack ||
    !root ||
    !/^[A-Za-z]:\\[^:*?"<>|]+$/.test(root) ||
    win32.normalize(root) !== root
  ) {
    throw new Error('Windows runtime archive extraction is unavailable.');
  }
  return prepareRuntimeArchiveCache(
    bank,
    pack,
    WINDOWS_LLAMA_RUNTIME_MEMBERS[accelerator],
    tarMemberSource(win32.join(root, 'System32', 'tar.exe'), {
      SystemRoot: root,
    }),
    AbortSignal.any([
      AbortSignal.timeout(180_000),
      ...(signal ? [signal] : []),
    ]),
  );
}
