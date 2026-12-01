// The boot self-test: the runner serves nothing until this proves, on this
// kernel and in this container, that a child cannot reach the supervisor, a
// sibling or the filesystem. Any check that cannot be carried out is a
// failure. Nothing from a request is involved.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, type Stats } from 'node:fs';
import { opendir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { IsolatedLauncher } from './isolated-launcher.ts';
import { CHILD_RLIMITS, childFlags, EXIT_MS } from './limits.ts';
import {
  capabilities,
  type Mount,
  type ProcStatus,
  parseMounts,
  processesOf,
  readStatus,
  SYSV_KINDS,
} from './proc.ts';
import { killChild, type LaunchedChild } from './slot.ts';

/** SETGID, SETUID and KILL, and nothing else. */
export const SUPERVISOR_CAPS = (1n << 5n) | (1n << 6n) | (1n << 7n);

const SETPRIV = '/usr/bin/setpriv';
const ACCOUNT_PATHS = [
  '/var/run/secrets/kubernetes.io',
  '/run/secrets/kubernetes.io',
];
/** Folders a container runtime may mount writable for everyone. */
const SHARED_FOLDERS = [
  '/',
  '/dev',
  '/dev/mqueue',
  '/dev/shm',
  '/run',
  '/run/lock',
  '/tmp',
  '/var/lock',
  '/var/run',
  '/var/tmp',
];
/** Kernel filesystems: no program files, and no ordinary files can be made. */
const KERNEL_TYPES = new Set([
  'proc',
  'sysfs',
  'cgroup',
  'cgroup2',
  'devpts',
  'mqueue',
]);

/** More than any intended layout has; the probe tries each one. */
const MAX_WRITABLE_FOLDERS = 1_000;

export class SelfTestError extends Error {
  constructor(check: string) {
    super(check);
    this.name = 'SelfTestError';
  }
}
const must = (ok: boolean, check: string) => {
  if (!ok) throw new SelfTestError(check);
};

/**
 * Does this kernel say it is gVisor? A belt, not proof: a marker can be
 * imitated by whoever controls the kernel. Requiring the runtime is the job
 * of the platform that starts this process.
 */
export function looksLikeGvisor(version: string): boolean {
  return (
    /gvisor/i.test(version) || version.includes('Sun Jan 10 15:06:54 PST 2016')
  );
}

/** Set in `no_new_privs`, however this kernel lets it be read. */
function noNewPrivs(status: ProcStatus): boolean {
  const field = status.field('NoNewPrivs');
  if (field !== undefined) return field === '1';
  const dump = spawnSync(SETPRIV, ['--dump'], {
    env: {},
    encoding: 'latin1',
    timeout: 5_000,
  });
  return /^no_new_privs: 1$/m.test(dump.stdout ?? '');
}

/** The supervisor itself: uid 0, exactly three capabilities, no way to gain more. */
export function checkSupervisor(status: ProcStatus, gvisor: boolean): void {
  must(
    status.uids.length === 4 && status.uids.every((u) => u === 0),
    'supervisor uid is not 0',
  );
  for (const set of ['CapEff', 'CapPrm', 'CapBnd'])
    must(
      capabilities(status, set) === SUPERVISOR_CAPS,
      `supervisor ${set} is not exactly SETUID, SETGID and KILL`,
    );
  const inherited = capabilities(status, 'CapInh');
  must(
    inherited !== undefined && (inherited & ~SUPERVISOR_CAPS) === 0n,
    'supervisor CapInh holds another capability',
  );
  const ambient = capabilities(status, 'CapAmb');
  // gVisor does not print the ambient set.
  must(
    ambient === 0n || (ambient === undefined && gvisor),
    'supervisor CapAmb is not empty',
  );
  must(noNewPrivs(status), 'no_new_privs is not set');
}

/** A file or folder the children run from: root's, and only root may write it. */
function checkOwned(path: string): void {
  for (let at = path; ; at = dirname(at)) {
    const stat = lstatSync(at);
    must(
      !stat.isSymbolicLink() && stat.uid === 0 && (stat.mode & 0o022) === 0,
      `${at} can be changed by someone other than root`,
    );
    if (at === '/') return;
  }
}

/**
 * A mount's own files and folders, the mount point first. What another mount
 * covers is that mount's. Throws when a part a child could enter cannot be
 * searched.
 */
async function* contents(
  mount: Mount,
  points: ReadonlySet<string>,
): AsyncGenerator<[path: string, stat: Stats]> {
  const top = lstatSync(mount.path, { throwIfNoEntry: false });
  if (!top) return;
  yield [mount.path, top];
  const todo = top.isDirectory() ? [mount.path] : [];
  for (let dir = todo.pop(); dir !== undefined; dir = todo.pop()) {
    let entries: Awaited<ReturnType<typeof opendir>>;
    try {
      entries = await opendir(dir);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') continue;
      // Root without DAC_OVERRIDE cannot list a private folder of another
      // user; nor can a child enter it.
      if (code === 'EACCES' && (lstatSync(dir).mode & 0o001) === 0) continue;
      throw new SelfTestError('the filesystem could not be searched');
    }
    for await (const entry of entries) {
      const path = join(dir, entry.name);
      if (points.has(path)) continue;
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat) continue;
      yield [path, stat];
      if (stat.isDirectory()) todo.push(path);
    }
  }
}

