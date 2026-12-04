import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import { messageCatalog } from '../../src/i18n/catalog.js';
import Harness from './DrilldownHarness.svelte';

const messages = (locale: string) => ({
  ...Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
  'demo.measure': locale === 'es' ? 'Ingresos' : 'Revenue',
  'demo.warning':
    locale === 'es' ? 'Entradas de origen: {count}' : 'Source entries: {count}',
});
it('updates host-authored measure/warning metadata and table labels on the mounted report without translating contributor data', async () => {
  const target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext({ locale: 'en', messages: messages('en') });
  const instance = mount(Harness, { target, props: { store } });
  await tick();
  expect(target.textContent).toContain('Revenue');
  store.snapshot = { locale: 'es', messages: messages('es') };
  await tick();
  expect(target.textContent).toContain('Ingresos');
  expect(target.textContent).toContain('Entradas de origen: 2');
  expect(target.textContent).toContain('Acme Corp');
  expect(target.textContent).toContain('INV-1');
  expect(target.querySelector('caption')?.textContent).toContain(
    'Registros que contribuyen al informe',
  );
  await unmount(instance);
  target.remove();
});
