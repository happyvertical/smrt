import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { getDatabase } from '@happyvertical/sql';

const root = realpathSync(process.argv[2]);
if (process.platform !== 'ios' || root !== process.env.SMRT_APP_PRIVATE_ROOT) {
  throw new Error('Expected a canonical iOS private root');
}
const secureFile = { driver: 'node:sqlite', custody: 'trusted-parent' };

async function requireRefusal(name, options, expected) {
  const url = join(root, name);
  try {
    const db = await getDatabase({ type: 'sqlite', url, secureFile: options });
    await db.close();
  } catch (error) {
    if (!existsSync(url)) {
      for (const reason of expected) if (error.message.includes(reason)) return reason;
    }
    throw error;
  }
  throw new Error('A prohibited database opened.');
}

async function probe() {
  const unsupported = 'Secure SQLite acquisition is unsupported on ios';
  const reason = await requireRefusal('missing-root.sqlite', secureFile, [
    unsupported, 'on iOS requires appPrivateRoot',
  ]);
  if (reason === unsupported) {
    await requireRefusal('private-root.sqlite', { ...secureFile, appPrivateRoot: root },
      ['appPrivateRoot is only supported on Android']);
    return { status: 'blocked', strictPrivateRootRefused: true, trustedParentRefused: true };
  }
  await requireRefusal('outside.sqlite', { ...secureFile, appPrivateRoot: join(root, 'data') },
    ['must be beneath the app private directory']);
  const db = await getDatabase({
    type: 'sqlite', url: join(root, 'data', 'probe.sqlite'),
    secureFile: { ...secureFile, appPrivateRoot: root, root: join(root, 'data') },
  });
  try {
    // Persistent SQLite metadata lets the second process prove it reopened the
    // first process's file without introducing an application schema.
    const before = Number((await db.query('PRAGMA user_version')).rows[0].user_version);
    const marker = randomInt(1, 0x7fffffff);
    await db.query(`PRAGMA user_version = ${marker}`);
    const after = Number((await db.query('PRAGMA user_version')).rows[0].user_version);
    if (after !== marker) throw new Error('SQLite did not persist the marker');
    return { status: 'protected', before, after, missingRootRefused: true, outsideRefused: true };
  } finally {
    await db.close();
  }
}

const result = JSON.stringify({
  node: process.version, platform: process.platform, pid: process.pid, ...await probe(),
});
const route = randomUUID();
const server = createServer((request, response) => {
  if (request.method !== 'GET' || request.url !== `/${route}` ||
      request.headers.host !== `127.0.0.1:${server.address().port}`) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'",
  }).end(`<!doctype html><meta name="viewport" content="width=device-width">
<title>Standalone runtime diagnostic</title><h1>iOS runtime diagnostic</h1>
<p>Embedded Node checked secure SQLite storage.</p>
<pre id="result">${result}</pre>`);
});
server.listen(0, '127.0.0.1', () => {
  const ready = join(root, 'ready.json');
  writeFileSync(`${ready}.tmp`, JSON.stringify({ route, port: server.address().port }), { mode: 0o600 });
  renameSync(`${ready}.tmp`, ready);
});
