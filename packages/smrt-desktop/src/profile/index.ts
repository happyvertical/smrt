import { constants, type Stats } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rm,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import {
  defaultLocalSealedKeyDirectory,
  defaultLocalVaultKeyDirectory,
  type InstallationCustodyStatus,
  inspectInstallationCustody,
  interruptedRestoreOf,
  LocalRuntimeError,
  resolveApplicationStateRoot,
  resolveLocalRuntimePaths,
} from '@happyvertical/smrt-app-runtime';
import { asciiLower, isPortableSegment } from '../internal/grammar.js';
import { publishFile } from '../internal/publish-file.js';

export interface DesktopProfileOptions {
  readonly appId: string;
  readonly legacyDataDirectory: string;
  readonly sourceRoot: string;
  readonly newDirectoryName?: string;
}

export interface DesktopProfileSelection {
  readonly profile: 'legacy' | 'new';
  readonly dataDirectory: string;
}

type Profile = DesktopProfileSelection['profile'];

const UNAVAILABLE = 'The desktop data profile could not be safely selected.';
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

/**
 * Stable, path-free reason codes. A code names the failed check, never a path,
 * key material or host error text, so it is safe in startup diagnostics.
 */
export type DesktopProfileReason =
  | 'invalid-options'
  | 'invalid-names'
  | 'root-not-private'
  | 'root-path-rejected'
  | 'custody-not-recoverable'
  | 'orphaned-key-material'
  | 'parent-unreachable'
  | 'parent-not-directory'
  | 'parent-not-canonical'
  | 'parent-not-private'
  | 'marker-not-file'
  | 'marker-changed'
  | 'marker-unsafe'
  | 'marker-mismatch'
  | 'selection-conflict'
  | 'unexpected';

export class DesktopProfileSelectionError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`${UNAVAILABLE} (${code})`);
    this.name = 'DesktopProfileSelectionError';
    this.code = code;
  }
}

function unavailable(code: DesktopProfileReason): Error {
  return new DesktopProfileSelectionError(code);
}

/** `unexpected[-stage][-ERRNO]`: only a fixed-shape errno name is kept. */
function unexpectedCode(stage: string, error: unknown): string {
  const errno =
    error instanceof Error && 'code' in error && typeof error.code === 'string'
      ? error.code
      : '';
  return `unexpected-${stage}${/^E[A-Z0-9]{1,15}$/.test(errno) ? `-${errno}` : ''}`;
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

async function statIfPresent(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined;
    throw error;
  }
}

function isPrivateToWrite(stat: Pick<Stats, 'uid' | 'mode'>): boolean {
  return (
    process.platform === 'win32' ||
    (stat.uid === process.getuid?.() && (stat.mode & 0o022) === 0)
  );
}

async function hasContents(directory: string): Promise<boolean> {
  const stat = await statIfPresent(directory);
  if (!stat) return false;
  if (!stat.isDirectory() || stat.isSymbolicLink() || !isPrivateToWrite(stat)) {
    throw unavailable('root-not-private');
  }
  return (await readdir(directory)).length > 0;
}

/**
 * The state root the runtime derives for a data root. It is also the first
 * check of the runtime's own path rule (on Windows: a plain `X:\` path, no
 * 8.3 or device forms, at most 130 UTF-16 units so the files the runtime
 * derives stay under MAX_PATH). A data root the runtime would refuse at
 * startup is a verdict named here, not an unexplained failure (smrt#6323).
 */
function stateRootOf(paths: {
  appId: string;
  sourceRoot: string;
  dataDirectory: string;
}): string {
  try {
    return resolveApplicationStateRoot(paths);
  } catch (error) {
    if (
      error instanceof LocalRuntimeError &&
      error.code === 'invalid_configuration'
    )
      throw unavailable('root-path-rejected');
    throw error;
  }
}

/**
 * How a data root can look between a restore's swap and the moment this
 * location takes custody of what it put there. Not `retired`, a damaged record
 * or a missing seed: no restore leaves those.
 */
const MID_RESTORE: readonly InstallationCustodyStatus[] = [
  'diverged',
  'data-record-missing',
  'seed-mismatch',
];

