// One child, one request, then the end. The sandbox is warmed up first, so an
// idle child only waits; its input, its output and nothing else are its stdio.
import { readSync, writeSync } from 'node:fs';
import { checkSyntax, runMethodText } from '../engine/sandbox.ts';
import { answer } from './child-request.ts';
import { READY, replyHead } from './frame.ts';
import { MAX_REQUEST_BYTES } from './wire.ts';

function read(length: number): Buffer {
  const buffer = Buffer.alloc(length);
  for (let at = 0; at < length; ) {
    const n = readSync(0, buffer, at, length - at, null);
    // The supervisor is gone, or never had a request for this child.
    if (!n) process.exit(0);
    at += n;
  }
  return buffer;
}

function write(bytes: Uint8Array): void {
  for (let at = 0; at < bytes.length; )
    at += writeSync(1, bytes, at, bytes.length - at);
}

// A sandbox that cannot run or check must not look ready.
const warm = await runMethodText(
  'return 1',
  '{"record":null,"params":{},"data":{}}',
);
if (
  warm !== '{"result":1,"writes":[]}' ||
  (await checkSyntax('return 1')) !== null
)
  process.exit(4);
write(Buffer.from([READY]));

const head = read(5);
const length = head.readUInt32BE(1);
if (length < 1 || length > MAX_REQUEST_BYTES) process.exit(3);
const reply = await answer(head[0], read(length));
write(replyHead(reply.length));
write(reply);
process.exit(0);
