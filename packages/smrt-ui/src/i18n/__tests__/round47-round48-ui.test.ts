import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PdfEngineUnavailableError } from '../../components/display/pdf-types.js';
import { messageCatalog } from '../catalog.js';
import { createI18nContext } from '../context.svelte.js';
import Harness from './Round47UiHarness.svelte';

function snapshot(locale: 'en' | 'es', edits: Record<string, string> = {}) {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((item) => item.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
      ...edits,
    },
  };
}

it('uses complete localized currency diagnostics while retaining the sanitized actual code', () => {
  const store = createI18nContext(snapshot('es'));
  const { container } = render(Harness, { props: { store, view: 'currency' } });
  const [empty, nonString, actual, valid] = container.querySelectorAll(
    '[data-smrt-component="CurrencyDisplay"]',
  );
  expect.soft(empty).toHaveTextContent('El código de moneda está vacío.');
  expect
    .soft(nonString)
    .toHaveTextContent('El código de moneda debe ser texto.');
  expect(empty).toHaveClass('smrt-currency-display__invalid');
  expect(nonString).toHaveClass('smrt-currency-display__invalid');
  expect(actual?.textContent?.trim()).toBe(
    'Código de moneda no válido: BAD\\u{1F600}',
  );
  expect(valid?.textContent?.trim()).toBe(
    new Intl.NumberFormat('es', {
      style: 'currency',
      currency: 'EUR',
      currencyDisplay: 'code',
    }).format(123.45),
  );
});

it('localizes only visible percentages with original precision, branches and numeric state', async () => {
  const store = createI18nContext(snapshot('en'));
  const { container, rerender } = render(Harness, {
    props: { store, view: 'progress' },
  });
  function verify(locale: string, overlay: number) {
    const overlayRoot = container.querySelector(
      '[data-smrt-component="LoadingOverlay"]',
    );
    expect(overlayRoot).toHaveTextContent('Caller loading');
    expect(
      overlayRoot?.querySelector<HTMLElement>('[data-smrt-part="indicator"]')
        ?.style.width,
    ).toBe(`${overlay}%`);
    expect
      .soft(overlayRoot?.querySelector('[data-smrt-part="value"]')?.textContent)
      .toBe(
        new Intl.NumberFormat(locale, {
          style: 'percent',
          maximumFractionDigits: 4,
        }).format(overlay / 100),
      );
    const rounded = new Intl.NumberFormat(locale, { style: 'percent' }).format(
      0.13,
    );
    for (const label of ['Caller linear', 'Caller circular']) {
      const progress = screen.getByRole('progressbar', { name: label });
      expect.soft(progress.textContent?.trim()).toBe(rounded);
      expect(progress).toHaveAttribute('aria-valuemin', '10');
      expect(progress).toHaveAttribute('aria-valuemax', '50');
      expect(progress).toHaveAttribute('aria-valuenow', '15');
    }
    expect(
      screen
        .getByRole('progressbar', { name: 'Caller linear' })
        .querySelector<HTMLElement>('[data-smrt-part="indicator"]')?.style
        .width,
    ).toBe('12.5%');
    expect(
      screen
        .getByRole('progressbar', { name: 'Caller circular' })
        .querySelector<SVGElement>('[data-smrt-part="indicator"]')
        ?.style.getPropertyValue('--smrt-progress-value'),
    ).toBe('12.5');
    expect(
      screen.getByRole('progressbar', { name: 'Caller pending' }),
    ).not.toHaveAttribute('aria-valuenow');
    expect(
      screen
        .getByRole('progressbar', { name: 'Caller pending' })
        .textContent?.trim(),
    ).toBe('');
    expect(
      screen
        .getByRole('progressbar', { name: 'Caller hidden' })
        .textContent?.trim(),
    ).toBe('');
    const roundedRoot = screen.getByTestId('rounded-progress');
    expect
      .soft(roundedRoot.querySelector('[data-smrt-part="label"]')?.textContent)
      .toBe(rounded);
    expect(within(roundedRoot).getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '5',
    );
    expect(within(roundedRoot).getByRole('progressbar')).toHaveAttribute(
      'aria-valuemax',
      '40',
    );
    expect(
      roundedRoot.querySelector<HTMLElement>('[data-smrt-part="indicator"]')
        ?.style.width,
    ).toBe('12.5%');
    expect(
      screen
        .getByTestId('near-zero-progress')
        .querySelector('[data-smrt-part="label"]')?.textContent,
    ).toBe(new Intl.NumberFormat(locale, { style: 'percent' }).format(0));
    expect(screen.getByTestId('raw-progress')).toHaveTextContent('5 / 40');
    expect(
      within(screen.getByTestId('named-progress')).getByRole('progressbar', {
        name: 'Caller bar',
      }),
    ).toBeTruthy();
  }
  verify('en', 12.5);
  store.snapshot = snapshot('es');
  await tick();
  verify('es', 12.5);
  await rerender({ overlayProgress: 12.3456 });
  verify('es', 12.3456);
  await rerender({ overlayProgress: 0 });
  expect(
    container.querySelector(
      '[data-smrt-component="LoadingOverlay"] [data-smrt-part="value"]',
    ),
  ).toBeNull();
});

