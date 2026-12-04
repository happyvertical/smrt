// @vitest-environment jsdom

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import {
  type ProductCollectionDefinition,
  productsCollectionDefinition,
} from '../../lib/stores/product-collection.js';
import { messageCatalog } from '../catalog.js';
import Harness from './ReadPresentationHarness.svelte';

function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map((message) => [message.key, message.template]),
    ),
  };
}

let mounted: ReturnType<typeof mount> | undefined;
function render(definition?: ProductCollectionDefinition) {
  const target = document.createElement('div');
  document.body.append(target);
  const view = mount(Harness, {
    target,
    props: { initial: snapshot('en'), definition },
  });
  mounted = view;
  flushSync();
  return {
    target,
    switchLocale(locale: string) {
      view.switchLocale(snapshot(locale));
      flushSync();
    },
  };
}

afterEach(async () => {
  if (mounted) await unmount(mounted);
  mounted = undefined;
  document.body.innerHTML = '';
  delete document.modelContext;
  vi.unstubAllGlobals();
});

it('localizes only the live DTO price display and keeps filter and insert values raw', async () => {
  const definition = await productsCollectionDefinition();
  expect(definition.objectRef).toBe('@happyvertical/smrt-products:Product');
  expect(definition.endpoint).toBe('/products');
  const paid = { id: 'paid', name: 'Canonical paid', price: 1999 };
  const free = { id: 'free', name: 'Canonical free', price: 0 };
  const omitted = { id: 'omitted', name: 'Canonical omitted' };
  const rows = [paid, free, omitted];
  const posted: unknown[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    expect(String(input)).toBe('/api/v1/products');
    if (init?.method === 'POST') {
      const created = JSON.parse(String(init.body));
      posted.push(created);
      const row = { ...created, id: 'server-created' };
      rows.push(row);
      return Response.json(row, { status: 201 });
    }
    return Response.json({ items: rows });
  });
  vi.stubGlobal('fetch', fetch);
  const registerTool = vi
    .fn<WebMcpModelContext['registerTool']>()
    .mockResolvedValue(undefined);
  document.modelContext = { registerTool };
  const view = render(definition);
  const price = (name: string) =>
    [...view.target.querySelectorAll('li')]
      .find(
        (row) =>
          row.querySelector('[data-smrt-part="label"]')?.textContent === name,
      )
      ?.querySelector('[data-smrt-part="value"]');
  await vi.waitFor(() =>
    expect(view.target.textContent).toContain(omitted.name),
  );
  for (const locale of ['en', 'es', 'en']) {
    view.switchLocale(locale);
    const usd = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'USD',
    });
    expect(price(paid.name)?.textContent).toBe(usd.format(19.99));
    expect(price(free.name)?.textContent).toBe(usd.format(0));
    expect(price(omitted.name)).toBeNull();
    const filter = await vi.waitFor(() => {
      const liveRegistration = registerTool.mock.calls.findLast(
        ([tool, options]) =>
          tool.name === 'filter_products' && !options?.signal?.aborted,
      );
      if (!liveRegistration)
        throw new Error('Missing active product filter tool');
      return liveRegistration[0];
    });
    for (const row of [paid, free, omitted]) {
      const filtered = await filter.execute({ query: row.name });
      expect(JSON.parse(String(filtered))).toEqual([row]);
    }
  }
  const input =
    view.target.querySelector<HTMLInputElement>('input[name="name"]');
  if (!input) throw new Error('Missing live product name field');
  input.value = ' Canonical new ';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
  view.target
    .querySelector('button[type="submit"]')
    ?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  await vi.waitFor(() => expect(posted).toEqual([{ name: 'Canonical new' }]));
  await vi.waitFor(() =>
    expect(view.target.textContent).toContain('Canonical new'),
  );
  expect(rows.slice(0, 3)).toEqual([paid, free, omitted]);
});

it('preserves explicit empty and literal captions while omitted placeholders localize', () => {
  const view = render();
  const label = (name: string) =>
    view.target
      .querySelector(`label[for="field-${name}"]`)
      ?.textContent?.trim();
  const placeholder = (name: string) =>
    view.target
      .querySelector(`textarea#field-${name}`)
      ?.getAttribute('placeholder');
  for (const locale of ['en', 'es', 'en']) {
    view.switchLocale(locale);
    expect(label('emptyArray')).toBe('');
    expect(label('emptyObject')).toBe('');
    expect(placeholder('emptyArray')).toBe('');
    expect(placeholder('emptyObject')).toBe('');
    expect(label('omittedArray')).toBe('Omitted Array');
    expect(label('omittedObject')).toBe('Omitted Object');
    expect(placeholder('omittedArray')).toBe(
      snapshot(locale).messages['products.labels.enter_comma_separated_values'],
    );
    expect(placeholder('omittedObject')).toBe(
      snapshot(locale).messages['products.labels.enter_json_object'],
    );
    expect(label('literalObject')).toBe('products.labels.enter_json_object');
    expect(placeholder('literalObject')).toBe(
      'products.labels.enter_json_object',
    );
  }
});
