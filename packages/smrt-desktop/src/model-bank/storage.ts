import { createHash } from 'node:crypto';
import { type BigIntStats, createReadStream } from 'node:fs';
import { lstat, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelPackFile } from './catalog.js';

export async function inspect(path: string): Promise<BigIntStats | null> {
  try {
    return await lstat(path, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Walk owned components individually so a link cannot redirect any lookup. */
export async function directory(
  root: string,
  parts: readonly string[],
  create: boolean,
): Promise<string | null> {
  if (!(await inspect(root))?.isDirectory()) {
    throw new Error('Unsafe model bank root.');
  }
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    if (create) {
      try {
        await mkdir(path, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    const stat = await inspect(path);
    if (!stat) return null;
    if (!stat.isDirectory()) throw new Error('Unsafe model bank directory.');
  }
  return path;
}

export async function requireDirectory(
  root: string,
  ...parts: string[]
): Promise<string> {
  const path = await directory(root, parts, true);
  if (!path) throw new Error('Could not create model bank directory.');
  return path;
}

function fileIdentity(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

export async function verifyFile(
  path: string,
  file: ModelPackFile,
  checked: Map<string, string>,
  signal?: AbortSignal,
): Promise<boolean> {
  const stat = await inspect(path);
  if (
    !stat?.isFile() ||
    stat.nlink !== 1n ||
    stat.size !== BigInt(file.bytes)
  ) {
    checked.delete(path);
    return false;
  }
  const identity = fileIdentity(stat);
  if (checked.get(path) === identity) return true;

  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) {
    hash.update(chunk);
  }
  const after = await inspect(path);
  if (
    !after ||
    fileIdentity(after) !== identity ||
    hash.digest('hex') !== file.sha256
  ) {
    checked.delete(path);
    return false;
  }
  checked.set(path, identity);
  return true;
}

export async function retainedBytes(root: string): Promise<bigint> {
  let bytes = 0n;
  for (const entry of await readdir(root)) {
    const path = join(root, entry);
    const stat = await inspect(path);
    if (stat?.isDirectory()) bytes += await retainedBytes(path);
    else if (stat?.isFile() && stat.nlink === 1n) bytes += stat.size;
  }
  return bytes;
}
