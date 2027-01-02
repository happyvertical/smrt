// Copied into the isolated consumer by packed-release.mjs --with-web.
// Use both installed packages and a deterministic Android message port.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createServerApi } from '@happyvertical/smrt-android/server';
import {
  createShellConnections, createShellOutbox, createShellServerDiscovery,
  resolveShellCapabilities,
} from '@happyvertical/smrt-web';

const a = 'https://first.example.test';
const b = 'https://second.example.test:8443';
const installations = new Map([[a, 'north'], [b, 'south']]);
const identities = new Map([
  [a, { principal: 'one', tenant: 'family-a' }],
  [b, { principal: 'two', tenant: 'family-b' }],
]);
const requests = [];
const saved = new Map();
const approved = new Map();
const api = createServerApi(async (method, params) => {
  const { origin, installation, serverId } = params;
  switch (method) {
    case 'server.discover':
      assert.deepEqual(Object.keys(params).sort(), ['origin', 'requestId']);
      if (!installations.has(origin)) throw new Error('offline');
      if (approved.get(origin)?.installation !== installations.get(origin)) approved.delete(origin);
      return { product: 'journal', apiVersion: 1, capabilities: ['notes'], serverId: installations.get(origin) };
    case 'server.confirm':
      assert.equal(installations.get(origin), installation);
      approved.set(origin, { installation, serverId: crypto.randomUUID() });
      return { serverId: approved.get(origin).serverId };
    case 'server.request':
      assert.equal(installations.get(origin), installation);
      if (approved.get(origin)?.serverId !== serverId) throw new Error('server_identity_mismatch');
      requests.push(params);
      return { status: 200, headers: {}, body: btoa(JSON.stringify(identities.get(origin))) };
    default:
      throw new Error('Unexpected native method');
  }
});
const discovery = createShellServerDiscovery({
  product: 'journal', apiVersion: 1, requiredCapabilities: ['notes'], fetchFn: api.discoveryFetch,
});
for (const origin of [a, b]) {
  const pin = await discovery.probe(origin + '/');
  saved.set(origin, await api.confirm(pin));
}

const choices = [
  { id: 'first', target: 'cloud', principal: 'one', tenant: 'family-a', installation: 'north' },
  { id: 'second', target: 'cloud', principal: 'two', tenant: 'family-b', installation: 'south' },
];
const authorities = new Map([
  ['first', { origin: a, bearer: 'first-login' }],
  ['second', { origin: b, bearer: 'second-login' }],
]);
const sessions = createShellConnections({
  app: 'journal',
  capabilities: resolveShellCapabilities({ preset: 'offline-capable' }),
  connections: choices,
  async authorize(choice, signal) {
    const auth = authorities.get(choice.id);
    const handle = saved.get(auth.origin);
    const { origin, installation } = handle;
    if (origin !== auth.origin || installation !== choice.installation) return;
    await discovery.verify({ origin, installation }, signal);
    const response = await api.request(handle, '/api/mobile/session', {
      headers: { Authorization: 'Bearer ' + auth.bearer }, signal,
    });
    if (!response.ok) return;
    const { principal, tenant } = await response.json();
    return { target: 'cloud', scope: {
      app: 'journal', server: installation, principal, tenant,
      authorization: 'test-grant', contract: 'v1',
    }};
  },
  async signOut() {},
});

let sends = 0;
function mount() {
  const { owner, state: { connection } } = sessions;
  const scope = { ...connection, app: 'journal', contract: 'v1', destination: 'notes' };
  const box = createShellOutbox({
    scope,
    async authorize(request, action) {
      // Simulate an expired upload grant. Local capture remains available.
      if (action === 'local' && sessions.owner === owner && sessions.matches(request)) return scope;
    },
    async transport() {
      sends++;
      throw new Error('No live upload grant');
    },
  });
  owner.onDispose(() => box.dispose());
  return box;
}

try {
  assert.equal(await sessions.select('first'), true);
  const first = mount();
  const itemId = await first.save({ payload: { id: 'same-id' }, attachments: ['private-a'] });
  await first.publish(itemId);
  assert.equal(await sessions.select('second'), true);
  await assert.rejects(first.snapshot());
  const second = mount();
  assert.deepEqual(await second.snapshot(), []);
  await second.save({ payload: { id: 'same-id' }, attachments: ['private-b'] });
  sessions.suspend();
  installations.delete(b);
  assert.equal(await sessions.resume(), false);
  assert.equal(sessions.state.connection.id, 'second');
  assert.equal(sessions.owner, undefined);
  installations.set(a, 'replacement');
  assert.equal(await sessions.restore('first'), false);
  assert.equal(sessions.owner, undefined);
  assert.equal(approved.has(a), false);
  installations.set(a, 'north');
  // Reverting the descriptor must never revive an old Android approval.
  assert.equal(await sessions.restore('first'), false);
  assert.equal(sessions.owner, undefined);
  const renewed = await api.confirm(await discovery.probe(a));
  assert.notEqual(renewed.serverId, saved.get(a).serverId);
  saved.set(a, renewed);
  authorities.set('first', { origin: a, bearer: 'fresh-login' });
  identities.get(a).tenant = 'other-family';
  assert.equal(await sessions.restore('first'), false);
  assert.equal(sessions.owner, undefined);
  identities.get(a).tenant = 'family-a';
  assert.equal(await sessions.restore('first'), true);
  const recovered = await mount().snapshot();
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].itemId, itemId);
  assert.equal(recovered[0].state, 'pending');
  assert.deepEqual(recovered[0].attachments, ['private-a']);
  assert.deepEqual(requests.map(({ origin, headers }) => [origin, headers.authorization]), [
    [a, 'Bearer first-login'], [b, 'Bearer second-login'],
    [a, 'Bearer fresh-login'], [a, 'Bearer fresh-login'],
  ]);
  assert.equal(sends, 0);
} finally {
  await sessions.dispose();
}