async function inspectRoot(
  dataDirectory: string,
  options: DesktopProfileOptions,
): Promise<'empty' | 'existing'> {
  const paths = {
    appId: options.appId,
    sourceRoot: options.sourceRoot,
    dataDirectory,
  };
  const stateRoot = stateRootOf(paths);
  // Only the host can finish or undo a restore that was cut off, so this must
  // let it start. It settles the restore before it opens the data, and the
  // runtime then checks custody itself.
  const interrupted = () =>
    interruptedRestoreOf(stateRoot, resolveLocalRuntimePaths(paths).root);
  if (await hasContents(dataDirectory)) {
    // A refusal (another owner, damaged custody) is a verdict, not an I/O fault.
    const result = await inspectInstallationCustody(paths).catch(
      (error: unknown) => {
        // The runtime's own fixed error codes name the check and carry no path.
        const code =
          error instanceof Error && 'code' in error ? error.code : undefined;
        throw new DesktopProfileSelectionError(
          typeof code === 'string' && /^[a-z][a-z0-9_]{0,48}$/.test(code)
            ? `custody-${code.replaceAll('_', '-')}`
            : 'custody-not-recoverable',
        );
      },
    );
    if (
      result.status !== 'in-custody' &&
      result.status !== 'unrecorded' &&
      !(MID_RESTORE.includes(result.status) && interrupted() === 'replaced')
    )
      throw unavailable('custody-not-recoverable');
    return 'existing';
  }
  if (interrupted() === 'moved-aside') return 'existing';
  // A lost or moved database with surviving vault or custody files is never
  // considered a first launch.
  for (const directory of [
    defaultLocalVaultKeyDirectory(dataDirectory),
    defaultLocalSealedKeyDirectory(dataDirectory),
    stateRoot,
  ]) {
    if (await hasContents(directory))
      throw unavailable('orphaned-key-material');
  }
  return 'empty';
}

// An 8.3 short alias (`RUNNER~1`, `PROGRA~1.EXE`) names the same entry as its
// long form. Hosted Windows runners hand out the short form in TEMP.
const SHORT_NAME = /^[^~.]{1,6}~[0-9]+(?:\.[^.]{0,3})?$/;

function differsOnlyByShortAliases(path: string, canonical: string): boolean {
  const left = win32.normalize(path).split(win32.sep);
  const right = win32.normalize(canonical).split(win32.sep);
  return (
    left.length === right.length &&
    left.every(
      (part, index) =>
        asciiLower(part) === asciiLower(right[index] ?? '') ||
        SHORT_NAME.test(part),
    )
  );
}

async function canonicalPathMatches(
  path: string,
  canonical: string,
): Promise<boolean> {
  if (process.platform !== 'win32') return path === canonical;
  if (asciiLower(path) === asciiLower(canonical)) return true;
  // A short alias is the same directory, not a different one. `stat` follows
  // links on both sides, so file identity cannot tell an alias from a junction
  // that merely carries an alias-shaped name: refuse any link on the path.
  if (!differsOnlyByShortAliases(path, canonical)) return false;
  return !(await hasLinkedComponent(path));
}

/** True when any component of `path` is itself a symlink or junction. */
async function hasLinkedComponent(path: string): Promise<boolean> {
  const normal = win32.normalize(path);
  const { root } = win32.parse(normal);
  let current = root;
  for (const part of normal.slice(root.length).split(win32.sep)) {
    if (part === '') continue;
    current = win32.join(current, part);
    if ((await lstat(current)).isSymbolicLink()) return true;
  }
  return false;
}

async function ensureCanonicalDirectory(path: string): Promise<void> {
  const stat = await statIfPresent(path);
  if (!stat) {
    const parent = dirname(path);
    if (parent === path) throw unavailable('parent-unreachable');
    await ensureCanonicalDirectory(parent);
    try {
      await mkdir(path, { mode: 0o700 });
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error;
    }
  } else if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw unavailable('parent-not-directory');
  }
  if (!(await canonicalPathMatches(path, await realpath(path))))
    throw unavailable('parent-not-canonical');
}

