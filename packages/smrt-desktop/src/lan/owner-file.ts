/**
 * Owner-only files in the LAN directory: the identity and the paired-device
 * registry. A file others can read, a link, or a directory others can write
 * is refused, never repaired: `unusable` builds the caller's own error.
 *
 * These mirror app-runtime's private-file primitives. They live here because
 * a sidecar entry imports `./lan` before the app, and app-runtime's root
 * would load the whole user model with it.
 */
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  rename,
  rm,
} from 'node:fs/promises';

const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

type Unusable = (reason: string) => Error;

export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

/** Create `path` if needed and require a directory only this user can write. */
export async function ensureOwnerDirectory(
  path: string,
  unusable: Unusable,
): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const directory = await lstat(path);
  if (!directory.isDirectory()) {
    throw unusable('its directory is not a directory');
  }
  if (
    process.platform !== 'win32' &&
    (directory.uid !== process.getuid?.() || (directory.mode & 0o022) !== 0)
  ) {
    throw unusable(
      'its directory must be owned by this user and writable by no one else',
    );
  }
}

/** The file's text, or undefined when there is no file. */
export async function readOwnerFile(
  path: string,
  maxBytes: number,
  unusable: Unusable,
): Promise<string | undefined> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | NO_FOLLOW);
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined;
    if (hasCode(error, 'ELOOP')) throw unusable('the file is a symbolic link');
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw unusable('it is not a regular file');
    if (
      process.platform !== 'win32' &&
      (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
    ) {
      throw unusable(
        'the file must be owned by this user and readable by no one else',
      );
    }
    if (stat.size > maxBytes) throw unusable('the file is too large');
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

/** Write `text` beside `path`, owner-only and synced; returns its name. */
export async function writeOwnerTemporary(
  path: string,
  text: string,
): Promise<string> {
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`;
  const handle = await open(
    temporary,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
    0o600,
  );
  try {
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  await handle.close();
  return temporary;
}

/** Replace `path` atomically: a reader sees the old or the new file. */
export async function replaceOwnerFile(
  path: string,
  text: string,
): Promise<void> {
  const temporary = await writeOwnerTemporary(path, text);
  try {
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}
