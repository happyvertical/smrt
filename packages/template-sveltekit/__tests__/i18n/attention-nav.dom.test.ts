import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../src/i18n/catalog.js';
import { page } from './title-kit-stubs.js';
import Harness from './AttentionShellHarness.svelte';

const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [message.key, message.template]),
  );

let target: HTMLElement;
let instance: ReturnType<typeof mount> | undefined;
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  target = document.createElement('div');
  document.body.append(target);
});
afterEach(async () => {
  if (instance) await unmount(instance);
  instance = undefined;
  target.remove();
  vi.unstubAllGlobals();
  delete (page as { data?: unknown }).data;
});

async function render(attention: unknown, locale = 'en') {
  (page as { data?: unknown }).data = { attention };
  const store = createI18nContext({ locale, messages: messages(locale) });
  instance = mount(Harness, { target, props: { store } });
  await tick();
  return target.querySelector<HTMLAnchorElement>('a[href="/attention"]');
}

it('shows an Attention entry with no badge when nothing is waiting', async () => {
  const link = await render({ ok: true, count: 0, unavailable: [] });
  expect(link).not.toBeNull();
  expect(link!.textContent).toContain('Attention');
  expect(link!.textContent).not.toMatch(/\d/);
  expect(link!.querySelector('[data-attention]')).toBeNull();
});

it('draws the count with an accessible name that includes it', async () => {
  const link = await render({ ok: true, count: 3, unavailable: [] });
  expect(link).not.toBeNull();
  expect(link!.textContent).toContain('3');
  // The accessible name of the link includes the count (the dot's hidden label).
  expect(link!.textContent).toContain('(3 waiting for you)');
  expect(link!.querySelector('[data-attention]')).not.toBeNull();
});

it('draws no count while the queue could not be read', async () => {
  const link = await render({ ok: false });
  expect(link).not.toBeNull();
  expect(link!.textContent).not.toMatch(/\d/);
});

it('has no Attention entry for anyone who is not the owner', async () => {
  expect(await render(null)).toBeNull();
});

it('is translated', async () => {
  const link = await render({ ok: true, count: 2, unavailable: [] }, 'es');
  expect(link!.textContent).toContain('Atención');
  expect(link!.textContent).toContain('(2 esperan tu respuesta)');
});

it('puts Documents beside Waiting on you and Attention, for the owner only', async () => {
  await render({ ok: true, count: 0, unavailable: [] });
  expect(target.querySelector('a[href="/intake"]')?.textContent).toContain('Documents');
  const order = [...target.querySelectorAll('a')].map((a) => a.getAttribute('href'));
  expect(order.indexOf('/intake')).toBeGreaterThan(order.indexOf('/waiting'));
  expect(order.indexOf('/intake')).toBeLessThan(order.indexOf('/attention'));
});

it('offers no Documents entry to anyone who is not the owner', async () => {
  await render(null);
  expect(target.querySelector('a[href="/intake"]')).toBeNull();
});
