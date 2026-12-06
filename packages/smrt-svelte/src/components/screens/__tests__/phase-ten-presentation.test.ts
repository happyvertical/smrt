import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ExportLimitError } from '../../import-export/collection-adapter.js';
import type { ImportExportField } from '../../import-export/types.js';
import { withScreenRecordPresentation } from '../record-presentation.js';
import type { ScreenCollectionDefinition, ScreenRecord } from '../types.js';
import Harness from './phase-ten-presentation.fixture.svelte';

const spanish = {
  locale: 'es',
  messages: {
    'catalog.models.Widget.label': 'Pieza',
    'catalog.models.Widget.plural_label': 'Piezas',
    'ui.command_palette.create': 'Crear',
    'ui.command_palette.new_model': 'Crear {model}',
    'ui.command_palette.modifier_shift': 'Mayús',
    'ui.importExport.export.done': 'Archivo {filename} ({rows}/{columns})',
    'ui.importExport.export.limit': 'Límite {limit}',
    'ui.screens.policy_mismatch':
      'Política {policyObject} distinta de {screenObject}',
    'ui.screens.reference_search': 'Buscar {name}',
    'ui.screens.no': 'No (ES)',
    'ui.screens.yes': 'Sí',
    'fixture.status.active': 'Activo',
    'fixture.fallback': 'Contacto sin nombre',
  },
};
const english = { locale: 'en', messages: {} };

it('reranks an already-open palette and localizes both shortcut captions without changing ARIA', async () => {
  const navigate = vi.fn();
  const view = render(Harness, { snapshot: english, navigate });
  const trigger = screen.getByRole('button', { name: 'Search' });
  expect(trigger.querySelector('kbd')).toHaveTextContent('Shift+K');
  await userEvent.click(trigger);
  const dialog = screen.getByRole('dialog');
  const original = await within(dialog).findByRole('option', {
    name: /New widget/,
  });
  const box = within(dialog).getByRole('combobox');
  expect(
    within(dialog).getByRole('group', { name: 'Create' }),
  ).toContainElement(original);
  expect(within(dialog).getByText('Shift+P')).toBeInTheDocument();
  await view.rerender({ snapshot: spanish });
  expect(screen.getByRole('dialog')).toBe(dialog);
  const localized = within(dialog).getByRole('option', { name: /Crear pieza/ });
  expect(localized.id).toBe(original.id);
  expect(within(dialog).getByRole('group', { name: 'Crear' })).toContainElement(
    localized,
  );
  expect(within(dialog).getByText('Mayús+P')).toBeInTheDocument();
  expect(trigger.querySelector('kbd')).toHaveTextContent('Mayús+K');
  expect(trigger).toHaveAttribute('aria-keyshortcuts', 'Shift+K');
  expect(within(dialog).getByText('Authored {SKU}')).toBeInTheDocument();
  await userEvent.type(box, 'pieza');
  const result = within(dialog).getByRole('option', { name: /Crear pieza/ });
  expect(box).toHaveAttribute('aria-activedescendant', result.id);
  await userEvent.keyboard('{Enter}');
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/widgets/new');
});

const exportFields: ImportExportField[] = [
  {
    name: 'name',
    label: 'Name',
    type: 'text',
    required: false,
    importable: false,
    exportable: true,
  },
];

it('relocalizes retained export success and owned limits without repeating either request', async () => {
  const loadRows = vi
    .fn()
    .mockResolvedValueOnce([{ name: 'Literal {SKU}' }])
    .mockRejectedValueOnce(new ExportLimitError(7));
  const ondownload = vi.fn();
  const view = render(Harness, {
    snapshot: english,
    io: {
      mode: 'export',
      fields: exportFields,
      filename: 'literal',
      loadRows,
      ondownload,
    },
  });
  await userEvent.click(screen.getByRole('button', { name: /Export 1/ }));
  await screen.findByText(/literal.csv/);
  await view.rerender({ snapshot: spanish });
  expect(
    await screen.findByText('Archivo literal.csv (1/1)'),
  ).toBeInTheDocument();
  expect(loadRows).toHaveBeenCalledOnce();
  expect(ondownload).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole('button', { name: /Export 1/ }));
  expect(await screen.findByText('Límite 7')).toBeInTheDocument();
  await view.rerender({ snapshot: english });
  expect(await screen.findByRole('alert')).not.toHaveTextContent('Límite');
  expect(loadRows).toHaveBeenCalledTimes(2);
  expect(ondownload).toHaveBeenCalledOnce();
});