const pointsOf = (mounts: readonly Mount[]) =>
  new Set(mounts.map((m) => m.path));

/**
 * Every mount that honours setuid bits, searched for a file that carries one.
 * File capabilities cannot be read here; `no_new_privs` voids both, and the
 * image build removes both.
 */
export async function checkNoSetuid(mounts: readonly Mount[]): Promise<void> {
  const points = pointsOf(mounts);
  for (const mount of mounts) {
    if (mount.options.has('nosuid') || KERNEL_TYPES.has(mount.type)) continue;
    for await (const [path, stat] of contents(mount, points))
      must(
        !stat.isFile() || (stat.mode & 0o6000) === 0,
        `${path} has a setuid or setgid bit`,
      );
  }
}

/**
 * Every folder of every writable mount, for the probe to try: what a child can
 * change may lie deep below a mount point it cannot. A file in one that others
 * may write is refused. A mount that is a single empty file is let pass: a
 * platform may insist on one, and no child can make it longer (FSIZE 0).
 */
export async function writableFolders(
  mounts: readonly Mount[],
): Promise<string[]> {
  const points = pointsOf(mounts);
  const folders: string[] = [];
  for (const mount of mounts) {
    if (mount.options.has('ro') || KERNEL_TYPES.has(mount.type)) continue;
    for await (const [path, stat] of contents(mount, points)) {
      if (stat.isDirectory()) folders.push(path);
      else
        must(
          (path === mount.path && stat.isFile() && stat.size === 0) ||
            stat.isSymbolicLink() ||
            stat.isCharacterDevice() ||
            stat.isBlockDevice() ||
            (stat.mode & 0o022) === 0,
          `${path} can be changed by a child`,
        );
      must(folders.length <= MAX_WRITABLE_FOLDERS, 'too many writable folders');
    }
  }
  return folders;
}

/** What a finished probe printed, as `name=value` lines, and how it ended. */
export function parseProbe(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) out.set(line.slice(0, at), line.slice(at + 1));
  }
  return out;
}

async function output(child: LaunchedChild, ms: number): Promise<string> {
  const proc = child.process;
  const parts: Buffer[] = [];
  let size = 0;
  proc.on('error', () => {});
  proc.stdin?.on('error', () => {});
  proc.stdin?.end();
  proc.stdout?.on('data', (b: Buffer) => {
    size += b.length;
    if (size <= 64 * 1024) parts.push(b);
  });
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    new Promise<void>((resolve) => {
      proc.once('exit', () => setTimeout(resolve, 50));
      proc.once('error', () => resolve());
    }),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
  if (proc.exitCode === null && proc.signalCode === null) {
    const exited = new Promise((r) => proc.once('exit', r));
    killChild(proc);
    await Promise.race([exited, new Promise((r) => setTimeout(r, EXIT_MS))]);
  }
  proc.stdout?.destroy();
  return Buffer.concat(parts).toString('latin1');
}

/** Kill a child, wait for it and require that nothing of it is left. */
async function end(launcher: IsolatedLauncher, child: LaunchedChild) {
  const proc = child.process;
  proc.on('error', () => {});
  proc.stdin?.on('error', () => {});
  if (proc.exitCode === null && proc.signalCode === null) {
    const exited = new Promise((r) => proc.once('exit', r));
    killChild(proc);
    await Promise.race([exited, new Promise((r) => setTimeout(r, EXIT_MS))]);
  }
  must(
    (await launcher.reap(child)) === 'clean',
    'a child left something behind',
  );
}

/** Run one mode of the probe as a child and require every check it made. */
async function probe(
  launcher: IsolatedLauncher,
  flags: readonly string[],
  mode: string,
  checks: readonly string[],
  args: readonly string[] = [],
): Promise<{ result: Map<string, string>; child: LaunchedChild }> {
  const child = launcher.spawnAs(flags, 'probe.mjs', [mode, ...args]);
  const result = parseProbe(await output(child, 20_000));
  for (const name of [...checks, 'done'])
    must(
      result.get(name) === 'ok',
      `${mode} probe: ${name}=${result.get(name) ?? 'missing'}`,
    );
  return { result, child };
}

/** The checks the `os` probe makes; it runs without Node's permission model. */
export const OS_CHECKS = [
  'uid',
  'groups',
  'capabilities',
  'no-new-privs',
  'env',
  'cwd',
  'session',
  'inherited-fds',
  'stdio',
  'limits',
  'read-supervisor',
  'read-init',
  'signal-supervisor',
  'signal-init',
  'read-sibling',
  'signal-sibling',
  'become-root',
  'write-root',
  'write-bundle',
] as const;

