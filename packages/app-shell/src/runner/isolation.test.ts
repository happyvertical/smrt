import {
  chmodSync,
  chownSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { keyPair } from '../../test-support/runner/client.ts';
import { assertProcess, readConfig } from './config.ts';
import { IsolatedLauncher, sweepFolder } from './isolated-launcher.ts';
import { CHILD_RLIMITS, childFlags, SUPERVISOR_FLAGS } from './limits.ts';
import {
  capabilities,
  hasSysvObjects,
  parseLimits,
  parseMounts,
  parseStatus,
  processesOf,
} from './proc.ts';
import {
  checkNoSetuid,
  checkSupervisor,
  looksLikeGvisor,
  parseProbe,
  writableFolders,
} from './self-test.ts';

const dirs: string[] = [];
const scratch = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smrt-runner-iso-')));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const STATUS = `Name:\tnode
State:\tS (sleeping)
Uid:\t0\t0\t0\t0
Gid:\t0\t0\t0\t0
Groups:\t
CapInh:\t0000000000000000
CapPrm:\t00000000000000e0
CapEff:\t00000000000000e0
CapBnd:\t00000000000000e0
CapAmb:\t0000000000000000
NoNewPrivs:\t1
`;
const status = (change: [RegExp, string] = [/$^/, '']) =>
  parseStatus(STATUS.replace(...change));

describe('supervisor privileges', () => {
  it('accepts uid 0 with exactly SETUID, SETGID and KILL', () => {
    expect(() => checkSupervisor(status(), false)).not.toThrow();
    expect(capabilities(status(), 'CapEff')).toBe(0xe0n);
  });

  it.each<[string, [RegExp, string]]>([
    ['another uid', [/Uid:\t0\t0/, 'Uid:\t1000\t0']],
    ['a saved uid', [/Uid:.*/, 'Uid:\t0\t0\t7\t0']],
    ['no uid line', [/Uid:.*\n/, '']],
    [
      'an extra effective capability',
      [/CapEff:.*/, 'CapEff:\t00000000000000e2'],
    ],
    ['a missing capability', [/CapPrm:.*/, 'CapPrm:\t00000000000000c0']],
    ['a wider bounding set', [/CapBnd:.*/, 'CapBnd:\t000001ffffffffff']],
    ['an inheritable capability', [/CapInh:.*/, 'CapInh:\t0000000000000001']],
    ['no inheritable set', [/CapInh:.*\n/, '']],
    ['an ambient capability', [/CapAmb:.*/, 'CapAmb:\t0000000000000020']],
    ['an unprinted ambient set', [/CapAmb:.*\n/, '']],
    ['no no_new_privs', [/NoNewPrivs:.*/, 'NoNewPrivs:\t0']],
  ])('refuses %s', (_what, change) => {
    expect(() => checkSupervisor(status(change), false)).toThrow();
  });

  it('takes an unprinted ambient set only from gVisor', () => {
    expect(() =>
      checkSupervisor(status([/CapAmb:.*\n/, '']), true),
    ).not.toThrow();
  });

  it('reads the gVisor marker', () => {
    expect(
      looksLikeGvisor(
        'Linux version 4.4.0 (x) #1 SMP Sun Jan 10 15:06:54 PST 2016',
      ),
    ).toBe(true);
    expect(looksLikeGvisor('Linux version 4.19.0-gvisor #1')).toBe(true);
    expect(looksLikeGvisor('Linux version 6.8.0-generic (gcc) #1 SMP')).toBe(
      false,
    );
  });
});

describe('how the process is started', () => {
  const good = {
    platform: 'linux',
    uid: 0,
    execArgv: SUPERVISOR_FLAGS,
    argv: [],
    env: { PATH: '/usr/bin', NODE_VERSION: '26' },
  };
  it('accepts its own flags, in any order', () => {
    expect(() => assertProcess(good)).not.toThrow();
    expect(() =>
      assertProcess({ ...good, execArgv: [...SUPERVISOR_FLAGS].reverse() }),
    ).not.toThrow();
  });
  it.each([
    ['another system', { platform: 'darwin' }],
    ['another uid', { uid: 1000 }],
    ['no uid', { uid: undefined }],
    ['missing flags', { execArgv: [] }],
    ['an inspector', { execArgv: [...SUPERVISOR_FLAGS, '--inspect'] }],
    ['a preload', { execArgv: [...SUPERVISOR_FLAGS, '--import=x'] }],
    ['an argument', { argv: ['--development'] }],
    ['NODE_OPTIONS', { env: { NODE_OPTIONS: '' } }],
    ['NODE_EXTRA_CA_CERTS', { env: { NODE_EXTRA_CA_CERTS: 'x' } }],
    ['LD_PRELOAD', { env: { LD_PRELOAD: 'x' } }],
  ])('refuses %s', (_what, change) => {
    expect(() => assertProcess({ ...good, ...change })).toThrow();
  });
});

describe('configuration', () => {
  const key = keyPair();
  const env = {
    SMRT_METHOD_RUNNER_AUDIENCE: 'a',
    SMRT_METHOD_RUNNER_PUBLIC_KEYS: `k1:${key.raw}`,
    SMRT_METHOD_RUNNER_REQUIRE_GVISOR: '1',
  };
  it('reads scalars with strict defaults', () => {
    expect(readConfig(env)).toMatchObject({
      audience: 'a',
      requireGvisor: true,
      port: 8080,
      host: '0.0.0.0',
      readyDelayMs: 15_000,
    });
  });
  it.each<[string, Record<string, string | undefined>]>([
    ['no audience', { SMRT_METHOD_RUNNER_AUDIENCE: undefined }],
    ['no keys', { SMRT_METHOD_RUNNER_PUBLIC_KEYS: undefined }],
    ['a bad key', { SMRT_METHOD_RUNNER_PUBLIC_KEYS: 'k1:secret-looking' }],
    ['no word on gVisor', { SMRT_METHOD_RUNNER_REQUIRE_GVISOR: undefined }],
    ['another word on gVisor', { SMRT_METHOD_RUNNER_REQUIRE_GVISOR: 'yes' }],
    [
      'a port like a service link',
      { SMRT_METHOD_RUNNER_PORT: 'tcp://10.0.0.1:80' },
    ],
    ['a host name', { SMRT_METHOD_RUNNER_HOST: 'runner' }],
    ['an unknown setting', { SMRT_METHOD_RUNNER_DEVELOPMENT: '1' }],
    ['a switch for isolation', { SMRT_METHOD_RUNNER_UIDS: 'off' }],
  ])('refuses %s', (_what, change) => {
    const all = { ...env, ...change };
    expect(() => readConfig(all)).toThrow();
    try {
      readConfig(all);
    } catch (e) {
      expect((e as Error).message).not.toContain('secret-looking');
    }
  });
});

describe('the child command', () => {
  it('has the flags and limits the design fixes', () => {
    expect(childFlags('/app')).toEqual([
      '--permission',
      '--allow-fs-read=/app/',
      '--disable-sigusr1',
      '--no-addons',
      '--no-experimental-sqlite',
      '--disable-proto=throw',
      '--disallow-code-generation-from-strings',
      '--max-old-space-size=64',
      '--max-semi-space-size=2',
    ]);
    expect(CHILD_RLIMITS.map(([a]) => a)).toEqual([
      '--cpu=2',
      '--nproc=64',
      '--fsize=0',
      '--nofile=32',
      '--core=1',
      '--data=1073741824',
    ]);
  });
});

describe('the end of a child', () => {
  const proc = (entries: Record<string, [number, string]>) => {
    const dir = scratch();
    for (const [pid, [uid, state]] of Object.entries(entries)) {
      mkdirSync(join(dir, pid));
      writeFileSync(
        join(dir, pid, 'status'),
        `State:\t${state}\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`,
      );
    }
    mkdirSync(join(dir, 'self'));
    return dir;
  };
  const launcher = (dir: string) =>
    new IsolatedLauncher({ dir: '/app', proc: dir });
  const child = (uid: number) => ({ uid, process: {} as never });

  it('is clean when nothing has its uid', async () => {
    const l = launcher(proc({ 1: [0, 'S'], 7: [20_001, 'S'] }));
    expect(await l.reap(child(20_000))).toBe('clean');
  });

  it('notices a zombie, which runs nothing', async () => {
    const l = launcher(proc({ 7: [20_000, 'Z (zombie)'] }));
    expect(await l.reap(child(20_000))).toBe('survivors');
  });

  it('throws when a process of the uid stays', async () => {
    // A pid that cannot exist: the kill finds nothing, the listing stays.
    const l = launcher(proc({ 999999999: [20_000, 'S'] }));
    await expect(l.reap(child(20_000))).rejects.toThrow();
  });

  it('does not trust a list that a process left while it was read', async () => {
    // Listed, and gone at its reading: it may have forked in between.
    const dir = proc({ 7: [20_001, 'S'] });
    mkdirSync(join(dir, '8'));
    expect(processesOf(() => true, dir).vanished).toBe(true);
    await expect(launcher(dir).reap(child(20_000))).rejects.toThrow(/outlived/);
    setTimeout(() => rmSync(join(dir, '8'), { recursive: true }), 20);
    expect(await launcher(dir).reap(child(20_000))).toBe('clean');
  });

  it('looks again after a new zombie, which may have forked', async () => {
    const dir = proc({ 7: [20_000, 'Z'] });
    const l = launcher(dir);
    const ended = l.reap(child(20_000));
    mkdirSync(join(dir, '999999999'));
    writeFileSync(
      join(dir, '999999999', 'status'),
      'State:\tR\nUid:\t20000\t20000\t20000\t20000\n',
    );
    await expect(ended).rejects.toThrow(/outlived/);
  });

  it('throws when the process list cannot be read or understood', async () => {
    await expect(
      launcher('/no/such/proc').reap(child(20_000)),
    ).rejects.toThrow();
    const dir = proc({});
    mkdirSync(join(dir, '7'));
    writeFileSync(join(dir, '7', 'status'), 'Name:\tx\n');
    await expect(launcher(dir).reap(child(20_000))).rejects.toThrow();
    await expect(
      launcher(proc({})).reap({ uid: null, process: {} as never }),
    ).rejects.toThrow();
  });

  it('throws when shared memory of the uid stays', async () => {
    const dir = proc({});
    mkdirSync(join(dir, 'sysvipc'));
    const head =
      '       key      shmid perms  size  cpid  lpid nattch   uid   gid  cuid  cgid';
    writeFileSync(
      join(dir, 'sysvipc/shm'),
      `${head}\n 0 1 600 4096 5 5 0 20000 20000 20000 20000\n`,
    );
    expect(hasSysvObjects((u) => u === 20_000, dir)).toBe(true);
    expect(hasSysvObjects((u) => u === 20_001, dir)).toBe(false);
    await expect(launcher(dir).reap(child(20_000))).rejects.toThrow(/memory/);
    expect(await launcher(dir).reap(child(20_001))).toBe('clean');
  });

  it('empties shared folders of its own files only', () => {
    const dir = scratch();
    writeFileSync(join(dir, 'a'), '');
    mkdirSync(join(dir, 'b'));
    writeFileSync(join(dir, 'b', 'c'), '');
    const no = () => false;
    const yes = () => true;
    expect(sweepFolder(dir, no, yes)).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(['a', 'b']);
    // Neither the child's nor a live sibling's, like a hard link to a file.
    expect(() => sweepFolder(dir, no, no)).toThrow(/no child/);
    expect(sweepFolder(dir, yes, no)).toBe(true);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('lists live processes and zombies apart', () => {
    const dir = proc({ 5: [1, 'R'], 6: [1, 'Z'], 7: [2, 'S'] });
    expect(processesOf((u) => u === 1, dir)).toEqual({
      live: [5],
      zombies: [6],
      vanished: false,
    });
  });
});

describe('the filesystem checks', () => {
  const mount = (path: string, options: string[] = []) => ({
    path,
    options: new Set(options),
    type: 'ext4',
  });

  it('finds a setuid or setgid file, unless the mount ignores the bit', async () => {
    const dir = scratch();
    mkdirSync(join(dir, 'x'));
    const tool = join(dir, 'x', 'tool');
    writeFileSync(tool, '');
    // A temp directory can pass on a group outside ours, so chmod can clear setgid.
    const gid = process.getgid?.();
    if (gid !== undefined) chownSync(tool, -1, gid);
    symlinkSync('/', join(dir, 'x', 'loop'));
    await expect(checkNoSetuid([mount(dir)])).resolves.toBeUndefined();
    chmodSync(tool, 0o4755);
    expect(statSync(tool).mode & 0o6000).toBe(0o4000);
    await expect(checkNoSetuid([mount(dir)])).rejects.toThrow(/setuid/);
    await expect(
      checkNoSetuid([mount(dir, ['nosuid'])]),
    ).resolves.toBeUndefined();
    // A mount below is searched on its own terms.
    await expect(
      checkNoSetuid([mount(dir), mount(join(dir, 'x'), ['nosuid'])]),
    ).resolves.toBeUndefined();
    await expect(
      checkNoSetuid([mount(dir, ['nosuid']), mount(join(dir, 'x'))]),
    ).rejects.toThrow(/setuid/);
    chmodSync(tool, 0o2755);
    expect(statSync(tool).mode & 0o6000).toBe(0o2000);
    await expect(checkNoSetuid([mount(dir)])).rejects.toThrow(/setuid/);
  });

  it('refuses a folder it cannot search but a child could enter', async () => {
    const dir = scratch();
    mkdirSync(join(dir, 'private'));
    chmodSync(join(dir, 'private'), 0o000);
    await expect(checkNoSetuid([mount(dir)])).resolves.toBeUndefined();
    chmodSync(join(dir, 'private'), 0o001);
    try {
      await expect(checkNoSetuid([mount(dir)])).rejects.toThrow(/searched/);
    } finally {
      chmodSync(join(dir, 'private'), 0o700);
    }
  });

  it('finds every folder of a writable mount, however deep', async () => {
    const dir = scratch();
    mkdirSync(join(dir, 'a', 'shared'), { recursive: true });
    mkdirSync(join(dir, 'b'));
    writeFileSync(join(dir, 'a', 'private'), '', { mode: 0o644 });
    symlinkSync('/', join(dir, 'a', 'loop'));
    const all = [dir, join(dir, 'a'), join(dir, 'b'), join(dir, 'a', 'shared')];
    expect((await writableFolders([mount(dir)])).sort()).toEqual(all.sort());
    expect(await writableFolders([mount(dir, ['ro'])])).toEqual([]);
    // What a read-only mount covers is not writable.
    expect(
      (
        await writableFolders([mount(dir), mount(join(dir, 'b'), ['ro'])])
      ).sort(),
    ).toEqual(all.filter((d) => d !== join(dir, 'b')));
    const open = join(dir, 'a', 'open');
    writeFileSync(open, '');
    chmodSync(open, 0o666);
    await expect(writableFolders([mount(dir)])).rejects.toThrow(/changed/);
    // Mounted on its own by the platform: empty, it takes no content.
    expect(await writableFolders([mount(open)])).toEqual([]);
    // Bytes already there could be changed through a mapping.
    writeFileSync(open, 'x');
    await expect(writableFolders([mount(open)])).rejects.toThrow(/changed/);
  });

  it('reads mounts: options, escapes, read-only superblocks, the last of one path', () => {
    const m = parseMounts(
      [
        '22 1 0:20 / / ro,relatime - overlay overlay rw,lowerdir=/a',
        '23 22 0:21 / /dev/shm rw,nosuid,nodev - tmpfs shm rw',
        '24 22 0:22 / /a\\040b rw shared:1 master:2 - ext4 /dev/x ro',
        '25 22 0:23 / /dev/shm ro - tmpfs shm rw',
        'garbage',
      ].join('\n'),
    );
    expect(m.map((x) => [x.path, x.options.has('ro'), x.type])).toEqual([
      ['/', true, 'overlay'],
      ['/dev/shm', true, 'tmpfs'],
      ['/a b', true, 'ext4'],
    ]);
  });

  it('reads limits and probe output', () => {
    const l = parseLimits(
      'Limit                     Soft Limit           Hard Limit           Units\nMax cpu time              2                    2                    seconds\nMax file size             unlimited            unlimited            bytes\n',
    );
    expect(l.get('Max cpu time')).toEqual([2, 2]);
    expect(l.get('Max file size')).toEqual([Infinity, Infinity]);
    expect([...parseProbe('uid=ok\nbad\ncreatable=/a:/b\n')]).toEqual([
      ['uid', 'ok'],
      ['creatable', '/a:/b'],
    ]);
  });
});
