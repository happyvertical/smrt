import 'reflect-metadata';
import { connect as connectTcp } from 'node:net';
import { Duplex } from 'node:stream';
import { createServer, type Server } from 'node:tls';
import * as x509 from '@peculiar/x509';
import { afterEach, describe, expect, it } from 'vitest';
import {
  certificatePin,
  connectEndpoints,
  connectPinned,
  NoEndpointReachedError,
  PinMismatchError,
} from './node.js';
import { spkiPin } from './pin.js';

x509.cryptoProvider.set(globalThis.crypto);

/** A self-signed certificate, as a LAN endpoint without a public CA has. */
async function selfSigned() {
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
  const keys = await crypto.subtle.generateKey(algorithm, true, [
    'sign',
    'verify',
  ]);
  const certificate = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '01',
    name: 'CN=endpoint',
    notBefore: new Date(Date.now() - 60_000),
    notAfter: new Date(Date.now() + 3_600_000),
    keys,
    signingAlgorithm: algorithm,
  });
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keys.privateKey);
  const key = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(pkcs8).toString('base64')}\n-----END PRIVATE KEY-----\n`;
  const spki = new Uint8Array(
    await crypto.subtle.exportKey('spki', keys.publicKey),
  );
  return { cert: certificate.toString('pem'), key, spki };
}

const servers: Server[] = [];
const received: string[] = [];

function listen(
  identity: { cert: string; key: string },
  port = 0,
  host = '127.0.0.1',
): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer(identity, (socket) => {
      socket.on('data', (data) => {
        received.push(data.toString());
        socket.write('hello');
      });
    });
    // A failed bind (no IPv6 loopback, say) rejects instead of hanging.
    server.once('error', reject);
    server.listen(port, host, () => {
      servers.push(server);
      const address = server.address();
      resolve(typeof address === 'object' && address ? address.port : 0);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(close));
  received.length = 0;
});

describe('connectPinned', () => {
  it('pins the certificate key, the same pin as the raw SPKI', async () => {
    const identity = await selfSigned();
    expect(await certificatePin(identity.cert)).toBe(
      await spkiPin(identity.spki),
    );
  });

  it('connects to the pinned endpoint and refuses another machine at the same address', async () => {
    const genuine = await selfSigned();
    const impostor = await selfSigned();
    const pin = await certificatePin(genuine.cert);

    const port = await listen(genuine);
    const socket = await connectPinned({ host: '127.0.0.1', port, pin });
    socket.write('ticket');
    await new Promise((resolve) => socket.once('data', resolve));
    socket.destroy();
    expect(received).toContain('ticket');

    // Another machine takes the address.
    await close(servers.pop() as Server);
    received.length = 0;
    await listen(impostor, port);
    await expect(
      connectPinned({ host: '127.0.0.1', port, pin }),
    ).rejects.toBeInstanceOf(PinMismatchError);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Nothing was written to it.
    expect(received).toEqual([]);
  });

  it('accepts an IPv6 literal with its URL brackets', async () => {
    const identity = await selfSigned();
    const port = await listen(identity, 0, '::1').catch(() => 0);
    if (!port) return; // no IPv6 loopback on this host
    const socket = await connectPinned({
      host: new URL(`https://[::1]:${port}/`).hostname,
      port,
      pin: await certificatePin(identity.cert),
    });
    socket.destroy();
  });
});

/** The same bytes as the socket, but not a net.Socket (as a relay stream is). */
function plainDuplex(port: number): Duplex {
  const socket = connectTcp(port, '127.0.0.1');
  return Duplex.from({ readable: socket, writable: socket });
}

const RELAY = `relay+wss://relay.example/v1/desktops/${'A'.repeat(43)}`;

describe('connectPinned over an open stream', () => {
  it('checks the pin of the far end, not of whoever carries the stream', async () => {
    const genuine = await selfSigned();
    const impostor = await selfSigned();
    const pin = await certificatePin(genuine.cert);

    const socket = await connectPinned({
      stream: plainDuplex(await listen(genuine)),
      pin,
    });
    socket.write('through');
    await new Promise((resolve) => socket.once('data', resolve));
    socket.destroy();
    expect(received).toEqual(['through']);

    received.length = 0;
    const stream = plainDuplex(await listen(impostor));
    await expect(connectPinned({ stream, pin })).rejects.toBeInstanceOf(
      PinMismatchError,
    );
    expect(stream.destroyed).toBe(true);
    expect(received).toEqual([]);
  });

  it('rejects when the stream ends before the handshake', async () => {
    const stream = new Duplex({
      read() {
        this.push(null);
      },
      write(_chunk, _encoding, done) {
        done();
      },
    });
    await expect(
      connectPinned({ stream, pin: 'x', timeoutMs: 5_000 }),
    ).rejects.toThrow();
    expect(stream.destroyed).toBe(true);
  });
});

describe('connectEndpoints', () => {
  it('uses the first endpoint that holds the key and never dials the relay for it', async () => {
    const identity = await selfSigned();
    const port = await listen(identity);
    let dialled = 0;
    const { socket, endpoint } = await connectEndpoints({
      endpoints: [`https://127.0.0.1:${port}/`, RELAY],
      pin: await certificatePin(identity.cert),
      dialRelay: async () => {
        dialled += 1;
        throw new Error('not expected');
      },
    });
    socket.destroy();
    expect(endpoint).toBe(`https://127.0.0.1:${port}/`);
    expect(dialled).toBe(0);
  });

  it('passes another machine at the LAN address without sending to it, then uses the relay', async () => {
    const identity = await selfSigned();
    const stranger = await listen(await selfSigned());
    const desktop = await listen(identity);
    const { socket, endpoint } = await connectEndpoints({
      endpoints: [`https://127.0.0.1:${stranger}/`, RELAY],
      pin: await certificatePin(identity.cert),
      dialRelay: async (asked) => {
        expect(asked).toBe(RELAY);
        return plainDuplex(desktop);
      },
    });
    expect(endpoint).toBe(RELAY);
    expect(received).toEqual([]);
    socket.destroy();
  });

  it('names what failed at every endpoint', async () => {
    const stranger = await listen(await selfSigned());
    const error = await connectEndpoints({
      endpoints: [`https://127.0.0.1:${stranger}/`, 'app://desktop/', RELAY],
      pin: 'A'.repeat(43),
    }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(NoEndpointReachedError);
    const { failures } = error as NoEndpointReachedError;
    expect(failures).toHaveLength(3);
    expect(failures[0]?.error).toBeInstanceOf(PinMismatchError);
  });
});
