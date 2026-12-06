// @vitest-environment jsdom

import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import {
  render,
  screen,
  userEvent,
  within,
} from '@happyvertical/smrt-vitest/svelte';
import { type Component, flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import { deriveScreenFields } from '../../../../smrt-svelte/src/components/screens/fields.js';
import ListScreen from '../../../../smrt-svelte/src/components/screens/ListScreen.svelte';
import type { ScreenCollectionDefinition } from '../../../../smrt-svelte/src/components/screens/types.js';
import { messageCatalog } from '../../i18n/catalog.js';
import { fieldEnglishMessages } from '../../i18n/field-messages.js';
import AssemblyList from '../components/AssemblyList.svelte';
import ProductionRunList from '../components/ProductionRunList.svelte';
import { productionRunStatusLabelKey, toProductionRunView } from '../types.js';
import { assemblyView } from './fixtures.js';
import Harness from './review-caption-harness.svelte';

const snapshot = (locale: 'en' | 'es') => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map(({ key, template }) => [key, template]),
  ),
});

function renderLocalized(
  component: Component<never>,
  viewProps: Record<string, unknown>,
  locale: 'en' | 'es' = 'en',
) {
  const store = createI18nContext(snapshot(locale));
  const view = render(Harness, {
    props: {
      store,
      component: component as Component<Record<string, unknown>>,
      viewProps,
    },
  });
  return {
    ...view,
    setLocale(next: 'en' | 'es') {
      store.snapshot = snapshot(next);
      flushSync();
    },
  };
}

it('keeps a serialized unknown run status literal and closed across locale switches', () => {
  type RunInput = Parameters<typeof toProductionRunView>[0];
  const hostStatus = 'paused_ForQA<probe>';
  const adapt = (id: string, status: string, label: string) =>
    toProductionRunView(
      JSON.parse(
        JSON.stringify({ id, status, targetQty: 25, completedQty: 12 }),
      ) as RunInput,
      label,
    );
  const runs = [
    adapt('run-future', hostStatus, 'Host run <literal>'),
    adapt('run-blank', '  ', 'Blank status run'),
    adapt('run-current', 'in_progress', 'Current status run'),
  ];
  const callbacks = {
    oncomplete: vi.fn(),
    onsettarget: vi.fn(),
    onfinish: vi.fn(),
    oncancel: vi.fn(),
  };
  const { setLocale } = renderLocalized(ProductionRunList, {
    runs,
    ...callbacks,
  });
  const row = (label: string) => {
    const element = screen
      .getByRole('rowheader', { name: label })
      .closest('tr');
    if (!element) throw new Error(`Missing row for ${label}`);
    return element;
  };
  const badge = (label: string) =>
    row(label).querySelector<HTMLElement>(
      '[data-smrt-component="StatusBadge"]',
    );
  expect(productionRunStatusLabelKey(runs[0].status)).toBe(
    'manufacturing.production_run_status.unknown',
  );
  for (const locale of ['en', 'es', 'en'] as const) {
    setLocale(locale);
    const hostBadge = badge('Host run <literal>');
    expect.soft(hostBadge?.textContent?.trim()).toBe(hostStatus);
    expect.soft(hostBadge).toHaveClass('smrt-status-badge__as-is');
    expect(hostBadge?.querySelector('probe')).toBeNull();
    expect(hostBadge?.style.getPropertyValue('--smrt-badge-bg')).toBe(
      'var(--smrt-color-surface-container-highest)',
    );
    expect(badge('Blank status run')).toHaveTextContent(
      locale === 'es' ? 'Estado desconocido' : 'Unknown status',
    );
    expect(badge('Current status run')).toHaveTextContent(
      locale === 'es' ? 'En curso' : 'In progress',
    );
    for (const label of ['Host run <literal>', 'Blank status run']) {
      expect(within(row(label)).queryByRole('spinbutton')).toBeNull();
      expect(within(row(label)).queryByRole('button')).toBeNull();
    }
    expect(
      within(row('Current status run')).getAllByRole('spinbutton'),
    ).toHaveLength(2);
  }
  for (const callback of Object.values(callbacks))
    expect(callback).not.toHaveBeenCalled();
  expect(runs[0]).toMatchObject({
    id: 'run-future',
    status: hostStatus,
    targetQty: 25,
    completedQty: 12,
  });
});

