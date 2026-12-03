import { createI18nContext, type I18nStore } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import rawCatalog from '../src/lib/catalog/catalog.json' with { type: 'json' };
import { catalog } from '../src/lib/catalog/index.ts';
import type { Catalog } from '../src/lib/catalog/types.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { selection } from '../src/lib/planner/selection.svelte.ts';
import Fixture from './localization-package-selection.fixture.svelte';

vi.mock('../src/lib/catalog/index.ts', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/lib/catalog/index.ts')>();
  const prototype = actual.catalog.packages.find(
    (pkg) => pkg.id === 'analytics',
  );
  if (!prototype) throw new Error('Actual stock package fixture missing');
  const custom = [
    { id: 'Events', packageName: '@host/events', dependencies: ['tags'] },
    {
      id: 'host_console',
      packageName: '@host/console',
      dependencies: ['Events'],
    },
  ].map((pkg) => ({
    ...prototype,
    ...pkg,
    labelKey: undefined,
    descriptionKey: undefined,
    description: 'Host-owned {name}',
  }));
  return {
    ...actual,
    catalog: {
      ...actual.catalog,
      packages: [...actual.catalog.packages, ...custom],
    },
  };
});

const sourcePackages = new Map(
  (rawCatalog as unknown as Catalog).packages.map((pkg) => [pkg.id, pkg]),
);
const stockBefore = JSON.stringify(rawCatalog);
const fixturesBefore = JSON.stringify(catalog);
const inputSnapshots = new WeakMap<
  I18nStore,
  ReturnType<typeof resolvePlannerSnapshot>
>();
let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement | undefined;
const clean = (text: string | null | undefined) =>
  (text ?? '').replace(/\s+/g, ' ').trim();
