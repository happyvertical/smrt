// @vitest-environment jsdom

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { spanishMessages as contentSpanish } from '../../../content/src/i18n/spanish.js';
import { messageCatalog } from '../i18n/catalog.js';
import { createAppPlaygroundRouteTemplate } from '../templates.js';
import { smrtPlaygroundVitePlugin } from '../vite.js';

const packageRoot = process.cwd();
const hostEntrypoint = join(packageRoot, 'src/svelte/index.ts');
const modeKey = 'content.metadata.playground_label_22';
const literalMode = 'Editorial review {host}';
const literalHeading = 's-m-r-t playground';
const literalSubtitle = 'Package previews and local app overrides';
const literalModule = 'Caller module';
const literalDescription = 'Caller module {description}';
type FixtureWindow = Window & {
  playgroundFixture?: {
    flush: () => void;
    unmount: () => Promise<void>;
    switchLocale: (locale: 'en' | 'es') => void;
  };
};

const browser = window as FixtureWindow;
let compiled: string;

beforeAll(async () => {
  const fixture = mkdtempSync(join(packageRoot, '.generated-route-test-'));
  try {
    writeFileSync(
      join(fixture, '+page.svelte'),
      createAppPlaygroundRouteTemplate(),
    );
    writeFileSync(
      join(fixture, 'catalog-module.ts'),
      `
      export default [{
        packageName: '@happyvertical/smrt-content',
        displayName: ${JSON.stringify(literalModule)},
        description: ${JSON.stringify(literalDescription)},
        moduleMeta: {
          name: 'content',
          displayName: 'Stock module',
          description: 'Stock description',
          displayNameKey: 'fixture.stock.module',
          descriptionKey: 'fixture.stock.description',
        },
        entries: [
          { id: 'governance-manager', title: 'Governance Manager', modes: {
            mock: { label: 'Mock', labelKey: ${JSON.stringify(modeKey)} },
            live: { label: ${JSON.stringify(literalMode)}, labelKey: 'fixture.unknown' },
          } },
          { id: 'stock-modes', title: 'Generic controls', modes: { mock: true, live: true } },
        ],
      }, {
        packageName: '@happyvertical/smrt-zeta-fixture',
        moduleMeta: {
          name: 'zeta',
          displayName: 'Zeta package',
          displayNameKey: 'fixture.zeta.name',
          description: 'Zeta stock description',
          descriptionKey: 'fixture.zeta.description',
        },
        entries: [{ id: 'card', title: 'Base card' }, { id: 'base', title: 'Base preview' }],
      }];
    `,
    );
    writeFileSync(
      join(fixture, 'local-module.ts'),
      `
      export default {
        packageName: '@happyvertical/smrt-zeta-fixture',
        entries: [
          { id: 'card', title: 'Local card override' },
          { id: 'added', title: 'Local preview' },
        ],
      };
      `,
    );
    writeFileSync(
      join(fixture, 'Harness.svelte'),
      `
      <script>
      import {createI18nContext, setI18nContext} from '@happyvertical/smrt-ui/i18n';
      import {PlaygroundHost} from '@happyvertical/smrt-playground/svelte';
      import GeneratedRoute from './+page.svelte';
      let { snapshots } = $props();
      const store = setI18nContext(createI18nContext(snapshots.en));
      export function switchLocale(locale) { store.snapshot = snapshots[locale]; }
      </script>
      <section id="generated"><GeneratedRoute /></section>
      <section id="explicit">
        <PlaygroundHost title={${JSON.stringify(literalHeading)}} subtitle={${JSON.stringify(literalSubtitle)}} />
      </section>
    `,
    );
    const snapshots = Object.fromEntries(
      ['en', 'es'].map((locale) => {
        const messages = Object.fromEntries(
          messageCatalog.messages
            .filter((entry) => entry.locale === locale)
            .map((entry) => [entry.key, entry.template]),
        );
        return [
          locale,
          {
            locale,
            messages: {
              ...messages,
              [modeKey]: locale === 'es' ? contentSpanish[modeKey] : 'Mock',
              'fixture.stock.module':
                locale === 'es' ? 'Módulo de catálogo' : 'Stock module',
              'fixture.stock.description':
                locale === 'es'
                  ? 'Descripción de catálogo'
                  : 'Stock description',
              'fixture.zeta.name':
                locale === 'es' ? 'Paquete Zeta' : 'Zeta package',
              'fixture.zeta.description':
                locale === 'es'
                  ? 'Descripción de Zeta'
                  : 'Zeta stock description',
            },
          },
        ];
      }),
    );
    writeFileSync(
      join(fixture, 'entry.ts'),
      `
      import { flushSync, mount, unmount } from 'svelte';
      import Harness from './Harness.svelte';
      const app = mount(Harness, {
        target: document.body,
        props: { snapshots: ${JSON.stringify(snapshots)} },
      });
      window.playgroundFixture = {
        flush: flushSync,
        unmount: () => unmount(app),
        switchLocale: (locale) => flushSync(() => app.switchLocale(locale)),
      };
      flushSync();
    `,
    );
    const result = await build({
      root: packageRoot,
      configFile: false,
      logLevel: 'error',
      plugins: [
        smrtPlaygroundVitePlugin({
          mode: 'workspace',
          workspaceRoot: fixture,
          packagesPattern: '{catalog-module,local-module}.ts',
        }),
        svelte(),
      ],
      resolve: {
        alias: { '@happyvertical/smrt-playground/svelte': hostEntrypoint },
        dedupe: ['svelte', '@happyvertical/smrt-ui'],
      },
      build: {
        write: false,
        minify: false,
        lib: {
          entry: join(fixture, 'entry.ts'),
          name: 'PlaygroundRouteFixture',
          formats: ['iife'],
        },
      },
    });
    const bundle = Array.isArray(result) ? result[0] : result;
    const entry =
      'output' in bundle && bundle.output.find((item) => item.type === 'chunk');
    if (!entry) throw new Error('Expected compiled generated Playground route');
    compiled = entry.code;
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}, 60_000);

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  browser.eval(compiled);
});

