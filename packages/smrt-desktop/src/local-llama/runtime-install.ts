import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { isAbsolute, join, posix } from 'node:path';
import { pipeline } from 'node:stream';
import { createGunzip } from 'node:zlib';
import {
  extractTarMembers,
  listTarMembers,
  type TarMemberHeader,
} from '../bundler/tar-member.js';
import {
  type ModelBankDownload,
  ModelBankPrerequisiteError,
} from '../model-bank/index.js';
import { verifyRuntimeFiles } from './process.js';

/** The runtime pin fields the installer needs. */
export interface LlamaRuntimeArchivePin {
  url: string;
  bytes: number;
  sha256: string;
  executable: string;
  files: Readonly<Record<string, string>>;
  maxExtractedBytes: number;
  maxEntries: number;
}

export interface LlamaRuntimeInstallOptions {
  /** Absolute app data root (`SMRT_DATA_DIR`). */
  dataRoot: string;
  pin: LlamaRuntimeArchivePin;
  /** The host's verified-download adapter (resumable, digest-checked). */
  downloadFile(input: ModelBankDownload): Promise<unknown>;
  isDownloadIntegrityError?(error: unknown): boolean;
  signal: AbortSignal;
  onProgress?(progress: { bytesWritten: number }): void;
  /** Overall deadline for extraction and promotion after the download. */
  extractTimeoutMs?: number;
}

/** A second runtime install for the same data root while one runs. */
export class LlamaRuntimeBusyError extends Error {
  readonly code = 'runtime_install_in_progress';
  constructor() {
    super('The local model runtime is already being installed.');
  }
}

/** Where the runtime lives under the data root; fixed, never configurable. */
export const LLAMA_RUNTIME_DIRECTORY = 'llama-runtime';
const STAGING_DIRECTORY = 'llama-runtime.staging';
const ARCHIVE_NAME = 'llama-runtime.tar.gz';
/** Same per-file cap `verifyRuntimeFiles` applies. */
const MAX_FILE_BYTES = 16 * 1024 ** 2;
const MAX_LINK_HOPS = 8;

const installing = new Set<string>();

const integrity = () => new ModelBankPrerequisiteError('integrity-failure');

async function sha256File(path: string, signal: AbortSignal) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path, { signal })) {
    bytes += (chunk as Buffer).length;
    hash.update(chunk as Buffer);
  }
  return { bytes, digest: hash.digest('hex') };
}

/** Decompressed bytes; the file and inflater close however reading ends. */
async function* gunzipped(path: string, signal: AbortSignal) {
  const file = createReadStream(path, { signal });
  const inflate = createGunzip();
  pipeline(file, inflate, () => {});
  try {
    for await (const chunk of inflate) yield chunk as Buffer;
  } finally {
    inflate.destroy();
    file.destroy();
  }
}

/** A stored member name as relative posix segments, or `null` when unsafe. */
function segments(name: string): string[] | null {
  if (!name || name.includes('\0') || name.includes('\\')) return null;
  if (name.startsWith('/')) return null;
  const parts = name.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.some((part) => part === '..')) return null;
  return parts;
}

/**
 * Map each pinned name to the stored name of the regular archive member
 * holding its bytes.
 * Like the qualification harness (`tar -x --strip-components=1`), the files
 * sit in the directory that holds the executable; an official alias (a
 * symlink, or a hardlink) is followed only to another member of that same
 * directory and its target's bytes are copied as a regular file. Any unsafe
 * name in the archive, or a link leaving the directory, refuses the archive.
 */
