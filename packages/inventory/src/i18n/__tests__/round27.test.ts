// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { getTestManifestPath } from '@happyvertical/smrt-vitest';
import { type Component, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import EditForm from '../../../../smrt-svelte/src/components/screens/EditForm.svelte';
import type { ScreenFieldDefinition } from '../../../../smrt-svelte/src/components/screens/types.js';
import AdjustStockForm from '../../svelte/AdjustStockForm.svelte';
import LocationForm from '../../svelte/LocationForm.svelte';
import { messageCatalog } from '../catalog.js';
import Harness from './Round12Harness.svelte';

function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((entry) => entry.locale === locale)
        .map((entry) => [entry.key, entry.template]),
    ),
  };
}

let mounted: ReturnType<typeof mount> | undefined;
function render<Props extends Record<string, unknown>>(
  panel: Component<Props>,
  panelProps: Props,
) {
  const target = document.createElement('div');
  document.body.append(target);
  const view = mount(Harness, {
    target,
    props: { panel, panelProps, snapshot: snapshot('en') },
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
});

it.each([
  ['adjustment', 'empty', ''],
  ['adjustment', 'blank', ' \n\t '],
  ['location', 'empty', ''],
  ['location', 'blank', ' \n\t '],
] as const)('localizes an inventory %s fallback for a %s rejection and keeps readable messages literal', async (kind, _emptyOrBlank, unreadable) => {
  const key =
    kind === 'adjustment'
      ? 'inventory.adjust_stock_form.unable_to_adjust_stock'
      : 'inventory.location_form.unable_to_save_location';
  const fallback =
    kind === 'adjustment'
      ? {
          en: 'Unable to adjust stock.',
          es: 'No se pudieron ajustar las existencias.',
        }
      : {
          en: 'Unable to save location.',
          es: 'No se pudo guardar la ubicación.',
        };
  const literal = `  Host rejected {reason}  `;
  const onsubmit = vi
    .fn()
    .mockRejectedValueOnce(new Error(unreadable))
    .mockRejectedValueOnce(new Error(key))
    .mockRejectedValueOnce(new Error(literal));
  const location = {
    id: 'loc-id',
    code: 'WH',
    name: 'Warehouse',
    kind: 'warehouse',
    placeId: 'place-id',
    active: false,
  };
  const adjustment = {
    skuId: 'sku-id',
    locationId: 'loc-id',
    delta: -2.5,
    reasonCode: 'adjustment',
    note: '',
  };
  const view =
    kind === 'adjustment'
      ? render(AdjustStockForm, {
          skuId: adjustment.skuId,
          locationId: adjustment.locationId,
          onsubmit,
        })
      : render(LocationForm, { location, onsubmit });
  if (kind === 'adjustment') {
    const control = view.target.querySelector<HTMLInputElement>(
      'input[type="number"]',
    );
    if (!control) throw new Error('Missing adjustment control');
    control.value = String(adjustment.delta);
    control.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
  }
  const submit = view.target.querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  );
  if (!submit) throw new Error('Missing inventory submit button');
  for (const [index, raw] of [undefined, key, literal].entries()) {
    submit.click();
    await vi.waitFor(() => {
      expect(onsubmit).toHaveBeenCalledTimes(index + 1);
      expect(submit.disabled).toBe(false);
      expect(view.target.querySelector('[role="alert"]')?.textContent).toBe(
        raw ?? fallback.en,
      );
    });
    for (const locale of ['es', 'en'] as const) {
      view.switchLocale(locale);
      expect(view.target.querySelector('[role="alert"]')?.textContent).toBe(
        raw ?? fallback[locale],
      );
      expect(view.target.querySelector('[role="status"]')).toBeNull();
    }
    expect(onsubmit).toHaveBeenLastCalledWith(
      kind === 'adjustment' ? adjustment : location,
    );
  }
});

it.each([
  'StockLevel',
  'LotStockLevel',
])('shows state-specific Spanish quantity help for an allocated %s row', (className) => {
  const objectRef = `@happyvertical/smrt-inventory:${className}`;
  const manifest = JSON.parse(readFileSync(getTestManifestPath(), 'utf8')) as {
    objects: Record<string, { fields: Record<string, ScreenFieldDefinition> }>;
  };
  const { qty, state } = manifest.objects[objectRef].fields;
  expect(qty.descriptionKey).toBe(
    `inventory.fields.${className.toLowerCase()}.qty.description`,
  );
  const record = Object.freeze({
    id: 'allocated-row',
    state: 'allocated',
    qty: 7.5,
  });
  const onsubmit = vi.fn();
  const view = render(EditForm, {
    definition: { objectRef, className, fields: { qty, state } },
    policy: {
      objectRef,
      fields: {
        qty: { visibility: 'basic' as const, readOnly: true },
        state: { visibility: 'basic' as const, readOnly: true },
      },
    },
    record,
    showHeader: false,
    onsubmit,
  });
  expect(view.target.textContent).toContain('How many are on hand.');
  view.switchLocale('es');
  expect(view.target.textContent).toContain(
    'Cantidad de unidades en este estado.',
  );
  expect(
    view.target.querySelector<HTMLInputElement>('input[name="qty"]')?.value,
  ).toBe('7.5');
  expect(record).toEqual({ id: 'allocated-row', state: 'allocated', qty: 7.5 });
  view.switchLocale('en');
  expect(view.target.textContent).toContain('How many are on hand.');
  expect(onsubmit).not.toHaveBeenCalled();
});
