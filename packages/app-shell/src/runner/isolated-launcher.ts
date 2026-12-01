// Production children: a uid of their own, an empty environment, stdio only,
// Node's permission model and rlimits, and a confirmed end. Linux, uid 0 with
// SETUID, SETGID and KILL. The boot self-test (self-test.ts) proves that this
// kernel enforces what is asked for here.
import { spawn } from 'node:child_process';
import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CHILD_RLIMITS, childFlags, PRLIMIT, SURVIVOR_MS } from './limits.ts';
import { hasSysvObjects, processesOf } from './proc.ts';
import type { LaunchedChild, Launcher } from './slot.ts';
import { UidRange } from './uids.ts';

export interface IsolatedLauncherOptions {
  /** The bundle's folder, absolute and without symbolic links. */
  dir: string;
  uids?: UidRange;
  prlimit?: string;
  node?: string;
  proc?: string;
}

export class IsolatedLauncher implements Launcher {
  readonly dir: string;
  readonly uids: UidRange;
  readonly prlimit: string;
  readonly node: string;
  /**
   * Folders a child can create (empty) files in, found by the self-test. They
   * are emptied after every child, so nothing is handed to a later one.
   */
  sweep: readonly string[] = [];
  private readonly proc: string;
  /** uids of the children not yet confirmed gone. */
  private readonly live = new Set<number>();

  constructor(o: IsolatedLauncherOptions) {
    this.dir = o.dir;
    this.uids = o.uids ?? new UidRange();
    this.prlimit = o.prlimit ?? PRLIMIT;
    this.node = o.node ?? process.execPath;
    this.proc = o.proc ?? '/proc';
  }

  launch(): LaunchedChild {
    return this.spawnAs(childFlags(this.dir), 'child.mjs', []);
  }

  /** Start one of the bundle's scripts as the next uid, limits included. */
  spawnAs(
    flags: readonly string[],
    script: string,
    args: readonly string[],
  ): LaunchedChild {
    const uid = this.uids.next();
    this.live.add(uid);
    const child = spawn(
      this.prlimit,
      [
        ...CHILD_RLIMITS.map(([arg]) => arg),
        '--',
        this.node,
        ...flags,
        join(this.dir, script),
        ...args,
      ],
      {
        uid,
        gid: uid,
        env: {},
        cwd: '/',
        detached: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    );
    return { process: child, uid };
  }

  async reap(child: LaunchedChild): Promise<'clean' | 'survivors'> {
    const { uid } = child;
    if (uid === null) throw new Error('a child without a uid');
    const mine = (u: number) => u === uid;
    let found = false;
    const dead = new Set<number>();
    const until = performance.now() + SURVIVOR_MS;
    for (;;) {
      const { live, zombies, vanished } = processesOf(mine, this.proc);
      // A process that ended while the list was read may have forked first: the
      // list says nothing then, and is read again.
      let settled = !vanished;
      for (const pid of zombies)
        if (!dead.has(pid)) {
          dead.add(pid);
          settled = false;
        }
      // A zombie runs nothing, but only an adopted process can leave one here:
      // the child itself has been waited for.
      if (dead.size || live.length) found = true;
      if (settled && !live.length) break;
      if (performance.now() > until)
        throw new Error('a process outlived its child');
      for (const pid of live)
        try {
          process.kill(pid, 'SIGKILL');
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e;
        }
      await new Promise((r) => setTimeout(r, 5));
    }
    // Objects that outlive a process. This uid's only: a sibling is still
    // running, and is checked at its own end.
    if (hasSysvObjects(mine, this.proc))
      throw new Error('a child left shared memory behind');
    const others = (u: number) => u !== uid && this.live.has(u);
    for (const dir of this.sweep)
      if (sweepFolder(dir, mine, others)) found = true;
    this.live.delete(uid);
    return found ? 'survivors' : 'clean';
  }
}

/**
 * Remove what a uid left in a folder that was empty at boot. Throws when some
 * of it stays, or when an entry is neither this uid's nor another live
 * child's: a hard link has the owner of the file it names.
 */
export function sweepFolder(
  dir: string,
  mine: (uid: number) => boolean,
  others: (uid: number) => boolean,
): boolean {
  let found = false;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const owner = lstatSync(path, { throwIfNoEntry: false })?.uid;
    if (owner === undefined || others(owner)) continue;
    if (!mine(owner)) throw new Error('a file of no child in a shared folder');
    found = true;
    rmSync(path, { recursive: true, force: true });
    if (lstatSync(path, { throwIfNoEntry: false }))
      throw new Error('a file outlived its child');
  }
  return found;
}