export function resolveRuntimeMembers(
  headers: readonly TarMemberHeader[],
  pin: Pick<LlamaRuntimeArchivePin, 'executable' | 'files'>,
): Map<string, string> {
  const byPath = new Map<string, TarMemberHeader>();
  for (const header of headers) {
    const parts = segments(header.name);
    if (!parts) throw integrity();
    if (!parts.length) continue;
    const path = parts.join('/');
    // A later member with the same path must not replace an earlier one.
    if (byPath.has(path) && header.type !== '5') throw integrity();
    byPath.set(path, header);
  }
  const executables = [...byPath.keys()].filter(
    (path) => posix.basename(path) === pin.executable,
  );
  if (executables.length !== 1) throw integrity();
  const release = posix.dirname(executables[0] as string);
  const within = (base: string) =>
    release === '.' ? base : `${release}/${base}`;
  const members = new Map<string, string>();
  for (const name of Object.keys(pin.files)) {
    let path = within(name);
    for (let hop = 0; ; hop += 1) {
      const header = byPath.get(path);
      if (!header || hop > MAX_LINK_HOPS) throw integrity();
      if (header.type === '0' || header.type === '\0') break;
      if (header.type === '2') {
        // A symlink alias: a bare sibling name only.
        const target = header.linkName;
        if (
          !target ||
          target.includes('/') ||
          target === '.' ||
          target === '..'
        )
          throw integrity();
        path = within(target);
        continue;
      }
      if (header.type === '1') {
        // A hardlink names an archive path: it must stay in the directory.
        const parts = segments(header.linkName);
        if (!parts?.length) throw integrity();
        const target = parts.join('/');
        if (posix.dirname(target) !== release) throw integrity();
        path = target;
        continue;
      }
      throw integrity();
    }
    // The extractor matches the name exactly as stored.
    members.set(name, (byPath.get(path) as TarMemberHeader).name);
  }
  return members;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * Whether the pinned runtime is installed and verifies. Reads only; used to
 * decide whether an install must fetch it.
 */
export async function llamaRuntimeInstalled(
  dataRoot: string,
  pin: Pick<LlamaRuntimeArchivePin, 'executable' | 'files'>,
  signal: AbortSignal = AbortSignal.timeout(3000),
): Promise<boolean> {
  try {
    await verifyRuntimeFiles(
      join(dataRoot, LLAMA_RUNTIME_DIRECTORY),
      pin,
      signal,
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch, verify and atomically install the pinned llama.cpp runtime into
 * `<dataRoot>/llama-runtime`. Exactly the pinned files are installed, as
 * regular files (`llama-server` executable, the rest read-only). The archive
 * is read in-process (no shell, no external tar): its byte length and SHA-256
 * must match the pin, decompression and member count are capped, and nothing
 * but the pinned members' bytes is ever written. A failure or cancellation
 * leaves the existing runtime directory untouched and removes every
 * temporary directory; a partial download is kept for the adapter to resume,
 * except after an integrity failure.
 */
export async function installLlamaRuntime(
  options: LlamaRuntimeInstallOptions,
): Promise<void> {
  const { dataRoot, pin, signal } = options;
  if (!isAbsolute(dataRoot)) throw new Error('Invalid runtime data root.');
  if (installing.has(dataRoot)) throw new LlamaRuntimeBusyError();
  installing.add(dataRoot);
  let work: string | undefined;
  try {
    signal.throwIfAborted();
    const target = join(dataRoot, LLAMA_RUNTIME_DIRECTORY);
    const staging = join(dataRoot, STAGING_DIRECTORY);
    await mkdir(staging, { recursive: true, mode: 0o700 });
    if (!(await lstat(staging)).isDirectory()) throw integrity();
    const downloads = join(staging, 'download');
    await mkdir(downloads, { mode: 0o700 }).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
    const archive = join(downloads, ARCHIVE_NAME);
    try {
      await options.downloadFile({
        url: pin.url,
        storageRoot: downloads,
        destination: ARCHIVE_NAME,
        expectedBytes: pin.bytes,
        digest: { algorithm: 'sha256', encoding: 'hex', value: pin.sha256 },
        signal,
        onProgress({ bytesWritten }) {
          if (
            Number.isSafeInteger(bytesWritten) &&
            bytesWritten >= 0 &&
            bytesWritten <= pin.bytes
          )
            options.onProgress?.({ bytesWritten });
        },
      });
    } catch (error) {
      signal.throwIfAborted();
      if (options.isDownloadIntegrityError?.(error)) {
        await rm(downloads, { recursive: true, force: true });
        throw integrity();
      }
      // Kept for the adapter to resume on retry.
      throw new ModelBankPrerequisiteError('transfer-failed');
    }
    signal.throwIfAborted();

    // Independent of the adapter: exact length and archive digest.
    const info = await lstat(archive).catch(() => null);
    const measured =
      info?.isFile() && info.size === pin.bytes
        ? await sha256File(archive, signal)
        : null;
    if (
      !measured ||
      measured.bytes !== pin.bytes ||
      measured.digest !== pin.sha256
    ) {
      await rm(downloads, { recursive: true, force: true });
      throw integrity();
    }

    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(options.extractTimeoutMs ?? 120_000),
    ]);
    const limits = { maxArchiveBytes: pin.maxExtractedBytes };
    let buffers: Map<string, Buffer>;
    let members: Map<string, string>;
    try {
      const headers = await listTarMembers(gunzipped(archive, deadline), {
        ...limits,
        maxMembers: pin.maxEntries,
      });
      members = resolveRuntimeMembers(headers, pin);
      buffers = await extractTarMembers(
        gunzipped(archive, deadline),
        [...new Set(members.values())].map((name) => ({
          name,
          maxBytes: MAX_FILE_BYTES,
        })),
        limits,
      );
    } catch (error) {
      signal.throwIfAborted();
      if (deadline.aborted)
        throw new ModelBankPrerequisiteError('runtime-unavailable');
      await rm(downloads, { recursive: true, force: true });
      if (error instanceof ModelBankPrerequisiteError) throw error;
      throw integrity();
    }
    for (const [name, member] of members) {
      const bytes = buffers.get(member);
      if (
        !bytes ||
        createHash('sha256').update(bytes).digest('hex') !== pin.files[name]
      ) {
        await rm(downloads, { recursive: true, force: true });
        throw integrity();
      }
    }
    deadline.throwIfAborted();

    // A private directory beside the final one, so promotion is a rename.
    work = await mkdtemp(join(staging, 'stage-'));
    const stage = join(work, 'runtime');
    await mkdir(stage, { mode: 0o700 });
    for (const [name, member] of members) {
      await writeFile(join(stage, name), buffers.get(member) as Buffer, {
        mode: name === pin.executable ? 0o500 : 0o400,
        flag: 'wx',
        signal: deadline,
      });
    }
    // Read back from disk exactly as the runtime will.
    await verifyRuntimeFiles(stage, pin, deadline);
    deadline.throwIfAborted();

    const retired = join(work, 'retired');
    const previous = await exists(target);
    if (previous) await rename(target, retired);
    try {
      await rename(stage, target);
    } catch (error) {
      if (previous) await rename(retired, target).catch(() => {});
      throw error;
    }
    await rm(downloads, { recursive: true, force: true });
  } catch (error) {
    if (error instanceof ModelBankPrerequisiteError) throw error;
    if (signal.aborted) throw signal.reason ?? error;
    throw new ModelBankPrerequisiteError('runtime-unavailable');
  } finally {
    installing.delete(dataRoot);
    if (work) await rm(work, { recursive: true, force: true }).catch(() => {});
    // An empty staging directory is not left behind.
    await rmdir(join(dataRoot, STAGING_DIRECTORY)).catch(() => {});
  }
}

/** The staging location under the data root (download kept for resume). */
export const LLAMA_RUNTIME_STAGING_DIRECTORY = STAGING_DIRECTORY;
