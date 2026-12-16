import { constants, type Stats } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rm,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import {
  defaultLocalSealedKeyDirectory,
  defaultLocalVaultKeyDirectory,
  inspectInstallationCustody,
  resolveApplicationStateRoot,
} from '@happyvertical/smrt-app-runtime';
import { asciiLower, isPortableSegment } from '../internal/grammar.js';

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

function unavailable(): Error {
  return new Error(UNAVAILABLE);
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
    throw unavailable();
  }
  return (await readdir(directory)).length > 0;
}

async function inspectRoot(
  dataDirectory: string,
  options: DesktopProfileOptions,
): Promise<'empty' | 'existing'> {
  const paths = {
    appId: options.appId,
    sourceRoot: options.sourceRoot,
    dataDirectory,
  };
  if (await hasContents(dataDirectory)) {
    const result = await inspectInstallationCustody(paths);
    if (result.status !== 'in-custody' && result.status !== 'unrecorded')
      throw unavailable();
    return 'existing';
  }
  // A lost or moved database with surviving vault or custody files is never
  // considered a first launch.
  for (const directory of [
    defaultLocalVaultKeyDirectory(dataDirectory),
    defaultLocalSealedKeyDirectory(dataDirectory),
    resolveApplicationStateRoot(paths),
  ]) {
    if (await hasContents(directory)) throw unavailable();
  }
  return 'empty';
}

function canonicalPathMatches(path: string, canonical: string): boolean {
  return process.platform === 'win32'
    ? asciiLower(path) === asciiLower(canonical)
    : path === canonical;
}

async function ensureCanonicalDirectory(path: string): Promise<void> {
  const stat = await statIfPresent(path);
  if (!stat) {
    const parent = dirname(path);
    if (parent === path) throw unavailable();
    await ensureCanonicalDirectory(parent);
    try {
      await mkdir(path, { mode: 0o700 });
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error;
    }
  } else if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw unavailable();
  }
  if (!canonicalPathMatches(path, await realpath(path))) throw unavailable();
}

async function readChoice(
  marker: string,
  expected: Record<Profile, string>,
): Promise<Profile | undefined> {
  const stat = await statIfPresent(marker);
  if (!stat) return undefined;
  if (!stat.isFile() || stat.isSymbolicLink()) throw unavailable();
  const file = await open(marker, constants.O_RDONLY | NO_FOLLOW);
  try {
    const opened = await file.stat();
    if (
      !opened.isFile() ||
      opened.ino !== stat.ino ||
      opened.dev !== stat.dev ||
      opened.size > 512 ||
      (process.platform !== 'win32' &&
        (opened.uid !== process.getuid?.() || (opened.mode & 0o777) !== 0o600))
    ) {
      throw unavailable();
    }
    const bytes = Buffer.alloc(513);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const text = bytes.subarray(0, bytesRead).toString('utf8');
    if (text === expected.legacy) return 'legacy';
    if (text === expected.new) return 'new';
    throw unavailable();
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
      await link(path, marker);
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
  try {
    if (
      !/^[a-z0-9][a-z0-9.-]{0,62}$/.test(options.appId) ||
      !isAbsolute(options.legacyDataDirectory) ||
      !isAbsolute(options.sourceRoot)
    ) {
      throw unavailable();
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
      throw unavailable();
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
    await ensureCanonicalDirectory(parent);
    if (!isPrivateToWrite(await lstat(parent))) throw unavailable();
    const readRoots = () =>
      Promise.all([
        inspectRoot(legacyDirectory, options),
        inspectRoot(newDirectory, options),
      ]);

    let profile = await readChoice(marker, expected);
    if (!profile) {
      const [legacy, next] = await readRoots();
      // Recheck the choice after reading the roots. Another invocation may
      // already have published the choice and started the alternate runtime.
      profile = await readChoice(marker, expected);
      if (!profile && next === 'empty') {
        await publishChoice(
          marker,
          expected[legacy === 'existing' ? 'legacy' : 'new'],
        );
        profile = await readChoice(marker, expected);
      }
    }
    const [legacy, next] = await readRoots();
    if (profile === 'legacy' && legacy === 'existing' && next === 'empty') {
      return { profile, dataDirectory: legacyDirectory };
    }
    if (profile === 'new' && legacy === 'empty') {
      return { profile, dataDirectory: newDirectory };
    }
    throw unavailable();
  } catch {
    // Startup diagnostics must never carry profile paths, key material, or
    // host-specific filesystem errors.
    throw unavailable();
  }
}
