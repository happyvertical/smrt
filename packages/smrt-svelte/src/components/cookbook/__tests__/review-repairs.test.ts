import type { Cookbook } from '@happyvertical/smrt-types';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { modelSpanishMessages } from '../../../../../commerce/src/i18n/model-catalog.es.js';
import { modelEnglishMessages } from '../../../../../commerce/src/i18n/model-messages.js';
import { modelPluralSpanishMessages } from '../../../../../commerce/src/i18n/model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from '../../../../../commerce/src/i18n/model-plural-messages.js';
import { messageCatalog } from '../../../i18n/catalog.js';
import type { ScreenCollectionDefinition } from '../../screens/types.js';
import { navTreeFromManifest } from '../../workspace/manifest-nav.js';
import { catalogFromManifests } from '../catalog.js';
import type { CookbookCatalog } from '../types.js';
import Harness from './review-repair-harness.svelte';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() =>
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })),
);
const id = '@happyvertical/smrt-commerce:Customer';
const catalog = catalogFromManifests([
  {
    packageName: '@happyvertical/smrt-commerce',
    objects: {
      Customer: {
        className: 'Customer',
        qualifiedName: id,
        collection: 'customers',
        fields: { customerType: { type: 'text' }, notes: { type: 'text' } },
      },
    },
  },
  {
    packageName: '@happyvertical/smrt-profiles',
    objects: {
      Profile: {
        className: 'Profile',
        qualifiedName: '@happyvertical/smrt-profiles:Profile',
        collection: 'profiles',
        fields: { name: { type: 'text' } },
      },
    },
  },
]);
const book = (): Cookbook => ({
  version: 1,
  recipes: [],
  features: [id, '@happyvertical/smrt-profiles:Profile'],
  policies: [],
});
const snapshot = (locale: string) => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
    ...(locale === 'es' ? modelSpanishMessages : modelEnglishMessages),
    ...(locale === 'es'
      ? modelPluralSpanishMessages
      : modelPluralEnglishMessages),
    'fixture.customer.type':
      locale === 'es' ? 'Tipo de cliente' : 'Customer type',
    'fixture.customer.notes':
      locale === 'es' ? 'Notas del cliente' : 'Customer notes',
  },
});
it('restores production CookbookApp field vocabulary, existing selectors and qualified FK targets en/es/en without mutating canonical fields', async () => {
  const cookbook = {
    ...book(),
    layout: {
      version: 1 as const,
      items: {
        'item:commerce:Customer': { label: 'People', singularLabel: 'Guest' },
        'item:profiles:Profile': {
          label: 'Contacts',
          singularLabel: 'Contact',
        },
      },
    },
  };
  const definition: ScreenCollectionDefinition = {
    objectRef: id,
    className: 'Customer',
    name: 'customers',
    fields: {
      profileId: { type: 'crossPackageRef' },
      name: { type: 'text', writeThrough: 'profileId' },
      customerType: { type: 'text', labelKey: 'fixture.customer.type' },
      notes: {
        type: 'text',
        label: 'Customer notes',
        description: 'Notes for this customer and other customers.',
      },
      unrelated: {
        type: 'text',
        label: 'Caller XML',
        description: 'Caller literal',
      },
    },
    relationships: [
      {
        field: 'profileId',
        kind: 'crossPackageRef',
        relatedCollection: '@happyvertical/smrt-profiles:Profile',
      },
    ],
  };
  const raw = JSON.stringify(definition);
  const view = render(Harness, {
    catalog,
    cookbook,
    definition,
    entryId: 'item:commerce:Customer',
    snapshot: snapshot('en'),
  });
  const projected = () =>
    JSON.parse(screen.getByTestId('projected-fields').textContent!);
  await waitFor(() =>
    expect(projected().fields.profileId.label).toBe('Existing guest'),
  );
  expect(projected().fields.customerType.label).toBe('Guest type');
  await screen.findByText('Guest type');
  await screen.findByText('Existing guest');
  expect(projected().fields.notes.description).toBe(
    'Notes for this customer and other customers.',
  );
  await view.rerender({ snapshot: snapshot('es') });
  await waitFor(() =>
    expect(projected().fields.profileId.label).toBe(
      'Registros existentes de guest',
    ),
  );
  expect(projected().fields.customerType.label).toBe('Tipo de guest');
  await screen.findByText('Tipo de guest');
  await screen.findByText('Registros existentes de guest');
  expect(projected().fields.customerType.labelKey).toBeNull();
  const fk = {
    ...definition,
    fields: { ...definition.fields, name: { type: 'text' as const } },
  };
  await view.rerender({ definition: fk });
  expect(projected().fields.profileId.label).toBe('Contact');
  expect(projected().fields.unrelated).toEqual(definition.fields.unrelated);
  await view.rerender({ snapshot: snapshot('en') });
  expect(projected().fields.customerType.label).toBe('Guest type');
  expect(JSON.stringify(definition)).toBe(raw);
  const noNoun = {
    ...catalog,
    recipes: [
      {
        id: 'receipts',
        label: 'Receipts',
        models: [id],
        nav: [{ model: id, label: 'Receipts', key: 'receipts' }],
      },
    ],
  };
  await view.rerender({
    catalog: noNoun,
    cookbook: { ...cookbook, recipes: ['receipts'] },
    entryId: 'item:commerce:Customer:receipts',
  });
  expect(projected().singularLabel).toBe('Receipt');
});
it('keeps overview model vocabulary canonical across locale switches, resize/configure and reopening saved state', async () => {
  const onchange = vi.fn();
  const cookbook = book();
  const view = render(Harness, {
    catalog,
    cookbook,
    snapshot: snapshot('en'),
    onchange,
  });
  await screen.findAllByText('Customer records');
  await userEvent.click(screen.getByRole('button', { name: 'Edit layout' }));
  const slider = await screen.findByRole('slider', {
    name: 'Resize Customer records',
  });
  slider.focus();
  await userEvent.keyboard('{Home}');
  await waitFor(() => expect(onchange).toHaveBeenCalled());
  const saved = onchange.mock.lastCall![0] as Cookbook;
  const bytes = JSON.stringify(saved);
  expect(bytes).not.toContain('Cliente');
  expect(bytes).not.toContain('Registros');
  await view.rerender({ snapshot: snapshot('es') });
  await screen.findAllByText('Registros de Cliente');
  expect(
    screen
      .getByRole('slider', { name: 'Cambiar tamaño de Registros de Cliente' })
      .getAttribute('aria-valuenow'),
  ).toBe('1');
  await view.rerender({ snapshot: snapshot('en') });
  await screen.findAllByText('Customer records');
  await userEvent.click(
    screen.getByRole('button', { name: 'Configure Customer records' }),
  );
  const limit = await screen.findByRole('spinbutton', { name: 'Rows' });
  await userEvent.clear(limit);
  await userEvent.type(limit, '6');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  const configured = onchange.mock.lastCall![0] as Cookbook;
  expect(JSON.stringify(configured)).not.toContain('Cliente');
  expect(JSON.stringify(configured)).not.toContain('Registros');
  await view.rerender({ snapshot: snapshot('es') });
  await screen.findAllByText('Registros de Cliente');
  await view.rerender({ snapshot: snapshot('en') });
  await userEvent.click(
    screen.getByRole('button', { name: 'Configure Customer records' }),
  );
  const title = await screen.findByRole('textbox', { name: 'Title' });
  await userEvent.clear(title);
  await userEvent.type(title, 'Customer records');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  const custom = onchange.mock.lastCall![0] as Cookbook;
  expect(custom.overviews?.['section:more']).toBeTruthy();
  await view.rerender({ cookbook: custom, snapshot: snapshot('es') });
  await screen.findAllByText('Customer records');
  cleanup();
  render(Harness, { catalog, cookbook: saved, snapshot: snapshot('es') });
  await screen.findAllByText('Registros de Cliente');
  expect(JSON.stringify(saved)).toBe(bytes);
});
it('retains absent persisted sections on catalog arrival and unrelated emit without locale-only resets', async () => {
  const override = { version: 1, changed: { latest: { span: 2 } } };
  const cookbook = {
    ...book(),
    recipes: ['later'],
    overviews: { 'section:later': override },
  };
  const onchange = vi.fn();
  const view = render(Harness, {
    catalog: { recipes: [], models: [] } as CookbookCatalog,
    cookbook,
    snapshot: snapshot('en'),
    onchange,
  });
  expect(screen.getByTestId('absent-override').textContent).toBe(
    JSON.stringify(override),
  );
  const arrived = {
    ...catalog,
    recipes: [
      {
        id: 'later',
        label: 'Customers',
        models: [id],
        nav: [{ model: id, label: 'Customers' }],
      },
    ],
  };
  await view.rerender({ catalog: arrived, sectionId: 'section:later' });
  await waitFor(() =>
    expect(screen.getByTestId('available-page').textContent).toBe(
      'section:later',
    ),
  );
  await screen.findAllByText('Customers records');
  await userEvent.click(
    screen.getByRole('button', { name: 'Edit other section' }),
  );
  expect(onchange.mock.lastCall![0].overviews['section:later']).toEqual(
    override,
  );
  const count = onchange.mock.calls.length;
  await view.rerender({ snapshot: snapshot('es') });
  expect(onchange.mock.calls).toHaveLength(count);
  expect(onchange.mock.lastCall![0].overviews['section:other']).toBeTruthy();
  const replacement = { ...book(), overviews: {} };
  await view.rerender({ cookbook: replacement });
  await waitFor(() =>
    expect(screen.getByTestId('absent-override').textContent).toBe('null'),
  );
});
it('localizes only supplied known qualified manifest captions and the owned Resources fallback, preserving labels, sections, permissions and hrefs', () => {
  const manifest = {
    objects: {
      Customer: {
        className: 'Customer',
        qualifiedName: id,
        collection: 'customers',
      },
      Host: {
        className: 'HostThing',
        qualifiedName: '@host/app:HostThing',
        collection: 'host',
      },
      Empty: { className: '', collection: 'empty' },
    },
  };
  const make = (locale: string) => {
    const data = snapshot(locale).messages;
    return navTreeFromManifest(manifest, {
      translate: (key) => (data as Record<string, string>)[key] ?? key,
      hasMessage: (key) => Object.hasOwn(data, key),
    });
  };
  const en = make('en');
  const es = make('es');
  expect(
    es
      .flatMap((s) => s.children ?? [])
      .find((x) => x.href === '/api/v1/customers')?.label,
  ).toBe('Clientes');
  const own = { ...snapshot('es').messages };
  const localized = navTreeFromManifest(manifest, {
    translate: (key) => (own as Record<string, string>)[key] ?? key,
    hasMessage: (key) => Object.hasOwn(own, key),
  });
  expect(
    localized
      .flatMap((s) => s.children ?? [])
      .find((x) => x.href === '/api/v1/customers')?.label,
  ).toBe('Clientes');
  const missing = { ...own } as Record<string, string>;
  delete missing['commerce.models.Customer.plural_label'];
  expect(
    navTreeFromManifest(manifest, {
      translate: (key) => missing[key] ?? key,
      hasMessage: (key) => Object.hasOwn(missing, key),
    })
      .flatMap((s) => s.children ?? [])
      .find((x) => x.href === '/api/v1/customers')?.label,
  ).toBe('Customers');
  expect(localized.find((s) => s.href === '#resources')?.label).toBe(
    'Recursos',
  );
  expect(
    en.flatMap((s) => [s.href, ...(s.children ?? []).map((x) => x.href)]),
  ).toEqual(
    es.flatMap((s) => [s.href, ...(s.children ?? []).map((x) => x.href)]),
  );
  const explicit = {
    objects: {
      Customer: {
        ...manifest.objects.Customer,
        decoratorConfig: { ui: { label: '' } },
      },
    },
  };
  expect(
    navTreeFromManifest(explicit, {
      sectionHints: { commerce: 'Caller section' },
    })[0],
  ).toMatchObject({
    label: 'Caller section',
    children: [{ label: '', href: '/api/v1/customers' }],
  });
  expect(navTreeFromManifest(manifest, { permittedResources: [] })).toEqual([]);
});

