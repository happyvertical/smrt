import { getRegisteredDefault } from '@happyvertical/smrt-ui/i18n';
import { type Component, flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { spanishMessages as productSpanish } from '../../../../products/src/i18n/spanish.js';
import ProductCatalog from '../../../../products/src/lib/features/ProductCatalog.svelte';
import { productStore } from '../../../../products/src/lib/stores/product-store.svelte';
import MovementHistory from '../../svelte/MovementHistory.svelte';
import StockLevels from '../../svelte/StockLevels.svelte';
import { spanishMessages as inventorySpanish } from '../spanish.js';
import Harness from './Round12Harness.svelte';

const mounted: ReturnType<typeof mount>[] = [];
function snapshot(locale: string, messages: Record<string, string> = {}) {
  return {
    locale,
    messages: {
      ...(locale.startsWith('es-') || locale === 'es'
        ? { ...inventorySpanish, ...productSpanish }
        : {}),
      ...messages,
    },
  };
}
function render<Props extends Record<string, unknown>>(
  panel: Component<Props>,
  panelProps: Props,
  locale = 'en-US',
) {
  const target = document.createElement('div');
  document.body.append(target);
  const component = mount(Harness, {
    target,
    props: { panel, panelProps, snapshot: snapshot(locale) },
  });
  mounted.push(component);
  flushSync();
  return {
    target,
    switchLocale(locale: string, messages?: Record<string, string>) {
      component.switchLocale(snapshot(locale, messages));
      flushSync();
    },
  };
}
afterEach(async () => {
  for (const component of mounted.splice(0)) await unmount(component);
  document.body.innerHTML = '';
  productStore.items.splice(0);
  vi.restoreAllMocks();
});
function products(count: number) {
  vi.spyOn(productStore, 'loadProducts').mockResolvedValue();
  productStore.items.splice(
    0,
    productStore.items.length,
    ...Array.from({ length: count }, (_, i) => ({
      id: `raw-${i}`,
      name: `Raw product ${i}`,
      price: 1234.5,
      inStock: true,
    })),
  );
}
const movement = {
  skuId: 'Raw sku',
  locationId: 'Raw location',
  qty: 12345.6789012345,
  reasonCode: 'Raw reason',
};
const numberOptions = { maximumSignificantDigits: 21 };

describe('round12 Inventory and Products regressions', () => {
  it('preserves empty and custom host movement states, reserving outside inventory for nullish values', () => {
    const movements = [
      { ...movement, fromState: '', toState: '' },
      { ...movement, fromState: null },
      { ...movement, fromState: 'caller_state', toState: 'available' },
    ];
    const before = JSON.stringify(movements);
    const view = render(MovementHistory, { movements });
    for (const locale of ['en-US', 'es-ES', 'en-US']) {
      view.switchLocale(locale);
      const rows = view.target.querySelectorAll('tbody tr');
      expect(rows[0].children[3].textContent).toBe('');
      expect(rows[0].children[4].textContent).toBe('');
      const outside =
        locale === 'es-ES' ? 'Fuera del inventario' : 'Outside inventory';
      expect(rows[1].children[3].textContent).toBe(outside);
      expect(rows[1].children[4].textContent).toBe(outside);
      expect(rows[2].children[3].textContent).toBe('caller_state');
      expect(rows[2].children[4].textContent).toBe(
        locale === 'es-ES' ? 'Disponible' : 'Available',
      );
      expect(JSON.stringify(movements)).toBe(before);
    }
  });
  it.each([
    'movement',
    'levels',
  ])('recovers populated %s formatting from malformed snapshot locale and switches back', (kind) => {
    const value = 12345.6789012345;
    const view =
      kind === 'movement'
        ? render(MovementHistory, { movements: [movement] }, 'es_ES')
        : render(
            StockLevels,
            {
              levels: [
                {
                  skuId: 'Raw sku',
                  locationId: 'Raw location',
                  state: 'available',
                  qty: value,
                  reorderPoint: value,
                  reorderQuantity: value,
                },
              ],
            },
            'es_ES',
          );
    for (const locale of ['es_ES', 'es-ES', 'en-US', 'es_ES']) {
      view.switchLocale(locale);
      const row = view.target.querySelector('tbody tr');
      const formatted = new Intl.NumberFormat(
        locale === 'es_ES' ? 'en' : locale,
        numberOptions,
      ).format(value);
      for (const index of kind === 'movement' ? [5] : [3, 4, 5])
        expect(row?.children[index].textContent).toBe(formatted);
      expect(view.target.textContent).toContain('Raw sku');
    }
  });
  it('renders empty Inventory tables with malformed snapshot locale and switches their copy', () => {
    const movementView = render(MovementHistory, { movements: [] }, 'es_ES');
    const levelsView = render(StockLevels, { levels: [] }, 'es_ES');
    expect(movementView.target.querySelector('tbody')?.textContent).toContain(
      'No stock movements',
    );
    expect(levelsView.target.querySelector('tbody')?.textContent).toContain(
      'No stock levels',
    );
    movementView.switchLocale('es-ES');
    levelsView.switchLocale('es-ES');
    expect(movementView.target.querySelector('tbody')?.textContent).toContain(
      inventorySpanish['inventory.movement_history.no_stock_movements'],
    );
    expect(levelsView.target.querySelector('tbody')?.textContent).toContain(
      inventorySpanish['inventory.stock_levels.no_stock_levels'],
    );
  });

  it.each([
    0, 2,
  ])('keeps catalog rendering and USD value interpretation with %s products and invalid locale', (count) => {
    products(count);
    const before = JSON.stringify(productStore.items);
    const view = render(ProductCatalog, { readonly: true }, 'es_ES');
    for (const locale of ['es_ES', 'es-ES', 'en-US', 'es_ES']) {
      view.switchLocale(locale);
      const stats = view.target.querySelectorAll('.smrt-product-catalog__stat');
      expect(stats[2].textContent).toContain(
        new Intl.NumberFormat(locale === 'es_ES' ? 'en' : locale, {
          style: 'currency',
          currency: 'USD',
        }).format(count * 1234.5),
      );
      expect(stats[0].textContent?.trim()).toBe(
        `${count} ${locale === 'es-ES' ? 'productos' : 'products'}`,
      );
      expect(JSON.stringify(productStore.items)).toBe(before);
    }
  });
  it.each([
    0, 1, 2, 12,
  ])('renders the whole %s product count through active digits and true EN/ES templates', (count) => {
    products(count);
    const view = render(ProductCatalog, { readonly: true });
    for (const locale of ['en-US', 'es-ES', 'ar-EG', 'en-US']) {
      view.switchLocale(locale);
      const stat = view.target.querySelector('.smrt-product-catalog__stat');
      const one = new Intl.PluralRules(locale).select(count) === 'one';
      const noun =
        locale === 'es-ES'
          ? one
            ? 'producto'
            : 'productos'
          : one
            ? 'product'
            : 'products';
      expect(stat?.textContent?.trim()).toBe(
        `${new Intl.NumberFormat(locale).format(count)} ${noun}`,
      );
    }
    for (const suffix of ['one', 'other']) {
      expect(
        getRegisteredDefault(`products.count.products_${suffix}`),
      ).toContain('{count}');
      expect(productSpanish[`products.count.products_${suffix}`]).toContain(
        '{count}',
      );
    }
  });
  it('lets a host move the formatted count inside its complete plural message', () => {
    products(12);
    const view = render(ProductCatalog, { readonly: true });
    view.switchLocale('ar-EG', {
      'products.count.products_other': 'Catalogue total: {count} entries',
    });
    expect(
      view.target
        .querySelector('.smrt-product-catalog__stat')
        ?.textContent?.trim(),
    ).toBe(
      `Catalogue total: ${new Intl.NumberFormat('ar-EG').format(12)} entries`,
    );
  });
});
