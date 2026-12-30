import { PGlite } from './pglite/index.js';
import { runFixture } from './fixture.js';

class MeasuredPGlite extends PGlite {
  wasmHeapBytes() {
    return this.mod?.HEAPU8?.byteLength;
  }
}

let resolveRead;
let resolveWrite;
const report = (message) => postMessage({ report: message });
const artifacts = {
  read: () => new Promise((resolve) => { resolveRead = resolve; postMessage({ action: 'read' }); }),
  write: (bytes) => new Promise((resolve) => { resolveWrite = resolve; postMessage({ action: 'write', bytes }); }),
  interrupt: () => report({ uncommitted: true }),
  fail: (error) => report({ error: String(error) }),
};

async function execute(launch) {
  try {
    const directory = await navigator.storage.getDirectory();
    const probe = await directory.getFileHandle('qualification-probe', { create: true });
    const access = await probe.createSyncAccessHandle();
    access.write(Uint8Array.of(7));
    access.flush();
    access.close();
    await directory.removeEntry('qualification-probe');
    report({ opfsSyncHandle: true });
  } catch (error) {
    report({ opfsSyncHandle: false, opfsError: String(error) });
  }

  const backup = launch.phase === 'restore' ? new Blob([await artifacts.read()]) : undefined;
  const started = performance.now();
  const engine = new MeasuredPGlite({ dataDir: launch.mode + '://qualification', loadDataDir: backup });
  await engine.waitReady;
  report({ openMs: Math.round(performance.now() - started) });
  const rows = (executor) => async (sql, params) => (await executor.query(sql, params)).rows;
  const db = {
    blobType: 'BYTEA',
    query: rows(engine),
    transaction: (work) => engine.transaction((transaction) => work(rows(transaction))),
    dump: () => engine.dumpDataDir('gzip'),
  };
  const facts = await runFixture(db, launch, artifacts);
  if (facts) report({ done: true, wasmHeapBytes: engine.wasmHeapBytes(), ...facts });
}

onmessage = ({ data }) => {
  if (data.action === 'read') resolveRead(data.bytes);
  else if (data.action === 'write') resolveWrite();
  else void execute(data.launch).catch(artifacts.fail);
};
