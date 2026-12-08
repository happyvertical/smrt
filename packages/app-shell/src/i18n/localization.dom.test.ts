import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import { messageCatalog as support } from '../../../smrt-product-kit/src/i18n/catalog.js';
import Harness from './__tests__/LocalizationHarness.svelte';
import { messageCatalog as shell } from './catalog.js';

const messages = (locale: string) =>
  Object.fromEntries(
    [...shell.messages, ...support.messages]
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );
it('updates mounted labels, a11y names, category options and empty states when snapshots change', async () => {
  const target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext({ locale: 'en', messages: messages('en') });
  const instance = mount(Harness, { target, props: { store } });
  await tick();
  expect(target.querySelector('h2')?.textContent).toBe('Report a problem');
  store.snapshot = { locale: 'es', messages: messages('es') };
  await tick();
  expect(target.querySelector('h2')?.textContent).toBe(
    'Informar de un problema',
  );
  expect(target.querySelector('section')?.getAttribute('aria-label')).toBe(
    'Informar de un problema',
  );
  expect(target.querySelector('option')?.textContent).toBe('Error');
  expect(target.textContent).toContain(
    'Todavía no has enviado ninguna solicitud.',
  );
  expect(target.querySelector('a')?.getAttribute('aria-label')).toBe(
    '2 cambios pendientes. Revisar.',
  );
  target
    .querySelector('form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  expect(target.querySelector('[role="alert"]')?.textContent).toBe(
    'Describe lo ocurrido o adjunta una nota de voz.',
  );
  store.snapshot = { locale: 'ar', messages: messages('es') };
  await tick();
  expect(target.querySelector('[dir]')?.getAttribute('dir')).toBe('rtl');
  store.snapshot = { locale: 'en', messages: messages('en') };
  await tick();
  expect(target.querySelector('h2')?.textContent).toBe('Report a problem');
  expect(target.querySelector('[role="alert"]')?.textContent).toBe(
    'Describe what happened or attach a voice note.',
  );
  await unmount(instance);
  target.remove();
});