async function readChoice(
  marker: string,
  expected: Record<Profile, string>,
): Promise<Profile | undefined> {
  const stat = await statIfPresent(marker);
  if (!stat) return undefined;
  if (!stat.isFile() || stat.isSymbolicLink())
    throw unavailable('marker-not-file');
  const file = await open(marker, constants.O_RDONLY | NO_FOLLOW);
  try {
    const opened = await file.stat();
    if (
      !opened.isFile() ||
      opened.ino !== stat.ino ||
      opened.dev !== stat.dev
    ) {
      throw unavailable('marker-changed');
    }
    if (
      opened.size > 512 ||
      (process.platform !== 'win32' &&
        (opened.uid !== process.getuid?.() || (opened.mode & 0o777) !== 0o600))
    ) {
      throw unavailable('marker-unsafe');
    }
    const bytes = Buffer.alloc(513);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const text = bytes.subarray(0, bytesRead).toString('utf8');
    if (text === expected.legacy) return 'legacy';
    if (text === expected.new) return 'new';
    throw unavailable('marker-mismatch');
  } finally {
    await file.close();
  }
}

async function publishChoice(marker: string, contents: string): Promise<void> {
  const parent = dirname(marker);
  const scratch = await mkdtemp(join(parent, '.smrt-profile-write-'));
  try {
    const path = join(scratch, 'choice');
    const file = await open(path, 'wx', 0o600);
    try {
      await file.writeFile(contents);
      await file.sync();
    } finally {
      await file.close();
    }
    // The destination appears complete and can never replace another writer's
    // choice. A crash before the link leaves only disposable scratch data.
    try {
      await publishFile(path, marker);
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error;
    }
    if (process.platform !== 'win32') {
      const directory = await open(parent, constants.O_RDONLY);
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Select one runtime before importing either host. The legacy root stays at
 * the old executable's path. New profiles use a physically separate sibling.
 */
export async function selectDesktopProfile(
  options: DesktopProfileOptions,
): Promise<DesktopProfileSelection> {
  let stage = 'options';
  try {
    if (
      !/^[a-z0-9][a-z0-9.-]{0,62}$/.test(options.appId) ||
      !isAbsolute(options.legacyDataDirectory) ||
      !isAbsolute(options.sourceRoot)
    ) {
      throw unavailable('invalid-options');
    }
    const legacyDirectory = resolve(options.legacyDataDirectory);
    const parent = dirname(legacyDirectory);
    const legacyName = basename(legacyDirectory);
    const newName = options.newDirectoryName ?? `${legacyName}-next`;
    if (
      !isPortableSegment(legacyName) ||
      !isPortableSegment(newName) ||
      legacyName.length > 64 ||
      newName.length > 64 ||
      asciiLower(legacyName) === asciiLower(newName)
    ) {
      throw unavailable('invalid-names');
    }
    const newDirectory = join(parent, newName);
    const marker = join(parent, `.${legacyName}-profile-v1.json`);
    const encode = (profile: Profile) =>
      `${JSON.stringify({
        version: 1,
        appId: options.appId,
        legacyName,
        newName,
        profile,
      })}\n`;
    const expected = { legacy: encode('legacy'), new: encode('new') };
    stage = 'parent';
    await ensureCanonicalDirectory(parent);
    if (!isPrivateToWrite(await lstat(parent)))
      throw unavailable('parent-not-private');
    const readRoots = () =>
      Promise.all([
        inspectRoot(legacyDirectory, options),
        inspectRoot(newDirectory, options),
      ]);

    stage = 'marker';
    let profile = await readChoice(marker, expected);
    if (!profile) {
      stage = 'roots';
      const [legacy, next] = await readRoots();
      stage = 'marker';
      // Recheck the choice after reading the roots. Another invocation may
      // already have published the choice and started the alternate runtime.
      profile = await readChoice(marker, expected);
      if (!profile && next === 'empty') {
        stage = 'publish';
        await publishChoice(
          marker,
          expected[legacy === 'existing' ? 'legacy' : 'new'],
        );
        profile = await readChoice(marker, expected);
      }
    }
    stage = 'roots';
    const [legacy, next] = await readRoots();
    if (profile === 'legacy' && legacy === 'existing' && next === 'empty') {
      return { profile, dataDirectory: legacyDirectory };
    }
    if (profile === 'new' && legacy === 'empty') {
      return { profile, dataDirectory: newDirectory };
    }
    throw unavailable('selection-conflict');
  } catch (error) {
    // Startup diagnostics must never carry profile paths, key material, or
    // host-specific filesystem errors. Only a fixed reason code survives.
    if (error instanceof DesktopProfileSelectionError) throw error;
    throw new DesktopProfileSelectionError(unexpectedCode(stage, error));
  }
}
