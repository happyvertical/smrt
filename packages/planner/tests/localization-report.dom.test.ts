import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';
import Fixture from './localization-report.fixture.svelte';

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});
it('projects explicit report descriptions reactively and preserves editorial fallback when absent', async () => {
  const store = createI18nContext(snapshot('en'));
  const target = document.createElement('div');
  document.body.append(target);
  let app = mount(Fixture, { target, props: { store } });
  try {
    await tick();
    expect(target.querySelector('[data-smrt-part="meta"]')?.textContent).toBe(
      'Total amount over 500',
    );
    store.snapshot = snapshot('es');
    await tick();
    expect(target.querySelector('[data-smrt-part="meta"]')?.textContent).toBe(
      'Total amount supera 500',
    );
    await unmount(app);
    app = mount(Fixture, { target, props: { store, project: false } });
    await tick();
    expect(target.querySelector('[data-smrt-part="meta"]')?.textContent).toBe(
      'Original editorial description',
    );
  } finally {
    await unmount(app);
    target.remove();
  }
});
