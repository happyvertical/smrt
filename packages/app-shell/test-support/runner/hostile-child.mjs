// Stands in for the runner's child: well or badly behaved as its first input
// byte after the frame head says. It never runs under the production launcher.
import { readSync, writeSync } from 'node:fs';
const ready = process.argv[2] ?? 'ok';
const frame = (text) => {
  const body = Buffer.from(text);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  return Buffer.concat([head, body]);
};
const read = (n) => {
  const b = Buffer.alloc(n);
  for (let at = 0; at < n; ) {
    const k = readSync(0, b, at, n - at, null);
    if (!k) process.exit(0);
    at += k;
  }
  return b;
};
const hang = () => {
  for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
};
writeSync(1, Buffer.from(ready === 'twice' ? [0x52, 0x52] : [0x52]));
const head = read(5);
const body = read(head.readUInt32BE(1)).toString('latin1');
const mode = body.startsWith('{') ? JSON.parse(body).mode : 'echo';
const modes = {
  echo: () => writeSync(1, frame(JSON.stringify({ ok: true, pid: process.pid, kind: head[0], n: body.length }))),
  env: () => writeSync(1, frame(JSON.stringify({ env: Object.keys(process.env), cwd: process.cwd(), argv: process.execArgv, pid: process.pid }))),
  hang,
  early: () => process.exit(7),
  silent: () => process.exit(0),
  // A signal that ends a process without a core dump, which takes seconds on
  // some hosts (the real child's limits allow none).
  signal: () => process.kill(process.pid, 'SIGALRM'),
  lateSignal: () => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    process.kill(process.pid, 'SIGALRM');
  },
  kill: () => process.kill(process.pid, 'SIGKILL'),
  partial: () => {
    writeSync(1, frame('x'.repeat(100)).subarray(0, 50));
    process.exit(0);
  },
  partialHang: () => {
    writeSync(1, frame('x'.repeat(100)).subarray(0, 50));
    hang();
  },
  head: () => {
    writeSync(1, Buffer.from([0, 0]));
    process.exit(0);
  },
  extra: () => {
    writeSync(1, Buffer.concat([frame('ok'), Buffer.from('more')]));
    hang();
  },
  two: () => {
    writeSync(1, Buffer.concat([frame('one'), frame('two')]));
    process.exit(0);
  },
  empty: () => writeSync(1, frame('')),
  huge: () => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(0xffffffff);
    writeSync(1, b);
    for (;;) writeSync(1, Buffer.alloc(65536, 0x41));
  },
  flood: () => {
    for (;;) writeSync(1, Buffer.alloc(65536, 0x52));
  },
  http: () => {
    writeSync(1, frame('HTTP/1.1 200 OK\r\nx-runner-id: forged\r\n\r\n'));
    hang();
  },
  second: () => {
    writeSync(1, frame('first'));
    // A second request never comes; wait for one.
    const again = read(5);
    writeSync(1, frame(`second ${again[0]}`));
  },
  slowRead: hang,
};
(modes[mode] ?? modes.echo)();