const people: ScreenCollectionDefinition = {
  objectRef: '@fixture/catalog:Person',
  className: 'Person',
  name: 'people',
  displayLabelField: 'name',
  displayLabelProjection: {
    via: 'profile',
    field: 'name',
    fallback: 'Unnamed',
    fallbackKey: 'fixture.fallback',
  },
  fields: { id: { type: 'text' }, name: { type: 'text' } },
};
const definition: ScreenCollectionDefinition = {
  objectRef: '@fixture/catalog:Task',
  className: 'Task',
  label: 'API Keys',
  singularLabel: 'API Key',
  fields: {
    id: { type: 'text' },
    personId: { type: 'foreignKey', label: 'API Owner' },
    enabled: { type: 'boolean' },
    status: {
      type: 'text',
      enum: ['active'],
      enumLabelKeys: { active: 'fixture.status.active' },
    },
  },
  relationships: [
    { field: 'personId', kind: 'foreignKey', relatedCollection: 'people' },
  ],
};

it('resolves attested labels in the existing picker and formats read-only fields in the active locale', async () => {
  const row = { id: 'proved', name: 'Unnamed' };
  const proved = withScreenRecordPresentation(row, {
    data: row,
    presentation: { displayLabel: { isFallback: true } },
  });
  const authored = { id: 'authored', name: 'Unnamed' };
  const get = vi.fn(async () => proved);
  const search = vi.fn(async () => ({
    hasMore: false,
    rows: [proved, authored],
  }));
  const save = vi.fn();
  render(Harness, {
    snapshot: spanish,
    edit: {
      definition,
      policy: {
        objectRef: definition.objectRef,
        fields: {
          enabled: { visibility: 'basic', readOnly: true },
          status: { visibility: 'basic', readOnly: true },
          personId: { visibility: 'basic' },
        },
      },
      references: {
        people: {
          definition: people,
          source: { list: async () => [], get, search },
        },
      },
      record: {
        id: 'one',
        personId: 'proved',
        enabled: true,
        status: 'active',
      } satisfies ScreenRecord,
      onsubmit: save,
    },
  });
  expect(
    screen.getByRole('heading', { name: 'Edit API Key' }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText('Enabled')).toHaveValue('Sí');
  expect(screen.getByLabelText('Status')).toHaveValue('Activo');
  expect(
    await screen.findByDisplayValue('Contacto sin nombre'),
  ).toBeInTheDocument();
  const picker = screen.getByRole('combobox', { name: 'API Owner' });
  await userEvent.click(picker);
  expect(
    await screen.findByRole('option', { name: 'Contacto sin nombre' }),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole('option', { name: 'Unnamed' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(save.mock.calls[0][0]).toEqual({ personId: 'authored' });
});

it.each([
  'detail',
  'list',
  'edit',
] as const)('keeps the %s policy guard closed with a blank mismatch caption', async (surface) => {
  const definition: ScreenCollectionDefinition = {
    objectRef: '@fixture/catalog:Report',
    className: 'Report',
    fields: { note: { type: 'text' } },
    displayLabelField: 'note',
  };
  const value = 'Authored record note';
  const record = { id: 'record-1', note: value };
  const fields = { note: { visibility: 'basic' as const } };
  const policy = { objectRef: '@fixture/catalog:Other', fields };
  const onsubmit = vi.fn();
  const viewProps = {
    definition,
    policy,
    ...{
      detail: { record },
      list: { rows: [record] },
      edit: { record, onsubmit },
    }[surface],
  };
  const view = render(Harness, {
    snapshot: spanish,
    [surface]: viewProps,
  });
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Política @fixture/catalog:Other distinta de @fixture/catalog:Report',
  );

  await view.rerender({
    snapshot: {
      ...spanish,
      messages: { ...spanish.messages, 'ui.screens.policy_mismatch': '' },
    },
  });
  expect.soft(screen.queryByRole('alert')).toHaveTextContent(/^$/);
  expect.soft(screen.queryByText(value)).toBeNull();
  expect.soft(screen.queryByDisplayValue(value)).toBeNull();
  expect.soft(view.container.querySelector('form, table')).toBeNull();
  expect.soft(onsubmit).not.toHaveBeenCalled();

  await view.rerender({
    [surface]: {
      ...viewProps,
      policy: { objectRef: definition.objectRef, fields },
    },
  });
  expect(screen.queryByRole('alert')).toBeNull();
  if (surface === 'edit') {
    expect(screen.getByDisplayValue(value)).toBeInTheDocument();
  } else {
    expect(screen.getAllByText(value).length).toBeGreaterThan(0);
  }
});

it('renders the current owned mismatch text and retains literal list action names', async () => {
  const view = render(Harness, {
    snapshot: spanish,
    list: {
      definition,
      rows: [],
      title: 'HTTP Access Keys',
      policy: { objectRef: '@fixture/catalog:Other', fields: {} },
    },
  });
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Política @fixture/catalog:Other distinta de @fixture/catalog:Task',
  );
  await view.rerender({
    list: {
      definition,
      title: 'HTTP Access Keys',
      rows: [{ id: 'visible' }],
      oncreate: vi.fn(),
    },
  });
  expect(
    screen.getByRole('button', { name: 'New API Key' }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('searchbox', { name: 'Search HTTP Access Keys' }),
  ).toBeInTheDocument();
});
