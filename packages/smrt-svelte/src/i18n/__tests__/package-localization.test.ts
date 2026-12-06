import { resolve } from 'node:path';
import { type I18nSnapshot, I18nStore } from '@happyvertical/smrt-ui/i18n';
import {
  assembleApplicationCatalog,
  getMessagePlaceholders,
  pluralMessageKey,
  selectMessageKey,
} from '@happyvertical/smrt-ui/i18n/catalog';
import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { hydrate, mount, tick, unmount } from 'svelte';
import { createServer } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import sourcePaths from '../../../../../tsconfig.workspace-source-paths.json';
import playground, { getLocalizedPlayground } from '../../svelte/playground.js';
import { messageCatalog } from '../catalog.js';
import NestedHarness from './nested-localization-harness.svelte';
import Harness from './package-localization-harness.svelte';

const renderTemplate = (
  template: string,
  vars: Record<string, string | number>,
) =>
  new I18nStore({ locale: 'en', messages: { 'test.message': template } }).t(
    'test.message',
    vars,
  );

const snapshot = (locale: string): I18nSnapshot => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [message.key, message.template]),
  ),
});
describe('complete smrt-svelte localization', () => {
  it('keeps unknown keys visible when no translated or registered template exists', () => {
    expect(new I18nStore().t('app.unknown.message')).toBe(
      'app.unknown.message',
    );
  });
  it('ships exact English and real Spanish inventories with matching placeholders, including lazy surfaces', () => {
    const en = snapshot('en').messages;
    const es = snapshot('es').messages;
    expect(Object.keys(en).length).toBeGreaterThan(850);
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const [key, template] of Object.entries(en))
      expect(getMessagePlaceholders(es[key]), key).toEqual(
        getMessagePlaceholders(template),
      );
    expect(es['ui.localized.model_status_control.load_model']).toBe(
      'Cargar modelo',
    );
    expect(es['ui.localized.date_range_input.start']).toBe('Inicio');
    expect(es['ui.overview.label']).toBeDefined();
    expect(() => assembleApplicationCatalog([messageCatalog])).not.toThrow();
  });
  it('localizes lazy playground metadata while preserving IDs, loaders and missing-key fallbacks', () => {
    const es = snapshot('es').messages;
    const result = getLocalizedPlayground((key) => es[key] ?? key);
    expect(result.displayName).toBe('Integración de Svelte');
    expect(result.entries[0].title).toBe('Interfaz sin estilos');
    expect(result.entries[0].modes.mock.label).toBe('Interactivo');
    expect(result.entries[0].loadComponent).toBe(
      playground.entries[0].loadComponent,
    );
    expect(result.entries[0].id).toBe(playground.entries[0].id);
    expect(getLocalizedPlayground((key) => key)).toEqual(playground);
  });
  it('selects complete singular/other messages for zero, one and many, with safe unknown selection', () => {
    for (const locale of ['en', 'es']) {
      const messages = snapshot(locale).messages;
      for (const count of [0, 1, 5]) {
        const key = pluralMessageKey('ui.board.column', count, locale);
        expect(messages[key]).toBeDefined();
        expect(
          renderTemplate(messages[key], { label: 'User column', count }),
        ).toContain('User column');
      }
    }
    const es = snapshot('es').messages;
    expect(
      renderTemplate(es[pluralMessageKey('ui.board.column', 1, 'es')], {
        label: 'Ventas',
        count: 1,
      }),
    ).toBe('Ventas, 1 tarjeta');
    expect(
      renderTemplate(
        es[pluralMessageKey('ui.file_upload.rejected_type', 5, 'es')],
        { count: 5 },
      ),
    ).toBe('Se rechazaron 5 archivos: tipo no permitido');
    expect(selectMessageKey('ui.status', 'unknown', ['ready', 'loading'])).toBe(
      'ui.status_other',
    );
  });
  it('updates explicit widget option and choice labels without changing selected wire values', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const es = snapshot('es');
    Object.assign(es.messages, {
      'app.option.style': 'Estilo',
      'app.option.help': 'Elige un estilo de gráfico',
      'app.option.bar': 'Barras',
    });
    const app = mount(Harness, {
      target: host,
      props: { snapshot: es, showOptions: true },
    });
    await tick();
    expect(host.querySelector('select')?.value).toBe('bar');
    expect(host.textContent).toContain('Estilo');
    expect(host.textContent).toContain('Elige un estilo de gráfico');
    expect(host.textContent).toContain('Barras');
    app.changeSnapshot(snapshot('en'));
    await tick();
    expect(host.textContent).toContain('Style');
    expect(host.textContent).toContain('Choose a chart style');
    expect(host.querySelector('select')?.value).toBe('bar');
    await unmount(app);
    host.remove();
  });
  it('inherits host snapshots through nested shells/providers, isolates explicit overrides and restores inheritance', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    const host = document.createElement('div');
    document.body.append(host);
    const app = mount(NestedHarness, {
      target: host,
      props: { snapshot: snapshot('es') },
    });
    const other = document.createElement('div');
    document.body.append(other);
    const otherApp = mount(NestedHarness, {
      target: other,
      props: { snapshot: snapshot('en') },
    });
    await tick();
    expect(other.textContent).toContain('Load model');
    expect(host.textContent).toContain('Cargar modelo');
    expect(host.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Navegación de la aplicación',
    );
    app.overrideSnapshot(snapshot('en'));
    await tick();
    expect(host.textContent).toContain('Load model');
    expect(host.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Navegación de la aplicación',
    );
    app.overrideSnapshot(undefined);
    await tick();
    expect(host.textContent).toContain('Cargar modelo');
    app.changeSnapshot(snapshot('en'));
    await tick();
    expect(host.textContent).toContain('Load model');
    expect(host.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Application navigation',
    );
    otherApp.overrideSnapshot(snapshot('es'));
    await tick();
    expect(other.textContent).toContain('Cargar modelo');
    expect(host.textContent).toContain('Load model');
    expect(other.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Application navigation',
    );
    await unmount(otherApp);
    other.remove();
    await unmount(app);
    host.remove();
    vi.unstubAllGlobals();
  });
  it('updates default labels and accessible action names after mounting, escapes text and preserves host labels', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const app = mount(Harness, {
      target: host,
      props: { snapshot: snapshot('en') },
    });
    await tick();
    expect(host.querySelector('button')?.textContent).toContain('Load model');
    app.changeSnapshot(snapshot('es'));
    await tick();
    expect(host.textContent).toContain('Modelo local');
    expect(host.querySelector('button')?.textContent).toContain(
      'Cargar modelo',
    );
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'Sin cargar',
    );
    await expectNoA11yViolations(host);
    app.changeSnapshot({
      locale: 'ar',
      messages: {
        ...snapshot('es').messages,
        'ui.localized.model_status_control.load_model':
          '<img src=x> Cargar un modelo con una etiqueta mucho más larga',
      },
    });
    await tick();
    expect(host.querySelector('section')?.dir).toBe('rtl');
    expect(host.querySelector('button')?.textContent).toContain('<img src=x>');
    expect(host.querySelector('img')).toBeNull();
    app.changeSnapshot({ locale: 'zz', messages: {} });
    await tick();
    expect(host.querySelector('button')?.textContent).toContain('Load model');
    await unmount(app);
    host.remove();
    const custom = document.createElement('div');
    const caller = mount(Harness, {
      target: custom,
      props: { snapshot: snapshot('es'), label: 'User model 42' },
    });
    await tick();
    expect(custom.textContent).toContain('User model 42');
    await unmount(caller);
  });
  it('renders Spanish on the server, hydrates it, and isolates request dictionaries', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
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
        '/src/i18n/__tests__/package-localization-harness.svelte',
      );
      const { render } = await vite.ssrLoadModule('svelte/server');
      const { default: ServerNested } = await vite.ssrLoadModule(
        '/src/i18n/__tests__/nested-localization-harness.svelte',
      );
      const [nestedEs, nestedEn, nestedOverride] = await Promise.all([
        Promise.resolve().then(() =>
          render(ServerNested, { props: { snapshot: snapshot('es') } }),
        ),
        Promise.resolve().then(() =>
          render(ServerNested, { props: { snapshot: snapshot('en') } }),
        ),
        Promise.resolve().then(() =>
          render(ServerNested, {
            props: { snapshot: snapshot('es'), override: snapshot('en') },
          }),
        ),
      ]);
      expect(nestedEs.body).toContain('Cargar modelo');
      expect(nestedEs.body).toContain('Navegación de la aplicación');
      expect(nestedEn.body).not.toContain('Cargar modelo');
      expect(nestedOverride.body).toContain('Load model');
      expect(nestedOverride.body).toContain('Navegación de la aplicación');
      const nestedHost = document.createElement('div');
      nestedHost.innerHTML = nestedEs.body;
      document.body.append(nestedHost);
      const nestedApp = hydrate(NestedHarness, {
        target: nestedHost,
        props: { snapshot: snapshot('es') },
      });
      await tick();
      expect(nestedHost.textContent).toContain('Cargar modelo');
      expect(nestedHost.querySelector('nav')?.getAttribute('aria-label')).toBe(
        'Navegación de la aplicación',
      );
      await unmount(nestedApp);
      nestedHost.remove();

      const { default: CookbookHarness } = await vite.ssrLoadModule(
        '/src/i18n/__tests__/cookbook-localization-harness.svelte',
      );
      const cookbookEs = render(CookbookHarness, {
        props: {
          snapshot: {
            locale: 'es',
            messages: {
              'app.recipe.menu': 'Menú',
              'app.recipe.notes': 'Notas',
              'app.recipe.description': 'Notas guardadas',
            },
          },
        },
      });
      expect(cookbookEs.body).toContain('Menú');
      expect(cookbookEs.body).toContain('Notas');

      const es = render(ServerHarness, { props: { snapshot: snapshot('es') } });
      const en = render(ServerHarness, { props: { snapshot: snapshot('en') } });
      expect(es.body).toContain('Cargar modelo');
      expect(es.body).toContain('Sin cargar');
      expect(en.body).not.toContain('Cargar modelo');
      const host = document.createElement('div');
      host.innerHTML = es.body;
      document.body.append(host);
      const app = hydrate(Harness, {
        target: host,
        props: { snapshot: snapshot('es') },
      });
      await tick();
      expect(host.querySelector('button')?.textContent).toContain(
        'Cargar modelo',
      );
      await unmount(app);
      host.remove();
    } finally {
      await vite.close();
      vi.unstubAllGlobals();
    }
  });
});
