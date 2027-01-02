import {
  generateTicketIssuerKey,
  issueTicket,
  relayEndpoint,
} from '@happyvertical/smrt-connection-ticket';
import { describe, expect, it, vi } from 'vitest';
import { NativeDeviceError } from './media.js';
import { createPairedApi } from './paired.js';

const pin = 'A'.repeat(43);
const pairing = { pairingId: crypto.randomUUID(), pin };
const endpoint = 'https://192.168.0.2:47110/';
const relay = relayEndpoint({
  relayUrl: 'wss://relay.example/',
  desktopId: pin,
});
const route = '/api/mobile/session';
const success = { status: 200, headers: {}, body: '' };
const key = generateTicketIssuerKey();

async function ticket(
  endpoints = [endpoint, relay],
  scopes = ['smrt.lan.pair'],
) {
  return issueTicket(
    {
      endpoints,
      scopes,
      issuer: 'desktop',
      audience: 'lan',
      subject: 'phone',
      pin,
      lifetimeSeconds: 60,
    },
    await key,
  );
}

describe('paired mobile API', () => {
  it('reports only the installed bridge capability and propagates unexpected errors', async () => {
    expect(await createPairedApi().available()).toBe(false);
    await expect(
      createPairedApi().request(pairing, route),
    ).rejects.toMatchObject({ code: 'unsupported' });
    for (const code of ['unsupported', 'unavailable']) {
      const api = createPairedApi(async () => {
        throw new NativeDeviceError(code, 'Disabled');
      });
      expect(await api.available()).toBe(false);
    }
    const bridge = vi.fn(async () => ({ available: true }));
    expect(await createPairedApi(bridge).available()).toBe(true);
    expect(bridge).toHaveBeenCalledWith('paired.available', {});
    await expect(
      createPairedApi(async () => ({})).available(),
    ).rejects.toMatchObject({ code: 'invalid_response' });
    await expect(
      createPairedApi(async () => {
        throw new Error('Failure');
      }).available(),
    ).rejects.toThrow('Failure');
  });

  it('keeps only a handle and the ticket pin, filtering out relay addresses', async () => {
    const bridge = vi.fn(async () => ({
      pairingId: pairing.pairingId,
      other: 'not part of handle',
    }));
    const api = createPairedApi(bridge);
    const code = await ticket();
    const saved = await api.pair(` \n${code} `, ' Test phone ');
    expect(saved).toEqual(pairing);
    expect(bridge).toHaveBeenCalledWith('paired.pair', {
      ticket: code,
      deviceName: 'Test phone',
      pin,
      endpoints: [endpoint],
      requestId: expect.any(String),
    });
    await api.forget(saved);
    expect(bridge).toHaveBeenLastCalledWith('paired.forget', pairing);
  });

  it('rejects unrelated tickets, bad handles and invalid names before dispatch', async () => {
    const bridge = vi.fn();
    const api = createPairedApi(bridge);
    await expect(api.pair('malformed', 'Phone')).rejects.toThrow();
    await expect(api.pair(await ticket([relay]), 'Phone')).rejects.toThrow(
      'No direct',
    );
    await expect(
      api.pair(await ticket([endpoint], ['read']), 'Phone'),
    ).rejects.toThrow('cannot pair');
    await expect(api.pair(await ticket(), '  ')).rejects.toThrow('device name');
    await expect(api.forget({ ...pairing, pin: '' })).rejects.toThrow(
      'Invalid desktop pairing',
    );
    expect(bridge).not.toHaveBeenCalled();
    bridge.mockResolvedValue({ pairingId: 'invalid' });
    await expect(api.pair(await ticket(), 'Phone')).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('separates app login from device identity and preserves binary content and retry keys', async () => {
    const bridge = vi
      .fn()
      .mockResolvedValueOnce(success)
      .mockResolvedValueOnce({
        status: 201,
        headers: { 'content-type': 'application/octet-stream' },
        body: 'AP8=',
      });
    const api = createPairedApi(bridge);
    await api.request(pairing, '/api/mobile/login', {
      method: 'POST',
      body: 'hello',
    });
    expect(bridge).toHaveBeenCalledWith('paired.request', {
      ...pairing,
      method: 'POST',
      path: '/api/mobile/login',
      headers: {},
      body: btoa('hello'),
      requestId: expect.any(String),
    });
    const headers = {
      Authorization: 'Bearer application-session',
      'Idempotency-Key': 'note-1',
    };
    const response = await api.request(pairing, '/api/mobile/notes?day=2', {
      method: 'PUT',
      headers,
      body: new Blob([new Uint8Array([0, 255])]),
    });
    expect(response.status).toBe(201);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([0, 255]),
    );
    expect(bridge).toHaveBeenLastCalledWith('paired.request', {
      ...pairing,
      path: '/api/mobile/notes?day=2',
      method: 'PUT',
      body: 'AP8=',
      headers: {
        authorization: 'Bearer application-session',
        'idempotency-key': 'note-1',
      },
      requestId: expect.any(String),
    });
  });

  it('distinguishes expired app sessions from lost pairing and never silently retries', async () => {
    const bridge = vi
      .fn()
      .mockResolvedValueOnce({ ...success, status: 401 })
      .mockResolvedValueOnce({
        ...success,
        status: 401,
        headers: { 'x-smrt-phone-pairing': 'none' },
      })
      .mockRejectedValueOnce(
        new NativeDeviceError('desktop_identity_mismatch', 'Desktop changed'),
      );
    const api = createPairedApi(bridge);
    const expired = await api.request(pairing, route);
    expect(expired.status).toBe(401);
    expect(expired.headers.get('x-smrt-phone-pairing')).toBeNull();
    const revoked = await api.request(pairing, route);
    expect(revoked.status).toBe(401);
    expect(revoked.headers.get('x-smrt-phone-pairing')).toBe('none');
    await expect(
      api.request(pairing, route, { method: 'POST' }),
    ).rejects.toMatchObject({ code: 'desktop_identity_mismatch' });
    expect(bridge).toHaveBeenCalledTimes(3);
  });

  it('rejects unsafe paths, privileged headers, body misuse, and oversized payloads before dispatch', async () => {
    const bridge = vi.fn();
    const api = createPairedApi(bridge);
    for (const path of [
      '/api/mobile/pair?x=1',
      '/api/mobile/../admin',
      '/other',
      'https://example.test/',
      `${route}#frag`,
    ]) {
      await expect(api.request(pairing, path)).rejects.toThrow('path');
    }
    for (const name of ['X-Smrt-Mobile-Device', 'Cookie', 'Origin', 'Host']) {
      await expect(
        api.request(pairing, route, { headers: { [name]: 'value' } }),
      ).rejects.toThrow('header');
    }
    await expect(api.request(pairing, route, { body: 'text' })).rejects.toThrow(
      'bodies',
    );
    await expect(
      api.request(pairing, route, {
        method: 'POST',
        body: new Blob([new Uint8Array(4 * 1024 * 1024 + 1)]),
      }),
    ).rejects.toThrow('too large');
    expect(bridge).not.toHaveBeenCalled();
  });

  it('rejects redirects, unexpected fields and malformed replies, preserving no-content responses', async () => {
    const bridge = vi.fn();
    const api = createPairedApi(bridge);
    for (const bad of [
      null,
      { ...success, status: 302 },
      { ...success, headers: { 'set-cookie': 'unexpected' } },
      { ...success, body: '%%%' },
    ]) {
      bridge.mockResolvedValueOnce(bad);
      await expect(api.request(pairing, route)).rejects.toMatchObject({
        code: 'invalid_response',
      });
    }
    for (const status of [204, 205, 304]) {
      bridge.mockResolvedValueOnce({ ...success, status });
      expect((await api.request(pairing, route)).body).toBeNull();
    }
  });

  it('cancels only the in-flight request, discards a late pairing, and never sends pre-aborted work', async () => {
    const pending = Promise.withResolvers<unknown>();
    const bridge = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({});
    const api = createPairedApi(bridge);
    const controller = new AbortController();
    const result = api.pair(await ticket(), 'Phone', controller.signal);
    const id = bridge.mock.calls[0][1].requestId;
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge).toHaveBeenLastCalledWith('paired.cancel', { requestId: id });
    pending.resolve(pairing);
    await vi.waitFor(() =>
      expect(bridge).toHaveBeenLastCalledWith('paired.forget', pairing),
    );
    await expect(
      api.request(pairing, route, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge).toHaveBeenCalledTimes(3);
  });
});
