/**
 * `smrt app prune` (#4826): delete the data roots restores replaced. Each is a
 * full plaintext copy, installation seed and application secret included, so
 * they should not accumulate. Without `--yes` it only lists what it would do.
 */

import { rmSync } from 'node:fs';
import {
  acquireWriterLease,
  dataRootSwapPending,
  listPreviousDataRoots,
  setAsideStamp,
  withOperationLock,
} from '@happyvertical/smrt-app-runtime';
import { AppCommandError } from './errors.js';
import { type AppContext, preparedStateRoot } from './runtime.js';

/** Retention default: the newest one is kept whatever its age. */
export const DEFAULT_PREVIOUS_ROOTS_KEPT = 1;
/** Retention default: others are removed once replaced this many days ago. */
export const DEFAULT_PREVIOUS_ROOT_DAYS = 30;

const USAGE =
  'Usage: smrt app prune [--keep <n>] [--older-than-days <d>] [--yes]';

function parseArgs(args: string[]) {
  const options = {
    keep: DEFAULT_PREVIOUS_ROOTS_KEPT,
    days: DEFAULT_PREVIOUS_ROOT_DAYS,
    confirmed: false,
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === '--yes') {
      options.confirmed = true;
      continue;
    }
    const value = args[index + 1];
    if (
      (flag !== '--keep' && flag !== '--older-than-days') ||
      value === undefined ||
      !/^\d{1,6}$/.test(value)
    ) {
      throw new AppCommandError(USAGE, 2);
    }
    options[flag === '--keep' ? 'keep' : 'days'] = Number(value);
    index += 1;
  }
  return options;
}

export async function runPruneOperation(
  context: AppContext,
  args: string[],
): Promise<number> {
  const { keep, days, confirmed } = parseArgs(args);
  const runtime = await context.deps.resolveRuntime(context.sourceRoot);
  if (runtime.profile !== 'local') {
    throw new Error('app:prune is local-profile only.');
  }
  const { root } = context.deps.runtime.resolveLocalRuntimePaths({
    appId: context.appId,
    dataDirectory: process.env.SMRT_DATA_DIR,
    sourceRoot: context.sourceRoot,
  });
  const stateRoot = preparedStateRoot(context);
  const report = await withOperationLock(stateRoot, 'prune', (lock) => {
    const writer = acquireWriterLease(stateRoot, {
      operationInstance: lock.instance,
    });
    try {
      if (dataRootSwapPending(stateRoot)) {
        throw new Error(
          'A data-root swap is pending; run restore-latest --recover first.',
        );
      }
      const cutoff = Date.now() - days * 86_400_000;
      const all = listPreviousDataRoots(root);
      const remove = all
        .slice(keep)
        .filter((entry) => entry.setAsideAt.getTime() <= cutoff);
      if (confirmed) {
        for (const entry of remove) {
          rmSync(entry.path, { recursive: true, force: true });
          rmSync(setAsideStamp(entry.path), { force: true });
        }
      }
      const describe = (entry: (typeof all)[number]) => ({
        path: entry.path,
        setAsideAt: entry.setAsideAt.toISOString(),
      });
      return Promise.resolve({
        schemaVersion: 1,
        status: confirmed ? 'pruned' : 'confirmation-required',
        retention: { keep, olderThanDays: days },
        removed: confirmed ? remove.map(describe) : [],
        wouldRemove: confirmed ? [] : remove.map(describe),
        kept: all.filter((entry) => !remove.includes(entry)).map(describe),
      });
    } finally {
      writer.release();
    }
  });
  context.io.stdout(`${JSON.stringify(report, null, 2)}\n`);
  return 0;
}
