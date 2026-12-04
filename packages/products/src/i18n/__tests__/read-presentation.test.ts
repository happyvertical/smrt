// @vitest-environment jsdom

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import {
  type ProductCollectionDefinition,
  productsCollectionDefinition,
} from '../../lib/stores/product-collection.js';
import { productStore } from '../../lib/stores/product-store.svelte.js';
import { messageCatalog } from '../catalog.js';
import Harness from './ReadPresentationHarness.svelte';

function snapshot(locale: string, overrides: Record<string, string> = {}) {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === locale)
          .map((message) => [message.key, message.template]),
      ),
      ...overrides,
    },
  };
}

let mounted: ReturnType<typeof mount> | undefined;
function render(definition?: ProductCollectionDefinition, showCatalog = false) {
  const target = document.createElement('div');
  document.body.append(target);
  const view = mount(Harness, {
    target,
    props: { initial: snapshot('en'), definition, showCatalog },
  });
  mounted = view;
  flushSync();
  return {
    target,
    switchLocale(locale: string, overrides: Record<string, string> = {}) {
      view.switchLocale(snapshot(locale, overrides));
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
  productStore.items.splice(0);
  vi.restoreAllMocks();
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

function seedCatalog(count: number) {
  const rows = Array.from({ length: count }, (_, index) => ({
    id: `raw-product-${index}`,
    name: `Literal product ${index}`,
    price: 1234.5,
    inStock: true,
  }));
  productStore.items.splice(0, productStore.items.length, ...rows);
  const load = vi.spyOn(productStore, 'loadProducts').mockResolvedValue();
  return { rows, load };
}

function catalogCount(target: HTMLElement): string | undefined {
  return target
    .querySelector('.smrt-product-catalog__stat')
    ?.textContent?.trim();
}

it.each([
  {
    count: 0,
    key: 'products.count.products_other',
    en: 'products',
    es: 'productos',
  },
  {
    count: 1,
    key: 'products.count.products_one',
    en: 'product',
    es: 'producto',
  },
  {
    count: 2,
    key: 'products.count.products_other',
    en: 'products',
    es: 'productos',
  },
])('shows the actual $count catalog count in stock and noun-only messages', ({
  count,
  key,
  en,
  es,
}) => {
  const { rows, load } = seedCatalog(count);
  const view = render(undefined, true);

  for (const [locale, noun] of [
    ['en', en],
    ['es', es],
    ['en', en],
  ]) {
    view.switchLocale(locale);
    expect(catalogCount(view.target)).toBe(`${count} ${noun}`);
    view.switchLocale(locale, { [key]: 'Custom catalogue noun' });
    expect(catalogCount(view.target)).toBe(`${count} Custom catalogue noun`);
    expect(productStore.items).toEqual(rows);
  }
  expect(load).toHaveBeenCalledTimes(1);
});

it('retains complete templates, key-valued and empty custom nouns, and raw edit inputs', async () => {
  const { rows, load } = seedCatalog(12);
  const update = vi
    .spyOn(productStore, 'updateProduct')
    .mockResolvedValue({ data: rows[0], success: true });
  const view = render(undefined, true);
  const key = 'products.count.products_other';

  const shapedCount = new Intl.NumberFormat('ar-EG').format(12);
  expect(shapedCount).not.toBe('12');
  view.switchLocale('ar-EG', { [key]: 'Custom catalogue noun' });
  expect(catalogCount(view.target)).toBe(
    `${shapedCount} Custom catalogue noun`,
  );
  view.switchLocale('ar-EG', { [key]: 'Catalogue total: {count} entries' });
  expect(catalogCount(view.target)).toBe(
    `Catalogue total: ${shapedCount} entries`,
  );

  view.switchLocale('es', { [key]: 'Total del catálogo ({ count })' });
  expect(catalogCount(view.target)).toBe('Total del catálogo (12)');
  view.switchLocale('es', { [key]: key });
  expect(catalogCount(view.target)).toBe(`12 ${key}`);
  view.switchLocale('es', { [key]: '' });
  expect(catalogCount(view.target)).toBe('12');
  expect(productStore.items).toEqual(rows);
  expect(update).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledTimes(1);

  const button = Array.from(
    view.target.querySelectorAll<HTMLButtonElement>(
      '[data-smrt-component="ProductCard"] button',
    ),
  ).find((candidate) => candidate.textContent?.trim() === 'Editar');
  if (!button) throw new Error('Missing catalog edit button');
  button.click();
  flushSync();
  const form = view.target.querySelector<HTMLFormElement>(
    '[data-smrt-component="ProductForm"] form',
  );
  if (!form) throw new Error('Missing catalog edit form');
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() =>
    expect(update).toHaveBeenCalledExactlyOnceWith(
      rows[0].id,
      expect.objectContaining(rows[0]),
    ),
  );
});
