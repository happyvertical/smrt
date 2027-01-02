import { expect, it, vi } from 'vitest';
import {
  createShellConnections,
  createShellServerDiscovery,
  resolveShellCapabilities,
  type ShellServerPin,
} from './index.js';

const origin = 'https://family.example.test:8443';
const requirements = {
  product: 'journal',
  apiVersion: 1,
  requiredCapabilities: ['entries'],
};
const document = {
  product: 'journal',
  apiVersion: 1,
  serverId: 'installation-a',
  capabilities: ['entries', 'uploads'],
};

it('rechecks the saved installation before the host sends credentials on selection, restart and resume', async () => {
  let serverId = document.serverId;
  const fetchFn = vi.fn(async () => Response.json({ ...document, serverId }));
  const authenticate = vi.fn();
  const preview = await createShellServerDiscovery({
    ...requirements,
    fetchFn,
  }).probe('https://Family.Example.Test:8443/');
  expect(preview).toEqual({ origin, installation: document.serverId });
  expect(Object.isFrozen(preview)).toBe(true);
  expect(fetchFn).toHaveBeenCalledWith(`${origin}/api/mobile/connection`, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: expect.any(AbortSignal),
  });
  expect(authenticate).not.toHaveBeenCalled();

  // Only a confirmed pin enters the trusted host's connection inventory.
  const saved = JSON.stringify(preview);
  function launch() {
    const pin: ShellServerPin = JSON.parse(saved);
    const discovery = createShellServerDiscovery({ ...requirements, fetchFn });
    return createShellConnections({
      app: 'journal',
      capabilities: resolveShellCapabilities({ preset: 'local-and-cloud' }),
      connections: [
        {
          id: 'account',
          target: 'cloud',
          installation: pin.installation,
          principal: 'author',
          tenant: 'family',
        },
      ],
      async authorize(choice, signal) {
        const address = await discovery.verify(pin, signal);
        authenticate(address);
        return {
          target: 'cloud',
          scope: {
            app: 'journal',
            server: choice.installation,
            principal: choice.principal,
            tenant: choice.tenant,
            authorization: 'grant',
            contract: 'v1',
          },
        };
      },
      async signOut() {},
    });
  }

  const first = launch();
  expect(await first.select('account')).toBe(true);
  expect(authenticate).toHaveBeenCalledWith(origin);
  await first.dispose();
  const second = launch();
  expect(await second.restore('account')).toBe(true);
  second.suspend();
  serverId = 'installation-b';
  expect(await second.resume()).toBe(false);
  expect(second.state.status).toBe('denied');
  expect(second.owner).toBeUndefined();
  await second.dispose();
  const third = launch();
  expect(await third.restore('account')).toBe(false);
  expect(fetchFn).toHaveBeenCalledTimes(5);
  expect(authenticate).toHaveBeenCalledTimes(2);
  await third.dispose();
});

it('refuses unsafe origins and incomplete saved pins before contacting a server', async () => {
  const fetchFn = vi.fn();
  const discovery = createShellServerDiscovery({ ...requirements, fetchFn });
  for (const input of [
    'http://example.test',
    'https://name:password@example.test',
    `${origin}/path/..`,
    `${origin}?q`,
    `${origin}#`,
    `${origin}\\path`,
    'https:///example.test',
  ]) {
    await expect(discovery.probe(input)).rejects.toThrow();
  }
  for (const pin of [
    { origin, installation: '' },
    { origin: `${origin}/`, installation: document.serverId },
    { origin, installation: document.serverId, bearer: 'secret' },
  ]) {
    await expect(discovery.verify(pin)).rejects.toThrow();
  }
  expect(fetchFn).not.toHaveBeenCalled();
});

it.each([
  { product: 'other' },
  { apiVersion: 2 },
  { serverId: 'bad id' },
  { capabilities: ['uploads'] },
  { capabilities: ['entries', 4] },
])('rejects an incompatible discovery document %j', async (patch) => {
  const discovery = createShellServerDiscovery({
    ...requirements,
    fetchFn: async () => Response.json({ ...document, ...patch }),
  });
  await expect(discovery.probe(origin)).rejects.toThrow('Incompatible');
});

it('rejects redirects, HTML, malformed JSON and oversized untrusted documents', async () => {
  for (const response of [
    Response.redirect('https://other.example.test'),
    Object.defineProperty(Response.json(document), 'redirected', {
      value: true,
    }),
    Object.defineProperty(Response.json(document), 'url', {
      value: 'https://other.example.test',
    }),
    new Response(JSON.stringify(document), {
      headers: { 'content-type': 'text/html' },
    }),
    new Response('{', { headers: { 'content-type': 'application/json' } }),
    Response.json({ ...document, padding: 'x'.repeat(65536) }),
  ]) {
    const discovery = createShellServerDiscovery({
      ...requirements,
      fetchFn: async () => response,
    });
    await expect(discovery.probe(origin)).rejects.toThrow(
      'Invalid shell server',
    );
  }
});

it('ignores a late response from an aborted probe even when transport ignores cancellation', async () => {
  const controller = new AbortController();
  const fetchFn = vi.fn(async () => Response.json(document));
  const discovery = createShellServerDiscovery({ ...requirements, fetchFn });
  const result = discovery.verify(
    { origin, installation: document.serverId },
    controller.signal,
  );
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  await expect(
    discovery.probe(origin, controller.signal),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetchFn).toHaveBeenCalledTimes(1);
});
