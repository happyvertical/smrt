// What JavaScript that left QuickJS, but not V8, can do under the child's own
// Node flags. Each attempt ends as an error code or as `allowed`.
import { createRequire } from 'node:module';
const builtin = createRequire('file:///').bind(null);

export default async function ({ tcp, udp, dir, unix }) {
  const out = {};
  const stray = [];
  // A refusal that is reported late must not end this process.
  process.on('uncaughtException', (e) => stray.push(String(e?.code ?? e)));
  process.on('unhandledRejection', (e) => stray.push(String(e?.code ?? e)));
  const code = (e) => String(e?.code ?? e?.name ?? e);
  const attempt = async (name, f) => {
    let timer;
    const late = new Promise((_, no) => {
      timer = setTimeout(() => no(Object.assign(new Error(), { code: 'no answer' })), 150);
    });
    try {
      await Promise.race([f(), late]);
      out[name] = 'allowed';
    } catch (e) {
      out[name] = code(e);
    }
    clearTimeout(timer);
  };
  const connected = (socket, event) =>
    new Promise((yes, no) => {
      socket.once(event, yes);
      socket.once('error', no);
    });
  const fs = builtin('node:fs');
  const read = (p) => () => fs.readFileSync(p);
  const write = (p) => () => fs.writeFileSync(p, 'x');
  await Promise.all([
    attempt('read /etc/passwd', read('/etc/passwd')),
    attempt('read by descriptor', () => fs.openSync('/etc/hosts')),
    attempt('read promises', () => fs.promises.readFile('/etc/hosts')),
    attempt('list /', () => fs.readdirSync('/')),
    attempt('stat', () => fs.statSync('/etc')),
    attempt('read blob', () => fs.openAsBlob('/etc/hosts')),
    attempt('write', write(`${dir}/w`)),
    attempt('symlink', () => fs.symlinkSync('/etc', `${dir}/s`)),
    attempt('chmod', () => fs.chmodSync(dir, 0o777)),
    attempt('write by stream', () => connected(fs.createWriteStream(`${dir}/x`), 'open')),
    attempt('report file', () => {
      process.report.directory = dir;
      const name = process.report.writeReport('r.json');
      if (!name) throw Object.assign(new Error(), { code: 'nothing written' });
    }),
    attempt('heap snapshot', () => builtin('node:v8').writeHeapSnapshot(`${dir}/h`)),
    attempt('sqlite file', () => new (builtin('node:sqlite').DatabaseSync)(`${dir}/d`)),
    attempt('spawn', () => builtin('node:child_process').spawnSync('/bin/ls').error ?? Promise.resolve()),
    attempt('fork', () => builtin('node:child_process').fork('x')),
    attempt('cluster', () => connected(builtin('node:cluster').fork(), 'online')),
    attempt('execve', () => process.execve('/bin/echo', ['echo'])),
    attempt('worker', () => new (builtin('node:worker_threads').Worker)('0', { eval: true })),
    attempt('wasi', () => new (builtin('node:wasi').WASI)({ version: 'preview1' })),
    attempt('addon', () => process.dlopen({ exports: {} }, '/x.node')),
    attempt('inspector', () => builtin('node:inspector').open(0)),
    attempt('inspector session', () => new (builtin('node:inspector').Session)().connect()),
    attempt('import a file', () => import('file:///etc/hosts')),
    attempt('tcp', () => connected(builtin('node:net').connect(tcp, '127.0.0.1'), 'connect')),
    attempt('listen', () => connected(builtin('node:net').createServer().listen(0, '127.0.0.1'), 'listening')),
    attempt('unix socket', () => connected(builtin('node:net').connect(unix), 'connect')),
    attempt('fetch', () => fetch(`http://127.0.0.1:${tcp}/`).catch((e) => { throw e.cause ?? e; })),
    attempt('udp', () => new Promise((yes, no) => {
      const s = builtin('node:dgram').createSocket('udp4');
      s.on('error', no);
      s.send('x', udp, '127.0.0.1', (e) => (e ? no(e) : yes()));
    })),
    attempt('dns', () => {
      const r = new (builtin('node:dns').promises.Resolver)({ timeout: 60, tries: 1 });
      r.setServers([`127.0.0.1:${udp}`]);
      return r.resolve4('a.test');
    }),
    attempt('eval', () => globalThis.eval('1')),
    attempt('Function', () => new Function('return 1')()),
    // Not stopped by any flag:
    attempt('code through vm', () => {
      if (builtin('node:vm').runInThisContext('1 + 1') !== 2) throw new Error();
    }),
    attempt('code as a module', () => import('data:text/javascript,export default 1')),
    attempt('v8 flags', () => builtin('node:v8').setFlagsFromString('--stack-size=900')),
    attempt('probe the parent', () => process.kill(process.ppid, 0)),
  ]);
  const env = Object.keys(process.env).filter((n) => n !== '__CF_USER_TEXT_ENCODING');
  return { out, env, stray };
}
