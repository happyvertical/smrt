/**
 * Android's custody boundary: the app's own private data directory.
 *
 * Android gives every app its own user id and a mode-0700 directory. The
 * directories above it (`/data`, `/data/user/0`) belong to the platform's
 * `system` user and an app may not open them, so the ordinary walk from `/`
 * refuses every location an app can use. The host names the directory
 * (`Context.getDataDir()`) in `SMRT_APP_PRIVATE_ROOT`; the walk then starts
 * there and is strict from there down.
 *
 * This is not a way to relax custody. The variable is required on Android and
 * refused on every other platform, and the directory must itself be canonical,
 * owned by the current user and closed to everyone else.
 */

import { lstatSync, realpathSync } from 'node:fs';
import { parse, posix } from 'node:path';
import { custodyContext } from './custody-context.js';
import { unsafeFilesystemEntry } from './local-runtime-error.js';

export const APP_PRIVATE_ROOT_ENV = 'SMRT_APP_PRIVATE_ROOT';

/** The validated boundary on Android, `undefined` elsewhere. */
export function appPrivateRoot(
  runtimePlatform: string = custodyContext().platform,
): string | undefined {
  const root = process.env[APP_PRIVATE_ROOT_ENV];
  if (runtimePlatform !== 'android') {
    if (root === undefined) return undefined;
    throw unsafeFilesystemEntry(
      `${APP_PRIVATE_ROOT_ENV} is only supported on Android.`,
    );
  }
  if (!root) {
    throw unsafeFilesystemEntry(
      `${APP_PRIVATE_ROOT_ENV} must name the app's private data directory on Android.`,
    );
  }
  let trusted = false;
  let cause: unknown;
  try {
    const details = lstatSync(root);
    trusted =
      posix.isAbsolute(root) &&
      posix.resolve(root) === root &&
      root !== parse(root).root &&
      details.isDirectory() &&
      details.uid === process.getuid?.() &&
      (details.mode & 0o077) === 0 &&
      realpathSync.native(root) === root;
  } catch (error) {
    cause = error;
  }
  if (!trusted) {
    throw unsafeFilesystemEntry(
      `${APP_PRIVATE_ROOT_ENV} must be a canonical directory that only the current user can access: ${root}`,
      cause,
    );
  }
  return root;
}

/**
 * The components of the absolute `path` whose custody is checked, outermost
 * first: from the filesystem root, or on Android from the app's private
 * directory. A path outside that directory is refused.
 */
export function custodyPathComponents(
  path: string,
  runtimePlatform?: string,
): string[] {
  const boundary = appPrivateRoot(runtimePlatform);
  const absolute = posix.resolve(path);
  if (
    boundary !== undefined &&
    absolute !== boundary &&
    !absolute.startsWith(`${boundary}/`)
  ) {
    throw unsafeFilesystemEntry(
      `Local application storage must be inside the app's private directory: ${absolute}`,
    );
  }
  const start = boundary ?? posix.parse(absolute).root;
  const components = [start];
  for (const part of absolute.slice(start.length).split('/').filter(Boolean)) {
    components.push(posix.resolve(components.at(-1) as string, part));
  }
  return components;
}
