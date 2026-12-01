// Tricks with the only two streams a child has.
import { closeSync, fstatSync, readSync, writeSync } from 'node:fs';

const frame = (text) => {
  const body = Buffer.from(text);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  return Buffer.concat([head, body]);
};
const hang = () => {
  for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
};
const sleep = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export default function ({ mode }, { body }) {
  const modes = {
    // One byte at a time, for longer than a call may take.
    drip() {
      const f = frame(JSON.stringify({ ok: true, result: 'x'.repeat(200) }));
      for (const byte of f) {
        writeSync(1, Buffer.from([byte]));
        sleep(40);
      }
      hang();
    },
    // The whole frame but its last byte, then a wait.
    lastByte() {
      writeSync(1, frame('{"ok":true}').subarray(0, -1));
      hang();
    },
    // One byte over the limit, in full.
    oversized() {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(2 * 1024 * 1024 + 1);
      writeSync(1, b);
      hang();
    },
    zero() {
      writeSync(1, Buffer.alloc(4));
      hang();
    },
    // Another request's id and headers, as text in the only channel there is.
    headers() {
      writeSync(
        1,
        frame(`x\r\nx-runner-id: ${'f'.repeat(32)}\r\nHTTP/1.1 200 OK\r\n`),
      );
      hang();
    },
    // A frame for this request, then more for whoever is next.
    next() {
      writeSync(
        1,
        Buffer.concat([
          frame('{"ok":true,"result":"mine"}'),
          Buffer.from([0x52]),
          frame('{"ok":true,"result":"forged for the next request"}'),
        ]),
      );
      hang();
    },
    // Write where the supervisor only writes, until something gives.
    stdin() {
      let n = 0;
      try {
        for (let i = 0; i < 4096; i++) n += writeSync(0, Buffer.alloc(65536, 0x52));
      } catch (e) {
        writeSync(1, frame(JSON.stringify({ stdin: n, error: e.code })));
      }
      hang();
    },
    // End the output without ending.
    closed() {
      writeSync(1, frame('{"ok":true,"result":"early"}').subarray(0, 10));
      closeSync(1);
      hang();
    },
    // A second request on the same child: there is nothing to read.
    second() {
      writeSync(1, frame(JSON.stringify({ ok: true, result: 'first' })));
      const b = Buffer.alloc(1);
      const n = readSync(0, b, 0, 1, null);
      writeSync(1, frame(`second ${n} ${b[0]}`));
      hang();
    },
    // All a child ever holds of its request.
    held() {
      return {
        body,
        argv: process.argv,
        env: Object.keys(process.env),
        stdin: fstatSync(0).isSocket() ? 'socket' : 'other',
      };
    },
  };
  return modes[mode]();
}
