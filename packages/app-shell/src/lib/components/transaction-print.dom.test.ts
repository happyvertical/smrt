import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { TransactionDocument } from '#lib/ui/transaction-document.js';
import Harness from '../../i18n/__tests__/AcceptedFindingsHarness.svelte';
import { spanishMessages } from '../../i18n/spanish.js';
import TransactionPrint from './TransactionPrint.svelte';

let target: HTMLDivElement;
let instance: ReturnType<typeof mount>;
const paperHrefs = {
  a4: '/m/Order/known-id/print?paper=a4',
  letter: '/m/Order/known-id/print?paper=letter',
};

async function render(
  transaction: TransactionDocument,
  locale: 'en' | 'es' = 'en',
) {
  target = document.createElement('div');
  document.body.append(target);
  instance = mount(Harness, {
    target,
    props: {
      store: createI18nContext({
        locale,
        messages: locale === 'es' ? spanishMessages : {},
      }),
      component: TransactionPrint as Component<Record<string, unknown>>,
      viewProps: {
        document: transaction,
        kind: transaction.kind,
        issues: transaction.issues,
        paper: 'a4',
        paperHrefs,
        backHref: '/m/Order/known-id',
      },
    },
  });
  await tick();
}

afterEach(async () => {
  if (instance) await unmount(instance);
  target?.remove();
  vi.restoreAllMocks();
});

function fixture(): TransactionDocument {
  const amount = { amountMinor: '9007199254740991', currency: 'CAD', scale: 2 };
  return {
    kind: 'invoice',
    id: 'known-id',
    model: 'Invoice',
    title: 'Custom title',
    header: {
      organization: 'Juniper Farm',
      counterparty: 'Maple Store',
      reference: 'INV-415',
      date: '2026-12-14',
    },
    lines: [
      {
        id: 'line-1',
        subject: 'Squash & <fresh>',
        quantity: 1,
        unit: 'case',
        amount,
        unitPrice: amount,
      },
    ],
    totals: { total: amount },
    issues: [],
    printable: true,
    archived: false,
  };
}

it('renders an exact document and paper controls without automatically printing', async () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  await render(fixture());

  expect(target.querySelector('h1')?.textContent).toBe('Draft invoice');
  expect(target.querySelector('main')?.dataset.paper).toBe('a4');
  expect(target.querySelector('a[aria-current]')?.textContent).toBe('A4');
  expect(
    target.querySelector(
      `a[href="${paperHrefs.letter}"][data-sveltekit-reload]`,
    ),
  ).not.toBeNull();
  expect(target.querySelectorAll('thead th[scope="col"]')).toHaveLength(4);
  expect(target.querySelectorAll('tbody tr:has(th[scope="row"])')).toHaveLength(
    1,
  );
  expect(target.querySelector('tbody th')?.textContent).toBe(
    'Squash & <fresh>',
  );
  expect(target.textContent).toContain('Not recorded');
  expect(
    target.querySelector('.smrt-app-shell__transaction-print__total dd')
      ?.textContent,
  ).toBe('CAD\u00a090,071,992,547,409.91');
  expect(
    target.querySelector('.smrt-app-shell__transaction-print__total'),
  ).not.toBeNull();
  expect(target.querySelector('button')?.textContent).toBe('Print or save PDF');
  target.querySelector('button')?.click();
  expect(print).not.toHaveBeenCalled();
});

it('puts the last item and the single total in the same non-repeating table body', async () => {
  const transaction = fixture();
  transaction.lines.push({
    ...transaction.lines[0],
    id: 'line-2',
    subject: 'Last item',
  });
  await render(transaction);

  const first = target.querySelector('tbody');
  expect(first?.querySelector('th')?.textContent).toBe('Squash & <fresh>');
  const closing = first?.nextElementSibling;
  expect(closing?.tagName).toBe('TBODY');
  expect(closing?.querySelector('th[scope="row"]')?.textContent).toBe(
    'Last item',
  );
  expect(
    closing?.querySelector('.smrt-app-shell__transaction-print__total'),
  ).not.toBeNull();
  expect(
    target.querySelectorAll('.smrt-app-shell__transaction-print__total'),
  ).toHaveLength(1);
  expect(target.querySelector('tfoot')).toBeNull();
});

it.each([
  ['sale', 'Resumen de venta'],
  ['order', 'Pedido'],
  ['invoice', 'Borrador de factura'],
  ['purchase-order', 'Borrador de orden de compra'],
] as const)('names the %s document in Spanish', async (kind, heading) => {
  await render({ ...fixture(), kind }, 'es');
  expect(target.querySelector('h1')?.textContent).toBe(heading);
  expect(target.querySelector('button')?.textContent).toBe(
    'Imprimir o guardar PDF',
  );
});

it('shows localized blocked reasons without exposing the partial sheet', async () => {
  await render(
    { ...fixture(), printable: false, issues: ['lines-unavailable'] },
    'es',
  );
  expect(target.querySelector('article, table, button')).toBeNull();
  expect(target.textContent).not.toContain('Juniper Farm');
  expect(target.querySelector('li')?.textContent).toContain(
    'Tu cuenta no tiene acceso a la lista completa de partidas.',
  );
});

it.each([
  ['invoice', 'en', 'Invoice'],
  ['purchase-order', 'en', 'Purchase order'],
  ['invoice', 'es', 'Factura'],
  ['purchase-order', 'es', 'Orden de compra'],
] as const)('names the issued %s in %s', async (kind, locale, heading) => {
  await render({ ...fixture(), kind, issued: true }, locale);
  expect(target.querySelector('h1')?.textContent).toBe(heading);
});
