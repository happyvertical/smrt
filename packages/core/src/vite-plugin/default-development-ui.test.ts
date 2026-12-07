import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { createServer } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { smrtPlugin } from './index.js';

const template = fileURLToPath(
  new URL('./templates/default-ui.ts', import.meta.url),
);

async function withDevelopmentUi(
  mode: 'inherited' | 'fallback' | 'authored',
  check: (origin: string) => Promise<void>,
  hostPlugins: { name: string }[] = [],
) {
  const root = fs.mkdtempSync(join(tmpdir(), 'smrt-vite-development-ui-'));
  const nativeRead = fs.readFileSync;
  try {
    fs.mkdirSync(join(root, 'src'));
    fs.writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: '@fixture/stock-development-ui', type: 'module' }),
    );
    fs.writeFileSync(
      join(root, 'src', 'objects.ts'),
      "import { SmrtObject } from '@happyvertical/smrt-core';\n@smrt() export class Widget extends SmrtObject { name = ''; }",
    );
    if (mode === 'authored') {
      fs.writeFileSync(
        join(root, 'index.html'),
        '<!doctype html><html lang="es"><head><meta charset="UTF-8"><title>Página del proyecto</title></head><body><h1>Interfaz del proyecto</h1></body></html>',
      );
    }
    if (mode === 'fallback') {
      fs.readFileSync = new Proxy(nativeRead, {
        apply(target, receiver, args) {
          const [input] = args;
          const filename = input instanceof URL ? fileURLToPath(input) : input;
          if (filename === template) {
            throw Object.assign(
              new Error('Test fixture: dashboard template absent'),
              { code: 'ENOENT' },
            );
          }
          return Reflect.apply(target, receiver, args);
        },
      });
      syncBuiltinESMExports();
    }
    const server = await createServer({
      root,
      configFile: false,
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [
        ...hostPlugins,
        smrtPlugin({ generateTypes: false, watch: false, hmr: false }),
      ],
      server: { host: '127.0.0.1', watch: null, hmr: false },
    });
    try {
      await server.listen();
      const address = server.httpServer?.address();
      if (!address || typeof address !== 'object') {
        throw new Error('Vite dev server did not expose a TCP address.');
      }
      await check(`http://127.0.0.1:${address.port}`);
    } finally {
      await server.close();
    }
  } finally {
    fs.readFileSync = nativeRead;
    syncBuiltinESMExports();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function documentAt(
  origin: string,
  route: string,
  acceptLanguage?: string,
) {
  const response = await fetch(
    origin + route,
    acceptLanguage ? { headers: { 'accept-language': acceptLanguage } } : {},
  );
  expect(response.status).toBe(200);
  return { html: await response.text(), vary: response.headers.get('vary') };
}

async function browserModule(origin: string, html: string) {
  const proxy = /src="([^"]+html-proxy[^"]+)"/.exec(html)?.[1];
  if (!proxy) throw new Error('Vite did not emit its stock browser module.');
  const response = await fetch(origin + proxy);
  expect(response.status).toBe(200);
  return response.text();
}

describe('default Vite development UI', () => {
  it('negotiates only the framework-owned initial document on every request', async () => {
    await withDevelopmentUi('inherited', async (origin) => {
      const cases = [
        ['/', 'en-US;q=0.2, es-MX;q=0.8', 'es'],
        ['/index.html', 'es;q=0, en;q=0.3', 'en'],
        ['/', 'fr, ES-419;q=0.7, en;q=0.7', 'es'],
        ['/', 'es;q=bogus, en;q=0.4', 'en'],
        ['/', 'xx, *;q=0.9', 'en'],
        ['/', undefined, 'en'],
      ] as const;
      for (const [route, header, locale] of cases) {
        const { html, vary } = await documentAt(origin, route, header);
        expect(
          vary?.split(',').map((name) => name.trim().toLowerCase()),
        ).toContain('accept-language');
        expect(html).toContain(`<html lang="${locale}">`);
        expect(html).not.toContain('smrt:negotiated-development-ui');
        const title =
          locale === 'es'
            ? 'Interfaz de desarrollo de SMRT'
            : 'SMRT Development UI';
        const loading =
          locale === 'es'
            ? 'Cargando la interfaz de SMRT...'
            : 'Loading SMRT UI...';
        expect(html).toContain(`<title>${title}</title>`);
        expect(html).toContain(`<div class="loading">${loading}</div>`);
      }
      const es = await documentAt(origin, '/', 'es-ES');
      const esModule = await browserModule(origin, es.html);
      const en = await documentAt(origin, '/', 'en');
      expect(await browserModule(origin, en.html)).toBe(esModule);
      expect(esModule).toContain('function renderDashboard');
    });
  });

  it('renders zero, one, and two record counts in both document languages', async () => {
    await withDevelopmentUi('inherited', async (origin) => {
      const cases = [
        ['en', ['0 items', '1 item', '2 items']],
        ['es', ['0 elementos', '1 elemento', '2 elementos']],
      ] as const;
      const collections = ['empty', 'single', 'multiple'];
      const objects = Object.fromEntries(
        collections.map((collection) => [collection, { collection }]),
      );
      const client = Object.fromEntries(
        collections.map((collection, count) => [
          collection,
          { list: async () => Array.from({ length: count }, () => ({})) },
        ]),
      );
      for (const [lang, expected] of cases) {
        const { html } = await documentAt(origin, '/', lang);
        expect(html).toContain(`<html lang="${lang}">`);
        const emittedModule = await browserModule(origin, html);
        const captions = new Map<string, { textContent: string }>(
          collections.map((collection) => [
            `[data-count="${collection}"]`,
            { textContent: '' },
          ]),
        );
        // Exercise the emitted count handler without loading unrelated dashboard
        // API modules into the Node test. Vite's empty export has no effect here.
        const executable = emittedModule.replace(/^export\s*\{\};?$/m, '');
        runInNewContext(
          `${executable}\nattachEventListeners({ objects }, client);`,
          {
            document: {
              documentElement: { lang },
              getElementById: () => null,
              querySelector: (selector: string) => captions.get(selector),
              addEventListener: () => {},
            },
            navigator: { language: 'fr' },
            objects,
            client,
          },
        );
        await vi.waitFor(() => {
          expect(
            [...captions.values()].map((caption) => caption.textContent),
          ).toEqual(expected);
        });
      }
    });
  });

  it('serves the distinct fallback module when the copied template cannot be read', async () => {
    await withDevelopmentUi('fallback', async (origin) => {
      const { html } = await documentAt(origin, '/', 'es-ES');
      expect(html).toContain('<html lang="es">');
      const module = await browserModule(origin, html);
      expect(module).toMatch(
        /smrtDevelopmentUiHtml\(['"]template_failure['"]\)/,
      );
      expect(module).not.toContain('function renderDashboard');
    });
  });

  it('delegates an authored UTF-8 index to ordinary Vite', async () => {
    await withDevelopmentUi('authored', async (origin) => {
      for (const route of ['/', '/index.html']) {
        const { html, vary } = await documentAt(origin, route, 'en-US');
        expect(html).toContain('<html lang="es">');
        expect(html).toContain('<title>Página del proyecto</title>');
        expect(html).toContain('<h1>Interfaz del proyecto</h1>');
        expect(html).not.toContain('smrt:negotiated-development-ui');
        expect(html).not.toContain('SMRT Development UI');
        expect(vary?.toLowerCase() ?? '').not.toContain('accept-language');
      }
    });
  });

  it('serves no development document ahead of a SvelteKit app', async () => {
    await withDevelopmentUi(
      'inherited',
      async (origin) => {
        for (const route of ['/', '/index.html']) {
          const response = await fetch(origin + route);
          expect(await response.text()).not.toContain('SMRT Development UI');
        }
      },
      // SvelteKit's own plugin names; route generation stays off.
      [{ name: 'vite-plugin-sveltekit-setup' }],
    );
  });
});