it('binds every finite sort caption and confidence announcement to the rendered controls', async () => {
  const store = createI18nContext(snapshot('en'));
  render(Harness, { props: { store, view: 'sort-confidence' } });
  for (const locale of ['en', 'es'] as const) {
    store.snapshot = snapshot(locale);
    await tick();
    const select = screen.getByRole<HTMLSelectElement>('combobox', {
      name: locale === 'en' ? 'Sort by' : 'Ordenar por',
    });
    expect(select.value).toBe('when:desc');
    expect(
      Array.from(select.options).map(({ value, text }) => [value, text]),
    ).toEqual([
      [
        'when:desc',
        locale === 'en'
          ? 'Caller Date, newest first'
          : 'Caller Date, más recientes primero',
      ],
      [
        'when:asc',
        locale === 'en'
          ? 'Caller Date, oldest first'
          : 'Caller Date, más antiguos primero',
      ],
      [
        'count:desc',
        locale === 'en'
          ? 'Caller Count, highest first'
          : 'Caller Count, mayores primero',
      ],
      [
        'count:asc',
        locale === 'en'
          ? 'Caller Count, lowest first'
          : 'Caller Count, menores primero',
      ],
      ['name:asc', 'Caller Name, A–Z'],
      ['name:desc', 'Caller Name, Z–A'],
    ]);
    expect(
      screen.getByRole('button', {
        name:
          locale === 'en'
            ? 'Sort by Caller Header, ascending'
            : 'Ordenar por Caller Header, ascendente',
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', {
        name:
          locale === 'en'
            ? 'Sort by Caller Link, descending'
            : 'Ordenar por Caller Link, descendente',
      }),
    ).toHaveAttribute('href', '/list?sort=title&dir=desc');
    const levels = [
      ['high', 'alta', 80],
      ['medium', 'media', 50],
      ['low', 'baja', 49],
    ] as const;
    for (const [en, es, value] of levels) {
      const meter = screen.getByRole('meter', { name: `Caller ${en}` });
      const formatted = new Intl.NumberFormat(locale, {
        style: 'percent',
      }).format(value / 100);
      expect(meter).toHaveAttribute(
        'aria-valuetext',
        locale === 'en'
          ? `${en} confidence (${formatted})`
          : `Confianza ${es} (${formatted})`,
      );
      expect(meter).toHaveAttribute('aria-valuenow', String(value));
    }
  }
});

