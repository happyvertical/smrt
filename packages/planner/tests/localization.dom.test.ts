import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';
import Fixture from './localization.fixture.svelte';

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});

it('switches mounted text, accessible names, placeholders and a completed copy state without changing user text', async () => {
  const store = createI18nContext(snapshot('en'));
  const target = document.createElement('div');
  document.body.append(target);
  const app = mount(Fixture, { target, props: { store } });
  try {
    await tick();
    expect(target.querySelector('h2')?.textContent).toBe('Specs');
    expect(target.querySelector('a')?.getAttribute('aria-label')).toBe(
      'Mi café {name} help',
    );
    const button = target.querySelector('button');
    if (!button) throw new Error('Fixture copy button missing');
    button.click();
    await tick();
    await tick();
    expect(button.textContent).toContain('Copied');
    store.snapshot = snapshot('es');
    await tick();
    expect(target.querySelector('h2')?.textContent).toBe('Especificaciones');
    expect(target.querySelector('a')?.getAttribute('aria-label')).toBe(
      'Ayuda de Mi café {name}',
    );
    expect(target.querySelector('textarea')?.placeholder).toContain(
      'Ejemplos:',
    );
    expect(button.textContent).toContain('Copiado');
    store.snapshot = snapshot('en');
    await tick();
    expect(button.textContent).toContain('Copied');
    expect(target.textContent).not.toContain('planner.copy.');
  } finally {
    await unmount(app);
    target.remove();
  }
});

it('keeps the host locale through the mounted planner shell and its nested providers', async () => {
  const { default: Host } = await import('./localization-host.fixture.svelte');
  const { cookbookStore } = await import('../src/lib/cookbook/store.svelte.ts');
  cookbookStore.reset();
  location.hash = '#/configure/specs/';
  const store = createI18nContext(snapshot('es'));
  const target = document.createElement('div');
  document.body.append(target);
  const app = mount(Host, { target, props: { store } });
  try {
    for (let index = 0; index < 12; index++) await tick();
    expect(target.querySelector('#planner-specs-heading')?.textContent).toBe(
      'Especificaciones',
    );
    const before = JSON.stringify(cookbookStore.snapshot());
    store.snapshot = snapshot('en');
    await tick();
    expect(target.querySelector('#planner-specs-heading')?.textContent).toBe(
      'Specs',
    );
    store.snapshot = snapshot('es');
    await tick();
    expect(target.querySelector('#planner-specs-heading')?.textContent).toBe(
      'Especificaciones',
    );
    expect(JSON.stringify(cookbookStore.snapshot())).toBe(before);
  } finally {
    await unmount(app);
    target.remove();
    cookbookStore.reset();
  }
});

it('keeps an Articles draft through host locale changes and closes it for a real row-scope change', async () => {
  const { default: Host } = await import('./localization-host.fixture.svelte');
  const { cookbookStore } = await import('../src/lib/cookbook/store.svelte.ts');
  const { resolvePlannerSnapshot } = await import(
    '../src/lib/i18n/snapshot.ts'
  );
  const { recipeState } = await import('../src/lib/recipes/state.svelte.ts');
  const originalHash = location.hash;
  const originalPlan = cookbookStore.snapshot();
  cookbookStore.apply({
    ...originalPlan,
    recipes: ['content.articles', 'video.library'],
    features: [],
    policies: [],
  });
  const filteredHash = '#/m/content/Content/articles/';
  location.hash = filteredHash;
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const target = document.createElement('div');
  document.body.append(target);
  const app = mount(Host, { target, props: { store } });
  const workspace = () =>
    target.querySelector('[data-smrt-component="ModelWorkspace"]');
  const draft = () =>
    workspace()?.querySelector<HTMLInputElement>('form #field-title');

  try {
    await tick();
    expect(workspace()?.querySelector('header h2')?.textContent).toContain(
      'Articles',
    );
    const create =
      workspace()?.querySelector<HTMLButtonElement>('header button');
    if (!create) throw new Error('New article button is missing');
    create.click();
    await tick();
    const title = draft();
    if (!title) throw new Error('Article title control is missing');
    title.value = 'Unsaved article {raw}';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();

    store.snapshot = resolvePlannerSnapshot('es');
    await tick();
    expect(location.hash).toBe(filteredHash);
    expect(workspace()?.querySelector('header h2')?.textContent).toContain(
      'Artículos',
    );
    expect(workspace()?.querySelector('form h3')?.textContent).toBe(
      'Nuevo: artículo',
    );
    expect(draft()?.value).toBe('Unsaved article {raw}');
    expect(
      workspace()?.querySelector<HTMLInputElement>('form #field-type')?.value,
    ).toBe('article');

    const content = '@happyvertical/smrt-content:Content';
    recipeState.save(
      content,
      [
        {
          scopeType: 'app',
          objectRef: content,
          fieldName: 'title',
          label: 'Policy title {raw}',
        },
      ],
      [],
    );
    await tick();
    expect(location.hash).toBe(filteredHash);
    expect(draft()).toBeNull();
    create.click();
    await tick();
    const reset = draft();
    if (!reset)
      throw new Error('Article title control is missing after policy change');
    expect(reset.value).toBe('');
    expect(
      workspace()?.querySelector('label[for="field-title"]')?.textContent,
    ).toContain('Policy title {raw}');
    reset.value = 'Unsaved article after a policy change';
    reset.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();

    location.hash = '#/m/content/Content/';
    await vi.waitFor(() => {
      expect(workspace()?.querySelector('header h2')?.textContent).toContain(
        'Contenidos',
      );
      expect(draft()).toBeNull();
    });
  } finally {
    await unmount(app);
    target.remove();
    location.hash = originalHash;
    cookbookStore.apply(originalPlan);
  }
});