it.each([
  false,
  true,
])('honors hidden SKU in the assembly row heading (selectable %s)', async (selectable) => {
  const assembly = assemblyView({
    id: 'canonical-assembly',
    name: 'PRIVATE NAME',
    skuCodes: ['PRIVATE-SKU'],
  });
  const before = JSON.stringify(assembly);
  const onselect = vi.fn();
  for (const hidePartReference of [false, true]) {
    const { container, unmount } = renderLocalized(
      AssemblyList,
      {
        assemblies: [assembly],
        policy: {
          fields: {
            name: { visibility: 'hidden' },
            sku: { visibility: 'hidden' },
            ...(hidePartReference
              ? { partReference: { visibility: 'hidden' } }
              : {}),
          },
        },
        ...(selectable ? { onselect } : {}),
      },
      'es',
    );
    const header = within(container).getByRole('rowheader');
    const fallback = hidePartReference ? 'Conjunto sin nombre' : 'DWG-1001';
    expect.soft(header.textContent?.trim()).toBe(fallback);
    expect.soft(container).not.toHaveTextContent('PRIVATE-SKU');
    expect(container).not.toHaveTextContent('PRIVATE NAME');
    expect(
      within(container).queryByRole('columnheader', { name: 'SKU' }),
    ).toBeNull();
    if (selectable) {
      const control = within(header).getByRole('button');
      expect.soft(control).toHaveAccessibleName(`Abrir conjunto: ${fallback}`);
      await userEvent.click(control);
    }
    unmount();
  }
  expect(onselect.mock.calls).toEqual(
    selectable ? [[assembly.id], [assembly.id]] : [],
  );
  expect(JSON.stringify(assembly)).toBe(before);
});

const stockDefinition = (
  className: string,
  fields: ScreenCollectionDefinition['fields'] = {},
): ScreenCollectionDefinition => ({
  className,
  objectRef: `@happyvertical/smrt-manufacturing:${className}`,
  fields,
});

it('renders the stock bill-of-materials list title without a recipe or title override', () => {
  renderLocalized(ListScreen, {
    definition: stockDefinition('BillOfMaterials'),
    rows: [],
  });
  expect(
    screen.getByRole('heading', { name: 'Bills of materials' }),
  ).toBeInTheDocument();
});

it('distinguishes a stock Spanish run from reports of completed units', () => {
  const run = stockDefinition('ProductionRun');
  const completion = stockDefinition('ProductionRunCompletion', {
    runId: {
      type: 'foreignKey',
      descriptionKey:
        'manufacturing.fields.ProductionRunCompletion.runId.description',
      description:
        fieldEnglishMessages[
          'manufacturing.fields.ProductionRunCompletion.runId.description'
        ],
    },
  });
  renderLocalized(ListScreen, { definition: run, rows: [] }, 'es');
  renderLocalized(ListScreen, { definition: completion, rows: [] }, 'es');
  expect
    .soft(screen.queryByRole('heading', { name: 'Lotes de producción' }))
    .toBeInTheDocument();
  expect
    .soft(
      screen.queryByRole('heading', {
        name: 'Registros de producción completada',
      }),
    )
    .toBeInTheDocument();
  expect
    .soft(screen.queryByRole('columnheader', { name: 'Lote de producción' }))
    .toBeInTheDocument();

  const store = createI18nContext(snapshot('es'));
  expect
    .soft(
      deriveScreenFields(completion, null, {
        mode: 'view',
        translate: store.t,
        hasMessage: store.hasMessage,
      })[0],
    )
    .toMatchObject({
      name: 'runId',
      label: 'Lote de producción',
      help: 'El lote de producción al que pertenece este registro.',
    });
  expect
    .soft(store.t('manufacturing.models.ProductionRun.label'))
    .toBe('Lote de producción');
  expect
    .soft(store.t('manufacturing.models.ProductionRunCompletion.label'))
    .toBe('Registro de producción completada');
});
