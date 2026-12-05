import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [svelte(), {
  name: 'localization-ssr-fixture',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url?.startsWith('/e2e/localization-ssr')) return next();
      try {
        const { renderLocalization } = await server.ssrLoadModule('/e2e/localization-server.ts');
        const { body, head } = renderLocalization();
        const html = await server.transformIndexHtml(req.url, `<!doctype html><html lang="es"><head><link rel="icon" href="data:,"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head}</head><body><div id="app" data-ssr="true">${body}</div><script type="module" src="/e2e/localization.ts"></script></body></html>`);
        res.setHeader('Content-Type', 'text/html');
        res.end(html);
      } catch (error) { next(error as Error); }
    });
  },
}] });
