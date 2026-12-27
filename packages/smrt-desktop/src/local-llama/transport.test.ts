import { generateKeyPairSync } from 'node:crypto';
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createTcpServer, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { certificatePin } from '@happyvertical/smrt-connection-ticket/node';
import { afterEach, expect, it, vi } from 'vitest';
import { createLanCertificate } from '../lan/certificate.js';
import { chat, type LlamaEndpoint, proveReadiness } from './transport.js';

const input = {
  system: 'Use Help.',
  prompt: 'My private question',
  maxOutputTokens: 8,
};
const model = 'selected-model';
const key = 'private-run-api-key';
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function fixture() {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const certificate = createLanCertificate(privateKey);
  const seen: { headers: unknown; body: unknown }[] = [];
  const sockets = new Set<Duplex>();
  const server = createHttpsServer(
    {
      key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      cert: certificate,
    },
    async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length
        ? JSON.parse(Buffer.concat(chunks).toString())
        : undefined;
      seen.push({ headers: req.headers, body });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/health') res.end(JSON.stringify({ status: 'ok' }));
      else if (req.url === '/props')
        res.end(
          JSON.stringify({
            model_alias: model,
            model_path: '/model.gguf',
            is_sleeping: false,
            total_slots: 1,
            default_generation_settings: { n_ctx: 4096 },
            modalities: { vision: false, video: false, audio: false },
          }),
        );
      else
        res.end(
          JSON.stringify({
            model,
            choices: [
              {
                finish_reason: 'stop',
                message: { role: 'assistant', content: 'Open Help.' },
              },
            ],
          }),
        );
    },
  );
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing fixture port.');
  const endpoint: LlamaEndpoint = {
    model,
    apiKey: key,
    tls: { port: address.port, pin: await certificatePin(certificate) },
  };
  return { endpoint, seen, sockets };
}

it('authenticates the loopback TLS peer before readiness and completion and closes each connection', async () => {
  const { endpoint, seen, sockets } = await fixture();
  const signal = AbortSignal.timeout(10_000);
  await proveReadiness(endpoint, '/model.gguf', 4096, signal);
  await expect(chat(endpoint, input, signal)).resolves.toEqual({
    text: 'Open Help.',
  });
  expect(seen).toHaveLength(4);
  expect(seen[3]).toMatchObject({
    headers: { authorization: `Bearer ${key}` },
    body: {
      model,
      messages: [
        { role: 'system', content: input.system },
        { role: 'user', content: input.prompt },
      ],
    },
  });
  await vi.waitFor(() => expect(sockets.size).toBe(0));
});

it('does not send a bearer key or prompt to an endpoint with another TLS identity or fall back to a socket', async () => {
  const first = await fixture();
  const spoof = await fixture();
  if (!first.endpoint.tls || !spoof.endpoint.tls)
    throw new Error('Missing fixture TLS proof.');
  const endpoint = {
    ...first.endpoint,
    tls: { port: spoof.endpoint.tls.port, pin: first.endpoint.tls.pin },
  };
  await expect(
    chat(endpoint, input, AbortSignal.timeout(10_000)),
  ).rejects.toMatchObject({ code: 'pin_mismatch' });
  expect(first.seen).toEqual([]);
  expect(spoof.seen).toEqual([]);
  await vi.waitFor(() => expect(spoof.sockets.size).toBe(0));
});

it('rejects missing, malformed, mixed or non-loopback endpoint proof before connecting', async () => {
  const { endpoint, seen } = await fixture();
  if (!endpoint.tls) throw new Error('Missing fixture TLS proof.');
  for (const invalid of [
    { ...endpoint, tls: undefined },
    { ...endpoint, tls: { ...endpoint.tls, pin: '' } },
    { ...endpoint, tls: { ...endpoint.tls, port: 0 } },
    { ...endpoint, tls: { ...endpoint.tls, port: 65536 } },
    { ...endpoint, tls: { ...endpoint.tls, port: 1.5 } },
    { ...endpoint, tls: { ...endpoint.tls, host: 'example.invalid' } },
    { ...endpoint, socketPath: '/other.sock' },
  ]) {
    await expect(
      chat(invalid as LlamaEndpoint, input, AbortSignal.timeout(1000)),
    ).rejects.toThrow('Invalid local inference TLS proof.');
  }
  expect(seen).toEqual([]);
});

it('cancels an in-progress handshake without sending HTTP data and reaps the pending connection by its bound', async () => {
  const { endpoint } = await fixture();
  if (!endpoint.tls) throw new Error('Missing fixture TLS proof.');
  const server = createTcpServer();
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  const connected = new Promise<Socket>((resolve) =>
    server.once('connection', resolve),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing fixture port.');
  const abort = new AbortController();
  const pending = chat(
    { ...endpoint, tls: { ...endpoint.tls, port: address.port } },
    input,
    abort.signal,
  );
  void pending.catch(() => {});
  const socket = await connected;
  const bytes: Buffer[] = [];
  socket.on('data', (chunk) => bytes.push(chunk));
  const closed = new Promise<void>((resolve) =>
    socket.once('close', () => resolve()),
  );
  abort.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await closed;
  const received = Buffer.concat(bytes);
  expect(received.includes(Buffer.from(key))).toBe(false);
  expect(received.includes(Buffer.from(input.prompt))).toBe(false);
}, 10_000);
