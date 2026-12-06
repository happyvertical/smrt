import { render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import * as controlInteraction from '../../components/forms/control-interaction.js';
import { playgroundSpanishMessages } from '../../i18n/catalog.playground.es.js';
import PreviewLocaleHarness from './PreviewLocaleHarness.svelte';

vi.mock(
  '../../components/data/__fixtures__/DataTableConformanceFixture.js',
  async (importOriginal) => {
    const source =
      await importOriginal<
        typeof import('../../components/data/__fixtures__/DataTableConformanceFixture.js')
      >();
    return {
      ...source,
      dataTableConformanceColumns: source.dataTableConformanceColumns.map(
        (column) => ({
          ...column,
          id: column.id === 'action' ? 'custom-fixture' : column.id,
          label: ['account', 'team', 'action'].includes(column.id)
            ? 'Team'
            : column.label,
          headerPath: column.headerPath?.map((header) => ({
            ...header,
            label: 'Performance',
          })),
        }),
      ),
    };
  },
);

const en = { locale: 'en', messages: {} };
const es = {
  locale: 'es',
  messages: Object.fromEntries(
    playgroundSpanishMessages.map(({ key, template }) => [key, template]),
  ),
};

it('retains a native capture submission and persistent toast while changing locale', async () => {
  const user = userEvent.setup();
  const view = render(PreviewLocaleHarness, {
    props: { mode: 'retained', snapshot: en },
  });
  const capture = view.container.querySelector(
    '[data-smrt-component="CapturePreview"]',
  )!;
  const form = capture.querySelector('form')!;
  const literal = document.createElement('input');
  literal.name = 'attachment_note';
  literal.value = 'Literal (empty file) {SKU}';
  const file = document.createElement('input');
  file.type = 'file';
  file.name = 'receipt';
  form.append(file, literal);
  await user.click(
    within(capture as HTMLElement).getByRole('button', { name: 'Submit' }),
  );
  await user.click(screen.getByRole('button', { name: 'Show toast' }));
  const submitted = form.querySelector(
    '[role="status"][data-smrt-part="status"]',
  )!;
  expect(submitted).toHaveTextContent('receipt: (empty file) 0 B');
  expect(submitted).toHaveTextContent(
    'attachment_note: Literal (empty file) {SKU}',
  );
  const toast = await screen.findByText('Settings saved');
  await view.rerender({ snapshot: es });
  expect.soft(submitted).toHaveTextContent('receipt: (archivo vacío) 0 B');
  expect(submitted).toHaveTextContent(
    'attachment_note: Literal (empty file) {SKU}',
  );
  expect.soft(toast).toHaveTextContent('Configuración guardada');
  await view.rerender({ snapshot: en });
  expect(submitted).toHaveTextContent('receipt: (empty file) 0 B');
  expect(toast).toHaveTextContent('Settings saved');
});

it('uses stock column/group identities and keeps unmapped supplied captions literal', () => {
  render(PreviewLocaleHarness, {
    props: { mode: 'conformance', snapshot: es },
  });
  const table = within(
    document.querySelector<HTMLElement>(
      '[aria-labelledby="manual-fixture-title"]',
    )!,
  );
  for (const caption of [
    'Cuenta',
    'Equipo',
    'Team',
    'Dimensiones',
    'Rendimiento',
  ]) {
    expect
      .soft(table.queryAllByRole('columnheader', { name: caption }), caption)
      .toHaveLength(1);
  }
  expect(table.getByText('Subscription revenue')).toBeInTheDocument();
});

it('preserves conformance emphasis and complete copy across locales', async () => {
  const view = render(PreviewLocaleHarness, {
    props: { mode: 'conformance', snapshot: en },
  });
  const conformance = within(
    screen.getByRole('region', { name: 'Every supported DataTable surface' }),
  );
  const first = conformance.getAllByRole('listitem')[0];
  expect(first.querySelector('strong')).toHaveTextContent(
    'Semantic interaction:',
  );
  expect(first).toHaveTextContent(
    'Semantic interaction: caption, rowKey, selection, keyboard row actions',
  );
  expect(screen.getByText('Sort: none')).toBeInTheDocument();

  await view.rerender({ snapshot: es });
  expect(first.querySelector('strong')).toHaveTextContent(
    'Interacción semántica:',
  );
  expect(first).toHaveTextContent(
    'Interacción semántica: título, rowKey, selección y acciones de fila con el teclado',
  );
  expect(screen.getByText('Orden: Ninguno')).toBeInTheDocument();

  await view.rerender({
    snapshot: {
      locale: 'es',
      messages: {
        'ui.playground.semantic_interaction_caption_rowkey_selection_keyboard_row_actions':
          'Texto con <em>etiquetas literales</em>',
      },
    },
  });
  expect(first).toHaveTextContent('Texto con <em>etiquetas literales</em>');
  expect(first.querySelector('strong, em')).toBeNull();
});

it('renders a staged-command denial reason literally and only uses stock text when missing', async () => {
  const user = userEvent.setup();
  const factory = controlInteraction.createControlInteractionRegistry;
  const registry = factory({
    policy: () => ({ allowed: false, reason: 'Caller {SKU} <img>' }),
  });
  const execute = registry.execute.bind(registry);
  const result = vi.spyOn(registry, 'execute');
  const create = vi
    .spyOn(controlInteraction, 'createControlInteractionRegistry')
    .mockReturnValueOnce(registry);
  try {
    const view = render(PreviewLocaleHarness, {
      props: { mode: 'interactive', snapshot: es },
    });
    const stage = screen.getByRole('button', { name: 'Preparar volumen 72' });
    const status = view.container.querySelector(
      '[aria-live="polite"][data-smrt-part="status"]',
    )!;
    await user.click(stage);
    await waitFor(() =>
      expect(status.textContent).toContain('Caller {SKU} <img>'),
    );
    expect(view.container.querySelector('img')).toBeNull();
    expect(
      registry.get({ formId: 'foundation-demo', controlId: 'volume' })?.state
        .staged,
    ).toBeUndefined();
    result.mockImplementationOnce(async (...args) => {
      const denied = await execute(...args);
      return { ...denied, reason: undefined };
    });
    await user.click(stage);
    await waitFor(() =>
      expect(status.textContent).toContain('Comando rechazado.'),
    );
  } finally {
    create.mockRestore();
    result.mockRestore();
  }
});
