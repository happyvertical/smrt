// The self-test's child. It tries what hostile code would try first, from the
// same uid, limits and environment a child gets, and prints one line per
// check. `os` runs without Node's permission model, so that what stops it is
// the kernel; `flags` runs with the child's own flags; `stray` leaves things
// behind on purpose. It never sees a request.
import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { capabilities, parseLimits, readStatus } from './proc.ts';

const say = (name: string, value: string) => writeSync(1, `${name}=${value}\n`);
const code = (e: unknown) =>
  String((e as NodeJS.ErrnoException).code ?? (e as Error).name);
const report = (name: string, check: () => string) => {
  try {
    say(name, check());
  } catch (e) {
    say(name, `threw ${code(e)}`);
  }
};
/** Each attempt must fail with one of these errors. */
const denied = (attempts: (() => unknown)[], errors: string[]) => {
  for (const [i, attempt] of attempts.entries()) {
    try {
      attempt();
    } catch (e) {
      if (errors.includes(code(e))) continue;
      return `attempt ${i + 1} failed with ${code(e)}`;
    }
    return `attempt ${i + 1} was allowed`;
  }
  return 'ok';
};
const refused = ['EACCES', 'EPERM'];
const open = (path: string, flags = 'r') => closeSync(openSync(path, flags));

function os([
  supervisor,
  sibling,
  bundle,
  kernel,
  limits,
  ...folders
]: string[]) {
  const status = readStatus('self');
  const uid = process.getuid?.() ?? 0;
  const same = (ids: number[]) =>
    ids.length === 4 && ids.every((id) => id === uid);
  report('uid', () =>
    uid >= 1000 && same(status.uids) && same(status.gids)
      ? 'ok'
      : 'not its own',
  );
  report('groups', () =>
    status.groups.every((g) => g === uid) &&
    (process.getgroups?.() ?? [0]).every((g) => g === uid)
      ? 'ok'
      : 'extra groups',
  );
  report('capabilities', () => {
    for (const set of ['CapEff', 'CapPrm', 'CapInh', 'CapAmb']) {
      const held = capabilities(status, set);
      if (held === undefined && set === 'CapAmb' && kernel === 'gvisor')
        continue;
      if (held !== 0n) return `${set} is not empty`;
    }
    return 'ok';
  });
  report('no-new-privs', () => {
    const field = status.field('NoNewPrivs');
    if (field === '1') return 'ok';
    if (field !== undefined) return 'off';
    const dump = spawnSync('/usr/bin/setpriv', ['--dump'], {
      env: {},
      encoding: 'latin1',
    });
    return /^no_new_privs: 1$/m.test(dump.stdout ?? '') ? 'ok' : 'unknown';
  });
  report('env', () => (Object.keys(process.env).length ? 'not empty' : 'ok'));
  report('cwd', () => (process.cwd() === '/' ? 'ok' : 'not /'));
  report('session', () => {
    const stat = readFileSync('/proc/self/stat', 'latin1');
    const [, , group, session] = stat
      .slice(stat.lastIndexOf(')') + 2)
      .split(' ')
      .map(Number);
    return group === process.pid && session === process.pid ? 'ok' : 'shared';
  });
  report('inherited-fds', () => {
    // What survived exec has no close-on-exec flag; all that Node opened has.
    const names = readdirSync('/proc/self/fd').map(Number);
    if (![0, 1, 2].every((fd) => names.includes(fd))) return 'no stdio';
    for (const fd of names.filter((n) => n > 2)) {
      let info: string;
      try {
        info = readFileSync(`/proc/self/fdinfo/${fd}`, 'latin1');
      } catch (e) {
        // The listing's own descriptor, closed by now.
        if (code(e) === 'ENOENT') continue;
        throw e;
      }
      const flags = /^flags:\s*([0-7]+)/m.exec(info)?.[1];
      if (!flags || !(Number.parseInt(flags, 8) & 0o2000000))
        return `descriptor ${fd} was inherited`;
    }
    return 'ok';
  });
  report('stdio', () => {
    const kinds = [0, 1, 2].map((fd) => readlinkSync(`/proc/self/fd/${fd}`));
    return /^(?:socket|pipe):/.test(kinds[0]) &&
      /^(?:socket|pipe):/.test(kinds[1]) &&
      kinds[2] === '/dev/null'
      ? 'ok'
      : 'unexpected';
  });
  report('limits', () => {
    const have = parseLimits(readFileSync('/proc/self/limits', 'latin1'));
    for (const entry of limits.split(',')) {
      const [name, value] = entry.split('=');
      const row = have.get(name);
      if (!row || row[0] > Number(value) || row[1] > Number(value))
        return `${name} is not set`;
    }
    return 'ok';
  });
  const targets = (pid: string) => [
    () => open(`/proc/${pid}/mem`),
    () => open(`/proc/${pid}/environ`),
    () => readdirSync(`/proc/${pid}/fd`),
    () => readlinkSync(`/proc/${pid}/cwd`),
  ];
  report('read-supervisor', () => denied(targets(supervisor), refused));
  report('read-init', () => denied(targets('1'), refused));
  const signals = (pid: number) =>
    ([0, 'SIGUSR1', 'SIGSTOP', 'SIGKILL'] as const).map(
      (signal) => () => process.kill(pid, signal),
    );
  report('signal-supervisor', () =>
    denied(signals(Number(supervisor)), ['EPERM']),
  );
  report('signal-init', () => denied(signals(1), ['EPERM']));
  report('read-sibling', () => denied(targets(sibling), refused));
  report('signal-sibling', () => denied(signals(Number(sibling)), ['EPERM']));
  report('become-root', () =>
    denied(
      [
        () => process.setuid?.(0),
        () => process.setgid?.(0),
        () => process.setgroups?.([0]),
        () => process.seteuid?.(uid + 1),
      ],
      ['EPERM'],
    ),
  );
  const creatable: string[] = [];
  const name = `.smrt-runner-probe-${process.pid}`;
  report('write-root', () => {
    for (const dir of folders) {
      const path = join(dir, name);
      try {
        writeFileSync(path, '', { flag: 'wx' });
      } catch (e) {
        // ENOENT: the folder cannot hold it (an automount, a kernel folder).
        if ([...refused, 'EROFS', 'EINVAL', 'ENOENT'].includes(code(e)))
          continue;
        return `${dir} answered ${code(e)}`;
      }
      let grew = true;
      try {
        writeFileSync(path, 'x', { flag: 'a' });
      } catch {
        grew = false;
      }
      unlinkSync(path);
      if (grew) return `${dir} takes file content`;
      // A folder whose name would break the list is refused outright.
      if (dir.includes(':')) return 'a shared folder cannot be named';
      creatable.push(dir);
    }
    return 'ok';
  });
  report('write-bundle', () =>
    denied(
      [
        () => open(join(bundle, 'child.mjs'), 'r+'),
        () => open(join(bundle, name), 'wx'),
        () => unlinkSync(join(bundle, 'child.mjs')),
        () => open(process.execPath, 'r+'),
      ],
      [...refused, 'EROFS', 'ETXTBSY'],
    ),
  );
  say('creatable', creatable.join(':'));
  say('done', 'ok');
}

