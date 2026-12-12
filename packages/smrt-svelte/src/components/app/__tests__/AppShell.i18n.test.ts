import { resolve } from 'node:path';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { hydrate, mount, tick, unmount } from 'svelte';
import { createServer } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import sourcePaths from '../../../../../../tsconfig.workspace-source-paths.json';
import Harness from './app-shell-i18n-harness.svelte';

const spanish: I18nSnapshot = {
  locale: 'es',
  messages: {
    'app.nav.settings': 'Configuración',
    'app.home.empty': 'Todavía no hay nada aquí',
    'app.search.label': 'Buscar registros',
    'ui.app_shell.navigation': 'Navegación de la aplicación',
  },
};
const english: I18nSnapshot = {
  locale: 'en',
  messages: {
    'app.nav.settings': 'Settings',
    'app.home.empty': 'Nothing here yet',
    'app.search.label': 'Search records',
    'ui.app_shell.navigation': 'Application navigation',
  },
};
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function browser() {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
}
describe('request-scoped AppShell translations', () => {
  it('sets the document language to the one it was given', async () => {
    browser();
    document.documentElement.setAttribute('lang', 'en');
    const target = document.createElement('div');
    document.body.append(target);
    const app = mount(Harness, { target, props: { snapshot: spanish } });
    await tick();
    expect(document.documentElement.getAttribute('lang')).toBe('es');
    await unmount(app);
    expect(document.documentElement.getAttribute('lang')).toBe('en');
  });

  it('isolates simultaneous roots and forwards accessible stock labels', async () => {
    browser();
    const es = document.createElement('div');
    const en = document.createElement('div');
    document.body.append(es, en);
    const esApp = mount(Harness, { target: es, props: { snapshot: spanish } });
    const enApp = mount(Harness, { target: en, props: { snapshot: english } });
    await tick();
    expect(es.textContent).toContain('Configuración');
    expect(es.textContent).toContain('Todavía no hay nada aquí');
    expect(es.querySelector('input')?.getAttribute('aria-label')).toBe(
      'Buscar registros',
    );
    expect(es.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Navegación de la aplicación',
    );
    expect(en.querySelector('input')?.getAttribute('aria-label')).toBe(
      'Search records',
    );
    await unmount(esApp);
    await unmount(enApp);
  });

  it('renders Spanish in the first SSR HTML and hydrates without changing it', async () => {
    browser();
    const vite = await createServer({
      appType: 'custom',
      configFile: false,
      root: process.cwd(),
      plugins: [svelte({ hot: false })],
      resolve: {
        alias: Object.entries(sourcePaths.compilerOptions.paths).map(
          ([find, paths]) => ({
            find: new RegExp(
              '^' + find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$',
            ),
            replacement: resolve(process.cwd(), '../..', paths[0]),
          }),
        ),
      },
      server: { middlewareMode: true },
    });
    try {
      const { default: ServerHarness } = await vite.ssrLoadModule(
        '/src/components/app/__tests__/app-shell-i18n-harness.svelte',
      );
      const { render } = await vite.ssrLoadModule('svelte/server');
      const [es, en] = await Promise.all([
        Promise.resolve().then(() =>
          render(ServerHarness, { props: { snapshot: spanish } }),
        ),
        Promise.resolve().then(() =>
          render(ServerHarness, { props: { snapshot: english } }),
        ),
      ]);
      expect(es.body).toContain('Configuración');
      expect(es.body).toContain('Todavía no hay nada aquí');
      expect(es.body).toContain('aria-label="Buscar registros"');
      expect(es.body).toContain('aria-label="Navegación de la aplicación"');
      expect(en.body).not.toContain('Buscar registros');
      const host = document.createElement('div');
      host.innerHTML = es.body;
      document.body.append(host);
      const app = hydrate(Harness, {
        target: host,
        props: { snapshot: spanish },
      });
      await tick();
      expect(host.querySelector('input')?.getAttribute('aria-label')).toBe(
        'Buscar registros',
      );
      expect(host.textContent).toContain('Configuración');
      app.changeSnapshot(english);
      await tick();
      expect(host.textContent).toContain('Settings');
      expect(host.textContent).not.toContain('Todavía no hay nada aquí');
      expect(host.querySelector('input')?.getAttribute('aria-label')).toBe(
        'Search records',
      );
      await unmount(app);
    } finally {
      await vite.close();
    }
  });
});
