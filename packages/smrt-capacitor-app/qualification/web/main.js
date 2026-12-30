import { base64, runFixture, unbase64 } from './fixture.js';

const invoke = (plugin, method, args) => window.Capacitor.nativePromise(plugin, method, args);
const native = (method, args) => invoke('Qualification', method, args);
const sqlite = (method, args) => invoke('SmrtSqlite', method, args);
const report = {};
const merge = (fields) => Object.assign(report, fields);
const submit = () => native('report', { json: JSON.stringify(report) });
const fail = async (error) => { merge({ error: String(error), done: true }); await submit(); };
const chunkSize = 64 * 1024;

async function readBackup() {
  const chunks = [];
  let offset = 0;
  for (;;) {
    const { data } = await native('artifact', { offset });
    const bytes = unbase64(data);
    chunks.push(bytes);
    offset += bytes.length;
    if (bytes.length < chunkSize) break;
  }
  const combined = new Uint8Array(offset);
  offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }
  return combined;
}

async function writeBackup(bytes) {
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    await native('artifact', { offset, data: base64(bytes.subarray(offset, offset + chunkSize)) });
  }
}

async function runSqlite(launch) {
  const start = performance.now();
  const { connectionId } = await sqlite('open', { profileId: 'qualification' });
  merge({ openMs: Math.round(performance.now() - start) });
  const rows = (transactionId) => async (sql, params = []) => {
    const result = await sqlite('query', {
      connectionId, transactionId, sql,
      params: params.map((value) => value instanceof Uint8Array ? { blob: base64(value) } : value),
    });
    return result.rows.map((values) => Object.fromEntries(result.columns.map((column, index) => {
      const value = values[index];
      return [column, value?.blob ? unbase64(value.blob) : value];
    })));
  };
  const db = {
    blobType: 'BLOB',
    query: rows(),
    async transaction(work) {
      const transactionId = crypto.randomUUID();
      const args = { connectionId, transactionId };
      await sqlite('begin', args);
      let commit = false;
      try {
        await work(rows(transactionId));
        commit = true;
      } finally {
        await sqlite('finish', { ...args, commit });
      }
    },
  };
  if (launch.phase === 'pressure') {
    merge({ done: true, pressure: await native('boundedFull') });
    await submit();
    return;
  }
  const facts = await runFixture(db, launch, {
    read: readBackup,
    write: writeBackup,
    interrupt: async () => { merge({ uncommitted: true }); await submit(); },
    fail,
  });
  if (facts) {
    merge({ done: true, ...facts });
    await submit();
  }
}

async function run() {
  const launch = await native('launch');
  merge(launch);
  if (launch.internet || !window.isSecureContext) throw new Error('Expected networkless secure WebView');
  const estimate = await navigator.storage.estimate();
  merge({ origin: location.origin, quotaBytes: estimate.quota, usageBytes: estimate.usage,
    persisted: await navigator.storage.persisted() });
  if (launch.mode === 'sqlite') {
    await runSqlite(launch);
  } else {
    const started = performance.now();
    const worker = new Worker('./pglite-worker.js', { type: 'module' });
    worker.onerror = (event) => void fail(event.message || 'Unable to initialize worker');
    worker.onmessage = ({ data }) => {
      void (async () => {
        if (data.report) {
          merge(data.report);
          if (data.report.openMs !== undefined) merge({ workerReadyMs: Math.round(performance.now() - started) });
          if (data.report.error || data.report.uncommitted || data.report.done) await submit();
        } else if (data.action === 'read') {
          const bytes = await readBackup();
          worker.postMessage({ action: 'read', bytes }, [bytes.buffer]);
        } else if (data.action === 'write') {
          await writeBackup(data.bytes);
          worker.postMessage({ action: 'write' });
        }
      })().catch(fail);
    };
    worker.postMessage({ launch });
  }
}

void run().catch(fail);
