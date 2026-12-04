import { mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { selection } from '../src/lib/planner/selection.svelte.ts';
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