import GenderHarness from './gender-actions-harness.svelte';

it('uses whole gender-neutral Spanish create/delete/existing-record sentences and quotes supported parser grammar', async () => {
  const es = snapshot('es');
  for (const noun of ['factura', 'evento']) {
    const view = render(GenderHarness, { snapshot: es, noun });
    await userEvent.click(
      await screen.findByRole('button', { name: `Crear ${noun}` }),
    );
    await screen.findByRole('heading', { name: `Crear ${noun}` });
    expect(es.messages['ui.screens.delete_title'].replace('{name}', noun)).toBe(
      `¿Eliminar el registro de ${noun}?`,
    );
    expect(
      es.messages['ui.cookbook.existing_records'].replace('{model}', noun),
    ).toBe(`Registros existentes de ${noun}`);
    cleanup();
  }
  expect(es.messages['ui.field_description.measurementinput']).toContain(
    '12 feet 6 inches',
  );
  expect(es.messages['ui.field_description.measurementinput']).not.toContain(
    'pies',
  );
});

it('retains contextual owner captions for parent and two FK roles while applying deliberate target vocabulary', async () => {
  const cookbook: Cookbook = {
    ...book(),
    layout: {
      version: 1,
      items: {
        'item:commerce:Customer': { label: 'People', singularLabel: 'Guest' },
        'item:profiles:Profile': {
          label: 'Contacts',
          singularLabel: 'Contact',
        },
      },
    },
  };
  const definition: ScreenCollectionDefinition = {
    objectRef: id,
    className: 'Customer',
    name: 'customers',
    fields: {
      parentId: { type: 'foreignKey', labelKey: 'fixture.parent' },
      billingProfileId: {
        type: 'crossPackageRef',
        labelKey: 'fixture.billing',
      },
      shippingProfileId: {
        type: 'crossPackageRef',
        labelKey: 'fixture.shipping',
      },
      profileId: { type: 'crossPackageRef' },
      literal: { type: 'crossPackageRef', label: 'Unknown item' },
      sameEnglish: {
        type: 'crossPackageRef',
        label: 'Customer',
        labelKey: 'fixture.parent',
      },
    },
    relationships: [
      { field: 'parentId', kind: 'foreignKey', relatedCollection: id },
      ...[
        'billingProfileId',
        'shippingProfileId',
        'profileId',
        'literal',
        'sameEnglish',
      ].map((field) => ({
        field,
        kind: 'crossPackageRef' as const,
        relatedCollection: '@happyvertical/smrt-profiles:Profile',
      })),
    ],
  };
  const raw = JSON.stringify(definition);
  const localized = (locale: string) => ({
    ...snapshot(locale),
    messages: {
      ...snapshot(locale).messages,
      'profiles.models.Profile.label': locale === 'es' ? 'Perfil' : 'Profile',
      'fixture.parent':
        locale === 'es' ? 'Cliente principal' : 'Parent customer',
      'fixture.billing':
        locale === 'es' ? 'Perfil de facturación' : 'Billing profile',
      'fixture.shipping':
        locale === 'es' ? 'Perfil de envío' : 'Shipping profile',
    },
  });
  const view = render(Harness, {
    catalog,
    cookbook,
    definition,
    entryId: 'item:commerce:Customer',
    snapshot: localized('en'),
  });
  for (const [locale, labels] of [
    ['en', ['Parent guest', 'Billing contact', 'Shipping contact']],
    ['es', ['Guest principal', 'Contact de facturación', 'Contact de envío']],
    ['en', ['Parent guest', 'Billing contact', 'Shipping contact']],
  ] as const) {
    await view.rerender({ snapshot: localized(locale) });
    const projected = JSON.parse(
      screen.getByTestId('projected-fields').textContent!,
    );
    expect([
      projected.fields.parentId.label,
      projected.fields.billingProfileId.label,
      projected.fields.shippingProfileId.label,
    ]).toEqual(labels);
    for (const label of labels)
      expect(screen.getByLabelText(label)).toBeTruthy();
    expect(projected.fields.profileId.label).toBe('Contact');
    expect(projected.fields.literal.label).toBe('Unknown item');
    expect(projected.fields.sameEnglish.label).toBe('Customer');
    expect(JSON.stringify(definition)).toBe(raw);
  }
});
