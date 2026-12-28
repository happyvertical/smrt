/**
 * Who may connect from a phone belongs to one computer, not to its data. A
 * snapshot can hold the phones that were paired when it was made, and the
 * private key they know that computer by, so nothing of it is installed: a
 * restore keeps what this computer has now, with phone access off.
 */

import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
const DIRECTORY = 'lan';
const SETTINGS = 'phone-access.json';
const DEVICES = 'lan-devices.json';
const FILES = ['lan-identity.json', DEVICES, SETTINGS];

/**
 * The files under a data root that say which phones may connect to this
 * computer, as `/`-separated relative paths. A backup leaves them out.
 */
export const PHONE_ACCESS_STATE_PATHS: readonly string[] = FILES.map(
  (name) => `${DIRECTORY}/${name}`,
);

function isDirectory(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

/** A regular file's bytes; undefined for anything that cannot be read. */
function readRegular(path: string): Buffer | undefined {
  let descriptor: number | undefined;
  try {
    descriptor = openSync(path, constants.O_RDONLY | NO_FOLLOW);
    return fstatSync(descriptor).isFile()
      ? readFileSync(descriptor)
      : undefined;
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

/** The owner's settings with phone access off; undefined if unusable. */
function turnedOff(settings: Buffer): Buffer | undefined {
  try {
    const value: unknown = JSON.parse(settings.toString('utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return undefined;
    }
    return Buffer.from(`${JSON.stringify({ ...value, enabled: false })}\n`);
  } catch {
    return undefined;
  }
}

/**
 * The paired phones whose person `mayKeep`; undefined if the list is unusable.
 * A phone paired before phones were tied to a person is never served, so it is
 * left out.
 */
function phonesOf(
  list: Buffer,
  mayKeep: (userId: string) => boolean,
): Buffer | undefined {
  try {
    const value = JSON.parse(list.toString('utf8')) as {
      devices: { pairedBy?: { userId?: unknown } | null }[];
    };
    const devices = value.devices.filter(({ pairedBy }) => {
      const userId = pairedBy?.userId;
      return typeof userId === 'string' && mayKeep(userId);
    });
    return Buffer.from(`${JSON.stringify({ ...value, devices })}\n`);
  } catch {
    return undefined;
  }
}

/**
 * Replace the phone access state in a restore candidate by that of the live
 * data root it is about to replace, turned off. Call it on every candidate
 * made from a snapshot, right before {@link swapDataRoot}, while nothing else
 * can change the live root: a phone revoked at any time before the restore
 * stays revoked. A live file that cannot be read counts as absent, so a phone
 * is lost rather than let in. Safe to repeat.
 *
 * A phone acts for the person who paired it. With `mayKeep`, only the phones of
 * the people it answers `true` for are kept.
 */
export function keepOwnPhoneAccess(
  candidateRoot: string,
  liveRoot: string,
  mayKeep?: (userId: string) => boolean,
): void {
  const into = join(candidateRoot, DIRECTORY);
  // Not a directory: nothing of this app's could be in it.
  if (!isDirectory(into)) rmSync(into, { force: true });
  else
    for (const name of FILES) {
      rmSync(join(into, name), { recursive: true, force: true });
    }
  const from = join(liveRoot, DIRECTORY);
  if (!isDirectory(from)) return;
  for (const name of FILES) {
    const own = readRegular(join(from, name));
    let kept = own;
    if (own && name === SETTINGS) kept = turnedOff(own);
    if (own && name === DEVICES && mayKeep) kept = phonesOf(own, mayKeep);
    if (!kept) continue;
    mkdirSync(into, { recursive: true, mode: 0o700 });
    chmodSync(into, 0o700);
    const descriptor = openSync(
      join(into, name),
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW,
      0o600,
    );
    try {
      writeFileSync(descriptor, kept);
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
  }
}
