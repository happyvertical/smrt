import { mount, tick, unmount } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import Harness from './cookbook-localization-harness.svelte';

const en = {
  locale: 'en',
  messages: {
    'app.recipe.menu': 'Menu',
    'app.recipe.notes': 'Notes',
    'app.recipe.description': 'Saved notes',
  },
};
const es = {
  locale: 'es',
  messages: {
    'app.recipe.menu': 'Menú',
    'app.recipe.notes': 'Notas',
    'app.recipe.description': 'Notas guardadas',
  },
};
describe('request-local cookbook presentation', () => {
  it('localizes trimmed recipe navigation without an outer Provider, switches reactively, and preserves user overrides', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    const host = document.createElement('div');
    document.body.append(host);
    const onChange = vi.fn();
    const app = mount(Harness, {
      target: host,
      props: { snapshot: es, onChange },
    });
    await tick();
    expect(host.textContent).toContain('Menú');
    expect(host.textContent).toContain('Notas');
    app.changeSnapshot(en);
    await tick();
    expect(host.textContent).toContain('Notes');
    expect(host.textContent).not.toContain('Notas');
    expect(onChange).not.toHaveBeenCalled();
    await unmount(app);
    host.remove();
    const custom = document.createElement('div');
    const caller = mount(Harness, {
      target: custom,
      props: { snapshot: es, customLabel: 'User label 42' },
    });
    await tick();
    expect(custom.textContent).toContain('User label 42');
    caller.changeSnapshot(en);
    await tick();
    expect(custom.textContent).toContain('User label 42');
    await unmount(caller);
    vi.unstubAllGlobals();
  });
});
