import { describe, expect, it, vi } from 'vitest';
import { NativeDeviceError } from './media.js';
import { createServerApi } from './server.js';

const pin = { origin: 'https://api.example.test:8443', installation: 'site-1' };
const saved = { ...pin, serverId: crypto.randomUUID() };
const url = `${pin.origin}/api/mobile/connection`;
const route = '/api/mobile/notes';
const discovery = {
  method: 'GET',
  credentials: 'omit',
  redirect: 'error',
  cache: 'no-store',
  referrerPolicy: 'no-referrer',
} as const;
const descriptor = {
  product: 'journal',
  apiVersion: 1,
  serverId: pin.installation,
  capabilities: ['notes'],
};

describe('packaged HTTPS server client', () => {
  it('reports a missing transport without trying the browser network', async () => {
    expect(await createServerApi().available()).toBe(false);
    await expect(
      createServerApi().discoveryFetch(url, discovery),
    ).rejects.toMatchObject({
      code: 'unsupported',
    });
    const bridge = vi.fn().mockResolvedValue({ available: true });
    expect(await createServerApi(bridge).available()).toBe(true);
    expect(bridge).toHaveBeenCalledWith('server.available', {});
  });

  it('sends only the public origin and returns descriptor JSON for shared discovery', async () => {
    const bridge = vi.fn().mockResolvedValue(descriptor);
    const api = createServerApi(bridge);
    const result = await api.discoveryFetch(url, discovery);
    expect(bridge).toHaveBeenCalledWith('server.discover', {
      origin: pin.origin,
      requestId: expect.any(String),
    });
    expect(result.headers.get('content-type')).toBe('application/json');
    expect(await result.json()).toEqual(descriptor);
    expect(bridge).toHaveBeenCalledTimes(1);
  });

  it('rejects other destinations, methods, injected credentials and automatic redirects', async () => {
    const bridge = vi.fn();
    const api = createServerApi(bridge);
    for (const input of [
      url.replace('https:', 'http:'),
      url.replace('https://', 'https://user@'),
      url.replace('/connection', '/notes'),
      `${url}?q=1`,
      `${url}#frag`,
      new Request(url),
    ]) {
      await expect(api.discoveryFetch(input, discovery)).rejects.toThrow(
        TypeError,
      );
    }
    for (const extra of [
      { credentials: 'include' },
      { redirect: 'follow' },
      { method: 'POST' },
      { body: 'unexpected' },
      { headers: { authorization: 'private' } },
    ] as const) {
      await expect(
        api.discoveryFetch(url, { ...discovery, ...extra }),
      ).rejects.toThrow(TypeError);
    }
    expect(bridge).not.toHaveBeenCalled();
  });

  it('snapshots the confirmed origin and installation, keeping the local id separate', async () => {
    const candidate = { ...pin };
    const bridge = vi
      .fn()
      .mockResolvedValue({ serverId: saved.serverId, other: 'unused' });
    const api = createServerApi(bridge);
    const pending = api.confirm(candidate);
    candidate.origin = 'https://changed.example';
    const server = await pending;
    expect(server).toEqual(saved);
    expect(Object.isFrozen(server)).toBe(true);
    expect(bridge).toHaveBeenCalledWith('server.confirm', {
      ...pin,
      requestId: expect.any(String),
    });
    await api.forget(server);
    expect(bridge).toHaveBeenLastCalledWith('server.forget', saved);
    bridge.mockResolvedValue({ serverId: 'invalid' });
    await expect(api.confirm(pin)).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('refuses malformed pins and privileged or discovery paths before dispatch', async () => {
    const bridge = vi.fn();
    const api = createServerApi(bridge);
    for (const origin of [
      'http://localhost',
      `${pin.origin}/`,
      `${pin.origin}/page`,
      'https://USER@host.test',
      'https://example.test:443',
      'https://example.test#frag',
    ])
      await expect(api.confirm({ ...pin, origin })).rejects.toThrow(TypeError);
    await expect(
      api.confirm({ ...pin, installation: 'two words' }),
    ).rejects.toThrow(TypeError);
    await expect(
      api.request({ ...saved, serverId: 'wrong' }, route),
    ).rejects.toThrow(TypeError);
    for (const path of [
      '/api/mobile/connection?x=1',
      '/api/mobile/pair',
      url,
      '/api/mobile/../other',
    ])
      await expect(api.request(saved, path)).rejects.toThrow('path');
    await expect(
      api.request(saved, route, { headers: { Cookie: 'unsafe' } }),
    ).rejects.toThrow('header');
    expect(bridge).not.toHaveBeenCalled();
  });

  it('sends the caller grant and retry key only with the specified server, with no fallback', async () => {
    const other = {
      origin: 'https://elsewhere.example',
      installation: pin.installation,
      serverId: crypto.randomUUID(),
    };
    const bridge = vi
      .fn()
      .mockResolvedValueOnce({
        status: 201,
        headers: { 'content-type': 'application/json' },
        body: btoa('{"id":1}'),
      })
      .mockResolvedValueOnce({ status: 401, headers: {}, body: '' })
      .mockRejectedValueOnce(
        new NativeDeviceError('server_identity_mismatch', 'Changed'),
      );
    const api = createServerApi(bridge);
    const response = await api.request(saved, route, {
      method: 'POST',
      body: 'new',
      headers: {
        Authorization: 'Bearer account',
        'Idempotency-Key': 'draft-1',
      },
    });
    expect(await response.json()).toEqual({ id: 1 });
    expect(bridge).toHaveBeenCalledWith('server.request', {
      ...saved,
      path: route,
      method: 'POST',
      body: btoa('new'),
      headers: {
        authorization: 'Bearer account',
        'idempotency-key': 'draft-1',
      },
      requestId: expect.any(String),
    });
    expect((await api.request(other, route)).status).toBe(401);
    expect(bridge).toHaveBeenLastCalledWith('server.request', {
      ...other,
      path: route,
      method: 'GET',
      headers: {},
      body: undefined,
      requestId: expect.any(String),
    });
    await expect(api.request(saved, route)).rejects.toMatchObject({
      code: 'server_identity_mismatch',
    });
    expect(bridge).toHaveBeenCalledTimes(3);
  });

  it('never accepts a redirect, a desktop revocation marker or a cookie', async () => {
    const bridge = vi.fn();
    for (const invalid of [
      { status: 302, headers: {} },
      { status: 304, headers: {} },
      { status: 401, headers: { 'x-smrt-phone-pairing': 'none' } },
      { status: 200, headers: { 'set-cookie': 'unexpected' } },
    ]) {
      bridge.mockResolvedValueOnce({ ...invalid, body: '' });
      await expect(
        createServerApi(bridge).request(saved, route),
      ).rejects.toMatchObject({ code: 'invalid_response' });
    }
  });

  it('discards a late confirmation and cancels an operation on owner disposal', async () => {
    const late = Promise.withResolvers<unknown>();
    const bridge = vi
      .fn()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValue({});
    const api = createServerApi(bridge);
    const first = new AbortController();
    const pending = api.confirm(pin, first.signal);
    first.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge).toHaveBeenLastCalledWith('server.cancel', {
      requestId: bridge.mock.calls[0][1].requestId,
    });
    late.resolve({ serverId: saved.serverId });
    await vi.waitFor(() =>
      expect(bridge).toHaveBeenLastCalledWith('server.forget', saved),
    );
    const attempt = Promise.withResolvers<unknown>();
    bridge.mockReturnValueOnce(attempt.promise);
    const second = new AbortController();
    const sending = api.request(saved, route, { signal: second.signal });
    second.abort();
    attempt.resolve({ status: 200, headers: {}, body: '' });
    await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge).toHaveBeenLastCalledWith('server.cancel', {
      requestId: bridge.mock.calls[3][1].requestId,
    });
  });
});
