import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import { messageCatalog as shell } from '../../../app-shell/src/i18n/catalog.js';
import { messageCatalog as template } from '../../src/i18n/catalog.js';
import { english, spanish } from '../../template/src/lib/i18n/messages.catalog.js';
import Harness from './TitleHarness.svelte';

const messages = (locale: string) => ({
  ...Object.fromEntries([...shell.messages, ...template.messages].filter(m => m.locale === locale).map(m => [m.key, m.template])),
  ...(locale === 'es' ? spanish : english),
});
it('updates the three actual stock setup/layout titles while preserving equal-looking host literals', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext({ locale: 'en', messages: messages('en') });
  const instance = mount(Harness, { target, props: { store, snapshots: {en:{locale:'en',messages:messages('en')},es:{locale:'es',messages:messages('es')}} } });
  try {
    await tick();
    for (const part of ['app-setup', 'template-setup', 'template-layout']) {
      expect(target.querySelector(`[data-test="${part}"]`)?.textContent).toContain('s-m-r-t app');
    }
    store.snapshot = { locale: 'es', messages: messages('es') };
    await tick();
    for (const part of ['app-setup', 'template-setup', 'template-layout']) {
      expect(target.querySelector(`[data-test="${part}"]`)?.textContent).toContain('Aplicación s-m-r-t');
    }
    const branded = target.querySelector('[data-test="branded-template-setup"]');
    expect(branded?.textContent).toContain('Tricia');
    expect(branded?.textContent).not.toContain('Aplicación s-m-r-t');
    for (const part of ['literal-setup', 'literal-layout']) {
      const text = target.querySelector(`[data-test="${part}"]`)?.textContent;
      expect(text).toContain('s-m-r-t app');
      expect(text).not.toContain('Aplicación s-m-r-t');
    }
    store.snapshot = { locale: 'en', messages: messages('en') };
    await tick();
    expect(target.querySelector('[data-test="template-layout"]')?.textContent).toContain('s-m-r-t app');
    expect(branded?.textContent).toContain('Tricia');
    expect(branded?.textContent).not.toContain('s-m-r-t app');
  } finally {
    await unmount(instance);
    target.remove();
    vi.unstubAllGlobals();
  }
});

it('ships matching raw copied starter keys with the exact Spanish application title', () => {
  expect(Object.keys(spanish).sort()).toEqual(Object.keys(english).sort());
  expect(spanish['template_sveltekit.brand.application_title']).toBe('Aplicación s-m-r-t');
});