afterEach(async () => {
  await browser.playgroundFixture?.unmount();
  delete browser.playgroundFixture;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function fixture() {
  if (!browser.playgroundFixture) throw new Error('Missing mounted route');
  return browser.playgroundFixture;
}

const text = (selector: string) =>
  document.querySelector(selector)?.textContent?.trim();
const heading = (root: string) => text(`#${root} h1`);
const subtitle = (root: string) =>
  text(`#${root} .smrt-playground-host__brand p`);
const landing = (entry: string) =>
  `#generated [data-playground-landing-entry="@happyvertical/smrt-content:${entry}"]`;
const modes = (entry: string) =>
  text(`${landing(entry)} .smrt-playground-host__index-modes`);
const mode = (value: string) => `#generated [data-playground-mode="${value}"]`;

it('switches the actual newly generated route captions while explicit props stay literal', () => {
  expect(heading('generated')).toBe(literalHeading);
  fixture().switchLocale('es');
  expect(heading('generated')).toBe('Entorno de pruebas s-m-r-t');
  expect(subtitle('generated')).toBe(
    'Vistas previas de paquetes compartidos con ajustes de la aplicación',
  );
  expect(heading('explicit')).toBe(literalHeading);
  expect(subtitle('explicit')).toBe(literalSubtitle);
  fixture().switchLocale('en');
  expect(heading('generated')).toBe(literalHeading);
  expect(subtitle('generated')).toBe(
    'Shared package previews with app-local overrides',
  );
  expect(heading('explicit')).toBe(literalHeading);
  expect(subtitle('explicit')).toBe(literalSubtitle);
});

it('uses resolved mode labels on both native surfaces and preserves selection', () => {
  fixture().switchLocale('es');
  expect(modes('governance-manager')).toBe(`Simulación · ${literalMode}`);
  expect(modes('stock-modes')).toBe('Datos de ejemplo · Datos reales');
  document
    .querySelector<HTMLButtonElement>(landing('governance-manager'))
    ?.click();
  fixture().flush();
  expect(text(mode('mock'))).toBe('Simulación');
  expect(text(mode('live'))).toBe(literalMode);
  document.querySelector<HTMLButtonElement>(mode('live'))?.click();
  fixture().flush();
  expect(
    document.querySelector(mode('live'))?.getAttribute('aria-pressed'),
  ).toBe('true');
  fixture().switchLocale('en');
  expect(text(mode('mock'))).toBe('Mock');
  expect(text(mode('live'))).toBe(literalMode);
  expect(
    document.querySelector(mode('live'))?.getAttribute('aria-pressed'),
  ).toBe('true');
});

it('preserves module display name and description over reusable stock meta keys', () => {
  for (const locale of ['es', 'en'] as const) {
    fixture().switchLocale(locale);
    expect(text('#generated [data-testid="playground-selected-module"]')).toBe(
      literalModule,
    );
    expect(
      text('#generated [data-testid="playground-package-landing"] header span'),
    ).toBe(literalDescription);
  }
});

it('keeps translated package captions when a discovered local module replaces only entries', () => {
  const packageId = '@happyvertical/smrt-zeta-fixture';
  const panel = '#generated [data-testid="playground-package-landing"]';
  const override = document.querySelector(
    `#generated [data-playground-entry="${packageId}:card"]`,
  );
  const summary = override?.closest('details')?.querySelector('summary');
  expect(summary).toBeInstanceOf(HTMLElement);
  summary?.click();
  fixture().flush();

  for (const locale of ['en', 'es', 'en'] as const) {
    fixture().switchLocale(locale);
    const displayName = locale === 'es' ? 'Paquete Zeta' : 'Zeta package';
    expect
      .soft(text('#generated [data-testid="playground-selected-module"]'))
      .toBe(displayName);
    expect.soft(text(`${panel} h2`)).toBe(displayName);
    expect(text(`${panel} header span`)).toBe(
      locale === 'es' ? 'Descripción de Zeta' : 'Zeta stock description',
    );
    expect(text(`${panel} [data-testid="playground-selected-package"]`)).toBe(
      packageId,
    );
    expect(
      Array.from(
        document.querySelectorAll(`${panel} [data-playground-landing-entry]`),
        (entry) => [
          entry.getAttribute('data-playground-landing-entry'),
          entry.querySelector('strong')?.textContent,
        ],
      ),
    ).toEqual([
      [`${packageId}:base`, 'Base preview'],
      [`${packageId}:card`, 'Local card override'],
      [`${packageId}:added`, 'Local preview'],
    ]);
  }
});
