/**
 * A relay as an operator runs it: plain HTTP behind something that ends TLS
 * for the relay's name. The terminator keeps a copy of the bytes the relay
 * writes. Those are frames from a WebSocket server, which are not masked, so
 * the copy holds everything the relay forwards, in both directions, as is.
 */
import 'reflect-metadata';
import type { AddressInfo, Server, Socket } from 'node:net';
import { connect as connectTcp } from 'node:net';
import { createServer as createTlsServer } from 'node:tls';
import * as x509 from '@peculiar/x509';
import {
  type StartAccessRelayOptions,
  startAccessRelay,
} from '../node-server.js';

x509.cryptoProvider.set(globalThis.crypto);

/** A self-signed certificate for `localhost`. */
export async function localhostCertificate(): Promise<{
  cert: string;
  key: string;
}> {
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
  const keys = await crypto.subtle.generateKey(algorithm, true, [
    'sign',
    'verify',
  ]);
  const certificate = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '01',
    name: 'CN=localhost',
    notBefore: new Date(Date.now() - 60_000),
    notAfter: new Date(Date.now() + 3_600_000),
    keys,
    signingAlgorithm: algorithm,
    extensions: [
      new x509.BasicConstraintsExtension(true, undefined, true),
      new x509.SubjectAlternativeNameExtension([
        { type: 'dns', value: 'localhost' },
      ]),
    ],
  });
  const pkcs8 = Buffer.from(
    await crypto.subtle.exportKey('pkcs8', keys.privateKey),
  ).toString('base64');
  return {
    cert: certificate.toString('pem'),
    key: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----\n`,
  };
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, 'localhost', () =>
      resolve((server.address() as AddressInfo).port),
    );
  });
}

export interface TestRelay {
  /** `wss://localhost:<port>/` */
  url: string;
  /** The certificate authority clients need. */
  ca: string;
  relay: Awaited<ReturnType<typeof startAccessRelay>>['relay'];
  /** Every byte the relay wrote to anyone. */
  written(): Buffer;
  /** Cut every connection without a goodbye, as a network change does. */
  cut(): void;
  /** While false, connections are cut as soon as they arrive. */
  setReachable(reachable: boolean): void;
  close(): Promise<void>;
}

export async function startTestRelay(
  options: Omit<StartAccessRelayOptions, 'url' | 'port' | 'host'>,
): Promise<TestRelay> {
  const identity = await localhostCertificate();
  const chunks: Buffer[] = [];
  const open = new Set<Socket>();
  let target = 0;
  let reachable = true;
  const front = createTlsServer(identity, (client) => {
    if (!reachable) {
      client.destroy();
      return;
    }
    const upstream = connectTcp(target, '127.0.0.1');
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on('error', () => {});
      socket.once('close', () => {
        open.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream);
    upstream.on('data', (chunk) => chunks.push(chunk));
    upstream.pipe(client);
  });
  front.on('tlsClientError', () => {});
  const port = await listen(front);
  const url = `wss://localhost:${port}/`;
  const running = await startAccessRelay({
    ...options,
    url,
    port: 0,
    host: '127.0.0.1',
  });
  target = running.port;
  const cut = () => {
    for (const socket of open) socket.destroy();
  };
  return {
    url,
    ca: identity.cert,
    relay: running.relay,
    written: () => Buffer.concat(chunks),
    cut,
    setReachable: (value) => {
      reachable = value;
    },
    close: async () => {
      const closed = new Promise<void>((resolve) =>
        front.close(() => resolve()),
      );
      await running.close();
      cut();
      await closed;
    },
  };
}

/** Wait until a condition holds; fails with its name. */
export async function until(
  what: string,
  condition: () => boolean,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
