import { mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { cookbookStore } from '../src/lib/cookbook/store.svelte.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { selection } from '../src/lib/planner/selection.svelte.ts';
import { recipeState } from '../src/lib/recipes/state.svelte.ts';
import Fixture from './r18-real-layout.fixture.svelte';

vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
vi.mock('$app/state', () => ({
  page: {
    params: {},
    route: { id: '/' },
    url: new URL('http://localhost/'),
    state: {},
  },
}));
vi.mock('$app/navigation', () => ({
  afterNavigate: vi.fn(),
  goto: vi.fn(),
  onNavigate: vi.fn(),
  pushState: vi.fn(),
  replaceState: vi.fn(),
}));

const fixtures: ReturnType<typeof mount>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await unmount(fixture);
  selection.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('renders the localized standalone app scope badge through the real shell', async () => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('es');
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  selection.add('commerce');
  const target = document.createElement('div');
  document.body.append(target);
  fixtures.push(mount(Fixture, { target }));
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('es'));
  await vi.waitFor(() =>
    expect(
      target
        .querySelector('a[href^="/m/commerce/Invoice/"]')
        ?.textContent?.trim(),
    ).toBe('Factura'),
  );
  Array.from(target.querySelectorAll('button'))
    .find((button) => button.textContent?.trim() === 'Open scope in fixture')
    ?.click();
  await vi.waitFor(() =>
    expect(
      target
        .querySelector(
          '[data-smrt-component="AppScopePanel"] [data-smrt-part="badge"]',
        )
        ?.textContent?.trim(),
    ).toBe('demostración estática'),
  );
});

it.each([
  'en',
  'es',
])('renders the full stock More paragraph through the real standalone %s route', async (locale) => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale);
  const target = document.createElement('div');
  document.body.append(target);
  fixtures.push(
    mount(Fixture, { target, props: { sectionId: 'section:more' } }),
  );
  const before = cookbookStore.snapshot();
  const loaded = cookbookStore.loaded;
  const copy =
    resolvePlannerSnapshot(locale).messages[
      'planner.copy.extra_records_you_added_one_at_a_time_798334'
    ];
  expect(copy).toBeTruthy();
  try {
    // The mock router does not run afterNavigate, which normally completes hydration.
    cookbookStore.loaded = true;
    recipeState.addFeature('@happyvertical/smrt-commerce:Customer');
    await vi.waitFor(() =>
      expect(
        target.querySelector('[data-smrt-component="SectionHeading"] p')
          ?.textContent,
      ).toBe(copy),
    );
  } finally {
    cookbookStore.apply(before);
    cookbookStore.loaded = loaded;
  }
});

it('uses the stock model caption in the real standalone breadcrumb fallback', async () => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('es');
  const before = cookbookStore.snapshot();
  cookbookStore.reset();
  const target = document.createElement('div');
  document.body.append(target);
  try {
    fixtures.push(mount(Fixture, { target, props: { showCustomer: true } }));
    await vi.waitFor(() =>
      expect(
        target
          .querySelector(
            '[data-smrt-component="ModelPage"] header nav, [data-smrt-component="ModelPage"] [data-smrt-part="header"] nav',
          )
          ?.textContent?.trim(),
      ).toMatch(/^Cliente(?:\s|$)/),
    );
  } finally {
    cookbookStore.apply(before);
  }
});

it('renders the stock named section paragraph from recipe captions in the standalone route', async () => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('es');
  const before = cookbookStore.snapshot();
  const loaded = cookbookStore.loaded;
  const target = document.createElement('div');
  document.body.append(target);
  fixtures.push(
    mount(Fixture, { target, props: { sectionId: 'section:sales' } }),
  );
  try {
    cookbookStore.loaded = true;
    recipeState.add('commerce.sales');
    const copy =
      resolvePlannerSnapshot('es').messages[
        'commerce.recipes.customers_orders_and_quotes_everything_you_sell'
      ];
    expect(copy).toBeTruthy();
    await vi.waitFor(() =>
      expect(
        target.querySelector('[data-smrt-component="SectionHeading"] p')
          ?.textContent,
      ).toBe(copy),
    );
  } finally {
    cookbookStore.apply(before);
    cookbookStore.loaded = loaded;
  }
});
