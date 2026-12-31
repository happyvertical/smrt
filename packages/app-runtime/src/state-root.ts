/**
 * Private, app-bound state root shared by the running web process and the
 * `smrt app` operator commands (`writer.lease`, `operation.lock`, onboarding
 * handoff files).
 *
 * The path is derived from the canonical application/data identity so every
 * process managing one database root shares one lock domain. Moved here from
 * `@happyvertical/smrt-cli/app` (which re-exports it) so the web process does
 * not depend on the CLI package; files, names, and error messages are
 * unchanged from the template's former `scripts/smrt-runtime-identity.mjs`.
 */

import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { homedir, platform } from 'node:os';
import { join, parse, relative, resolve, win32 } from 'node:path';
import {
  appPrivateRoot,
  assertIosStorageRoot,
  custodyPathComponents,
} from './app-private-root.js';
import { custodyContext } from './custody-context.js';
import { errorCode } from './error-code.js';
import { resolveLocalRuntimePaths, validateApplicationId } from './index.js';
import { assertAllowedStateBase } from './local-custody.js';
import { lookupWindowsEnvironment } from './windows-acl-inspector.js';
import { preparePrivateWindowsTree } from './windows-custody.js';
import {
  foldWindowsCase,
  isInsideWindowsPath,
  validateWindowsPath,
  WINDOWS_DERIVED_PATH_RESERVE,
} from './windows-paths.js';

/** Inputs for the state-root resolvers. */
export interface ApplicationStateRootOptions {
  appId: string;
  dataDirectory?: string;
  sourceRoot?: string;
  /** Testable platform override. */
  platformName?: NodeJS.Platform | string;
  /** Testable home-directory override. */
  homeDirectory?: string;
  /** Testable environment override. */
  environment?: Record<string, string | undefined>;
}

/** Where the machine-local base of a state root came from. */
export type ApplicationStateRootSource =
  /** `XDG_STATE_HOME`, set explicitly by the operator (Linux and others). */
  | 'xdg-state-home'
  /** `LOCALAPPDATA` on Windows. */
  | 'local-app-data'
  /** The user's home directory: it exists only as long as the home does. */
  | 'home-directory';

function statePlatform(options: ApplicationStateRootOptions): string {
  const actual = custodyContext().platform;
  const selected = options.platformName || actual;
  if ((actual === 'ios') !== (selected === 'ios')) {
    throw new Error('iOS application state requires iOS custody.');
  }
  return selected;
}

function stateBaseFor(options: ApplicationStateRootOptions): {
  base: string;
  source: ApplicationStateRootSource;
} {
  const platformName = options.platformName || platform();
  const homeDirectory = options.homeDirectory || homedir();
  const environment = options.environment || process.env;
  if (platformName === 'darwin') {
    return {
      base: join(homeDirectory, 'Library', 'Application Support'),
      source: 'home-directory',
    };
  }
  if (platformName === 'win32') {
    return environment.LOCALAPPDATA
      ? { base: environment.LOCALAPPDATA, source: 'local-app-data' }
      : { base: homeDirectory, source: 'home-directory' };
  }
  return environment.XDG_STATE_HOME
    ? { base: environment.XDG_STATE_HOME, source: 'xdg-state-home' }
    : {
        base: join(homeDirectory, '.local', 'state'),
        source: 'home-directory',
      };
}

/**
 * Which setting decides where this location's custody record lives. A state
 * root derived from the home directory is lost when the home is recreated
 * (an ephemeral container filesystem), which makes the next start of a
 * persisted data root look like an unverified arrival.
 */
export function applicationStateRootSource(
  options: ApplicationStateRootOptions,
): ApplicationStateRootSource {
  return stateBaseFor(options).source;
}

/**
 * State is derived from the canonical application/data identity. It is not an
 * independent override because every process and operator command must share
 * one lock domain for a given database root.
 */
