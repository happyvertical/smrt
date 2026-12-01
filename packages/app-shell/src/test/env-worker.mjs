// Test fixture: an app worker that boots, then answers every call with the
// environment variable NAMES it can see.
import { parentPort } from 'node:worker_threads';

parentPort.postMessage({ ready: true });
parentPort.on('message', ({ id }) => {
  parentPort.postMessage({ id, ok: true, value: Object.keys(process.env) });
});
