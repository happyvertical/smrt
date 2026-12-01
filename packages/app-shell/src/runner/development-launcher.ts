// DEVELOPMENT ONLY: children without a uid of their own, rlimits or survivor
// checks. Same process flags, empty environment, framing and deadlines, so the
// wire and the failure handling can be worked on without privileges (macOS
// included). It separates nothing: never run a stranger's code through it.
// The production entry (main.ts) does not import this file, and the bundle
// test holds it to that.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { childFlags } from './limits.ts';
import { killChild, type LaunchedChild, type Launcher } from './slot.ts';

export interface DevelopmentLauncherOptions {
  /** The bundle's folder, absolute and without symbolic links. */
  dir: string;
  /** Another script in place of the child (tests). */
  script?: string;
  /** Other Node flags in place of the child's (tests). */
  flags?: readonly string[];
}

export class DevelopmentLauncher implements Launcher {
  private readonly o: DevelopmentLauncherOptions;

  constructor(o: DevelopmentLauncherOptions) {
    if (process.env.NODE_ENV === 'production')
      throw new Error('the development runner does not run in production');
    if (process.getuid?.() === 0)
      throw new Error('the development runner does not run as root');
    this.o = o;
  }

  launch(): LaunchedChild {
    const child = spawn(
      process.execPath,
      [
        ...(this.o.flags ?? childFlags(this.o.dir)),
        this.o.script ?? join(this.o.dir, 'child.mjs'),
      ],
      {
        env: {},
        cwd: '/',
        detached: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    );
    return { process: child, uid: null };
  }

  async reap(child: LaunchedChild): Promise<'clean'> {
    // What is left of the child's process group; nothing else can be found.
    killChild(child.process);
    return 'clean';
  }
}
