import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';

export interface ArtifactFile {
  path: string;
  content: string;
}

export interface ArtifactFilesystem {
  existsSync: typeof fs.existsSync;
  renameSync: typeof fs.renameSync;
  statSync: typeof fs.statSync;
  unlinkSync: typeof fs.unlinkSync;
  writeFileSync: typeof fs.writeFileSync;
  chmodSync: typeof fs.chmodSync;
  linkSync?: typeof fs.linkSync;
  readFileSync?: typeof fs.readFileSync;
}

interface StagedArtifact {
  path: string;
  stagedPath: string;
  backupPath?: string;
}

/** The file's current text, or undefined when it cannot be read. */
function readCurrent(
  path: string,
  filesystem: ArtifactFilesystem,
): string | undefined {
  try {
    return (filesystem.readFileSync ?? fs.readFileSync)(
      path,
      'utf-8',
    ) as string;
  } catch {
    return undefined;
  }
}

/** Keep the current file under a second name without unpublishing `path`. */
function backupArtifact(
  path: string,
  backupPath: string,
  filesystem: ArtifactFilesystem,
): void {
  try {
    (filesystem.linkSync ?? fs.linkSync)(path, backupPath);
  } catch {
    // No hard links on this volume.
    fs.copyFileSync(path, backupPath);
  }
}

/**
 * Stage and publish a related artifact set with synchronous-failure recovery.
 *
 * A target that already holds its content is left untouched. Every other
 * existing target is first hard-linked to an adjacent backup, so its path stays
 * readable until a staged replacement is renamed over it. If a later rename
 * fails, rollback restores backups using rename only; it never truncates an
 * old target by rewriting it. A rollback failure retains its backup for manual
 * recovery and is included with the original publication failure.
 *
 * There is no portable multi-file filesystem transaction: a process crash or a
 * concurrent reader between individual renames can still observe a mixed set,
 * but never a missing file.
 */
export function publishArtifactFiles(
  files: ArtifactFile[],
  filesystem: ArtifactFilesystem = fs,
): void {
  const unique = `${process.pid}-${Date.now()}`;
  const changed = files.filter(
    (file) => readCurrent(file.path, filesystem) !== file.content,
  );
  const staged: StagedArtifact[] = [];
  const backed: StagedArtifact[] = [];
  const published: StagedArtifact[] = [];
  let retainBackups = false;

  try {
    for (const [index, file] of changed.entries()) {
      const exists = filesystem.existsSync(file.path);
      const stats = exists ? filesystem.statSync(file.path) : undefined;
      if (stats && !stats.isFile()) {
        throw new Error(`Artifact target is not a file: ${file.path}`);
      }
      const mode = stats ? stats.mode & 0o777 : undefined;
      const stagedFile = {
        path: file.path,
        stagedPath: `${file.path}.smrt-${unique}-${index}.tmp`,
        backupPath: exists
          ? `${file.path}.smrt-${unique}-${index}.bak`
          : undefined,
      };
      // Register before the write: a failed write can still leave a partial
      // temporary file, which the finally cleanup must see.
      staged.push(stagedFile);
      filesystem.writeFileSync(stagedFile.stagedPath, file.content, 'utf-8');
      if (mode !== undefined) filesystem.chmodSync(stagedFile.stagedPath, mode);
    }
    for (const file of staged) {
      if (!file.backupPath) continue;
      backupArtifact(file.path, file.backupPath, filesystem);
      backed.push(file);
    }
    for (const file of staged) {
      filesystem.renameSync(file.stagedPath, file.path);
      published.push(file);
    }
  } catch (publicationError) {
    const rollbackErrors: unknown[] = [];
    for (const file of backed.reverse()) {
      try {
        if (!file.backupPath) {
          throw new Error(`Missing artifact backup: ${file.path}`);
        }
        // Replacing a published staged file is safe: its authoritative prior
        // contents are held by backupPath until this rename succeeds.
        filesystem.renameSync(file.backupPath, file.path);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    for (const file of published) {
      if (file.backupPath) continue;
      try {
        if (filesystem.existsSync(file.path)) filesystem.unlinkSync(file.path);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length > 0) {
      retainBackups = true;
      throw new AggregateError(
        [publicationError, ...rollbackErrors],
        'Artifact publication failed and rollback retained recovery backups',
      );
    }
    throw publicationError;
  } finally {
    for (const file of staged) {
      try {
        if (filesystem.existsSync(file.stagedPath))
          filesystem.unlinkSync(file.stagedPath);
      } catch {
        // A staging file is not an authoritative artifact.
      }
      if (!retainBackups) {
        try {
          if (file.backupPath && filesystem.existsSync(file.backupPath)) {
            filesystem.unlinkSync(file.backupPath);
          }
        } catch {
          // A failed cleanup leaves a recoverable backup behind.
        }
      }
    }
  }
}

/** Atomically replace one artifact without ever removing its reader-visible path. */
export function publishAtomicArtifact(
  file: ArtifactFile,
  filesystem: ArtifactFilesystem = fs,
): void {
  const stagedPath = `${file.path}.smrt-${randomUUID()}.tmp`;
  const exists = filesystem.existsSync(file.path);
  const stats = exists ? filesystem.statSync(file.path) : undefined;
  if (stats && !stats.isFile()) {
    throw new Error(`Artifact target is not a file: ${file.path}`);
  }
  try {
    filesystem.writeFileSync(stagedPath, file.content, 'utf-8');
    if (stats) filesystem.chmodSync(stagedPath, stats.mode & 0o777);
    // POSIX rename replaces the destination atomically: readers see either
    // the old complete file or the new complete file, never no path/bytes.
    filesystem.renameSync(stagedPath, file.path);
  } finally {
    if (filesystem.existsSync(stagedPath)) filesystem.unlinkSync(stagedPath);
  }
}

/**
 * Publish one generated file that other processes may be reading or generating
 * at the same time: identical content is not rewritten, anything else replaces
 * the file atomically. A symbolic link is followed, not replaced. Returns
 * whether the file changed.
 */
export function publishArtifactIfChanged(
  path: string,
  content: string,
): boolean {
  let target = path;
  try {
    target = fs.realpathSync(path);
  } catch {
    // Absent: create it at `path`.
  }
  if (readCurrent(target, fs) === content) return false;
  publishAtomicArtifact({ path: target, content });
  return true;
}

/**
 * Create a file that must not exist yet, with its whole content visible from
 * the start. Throws `EEXIST` like the `wx` flag, which is also the fallback on
 * a volume without hard links.
 */
export function createArtifactExclusive(path: string, content: string): void {
  const stagedPath = `${path}.smrt-${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(stagedPath, content, 'utf-8');
    try {
      fs.linkSync(stagedPath, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error;
      fs.writeFileSync(path, content, { encoding: 'utf-8', flag: 'wx' });
    }
  } finally {
    fs.rmSync(stagedPath, { force: true });
  }
}