describe('DocumentViewer accessible name ownership', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  function adapters(kind: 'image/png' | 'application/pdf') {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:ui-test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    return {
      fetch: vi.fn(
        async () =>
          new Response('document bytes', { headers: { 'content-type': kind } }),
      ),
      openPdf: vi.fn(async () => ({
        pages: 1,
        renderPage: vi.fn(async () => ({ width: 600, height: 800 })),
        destroy: vi.fn(async () => undefined),
      })),
    };
  }
  it.each([
    'image/png',
    'application/pdf',
  ] as const)('uses the explicit outer region while keeping the original document label for %s', async (mimeType) => {
    const store = createI18nContext(
      snapshot('en', { 'ui.document_viewer.region': 'Edited stock label' }),
    );
    const reader = adapters(mimeType);
    const viewer = {
      src: '/viewer',
      mimeType,
      label: 'Raw doc {SKU}',
      ...reader,
    };
    const { container, rerender } = render(Harness, {
      props: { store, view: 'viewer', viewer },
    });
    const root = container.querySelector(
      '[data-smrt-component="DocumentViewer"]',
    );
    await waitFor(() => expect(root).toHaveAttribute('data-state', 'ready'));
    expect(root).toHaveAttribute('aria-label', viewer.label);
    const override = 'ui.document_viewer.region';
    await rerender({ viewer: { ...viewer, labels: { region: override } } });
    await waitFor(() => expect(root).toHaveAttribute('data-state', 'ready'));
    const reads = reader.fetch.mock.calls.length;
    store.snapshot = snapshot('es');
    await tick();
    expect.soft(root).toHaveAttribute('aria-label', override);
    if (mimeType === 'image/png')
      expect(screen.getByRole('img', { name: viewer.label })).toBeTruthy();
    else
      expect(container.querySelector('canvas')).toHaveAttribute(
        'aria-label',
        'Raw doc {SKU}, página 1',
      );
    expect(reader.fetch).toHaveBeenCalledTimes(reads);
    await rerender({ viewer: { ...viewer, labels: { region: '' } } });
    expect.soft(root).toHaveAttribute('aria-label', '');
  });
  it('uses only stock captions for a nullish region fallback and internal failures', async () => {
    const store = createI18nContext(snapshot('en'));
    const reader = adapters('application/pdf');
    reader.openPdf.mockRejectedValueOnce(
      new PdfEngineUnavailableError('Opaque provider detail'),
    );
    const viewer = {
      src: '/viewer',
      mimeType: 'application/pdf',
      label: undefined as unknown as string,
      ...reader,
    };
    const { container, rerender } = render(Harness, {
      props: { store, view: 'viewer', viewer },
    });
    const root = container.querySelector(
      '[data-smrt-component="DocumentViewer"]',
    );
    await waitFor(() =>
      expect(root).toHaveAttribute('data-state', 'unsupported'),
    );
    expect.soft(root).toHaveAttribute('aria-label', 'Document');
    store.snapshot = snapshot('es');
    await tick();
    expect.soft(root).toHaveAttribute('aria-label', 'Documento');
    expect(screen.getByRole('status').textContent).toBe(
      snapshot('es').messages['ui.document_viewer.unsupported'],
    );
    expect(container).not.toHaveTextContent('Opaque provider detail');
    expect(reader.fetch).toHaveBeenCalledOnce();
    reader.openPdf.mockRejectedValueOnce(new Error('Opaque provider detail'));
    await rerender({ viewer: { ...viewer, src: '/different' } });
    await waitFor(() => expect(root).toHaveAttribute('data-state', 'failed'));
    expect(screen.getByRole('alert').textContent).toBe(
      snapshot('es').messages['ui.document_viewer.failed'],
    );
    expect(container).not.toHaveTextContent('Opaque provider detail');
  });
});

it('keeps adjacent slider readouts precise in both locales without changing native form data', async () => {
  const store = createI18nContext(snapshot('en'));
  const rangeChanged = vi.fn();
  const { container } = render(Harness, {
    props: { store, view: 'slider', rangeChanged },
  });
  const form = container.querySelector('form');
  if (!form) throw new Error('Missing native form');
  const initial = Object.fromEntries(new FormData(form));
  expect(initial).toMatchObject({
    threshold: '1.0001',
    'scale[min]': '1.0001',
    'scale[max]': '1.0002',
  });
  const unit = ' mm';
  for (const locale of ['en', 'es'] as const) {
    store.snapshot = snapshot(locale);
    await tick();
    const decimal = locale === 'en' ? '.' : ',';
    const low = `1${decimal}0001${unit}`;
    const high = `1${decimal}0002${unit}`;
    const single = screen.getByRole('slider', { name: 'Caller threshold' });
    const range = screen.getByRole('group', { name: 'Caller scale' });
    expect.soft(single).toHaveAttribute('aria-valuetext', low);
    expect
      .soft(within(range).getByRole('slider', { name: 'Caller min' }))
      .toHaveAttribute('aria-valuetext', low);
    expect
      .soft(within(range).getByRole('slider', { name: 'Caller max' }))
      .toHaveAttribute('aria-valuetext', high);
    expect
      .soft(range.querySelector('output')?.textContent)
      .toBe(`${low} – ${high}`);
    expect
      .soft(
        single
          .closest('[data-smrt-component="Slider"]')
          ?.querySelector('output')?.textContent,
      )
      .toBe(low);
    expect(single).toHaveAttribute('min', '1.0001');
    expect(single).toHaveAttribute('max', '1.0011');
    expect(single).toHaveAttribute('step', '0.0001');
    expect(single).toHaveValue('1.0001');
    expect(
      screen.getByRole('slider', { name: 'Caller formatted' }),
    ).toHaveAttribute('aria-valuetext', '{SKU} 1.0002');
    expect
      .soft(screen.getByRole('slider', { name: 'Caller small' }))
      .toHaveAttribute(
        'aria-valuetext',
        new Intl.NumberFormat(locale, {
          notation: 'scientific',
          maximumSignificantDigits: 21,
        }).format(1.12e-101),
      );
    expect(Object.fromEntries(new FormData(form))).toEqual(initial);
    expect(rangeChanged).not.toHaveBeenCalled();
  }
  await fireEvent.input(screen.getByRole('slider', { name: 'Caller max' }), {
    target: { value: '1.0003' },
  });
  expect(rangeChanged).toHaveBeenCalledExactlyOnceWith({
    min: 1.0001,
    max: 1.0003,
  });
  expect(new FormData(form).get('scale[max]')).toBe('1.0003');
});
