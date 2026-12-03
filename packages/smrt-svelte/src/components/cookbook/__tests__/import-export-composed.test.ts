import type { Cookbook } from '@happyvertical/smrt-types';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../i18n/catalog.js';
import { parseTable } from '../../import-export/csv.js';
import type { ExportFile } from '../../import-export/types.js';
import type { ScreenCollectionDefinition } from '../../screens/types.js';
import { catalogFromManifests } from '../catalog.js';
import Harness from './import-export-harness.svelte';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeAll(() => {
  if (typeof Blob.prototype.text !== 'function')
    Blob.prototype.text = function (this: Blob) {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    };
});
const id = '@happyvertical/smrt-commerce:Customer';
const catalog = catalogFromManifests([
  {
    packageName: '@happyvertical/smrt-commerce',
    objects: {
      Customer: {
        className: 'Customer',
        qualifiedName: id,
        collection: 'customers',
        fields: {
          customerType: { type: 'text' },
          profileId: { type: 'foreignKey' },
          name: { type: 'text' },
          literal: { type: 'text' },
          sameEnglish: { type: 'text' },
        },
      },
    },
  },
]);
const cookbook: Cookbook = {
  $schema: 'https://happyvertical.com/schemas/smrt/cookbook/v1.json',
  version: 1,
  recipes: [],
  features: [id],
  policies: [
    {
      objectRef: id,
      fieldName: 'sameEnglish',
      scopeType: 'app',
      label: 'Customer note',
    },
  ],
  layout: {
    version: 1,
    items: {
      'item:commerce:Customer': { label: 'People', singularLabel: 'Guest' },
    },
  },
};
const definition: ScreenCollectionDefinition = {
  objectRef: id,
  className: 'Customer',
  name: 'customers',
  fields: {
    customerType: { type: 'text', labelKey: 'fixture.type' },
    profileId: { type: 'foreignKey' },
    name: { type: 'text', writeThrough: 'profileId' },
    literal: { type: 'text', label: 'Unknown item' },
    sameEnglish: {
      type: 'text',
      label: 'Customer note',
      labelKey: 'fixture.note',
    },
  },
};
const row = {
  id: 'one',
  customerType: 'Customer',
  profileId: 'profile-one',
  name: 'Unknown item',
  literal: 'Unknown item',
  sameEnglish: 'Customer note',
};
const snapshot = (locale: string): I18nSnapshot => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
    'commerce.models.Customer.label': locale === 'es' ? 'Cliente' : 'Customer',
    'fixture.type': locale === 'es' ? 'Tipo de cliente' : 'Customer type',
    'fixture.note': locale === 'es' ? 'Nota del cliente' : 'Customer note',
  },
});
const text = (locale: string, key: string, count?: number) =>
  snapshot(locale).messages[key]?.replace('{count}', String(count));
it('keeps canonical readable CSV headers and cross-locale auto-mapping under public CookbookApp with localized vocabulary display', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const files: ExportFile[] = [];
  const createRecord = vi.fn(async () => ({}));
  const io = {
    definition,
    mode: 'export' as const,
    loadRows: async () => [row],
    ondownload: (file: ExportFile) => files.push(file),
  };
  const raw = JSON.stringify({ definition, cookbook, row });
  const view = render(Harness, {
    catalog,
    cookbook,
    snapshot: snapshot('en'),
    io,
  });
  let expectedFiles = 0;
  for (const locale of ['en', 'es', 'en']) {
    await view.rerender({ snapshot: snapshot(locale), io });
    await screen.findByRole('checkbox', {
      name: locale === 'es' ? 'Tipo de guest' : 'Guest type',
    });
    await screen.findByRole('checkbox', {
      name:
        locale === 'es' ? 'Registros existentes de guest' : 'Existing guest',
    });
    expect(screen.getByRole('checkbox', { name: 'Unknown item' })).toBeTruthy();
    expect(
      screen.getByRole('checkbox', { name: 'Customer note' }),
    ).toBeTruthy();
    await userEvent.selectOptions(
      screen.getByRole('combobox', {
        name: text(locale, 'ui.importExport.export.headerStyle'),
      }),
      'label',
    );
    await userEvent.click(
      screen.getByRole('button', {
        name: text(locale, 'ui.importExport.export.run', 6),
      }),
    );
    expectedFiles++;
    await waitFor(() => expect(files).toHaveLength(expectedFiles));
  }
  expect(files).toHaveLength(3);
  for (const file of files) {
    expect(parseTable(file.content).headers).toEqual([
      'ID',
      'Customer Type',
      'Profile Id',
      'Name',
      'Unknown item',
      'Customer note',
    ]);
    expect(parseTable(file.content).rows[0]).toEqual(Object.values(row));
    expect(file.content).toBe(files[0].content);
  }
  for (const locale of ['es', 'en']) {
    await view.rerender({
      snapshot: snapshot(locale),
      io: { definition, mode: 'import', createRecord },
    });
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('Expected public ImportExport file picker');
    await userEvent.upload(
      input,
      new File([files[locale === 'es' ? 0 : 1].content], 'canonical.csv', {
        type: 'text/csv',
      }),
    );
    for (const [header, field] of [
      ['Customer Type', 'customerType'],
      ['Profile Id', 'profileId'],
      ['Name', 'name'],
      ['Unknown item', 'literal'],
      ['Customer note', 'sameEnglish'],
    ]) {
      const mapping = await screen.findByRole('combobox', {
        name: snapshot(locale).messages['ui.importExport.map.select'].replace(
          '{column}',
          header,
        ),
      });
      if (!(mapping instanceof HTMLSelectElement))
        throw new Error('Expected native mapping select');
      expect(mapping.value).toBe(field);
    }
  }
  expect(createRecord).not.toHaveBeenCalled();
  expect(JSON.stringify({ definition, cookbook, row })).toBe(raw);
});
