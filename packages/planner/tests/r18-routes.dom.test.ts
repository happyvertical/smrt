import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { getSection } from '../src/lib/recipes/index.ts';
import Blueprint from '../src/routes/blueprint/+page.svelte';
import Cookbook from '../src/routes/cookbook/+page.svelte';
import Options from '../src/routes/recipes/[id]/+page.svelte';
import Help from '../src/routes/recipes/[id]/help/+page.svelte';
import Fixture from './r18-route.fixture.svelte';

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

let instance: ReturnType<typeof mount>;
afterEach(async () => {
  if (instance) await unmount(instance);
  document.body.replaceChildren();
  goto.mockClear();
});

async function render(route: Component<never>, data?: { id: string }) {
  const target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  instance = mount(Fixture, {
    target,
    props: {
      store,
      route: route as Component<Record<string, unknown>>,
      viewProps: data ? { data } : {},
    },
  });
  await tick();
  return {
    target,
    locale: async (locale: string, overrides = {}) => {
      store.snapshot = resolvePlannerSnapshot(locale, overrides);
      await tick();
    },
  };
}

it.each([
  [Blueprint, 'El plano se trasladó a la pestaña Exportar del planificador.'],
  [Cookbook, 'El recetario está en la pestaña Exportar del planificador.'],
])('localizes the real redirect fallback with one fixed destination link', async (route, expected) => {
  const { target, locale } = await render(route);
  expect(goto).toHaveBeenCalledWith('/?tab=export', { replaceState: true });
  await locale('es');
  expect(target.querySelector('main p')?.textContent?.trim()).toBe(expected);
  expect(target.querySelector('a')?.getAttribute('href')).toBe('/?tab=export');
  expect(target.querySelector('a')?.textContent).toBe('la pestaña Exportar');
  await locale('es', {
    'planner.route.blueprint_moved': '{tab} <b>literal</b>',
    'planner.route.cookbook_moved': '{tab} <b>literal</b>',
  });
  expect(target.querySelector('p')?.textContent?.trim()).toBe(
    'la pestaña Exportar <b>literal</b>',
  );
  expect(target.querySelector('b')).toBeNull();
});

it.each([
  [Options, 'Opciones de', 'planner.route.recipe_options'],
  [Help, 'Ayuda de', 'planner.route.recipe_help'],
])('renders complete recipe headings, linked breadcrumbs, and document titles', async (route, prefix, key) => {
  const data = { id: 'billing' };
  const { target, locale } = await render(route, data);
  await locale('es');
  const snapshot = resolvePlannerSnapshot('es');
  const section = getSection(data.id, (id) => snapshot.messages[id] ?? id);
  expect(section?.label).toBeTruthy();
  const heading = `${prefix} ${section?.label}`;
  expect(target.querySelector('h1')?.textContent).toBe(heading);
  expect(
    target.querySelector('[data-smrt-part="meta"]')?.textContent,
  ).toContain(heading);
  expect(document.title).toBe(`${heading} · Planificador SMRT`);
  if (route === Help) {
    const breadcrumb = target.querySelector('[data-smrt-part="meta"]');
    const parent = breadcrumb?.querySelector('a[href="/recipes/billing/"]');
    expect(parent?.textContent).toBe(`Opciones de ${section?.label}`);
    expect(
      breadcrumb?.querySelector('[aria-current="page"]')?.textContent,
    ).toBe(heading);
    await locale('es', {
      'planner.route.recipe_options': 'Options {section} [custom]',
    });
    expect(parent?.textContent).toBe(`Options ${section?.label} [custom]`);
    expect(parent?.getAttribute('href')).toBe('/recipes/billing/');
  }
  await locale('es', { [key]: '[{section}]' });
  expect(target.querySelector('h1')?.textContent).toBe(`[${section?.label}]`);
});