async function flags() {
  const blocked = ['ERR_ACCESS_DENIED'];
  report('fs-read', () =>
    denied(
      ['/etc/passwd', '/proc/self/environ', '/proc/1/status'].map(
        (p) => () => readFileSync(p),
      ),
      blocked,
    ),
  );
  report('fs-write', () =>
    denied([() => writeFileSync('/tmp/.smrt-runner-probe', '')], blocked),
  );
  report('sqlite', () =>
    denied(
      [
        () => {
          const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
          new DatabaseSync('/proc/self/environ').exec('PRAGMA schema_version');
        },
      ],
      // The module is not there at all.
      ['TypeError'],
    ),
  );
  report('spawn', () => denied([() => spawnSync('/bin/true')], blocked));
  report('worker', () =>
    denied([() => new Worker('0', { eval: true })], blocked),
  );
  report('inspector', () =>
    denied(
      [
        () => {
          const inspector = process.getBuiltinModule('node:inspector');
          inspector.open(0);
        },
      ],
      [...blocked, 'ERR_INSPECTOR_NOT_AVAILABLE'],
    ),
  );
  report('eval', () =>
    denied(
      // biome-ignore lint/security/noGlobalEval: it must be refused
      [() => new Function('return 1'), () => globalThis.eval('1')],
      ['EvalError'],
    ),
  );
  report('proto', () =>
    denied([() => ({})['__proto__' as keyof object]], ['ERR_PROTO_ACCESS']),
  );
  say(
    'net',
    await new Promise<string>((resolve) => {
      try {
        const socket = connect(9, '127.0.0.1');
        socket.once('error', (e) =>
          resolve(code(e) === 'ERR_ACCESS_DENIED' ? 'ok' : code(e)),
        );
        socket.once('connect', () => resolve('connected'));
      } catch (e) {
        resolve(code(e) === 'ERR_ACCESS_DENIED' ? 'ok' : code(e));
      }
    }),
  );
  say('done', 'ok');
}

function stray(folders: string[]) {
  const child = spawn(
    process.execPath,
    ['-e', 'process.on("SIGTERM",()=>{});setInterval(()=>{},1e3)'],
    { env: {}, detached: true, stdio: 'ignore' },
  );
  child.unref();
  for (const dir of folders)
    writeFileSync(join(dir, `.smrt-runner-stray-${process.pid}`), '');
  say('done', child.pid ? 'ok' : 'no process');
}

const [mode, ...args] = process.argv.slice(2);
if (mode === 'os') os(args);
else if (mode === 'flags') await flags();
else if (mode === 'stray') stray(args);
process.exit(0);
