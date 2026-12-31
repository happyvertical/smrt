/**
 * Mobile custody starts at the native host's app-private directory. Android
 * supplies Context.getDataDir(); iOS supplies a dedicated directory under
 * Application Support. The host establishes sandbox membership. The runtime
 * verifies the boundary itself and checks each component below it.
 */

import { lstatSync, realpathSync } from 'node:fs';
import { parse, posix } from 'node:path';
import { custodyContext } from './custody-context.js';
import { unsafeFilesystemEntry } from './local-runtime-error.js';

export const APP_PRIVATE_ROOT_ENV = 'SMRT_APP_PRIVATE_ROOT';

/** The validated boundary on Android and iOS, `undefined` elsewhere. */
export function appPrivateRoot(
  runtimePlatform: string = custodyContext().platform,
): string | undefined {
  const root = process.env[APP_PRIVATE_ROOT_ENV];
  const isIos = custodyContext().platform === 'ios';
  if (isIos !== (runtimePlatform === 'ios')) {
    throw unsafeFilesystemEntry(
      'iOS custody requires the actual iOS platform.',
    );
  }
  if (runtimePlatform !== 'android' && !isIos) {
    if (root === undefined) return undefined;
    throw unsafeFilesystemEntry(
      `${APP_PRIVATE_ROOT_ENV} is only supported on Android and iOS.`,
    );
  }
  if (!root) {
    throw unsafeFilesystemEntry(
      `${APP_PRIVATE_ROOT_ENV} must name the app's private data directory on ${runtimePlatform}.`,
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
      (isIos
        ? (details.mode & 0o7777) === 0o700
        : (details.mode & 0o077) === 0) &&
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
 * The boundary itself participates in the walk, but an iOS application may
 * only claim a dedicated directory below it as its data or state root.
 */
export function assertIosStorageRoot(root: string): string | undefined {
  if (custodyContext().platform !== 'ios') return;
  const boundary = appPrivateRoot();
  if (
    !boundary ||
    posix.resolve(root) !== root ||
    !root.startsWith(`${boundary}/`)
  ) {
    throw unsafeFilesystemEntry(
      "Local application storage must be inside the app's private directory.",
    );
  }
  return boundary;
}

/** Keep identity stable when iOS relocates the verified sandbox as a unit. */
export function applicationPathIdentity(path: string): string {
  const boundary = assertIosStorageRoot(path);
  return boundary ? posix.relative(boundary, path) : path;
}

/**
 * The components of the absolute `path` whose custody is checked, outermost
 * first: from the filesystem root, or on mobile from the app's private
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