export function resolveApplicationStateRoot(
  options: ApplicationStateRootOptions,
): string {
  const platformName = statePlatform(options);
  const homeDirectory = options.homeDirectory || homedir();
  const environment = options.environment || process.env;
  if (platformName === 'win32') {
    return resolveWindowsStateRoot(options, homeDirectory, environment);
  }
  const paths = resolveLocalRuntimePaths({
    appId: options.appId,
    dataDirectory: options.dataDirectory,
    sourceRoot: options.sourceRoot,
  });
  const stateBase = stateBaseFor({ ...options, platformName }).base;
  assertAllowedStateBase(stateBase, platformName as NodeJS.Platform);
  // iOS may relocate the whole sandbox at installation time. Only the
  // verified host boundary moves; the data path inside it remains stable.
  let dataPath = resolve(paths.root);
  if (platformName === 'ios') {
    const boundary = appPrivateRoot(platformName);
    if (!boundary) {
      throw new Error('iOS application state requires iOS custody.');
    }
    dataPath = relative(boundary, paths.root);
  }
  const dataIdentity = createHash('sha256')
    .update(dataPath)
    .digest('hex')
    .slice(0, 12);
  const stateRoot = resolve(
    stateBase,
    `.${options.appId}-${dataIdentity}-state`,
  );
  assertIosStorageRoot(stateRoot);
  return stateRoot;
}

/**
 * Windows state root: machine-local `%LOCALAPPDATA%` only (never the home
 * directory), the data-root identity is case-folded so spellings of one
 * directory share one lock domain, and every path passes the Windows lexical
 * rule.
 */
function resolveWindowsStateRoot(
  options: ApplicationStateRootOptions,
  homeDirectory: string,
  environment: Record<string, string | undefined>,
): string {
  const paths = resolveLocalRuntimePaths({
    appId: options.appId,
    dataDirectory: options.dataDirectory,
    sourceRoot: options.sourceRoot,
    platform: 'win32',
    homeDirectory,
    env: environment,
  });
  const localAppData = lookupWindowsEnvironment(environment, 'LOCALAPPDATA');
  if (localAppData === undefined || localAppData === '') {
    throw new Error(
      'LOCALAPPDATA is required for Windows application state; the roaming profile and the home directory are never used.',
    );
  }
  const stateBase = validateWindowsPath(localAppData, 'LOCALAPPDATA');
  assertAllowedStateBase(stateBase, 'win32');
  const dataIdentity = createHash('sha256')
    .update(foldWindowsCase(paths.root))
    .digest('hex')
    .slice(0, 12);
  return validateWindowsPath(
    win32.join(stateBase, `.${options.appId}-${dataIdentity}-state`),
    'Application state root',
    WINDOWS_DERIVED_PATH_RESERVE,
  );
}

/** Windows: the same private, app-bound state root under the W6 rule. */
function prepareWindowsStateRoot(options: ApplicationStateRootOptions): string {
  const rt = custodyContext().windows;
  const sourceRoot = rt.realpath(
    win32.resolve(options.sourceRoot || process.cwd()),
  );
  const stateRoot = resolveApplicationStateRoot(options);
  if (
    isInsideWindowsPath(sourceRoot, stateRoot) ||
    isInsideWindowsPath(stateRoot, sourceRoot)
  ) {
    throw new Error('Application state must remain outside the source tree.');
  }
  preparePrivateWindowsTree(rt, {
    directory: stateRoot,
    file: {
      path: win32.join(
        stateRoot,
        `.smrt-state-${validateApplicationId(options.appId)}`,
      ),
      size: 0,
    },
  });
  return stateRoot;
}

function isInside(parent: string, child: string): boolean {
  const relative = child.slice(parent.length);
  return (
    child === parent ||
    (child.startsWith(parent) &&
      (relative.startsWith('/') || relative.startsWith('\\')))
  );
}

/** Owner check seam; production uses the real process uid. */
export interface StateCustodyOptions {
  /**
   * Testable uid override (e.g. to prove a foreign owner is rejected). It can
   * only substitute a uid; it cannot disable the ownership check.
   */
  currentUid?: number;
}

