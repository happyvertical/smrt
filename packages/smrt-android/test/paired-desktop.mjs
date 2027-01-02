// Called by PairedDesktopTest after both native package builds. The desktop
// listener supplies real pinned HTTPS and one-use tickets on loopback.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import { createPairedApi } from '@happyvertical/smrt-android/paired';
import { createPhoneAccess } from '../../smrt-desktop/dist/lan.js';

const root = await mkdtemp(join(tmpdir(), 'smrt-paired-desktop-'));
const replies = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const api = createPairedApi(async (method, params) => {
  process.stdout.write(JSON.stringify({ method, params }) + '\n');
  const { error, result } = JSON.parse((await replies.next()).value);
  if (error) throw new Error(error);
  return result;
});

const login = '/api/mobile/login';
const record = '/api/mobile/record';
const user = randomUUID();
let writes = 0;
const options = {
  host: '127.0.0.1', port: 0, bundledRoutes: [login, record],
  bearerFor() { throw new Error('Cannot inherit the desktop owner'); },
  async handler(req, res) {
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers['x-smrt-mobile-device'], undefined);
    if (req.url === login && req.method === 'POST' && await text(req) === 'reader') {
      assert.equal(req.headers.authorization, undefined);
      return res.end(user);
    }
    if (req.url === record && req.headers.authorization === 'Bearer ' + user) {
      if (req.method === 'POST') {
        writes += 1;
        return res.destroy(); // The write completed, but its acknowledgement was lost.
      }
      return res.end('record for reader');
    }
    return res.writeHead(401).end();
  },
};
const desktop = await createPhoneAccess({ ...options, directory: join(root, 'first') });
const other = await createPhoneAccess({ ...options, directory: join(root, 'other') });
try {
  await desktop.start();
  await other.start();
  const address = '127.0.0.1:' + desktop.status().port + '/';
  const endpoints = ['https://' + address, 'wss://' + address];
  const wrong = await other.createPairingTicket({ endpoints });
  await assert.rejects(api.pair(wrong.ticket, 'Tablet'), /desktop_unavailable/);
  const { ticket } = await desktop.createPairingTicket({ endpoints });
  const paired = await api.pair(ticket, 'Tablet');
  assert.deepEqual(Object.keys(paired).sort(), ['pairingId', 'pin']);
  const denied = await api.request(paired, record);
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.has('x-smrt-phone-pairing'), false);
  const loginReply = await api.request(paired, login, { method: 'POST', body: 'reader' });
  assert.equal(loginReply.status, 200);
  const headers = { authorization: 'Bearer ' + await loginReply.text() };
  assert.equal(await (await api.request(paired, record, { headers })).text(), 'record for reader');
  await assert.rejects(api.request(paired, record, { method: 'POST', headers, body: 'work' }),
    /desktop_unavailable/);
  assert.equal(writes, 1);
  await desktop.revokeDevice(desktop.listDevices()[0].id);
  const revoked = await api.request(paired, record, { headers });
  assert.equal(revoked.status, 401);
  assert.equal(revoked.headers.get('x-smrt-phone-pairing'), 'none');
} finally {
  await Promise.all([desktop.stop(), other.stop()]);
  await rm(root, { recursive: true, force: true });
  process.stdin.destroy();
}
