import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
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