/**
 * Create or verify the private, app-bound state/lock directory.
 */
export function prepareApplicationStateRoot(
  options: ApplicationStateRootOptions & StateCustodyOptions,
): string {
  const platformName = statePlatform(options);
  if (platformName === 'win32') {
    return prepareWindowsStateRoot(options);
  }
  const sourceRoot = realpathSync(resolve(options.sourceRoot || process.cwd()));
  const stateRoot = resolveApplicationStateRoot({ ...options, platformName });
  if (isInside(sourceRoot, stateRoot) || isInside(stateRoot, sourceRoot)) {
    throw new Error('Application state must remain outside the source tree.');
  }
  const currentUid = options.currentUid ?? process.getuid?.();
  if (currentUid === undefined) {
    // Never skip the owner checks for lack of an identity.
    throw new Error(
      'Application state requires a numeric current-user identity.',
    );
  }
  const trustSystemOwner = platformName !== 'android' && platformName !== 'ios';
  for (const component of custodyPathComponents(stateRoot, platformName)) {
    if (component === parse(component).root) continue;
    try {
      const details = lstatSync(component);
      if (details.isSymbolicLink()) {
        throw new Error(
          `Application state path component is unsafe: ${component} (symbolic link). Select an explicit trusted canonical path; on macOS /tmp is commonly /private/tmp. Do not automatically trust symlink targets.`,
        );
      }
      if (!details.isDirectory()) {
        throw new Error(
          `Application state path component is unsafe: ${component}`,
        );
      }
      const systemOwned = trustSystemOwner && details.uid === 0;
      const sharedStickyRoot = systemOwned && (details.mode & 0o1000) !== 0;
      if (
        (details.uid !== currentUid && !systemOwned) ||
        ((details.mode & 0o022) !== 0 && !sharedStickyRoot)
      ) {
        throw new Error(
          `Application state path lacks trusted custody: ${component}`,
        );
      }
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error;
      try {
        mkdirSync(component, { mode: 0o700 });
      } catch (mkdirError) {
        if (errorCode(mkdirError) !== 'EEXIST') throw mkdirError;
      }
      const created = lstatSync(component);
      if (
        created.isSymbolicLink() ||
        !created.isDirectory() ||
        created.uid !== currentUid ||
        (created.mode & 0o777) !== 0o700
      ) {
        throw new Error(
          `Application state path component is unsafe: ${component}`,
        );
      }
    }
  }
  const rootDetails = lstatSync(stateRoot);
  if (
    rootDetails.isSymbolicLink() ||
    !rootDetails.isDirectory() ||
    rootDetails.uid !== currentUid ||
    (rootDetails.mode & 0o777) !== 0o700
  ) {
    throw new Error(
      'Application state root must be current-user-owned mode 0700.',
    );
  }
  const markerPath = join(
    stateRoot,
    `.smrt-state-${validateApplicationId(options.appId)}`,
  );
  let descriptor: number | undefined;
  try {
    descriptor = openSync(
      markerPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      0o600,
    );
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
    const marker = lstatSync(markerPath);
    if (
      marker.isSymbolicLink() ||
      !marker.isFile() ||
      marker.size !== 0 ||
      marker.uid !== currentUid ||
      (marker.mode & 0o777) !== 0o600
    ) {
      throw new Error('Application state marker is unsafe.');
    }
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  return stateRoot;
}

/**
 * Hand-off files `smrt app setup` / `recover` leave in the private state root.
 * They hold the loopback `/setup?token=` URL, so they are spent once the owner
 * claim commits.
 */
export const ONBOARDING_HANDOFF_FILES: readonly string[] = Object.freeze([
  'onboarding.json',
  'onboarding-launch.html',
]);

/**
 * Remove the onboarding hand-off files from `stateRoot`. Missing files are
 * fine. Call only after the owner claim transaction has committed.
 */
export function removeOnboardingHandoff(stateRoot: string): void {
  for (const file of ONBOARDING_HANDOFF_FILES) {
    rmSync(join(stateRoot, file), { force: true });
  }
}