/** The checks the `flags` probe makes; it runs with the child's own flags. */
export const FLAG_CHECKS = [
  'fs-read',
  'fs-write',
  'sqlite',
  'spawn',
  'worker',
  'inspector',
  'eval',
  'proto',
  'net',
] as const;

export interface SelfTestOptions {
  launcher: IsolatedLauncher;
  requireGvisor: boolean;
  log?: (event: string, fields?: Record<string, string | number>) => void;
}

export async function selfTest(o: SelfTestOptions): Promise<void> {
  const { launcher } = o;
  const gvisor = looksLikeGvisor(readFileSync('/proc/version', 'latin1'));
  must(gvisor || !o.requireGvisor, 'the kernel is not gVisor');
  checkSupervisor(readStatus('self'), gvisor);

  for (const path of [
    ...readdirSync(launcher.dir).map((name) => join(launcher.dir, name)),
    launcher.node,
    launcher.prlimit,
  ])
    checkOwned(path);
  for (const path of ACCOUNT_PATHS)
    must(
      !lstatSync(path, { throwIfNoEntry: false }),
      'a service account is mounted',
    );
  const mounts = parseMounts(readFileSync('/proc/self/mountinfo', 'latin1'));
  const root = mounts.find((m) => m.path === '/');
  must(!!root?.options.has('ro'), 'the root filesystem is not read-only');
  await checkNoSetuid(mounts);

  // Without the lists, shared memory a child leaves could not be found. gVisor
  // is not known to print them.
  must(
    gvisor ||
      SYSV_KINDS.every((kind) =>
        lstatSync(`/proc/sysvipc/${kind}`, { throwIfNoEntry: false }),
      ),
    'System V IPC objects cannot be listed',
  );

  const inRange = (uid: number) => launcher.uids.has(uid);
  must(
    processesOf(inRange).live.length === 0,
    'a process already runs as a child uid',
  );

  const folders = [
    ...new Set([
      ...SHARED_FOLDERS,
      launcher.dir,
      ...mounts.filter((m) => !KERNEL_TYPES.has(m.type)).map((m) => m.path),
      ...(await writableFolders(mounts)),
      ...mounts.filter((m) => m.type === 'mqueue').map((m) => m.path),
    ]),
  ].filter((p) => lstatSync(p, { throwIfNoEntry: false })?.isDirectory());
  // A child as they wait for requests: no privilege of its own protects it, so
  // only the uid keeps another child out.
  const sibling = launcher.launch();
  let os: Awaited<ReturnType<typeof probe>>;
  try {
    os = await probe(launcher, [], 'os', OS_CHECKS, [
      String(process.pid),
      String(sibling.process.pid),
      launcher.dir,
      gvisor ? 'gvisor' : 'linux',
      CHILD_RLIMITS.map(([, name, value]) => `${name}=${value}`).join(','),
      ...folders,
    ]);
    must(
      sibling.process.exitCode === null && sibling.process.signalCode === null,
      'the sibling of the os probe ended',
    );
  } finally {
    await end(launcher, sibling);
  }
  must(
    (await launcher.reap(os.child)) === 'clean',
    'the os probe left something behind',
  );
  const shared = (os.result.get('creatable') ?? '').split(':').filter(Boolean);
  for (const dir of shared) {
    const stat = lstatSync(dir);
    must(
      stat.isDirectory() &&
        stat.uid === 0 &&
        // Without the sticky bit a child could change the folder's attributes
        // and a sibling's files.
        (stat.mode & 0o1000) !== 0 &&
        readdirSync(dir).length === 0,
      `${dir} is shared between children and cannot be kept empty`,
    );
  }
  launcher.sweep = shared;

  const flags = await probe(
    launcher,
    childFlags(launcher.dir),
    'flags',
    FLAG_CHECKS,
  );
  must(
    (await launcher.reap(flags.child)) === 'clean',
    'the flags probe left something behind',
  );

  // A child that leaves a process of its own session and files behind: it is
  // found, it is ended, and what it left is removed.
  const stray = await probe(launcher, [], 'stray', [], shared);
  const uid = stray.child.uid ?? -1;
  must(
    processesOf((u) => u === uid).live.length > 0,
    'a stray process is not seen',
  );
  must(
    (await launcher.reap(stray.child)) === 'survivors',
    'a stray process is not noticed',
  );
  must(processesOf(inRange).live.length === 0, 'a stray process survives');
  for (const dir of shared)
    must(readdirSync(dir).length === 0, `${dir} is not emptied`);
  o.log?.('self_test', {
    gvisor: gvisor ? 1 : 0,
    shared_folders: shared.length,
  });
}