async function settle() {
  for (let i = 0; i < 4; i++) {
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
function label(id: string, store: I18nStore) {
  const key = sourcePackages.get(id)?.labelKey;
  if (key) {
    const value = inputSnapshots.get(store)?.messages?.[key];
    if (typeof value !== 'string')
      throw new Error(`Public stock caption missing: ${key}`);
    return value;
  }
  if (id === 'Events') return 'Events';
  if (id === 'host_console') return 'Host console';
  throw new Error(`Unknown expected fixture ${id}`);
}
function card(id: string) {
  const row = target
    ?.querySelector(`.smrt-packages-page__cards a[href^="/packages/${id}/"]`)
    ?.closest('li');
  if (!row) throw new Error(`Package card missing: ${id}`);
  return row;
}
function control(id: string) {
  const input = card(id).querySelector<HTMLInputElement>(
    'input[role="switch"]',
  );
  if (!input) throw new Error(`Package switch missing: ${id}`);
  return input;
}
function notice() {
  return clean(target?.querySelector('[role="status"]')?.textContent);
}
async function start(
  initial: string[] = [],
  overrides: Record<string, string> = {},
) {
  selection.clear();
  selection.add(...initial);
  const snapshot = resolvePlannerSnapshot('en', overrides);
  const store = createI18nContext(snapshot);
  inputSnapshots.set(store, snapshot);
  target = document.createElement('div');
  document.body.append(target);
  app = mount(Fixture, { target, props: { store } });
  await settle();
  return store;
}
async function language(
  store: I18nStore,
  locale: string,
  overrides: Record<string, string> = {},
) {
  const snapshot = resolvePlannerSnapshot(locale, overrides);
  inputSnapshots.set(store, snapshot);
  store.snapshot = snapshot;
  await settle();
}
afterEach(async () => {
  if (app) await unmount(app);
  target?.remove();
  app = undefined;
  target = undefined;
  selection.clear();
  expect(JSON.stringify(rawCatalog)).toBe(stockBefore);
  expect(JSON.stringify(catalog)).toBe(fixturesBefore);
});

it.each([
  { id: 'tags', initial: [], pulled: [] },
  { id: 'events', initial: ['assets'], pulled: ['places'] },
  {
    id: 'events',
    initial: [],
    pulled: ['assets', 'places', 'profiles', 'tags'],
  },
])('keeps added status reactive with $pulled.length pulled package IDs', async ({
  id,
  initial,
  pulled,
}) => {
  const store = await start(initial);
  const before = new Set(selection.ids);
  control(id).click();
  await settle();
  expect(selection.ids.filter((key) => !before.has(key) && key !== id)).toEqual(
    pulled,
  );
  const ids = JSON.stringify(selection.ids);
  for (const locale of ['en', 'es', 'en']) {
    await language(store, locale);
    const key = pulled.length
      ? 'planner.copy.added_value1_and_the_packages_it_needs_value2_dc719d'
      : 'planner.copy.added_value1_069f3d';
    expect(notice()).toBe(
      clean(
        store.t(key, {
          value1: label(id, store),
          value2: pulled.map((key) => label(key, store)).join(', '),
        }),
      ),
    );
    expect(JSON.stringify(selection.ids)).toBe(ids);
  }
  if (id === 'tags') {
    control(id).click();
    await settle();
    expect(selection.ids).toEqual([]);
    for (const locale of ['en', 'es', 'en']) {
      await language(store, locale);
      expect(notice()).toBe(
        store.t('planner.copy.removed_value1_fa1912', {
          value1: label(id, store),
        }),
      );
    }
  }
});

it.each([
  'tags',
  'places',
  'events',
])('uses owned stock captions in the Needs list for %s', async (id) => {
  const store = await start();
  const dependencies = sourcePackages.get(id)?.dependencies;
  if (!dependencies) throw new Error('Actual dependency fixture missing');
  expect(dependencies.length).toBe(id === 'tags' ? 0 : id === 'places' ? 1 : 3);
  for (const locale of ['en', 'es', 'en']) {
    await language(store, locale);
    const prefix = store.t('planner.copy.needs_771ff6');
    const line = [...card(id).querySelectorAll('p')].find((node) =>
      clean(node.textContent).startsWith(prefix),
    );
    if (!dependencies.length) expect(line).toBeUndefined();
    else
      expect(clean(line?.textContent)).toBe(
        `${prefix} ${dependencies.map((key) => label(key, store)).join(', ')}`,
      );
  }
});

it.each([
  { initial: [], id: 'events', locks: 0 },
  { initial: ['events'], id: 'places', locks: 1 },
  { initial: ['events', 'inventory'], id: 'profiles', locks: 5 },
])('keeps switch label and explicit ARIA reactive with $locks locking packages', async ({
  initial,
  id,
  locks,
}) => {
  const store = await start(initial);
  const required = selection.requiredBy(id);
  expect(required).toHaveLength(locks);
  const ids = JSON.stringify(selection.ids);
  for (const locale of ['en', 'es', 'en']) {
    await language(store, locale);
    const input = control(id);
    expect(input.disabled).toBe(locks > 0);
    expect(input.getAttribute('aria-label')).toBe(
      store.t('planner.copy.include_value1_in_my_app_4c7f5d', {
        value1: label(id, store),
      }),
    );
    const expected = locks
      ? store.t('planner.copy.in_your_app_needed_by_value1_32530d', {
          value1: required.map((key) => label(key, store)).join(', '),
        })
      : store.t('planner.copy.add_to_my_app_bc6013');
    expect(
      clean(
        input.closest('label')?.querySelector('[data-smrt-part="label"]')
          ?.textContent,
      ),
    ).toBe(expected);
    expect(JSON.stringify(selection.ids)).toBe(ids);
  }
});

it('keeps unknown custom equal-English package names literal through status, Needs, and locking labels', async () => {
  const store = await start();
  control('host_console').click();
  await settle();
  expect(selection.ids).toEqual(['Events', 'host_console', 'tags']);
  const ids = JSON.stringify(selection.ids);
  for (const locale of ['en', 'es', 'en']) {
    await language(store, locale);
    expect(notice()).toBe(
      clean(
        store.t(
          'planner.copy.added_value1_and_the_packages_it_needs_value2_dc719d',
          { value1: 'Host console', value2: `Events, ${label('tags', store)}` },
        ),
      ),
    );
    expect(card('Events').querySelector('h3')?.textContent?.trim()).toBe(
      'Events',
    );
    const needed = [...card('host_console').querySelectorAll('p')].find((p) =>
      clean(p.textContent).startsWith(store.t('planner.copy.needs_771ff6')),
    );
    expect(clean(needed?.textContent)).toBe(
      `${store.t('planner.copy.needs_771ff6')} Events`,
    );
    expect(control('Events').disabled).toBe(true);
    expect(control('Events').getAttribute('aria-label')).toBe(
      store.t('planner.copy.include_value1_in_my_app_4c7f5d', {
        value1: 'Events',
      }),
    );
    expect(
      clean(
        control('Events')
          .closest('label')
          ?.querySelector('[data-smrt-part="label"]')?.textContent,
      ),
    ).toBe(
      store.t('planner.copy.in_your_app_needed_by_value1_32530d', {
        value1: 'Host console',
      }),
    );
    expect(JSON.stringify(selection.ids)).toBe(ids);
  }
});

it('preserves explicit equal-English and empty host templates without changing selection IDs', async () => {
  const overrides = {
    'events.package.label': 'Events',
    'places.package.label': '',
  };
  const store = await start(['assets'], overrides);
  control('events').click();
  await settle();
  const ids = JSON.stringify(selection.ids);
  for (const locale of ['en', 'es', 'en']) {
    await language(store, locale, overrides);
    expect(notice()).toBe(
      clean(
        store.t(
          'planner.copy.added_value1_and_the_packages_it_needs_value2_dc719d',
          { value1: 'Events', value2: '' },
        ),
      ),
    );
    expect(control('places').getAttribute('aria-label')).toBe(
      store.t('planner.copy.include_value1_in_my_app_4c7f5d', { value1: '' }),
    );
    expect(
      clean(
        control('places')
          .closest('label')
          ?.querySelector('[data-smrt-part="label"]')?.textContent,
      ),
    ).toBe(
      store.t('planner.copy.in_your_app_needed_by_value1_32530d', {
        value1: 'Events',
      }),
    );
    expect(JSON.stringify(selection.ids)).toBe(ids);
  }
});
