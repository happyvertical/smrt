/**
 * Whether a restore that was cut off explains the state a data root is in.
 *
 * A desktop shell checks its data root before it starts the host, and the host
 * is what settles an interrupted restore. So the check has to tell a root in
 * the middle of its own restore from one that was copied or lost. The evidence
 * is only what this location's private state root says about this very data
 * root; the state root is derived from the data root's path, so a copied
 * folder never brings any along. Nothing here changes anything, and the
 * runtime still refuses a root that is not in custody.
 */

import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  inspectDataRootSwap,
  isPreviousDataRoot,
  sameDataRoot,
} from './data-root-swap.js';
import { isPrivateFileStat } from './private-files.js';

/** What waits for the next start, in the state root. Holds no secret. */
export const RESTORE_REQUEST_FILENAME = 'restore-request.json';
export const MAX_RESTORE_REQUEST_BYTES = 16 * 1024;

/**
 * What a cut-off restore did to a data root: `moved-aside` (the old root is
 * beside it and nothing is in its place) or `replaced` (the restored data may
 * be in place before this location took custody of it).
 */
export type InterruptedRestore = 'moved-aside' | 'replaced';

function isPrivateDirectory(path: string): boolean {
  const details = lstatSync(path);
  const uid = process.getuid?.();
  return (
    details.isDirectory() &&
    (process.platform === 'win32' ||
      (details.uid === uid && (details.mode & 0o077) === 0))
  );
}

/** Whether the request says that its data was put in place of `dataRoot`. */
function requestReplaced(stateRoot: string, dataRoot: string): boolean {
  const descriptor = openSync(
    join(stateRoot, RESTORE_REQUEST_FILENAME),
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  let text: string;
  try {
    if (!isPrivateFileStat(fstatSync(descriptor), MAX_RESTORE_REQUEST_BYTES))
      return false;
    text = readFileSync(descriptor, 'utf8');
  } finally {
    closeSync(descriptor);
  }
  const request = JSON.parse(text) as {
    v?: unknown;
    attempts?: unknown;
    dataRoot?: unknown;
    installed?: { previous?: unknown } | null;
  } | null;
  const previous = request?.installed?.previous;
  return (
    request?.v === 1 &&
    Number.isInteger(request.attempts) &&
    (request.attempts as number) >= 1 &&
    typeof request.dataRoot === 'string' &&
    sameDataRoot(request.dataRoot, dataRoot) &&
    (previous === null ||
      (typeof previous === 'string' && isPreviousDataRoot(dataRoot, previous)))
  );
}

/**
 * The interrupted restore of `dataRoot` on record in `stateRoot`, or `null`:
 * none, a damaged or unsafe record, or one that names another data root.
 */
export function interruptedRestoreOf(
  stateRoot: string,
  dataRoot: string,
): InterruptedRestore | null {
  try {
    if (!isPrivateDirectory(stateRoot)) return null;
    const swap = inspectDataRootSwap(stateRoot, dataRoot);
    if (swap)
      return swap.previousPresent && !exists(dataRoot)
        ? 'moved-aside'
        : 'replaced';
    return requestReplaced(stateRoot, dataRoot) ? 'replaced' : null;
  } catch {
    return null;
  }
}

function exists(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}
