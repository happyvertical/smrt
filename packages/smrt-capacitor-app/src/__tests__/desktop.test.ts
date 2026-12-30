import {
  generateTicketIssuerKey,
  issueTicket,
  relayEndpoint,
} from '@happyvertical/smrt-connection-ticket';
import { describe, expect, it, vi } from 'vitest';
import {
  createAndroidDesktopTransport,
  type SmrtDesktopPlugin,
} from '../desktop.js';

const pin = 'A'.repeat(43);
const direct = 'https://192.168.1.20:47110/';
const relay = relayEndpoint({
  desktopId: pin,
  relayUrl: 'wss://relay.example/',
});
const pairing = { pairingId: 'phone-pairing-id' };

async function ticket(endpoints: string[], scopes = ['smrt.lan.pair']) {
  return issueTicket(
    {
      endpoints,
      pin,
      issuer: 'desktop',
      audience: 'desktop',
      subject: 'phone',
      scopes,
      lifetimeSeconds: 30,
    },
    await generateTicketIssuerKey(),
  );
}

function bridge() {
  return {
    pair: vi.fn<SmrtDesktopPlugin['pair']>().mockResolvedValue(pairing),
    request: vi.fn<SmrtDesktopPlugin['request']>().mockResolvedValue({
      status: 200,
      body: btoa('\u0001\u00ef'),
      headers: { 'content-type': 'application/octet-stream' },
    }),
    cancel: vi.fn<SmrtDesktopPlugin['cancel']>().mockResolvedValue(undefined),
    forget: vi.fn<SmrtDesktopPlugin['forget']>().mockResolvedValue(undefined),
  };
}

describe('Android desktop transport', () => {
  it('reuses the existing ticket and passes only direct addresses to the native bridge', async () => {
    const native = bridge();
    const { pair } = createAndroidDesktopTransport(native);
    const signal = new AbortController().signal;
    const code = await ticket([direct, relay]);
    await expect(pair(` ${code}\n`, 'Phone', signal)).resolves.toEqual({
      ...pairing,
      pin,
    });
    expect(native.pair).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      ticket: code,
      endpoints: [direct],
      deviceName: 'Phone',
      pin,
    });
    await expect(pair(await ticket([relay]), 'Phone', signal)).rejects.toThrow(
      'direct HTTPS address',
    );
    await expect(
      pair(await ticket([direct], []), 'Phone', signal),
    ).rejects.toThrow('cannot pair');
    expect(native.pair).toHaveBeenCalledTimes(1);
  });

  it('carries an independent app header, binary bodies, query strings and the pairing marker', async () => {
    const native = bridge();
    const { request } = createAndroidDesktopTransport(native);
    const connection = { ...pairing, pin };
    const result = await request(
      connection,
      '/api/mobile/capture?value=a%2Fb',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer app-session',
          'content-type': 'application/octet-stream',
        },
        body: new Blob([new Uint8Array([2, 254])]),
      },
    );
    expect(native.request).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      pairingId: pairing.pairingId,
      body: btoa('\u0002\u00fe'),
      headers: {
        authorization: 'Bearer app-session',
        'content-type': 'application/octet-stream',
      },
      method: 'POST',
      path: '/api/mobile/capture?value=a%2Fb',
    });
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(
      new Uint8Array([1, 239]),
    );
    native.request.mockResolvedValueOnce({
      status: 401,
      body: '',
      headers: { 'x-smrt-phone-pairing': 'none' },
    });
    expect(
      (await request(connection, '/api/mobile/session', {})).headers.get(
        'x-smrt-phone-pairing',
      ),
    ).toBe('none');
  });

  it('cancels a pairing and forgets a successful result arriving after abort', async () => {
    const native = bridge();
    const abort = new AbortController();
    native.pair.mockImplementationOnce(async () => {
      abort.abort();
      return pairing;
    });
    const { pair } = createAndroidDesktopTransport(native);
    await expect(
      pair(await ticket([direct]), 'Phone', abort.signal),
    ).rejects.toHaveProperty('name', 'AbortError');
    const requestId = native.pair.mock.calls[0]?.[0].requestId;
    expect(requestId).toBeDefined();
    expect(native.cancel).toHaveBeenCalledExactlyOnceWith({ requestId });
    expect(native.forget).toHaveBeenCalledExactlyOnceWith(pairing);
  });
});
