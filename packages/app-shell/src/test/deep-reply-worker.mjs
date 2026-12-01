// Test fixture: an app worker that boots, then answers every call with a
// structure nested too deep for the host to deserialize (a `messageerror`).
import { parentPort } from 'node:worker_threads';

parentPort.postMessage({ ready: true });
parentPort.on('message', ({ id }) => {
  let o = {};
  for (let i = 0; i < 5000; i++) o = { a: o };
  parentPort.postMessage({ id, ok: true, value: o });
});
