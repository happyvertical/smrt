import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, vi } from 'vitest';
import { deriveScreenFields } from '../../components/screens/fields.js';
import {
  resolveShellConfig,
  resolveShellPanelLabel,
} from '../../components/workspace/admin-shell/settings.js';
import ModelHarness from './package-localization-harness.svelte';
import FormatHarness from './semantic-format-harness.svelte';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

import { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { expect, it } from 'vitest';
import {
  BROWSER_AI_MODULE_META,
  BROWSER_AI_UI_SLOTS,
} from '../../browser-ai/ui.js';
import {
  createModelProviders,
  createNavigationProvider,
} from '../../components/command-palette/providers.js';
import { messageCatalog } from '../catalog.js';

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});
it('localizes lazy browser AI metadata without loading components', () => {
  const es = snapshot('es').messages;
  expect(es[BROWSER_AI_MODULE_META.displayNameKey!]).toBe('IA del navegador');
  for (const slot of Object.values(BROWSER_AI_UI_SLOTS)) {
    expect(es[slot.labelKey!]).toBeTruthy();
    expect(es[slot.descriptionKey!]).toBeTruthy();
  }
});
it('follows locale switches in generated palette groups and model actions, preserving supplied labels', () => {
  const store = new I18nStore(snapshot('es'));
  const nav = createNavigationProvider({ translate: store.t });
  const manifest = {
    objects: {
      '@test/models:Invoice': {
        className: 'Invoice',
        collection: 'invoices',
        decoratorConfig: { api: { include: ['list', 'get', 'create'] } },
      },
    },
  };
  const providers = createModelProviders({ manifest, translate: store.t });
  expect(nav.label).toBe('Ir a');
  expect(providers[0].label).toBe('Crear');
  expect(providers[1].label).toBe('Registros');
  const own = createNavigationProvider({
    label: 'Caller group',
    translate: store.t,
  });
  expect(own.label).toBe('Caller group');
  store.snapshot = snapshot('en');
  expect(nav.label).toBe('Go to');
  expect(providers[0].label).toBe('Create');
  expect(providers[1].label).toBe('Records');
  expect(own.label).toBe('Caller group');
});

it('reactively formats history, activity and overview values and preserves an explicit equal title', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const rendered = render(FormatHarness);
  const history = screen.getByTestId('history');
  const activity = screen.getByTestId('activity');
  const before = history.querySelector('time')?.textContent;
  expect(before).toBe(new Date('2026-10-01T12:00:00Z').toLocaleString('es'));
  expect(activity.querySelector('time')?.textContent).toContain('hace');
  expect(await screen.findByText('1.234.567,89')).toBeTruthy();
  expect(
    screen.getByRole('heading', { name: 'Registros de Order' }),
  ).toBeTruthy();
  await fireEvent.click(
    screen.getByRole('button', { name: 'Configurar Registros de Order' }),
  );
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('textbox', { name: 'Título' })).toHaveValue(
    'Registros de Order',
  );
  await fireEvent.input(
    within(dialog).getByRole('spinbutton', { name: 'Filas' }),
    { target: { value: '10' } },
  );
  await fireEvent.click(
    within(dialog).getByRole('button', { name: 'Guardar' }),
  );
  expect(
    screen.getByRole('heading', { name: 'Registros de Order' }),
  ).toBeTruthy();
  expect(
    rendered.component
      .inspectOverview()
      .document.widgets.find((w) => w.id === 'records')?.titleKey,
  ).toBe('ui.overview.section_records');
  expect(
    JSON.stringify(rendered.component.inspectOverview().override),
  ).not.toContain('Registros de Order');
  await fireEvent.click(
    screen.getByRole('button', { name: 'Custom equal title' }),
  );
  expect(screen.getByRole('heading', { name: 'Order records' })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  expect(history.querySelector('time')?.textContent).toBe(
    new Date('2026-10-01T12:00:00Z').toLocaleString('en'),
  );
  expect(activity.querySelector('time')?.textContent).toContain('ago');
  expect(await screen.findByText('1,234,567.89')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Order records' })).toBeTruthy();
});
it('localizes only explicitly keyed code field metadata and preserves policy or host copy even when equal', () => {
  const store = new I18nStore({
    locale: 'es',
    messages: {
      'app.field.label': 'Nombre',
      'app.field.help': 'Ayuda',
      'content.fields.Content.title.label': 'Título',
    },
  });
  const definition = {
    objectRef: '@happyvertical/smrt-content:Content',
    className: 'Content',
    fields: {
      title: {
        type: 'text' as const,
        description: 'Code help',
        descriptionKey: 'app.field.help',
        ui: { basic: true },
      },
    },
  };
  const options = {
    mode: 'view' as const,
    translate: store.t,
    hasMessage: store.hasMessage,
  };
  expect(deriveScreenFields(definition, null, options)[0]).toMatchObject({
    label: 'Título',
    help: 'Ayuda',
  });
  expect(
    deriveScreenFields(
      {
        ...definition,
        fields: { title: { ...definition.fields.title, labelKey: null } },
      },
      null,
      options,
    )[0]?.label,
  ).toBe('Title');
  const own = {
    objectRef: definition.objectRef,
    fields: {
      title: {
        visibility: 'basic' as const,
        label: 'Title',
        help: 'Code help',
      },
    },
  };
  expect(deriveScreenFields(definition, own, options)[0]).toMatchObject({
    label: 'Title',
    help: 'Code help',
  });
  expect(
    deriveScreenFields(
      {
        ...definition,
        fields: { title: { ...definition.fields.title, label: 'Title' } },
      },
      null,
      options,
    )[0]?.label,
  ).toBe('Title');
  const keyed = {
    ...own,
    fields: {
      title: {
        ...own.fields.title,
        labelKey: 'app.field.label',
        helpKey: 'app.field.help',
      },
    },
  };
  expect(deriveScreenFields(definition, keyed, options)[0]).toMatchObject({
    label: 'Nombre',
    help: 'Ayuda',
  });
  expect(
    deriveScreenFields(
      {
        ...definition,
        fields: {
          title: { ...definition.fields.title, labelKey: 'app.unknown' },
        },
      },
      null,
      options,
    )[0]?.label,
  ).toBe('Title');
});
it('localizes default panel provenance and leaves equal caller labels untouched', () => {
  const store = new I18nStore(snapshot('es'));
  const defaults = resolveShellConfig();
  expect(resolveShellPanelLabel(defaults.panels.top, store.t)).toBe(
    'Encabezado',
  );
  const custom = resolveShellConfig({ top: { label: 'Header' } });
  expect(custom.panels.top.labelKey).toBeUndefined();
  expect(resolveShellPanelLabel(custom.panels.top, store.t)).toBe('Header');
});
it('renders own keyed model errors reactively and keeps raw caller details escaped', async () => {
  const error = Object.assign(new Error('Download cancelled'), {
    messageKey: 'ui.browser_ai.download_cancelled',
  });
  const result = render(ModelHarness, {
    snapshot: snapshot('es'),
    loadError: error,
  });
  await fireEvent.click(screen.getByRole('button', { name: 'Cargar modelo' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Descarga cancelada',
  );
  await result.rerender({ snapshot: snapshot('en'), loadError: error });
  expect(screen.getByRole('alert')).toHaveTextContent('Download cancelled');
  cleanup();
  render(ModelHarness, {
    snapshot: snapshot('es'),
    loadError: new Error('<b>Caller engine detail</b>'),
  });
  await fireEvent.click(screen.getByRole('button', { name: 'Cargar modelo' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '<b>Caller engine detail</b>',
  );
  expect(document.querySelector('b')).toBeNull();
});
