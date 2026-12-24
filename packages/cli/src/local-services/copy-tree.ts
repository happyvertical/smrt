import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const gone = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === 'ENOENT';

/**
 * Copy `root` to the new directory `destination`, except the paths in `skip`.
 * Links and special files are left out: a snapshot refuses them. A file that
 * disappears meanwhile was temporary.
 */
export async function copyTree(
  root: string,
  destination: string,
  skip: ReadonlySet<string>,
  below = '',
): Promise<void> {
  await mkdir(join(destination, below), { recursive: true, mode: 0o700 });
  const entries = await readdir(join(root, below), {
    withFileTypes: true,
  }).catch((error) => {
    if (gone(error)) return [];
    throw error;
  });
  for (const entry of entries) {
    const path = below ? `${below}/${entry.name}` : entry.name;
    if (skip.has(path)) continue;
    if (entry.isDirectory()) await copyTree(root, destination, skip, path);
    else if (entry.isFile()) {
      const to = join(destination, path);
      try {
        // A clone where the file system has them: no space, no time.
        await copyFile(join(root, path), to, constants.COPYFILE_FICLONE);
        await chmod(to, 0o600);
      } catch (error) {
        if (!gone(error)) throw error;
      }
    }
  }
}
