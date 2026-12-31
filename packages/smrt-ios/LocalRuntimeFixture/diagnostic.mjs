import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { getDatabase } from '@happyvertical/sql';

const root = realpathSync(process.argv[2]);

async function requireRefusal(name, extra, expected) {
  const url = join(root, name);
  try {
    const db = await getDatabase({
      type: 'sqlite',
      url,
      secureFile: { driver: 'node:sqlite', custody: 'trusted-parent', root, ...extra },
    });
    await db.close();
  } catch (error) {
    if (error.message.includes(expected) && !existsSync(url)) return true;
    throw error;
  }
  throw new Error('SDK custody contract changed; requalify the standalone iOS runtime.');
}

const strictPrivateRootRefused = await requireRefusal(
  'private-root.sqlite', { appPrivateRoot: root }, 'appPrivateRoot is only supported on Android',
);
const trustedParentRefused = await requireRefusal(
  'trusted-parent.sqlite', {}, 'Secure SQLite acquisition is unsupported on ios',
);
const result = JSON.stringify({
  node: process.version, platform: process.platform, pid: process.pid,
  status: 'blocked', strictPrivateRootRefused, trustedParentRefused,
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
<p>Embedded Node started. The SQL SDK requires iOS custody support before a standalone app can store data.</p>
<pre id="result">${result}</pre>`);
});
server.listen(0, '127.0.0.1', () => {
  const ready = join(root, 'ready.json');
  writeFileSync(`${ready}.tmp`, JSON.stringify({ route, port: server.address().port }), { mode: 0o600 });
  renameSync(`${ready}.tmp`, ready);
});
