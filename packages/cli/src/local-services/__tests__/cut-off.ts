// A process that dies at a chosen moment, without one: from then on nothing it
// does reaches the disk, so what its cleanup would have repaired stays as a
// power cut leaves it. The code under test is unchanged and unaware.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';

/** The changes a crash can fall between. The first path is what is compared. */
const STEPS = ['rename', 'rm', 'unlink', 'link'] as const;
const OTHERS = [
  'chmod',
  'copyFile',
  'mkdir',
  'rmdir',
  'write',
  'writeFile',
] as const;

export interface Step {
  op: (typeof STEPS)[number];
  from: string;
  to: string;
}

type Fn = (...args: unknown[]) => unknown;

/** Run `work`, which dies right after the step `dies` picks. */
export async function cutOff(
  dies: (step: Step, index: number) => boolean,
  work: () => Promise<unknown>,
): Promise<{ died: boolean; steps: Step[] }> {
  let died = false;
  const steps: Step[] = [];
  const undo: Array<() => void> = [];
  const gone = () => new Error('the process is gone');
  const patch = (
    target: Record<string, Fn>,
    name: string,
    make: (original: Fn) => Fn,
  ) => {
    const original = target[name];
    if (typeof original !== 'function') return;
    target[name] = make(original);
    undo.push(() => {
      target[name] = original;
    });
  };
  const note = (op: Step['op'], args: unknown[]) => {
    const step = { op, from: String(args[0]), to: String(args[1] ?? '') };
    steps.push(step);
    if (dies(step, steps.length)) died = true;
  };
  const sync = fs as unknown as Record<string, Fn>;
  const promises = fs.promises as unknown as Record<string, Fn>;
  for (const op of STEPS) {
    patch(sync, `${op}Sync`, (original) => (...args) => {
      if (died) throw gone();
      const result = original(...args);
      note(op, args);
      if (died) throw gone();
      return result;
    });
    patch(promises, op, (original) => async (...args) => {
      if (died) throw gone();
      const result = await original(...args);
      note(op, args);
      if (died) throw gone();
      return result;
    });
  }
  for (const op of OTHERS) {
    patch(sync, `${op}Sync`, (original) => (...args) => {
      if (died) throw gone();
      return original(...args);
    });
    patch(promises, op, (original) => async (...args) => {
      if (died) throw gone();
      return original(...args);
    });
  }
  const writes = (flags: unknown) =>
    typeof flags === 'number'
      ? (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) !== 0
      : typeof flags === 'string' && flags !== 'r';
  patch(sync, 'openSync', (original) => (...args) => {
    if (died && writes(args[1])) throw gone();
    return original(...args);
  });
  patch(promises, 'open', (original) => async (...args) => {
    if (died && writes(args[1])) throw gone();
    return original(...args);
  });
  syncBuiltinESMExports();
  try {
    await work().catch((error) => {
      if (!died) throw error;
    });
  } finally {
    for (const back of undo) back();
    syncBuiltinESMExports();
  }
  return { died, steps };
}

/** Give the locks this process holds in `directory` to a process that ended. */
export function abandonLocks(directory: string): void {
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith('.sqlite')) continue;
    const path = join(directory, entry.name);
    const text = fs.readFileSync(path, 'utf8');
    const held = `"pid":${process.pid},`;
    if (text.includes(held))
      fs.writeFileSync(path, text.replace(held, `"pid":${pid},`));
  }
}
