import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';
import { createService } from '../../src/web/__tests__/application-data/service.js';
import type { renderPage } from './render.js';

export async function compile() {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const dist = join(root, '../dist');
  await mkdir(dist, { recursive: true });
  const outDir = await mkdtemp(join(dist, 'application-data-'));
  const close = () => rm(outDir, { recursive: true, force: true });
  try {
    for (const entry of ['render', 'client']) {
      await build({
        root,
        configFile: false,
        plugins: [svelte()],
        logLevel: 'error',
        ssr: {
          noExternal: ['@happyvertical/smrt-svelte', '@happyvertical/smrt-ui'],
        },
        build: {
          outDir,
          emptyOutDir: false,
          ssr: entry === 'render',
          cssCodeSplit: false,
          rolldownOptions: {
            input: join(root, `${entry}.ts`),
            output: { entryFileNames: '[name].js' },
          },
        },
      });
    }
    const server: { renderPage: typeof renderPage } = await import(
      pathToFileURL(join(outDir, 'render.js')).href
    );
    const client = await readFile(join(outDir, 'client.js'));
    return { renderPage: server.renderPage, client, close };
  } catch (error) {
    await close();
    throw error;
  }
}

type Session = {
  folder: string;
  client: ReturnType<ReturnType<typeof createService>['connect']>;
};

export async function serve(bundle: Awaited<ReturnType<typeof compile>>) {
  const service = createService();
  const sessions = new Map<string, Session>();
  const streams = new Set<ServerResponse>();
  const reads: { path: string; conditional: boolean; kind: string }[] = [];
  const gates = new Map<string, () => Promise<void> | undefined>();
  const pending = new Set<() => void>();
  let connections = 0;
  let sequence = 0;

  function session(id = 'one', folder = 'home') {
    const token = randomBytes(32).toString('hex');
    sessions.set(token, { folder, client: service.connect(id, folder) });
    return {
      name: 'session',
      value: token,
      httpOnly: true,
      sameSite: 'Strict' as const,
      url,
    };
  }

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'private, no-store');
    const target = new URL(request.url ?? '/', url);
    const path = target.pathname;
    if (path === '/client.js') {
      response.setHeader('Content-Type', 'text/javascript');
      return response.end(bundle.client);
    }
    const current = sessions.get(
      request.headers.cookie?.slice('session='.length) ?? '',
    );
    if (!current || request.method !== 'GET')
      return response.writeHead(403).end();
    const { client, folder } = current;
    const revision = request.headers['if-none-match']?.replaceAll('"', '');
    const summary = client.read(
      target.searchParams.get('folder') ?? folder,
      revision,
    );
    if (summary.kind === 'denied') {
      if (path === '/summary' || path === '/notes')
        reads.push({ path, conditional: !!revision, kind: 'denied' });
      return response.writeHead(403).end();
    }
    if (path === '/events') {
      connections++;
      await gates.get(path)?.();
      if (response.destroyed) return;
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      streams.add(response);
      response.on('close', () => streams.delete(response));
      response.flushHeaders();
      return response.write('retry: 100\n: connected\n\n');
    }
    response.setHeader('Content-Type', 'application/json');
    if (path === '/changes')
      return response.end(JSON.stringify({ cursor: sequence, changes: [] }));
    if (path === '/summary') {
      reads.push({ path, conditional: !!revision, kind: summary.kind });
      await gates.get(path)?.();
      return response.end(JSON.stringify(summary));
    }
    if (path !== '/' && path !== '/notes' && path !== '/api/v1/notes')
      return response.writeHead(404).end();
    const result = await client.fetchFn('/api/v1/notes');
    if (!result.ok) return response.writeHead(403).end();
    const rows = await result.json();
    if (path === '/api/v1/notes') {
      reads.push({ path, conditional: false, kind: 'data' });
      return response.end(JSON.stringify(rows));
    }
    const currentRevision = createHash('sha256')
      .update(JSON.stringify(rows))
      .digest('hex');
    if (path === '/notes') {
      const body =
        currentRevision === revision
          ? { kind: 'unchanged', revision: currentRevision }
          : { kind: 'data', value: rows };
      reads.push({ path, conditional: !!revision, kind: body.kind });
      await gates.get(path)?.();
      return response.end(JSON.stringify(body));
    }
    if (summary.kind !== 'data') return response.writeHead(400).end();
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(
      await bundle.renderPage(
        client.scope,
        folder,
        summary,
        rows,
        currentRevision,
        target.searchParams.has('preload'),
      ),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing fixture address');
  const url = `http://127.0.0.1:${address.port}`;
  return {
    url,
    reads,
    session,
    service,
    hold(path: string, skip = 0) {
      const gate = Promise.withResolvers<void>();
      pending.add(gate.resolve);
      gates.set(path, () => {
        if (skip-- > 0) return;
        gates.delete(path);
        return gate.promise;
      });
      return () => {
        pending.delete(gate.resolve);
        gate.resolve();
      };
    },
    get connections() {
      return connections;
    },
    get streams() {
      return streams.size;
    },
    async write(title: string, notify = true) {
      const result = await service.connect().fetchFn('/api/v1/notes', {
        method: 'POST',
        body: JSON.stringify({ title }),
      });
      if (!result.ok) throw new Error('Fixture write failed');
      sequence++;
      if (notify) {
        for (const stream of streams) {
          stream.write(
            `id: ${sequence}\nevent: change\ndata: {"table":"notes","operation":"insert"}\n\n`,
          );
        }
      }
    },
    disconnect() {
      for (const stream of streams) stream.end();
    },
    async close() {
      for (const release of pending) release();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      service.close();
    },
  };
}
