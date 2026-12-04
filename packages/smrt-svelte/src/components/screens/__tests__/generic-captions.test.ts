import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ManifestGenerator } from '@happyvertical/smrt-core/manifest';
import {
  serializeSmrtGenerationSnapshot,
  sha256SmrtGenerationSnapshot,
  smrtPlugin,
} from '@happyvertical/smrt-core/vite-plugin';
import { ManifestAdapter, OxcScanner } from '@happyvertical/smrt-scanner';
import { I18nStore } from '@happyvertical/smrt-ui/i18n';
import { cleanup, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { createServer } from 'vite';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { enumSpanishMessages } from '../../../../../events/src/i18n/enum-catalog.es.js';
import { enumEnglishMessages } from '../../../../../events/src/i18n/enum-messages.js';
import { fieldSpanishMessages } from '../../../../../events/src/i18n/field-catalog.es.js';
import { fieldEnglishMessages } from '../../../../../events/src/i18n/field-messages.js';
import { modelSpanishMessages } from '../../../../../events/src/i18n/model-catalog.es.js';
import { modelEnglishMessages } from '../../../../../events/src/i18n/model-messages.js';
import { modelPluralSpanishMessages } from '../../../../../events/src/i18n/model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from '../../../../../events/src/i18n/model-plural-messages.js';
import { screenFieldSpanishMessages } from '../../../../../events/src/i18n/screen-field-catalog.es.js';
import { screenFieldEnglishMessages } from '../../../../../events/src/i18n/screen-field-messages.js';
import { messageCatalog } from '../../../i18n/catalog.js';
import {
  createModelProviders,
  type PaletteManifestLike,
} from '../../command-palette/providers.js';
import {
  buildCookbookShell,
  cookbookScreenDefinition,
} from '../../cookbook/build.js';
import {
  type CookbookManifest,
  catalogFromManifests,
} from '../../cookbook/catalog.js';
import { entryDescription } from '../../cookbook/sections.js';
import { buildExportFile } from '../../import-export/export.js';
import { fieldsFromCollectionDefinition } from '../../import-export/fields.js';
import { autoMapColumns } from '../../import-export/mapping.js';
import {
  formatRecordCell,
  resolveRecordColumns,
} from '../../overview/widgets/record-table.js';
import { SHELL_SECTION_ICON_LABEL_KEYS } from '../../workspace/admin-shell/shell-icons.js';
import { relatedColumns } from '../columns.js';
import { screenEnumLabel } from '../fields.js';
import type { ScreenCollectionDefinition, ScreenRecord } from '../types.js';
import { formatScreenValue } from '../values.js';
import Harness from './generic-caption-harness.svelte';

afterEach(cleanup);
type Manifest = ReturnType<ManifestAdapter['toManifest']>;
const repo = resolve(process.cwd(), '../..');
const snapshot = (locale: string) => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
    ...Object.fromEntries(
      (locale === 'es' ? fieldSpanishMessages : fieldEnglishMessages)
        .filter(
          (message) => message.key === 'events.fields.Event.parentId.label',
        )
        .map((message) => [message.key, message.template]),
    ),
    ...(locale === 'es' ? modelSpanishMessages : modelEnglishMessages),
    ...(locale === 'es'
      ? screenFieldSpanishMessages
      : screenFieldEnglishMessages),
    ...(locale === 'es' ? enumSpanishMessages : enumEnglishMessages),
    ...(locale === 'es'
      ? modelPluralSpanishMessages
      : modelPluralEnglishMessages),
  },
});
const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) freeze(v);
    Object.freeze(value);
  }
  return value;
};
const manifests = new Map<string, Manifest>();
const rawManifests = new Map<string, Manifest>();
async function rawScan(directory: string) {
  const cached = rawManifests.get(directory);
  if (cached) return cached;
  const scanner = new OxcScanner({
    cwd: resolve(process.cwd(), '..', directory),
    include: ['src/**/*.ts'],
    exclude: ['**/*.test.ts', '**/__tests__/**', '**/*.d.ts'],
  });
  const { results, resolved } = await scanner.scanAndResolve();
  const value = new ManifestAdapter().toManifest(resolved, {
    packageName: `@happyvertical/smrt-${directory}`,
    packageVersion: '0.0.0',
    typeAliases: results.typeAliases,
    recipes: results.recipes,
  });
  rawManifests.set(directory, value);
  return value;
}
async function scan(directory: string) {
  const cached = manifests.get(directory);
  if (cached) return cached;
  const value = structuredClone(await rawScan(directory));
  // An app's verified manifest includes the real owning relation schemas.
  const dependencies =
    directory === 'commerce'
      ? [['profiles', 'Profile']]
      : directory === 'inventory'
        ? [['products', 'Sku']]
        : [];
  for (const [pkg, name] of dependencies) {
    const dependency = await rawScan(pkg);
    const target = Object.values(dependency.objects).find(
      (object) => object.qualifiedName === `@happyvertical/smrt-${pkg}:${name}`,
    );
    if (!target?.qualifiedName)
      throw new Error(`Expected public related schema ${name}`);
    value.objects[target.qualifiedName] = structuredClone(target);
  }
  new ManifestGenerator().applyGenerationPasses(value, {
    packageName: `@happyvertical/smrt-${directory}`,
    packageJson: JSON.parse(
      readFileSync(
        resolve(process.cwd(), '..', directory, 'package.json'),
        'utf8',
      ),
    ),
  });
  manifests.set(directory, value);
  return value;
}
async function emitted(
  manifest: Manifest,
): Promise<Record<string, ScreenCollectionDefinition>> {
  const temp = mkdtempSync(join(tmpdir(), 'smrt-timestamp-caption-'));
  const provenance = 'public-caption-fixture';
  const contents = serializeSmrtGenerationSnapshot(manifest, provenance, {
    sourceRoot: repo,
  });
  const path = join(temp, 'snapshot.json');
  writeFileSync(path, contents);
  writeFileSync(
    join(temp, 'package.json'),
    JSON.stringify({
      name: manifest.packageName,
      version: '0.0.0',
      type: 'module',
    }),
  );
  const server = await createServer({
    root: temp,
    configFile: false,
    logLevel: 'error',
    appType: 'custom',
    plugins: [
      smrtPlugin({
        projectRoot: temp,
        generationSnapshot: {
          path,
          sha256: sha256SmrtGenerationSnapshot(contents),
          provenance,
          sourceRoot: repo,
        },
        generateTypes: false,
        watch: false,
        hmr: false,
        knowledge: false,
        mode: 'server',
      }),
    ],
    server: { middlewareMode: true },
  });
  try {
    return (await server.ssrLoadModule('@happyvertical/smrt-virt-web'))
      .collectionDefinitions as Record<string, ScreenCollectionDefinition>;
  } finally {
    await server.close();
    rmSync(temp, { recursive: true, force: true });
  }
}
const pick = (
  definitions: Record<string, ScreenCollectionDefinition>,
  ref: string,
) => {
  const value = Object.values(definitions).find((d) => d.objectRef === ref);
  if (!value) throw new Error(`Expected public collection ${ref}`);
  return value;
};
let event: ScreenCollectionDefinition;
let eventManifestJSON: string;
beforeAll(async () => {
  const manifest = await scan('events');
  eventManifestJSON = JSON.stringify(manifest);
  event = freeze(
    pick(await emitted(manifest), '@happyvertical/smrt-events:Event'),
  );
}, 30000);

const options = (store: I18nStore) => ({
  translate: store.t,
  hasMessage: store.hasMessage,
});
it('keeps actual public manifest palette captions current while routes, model IDs and canonical matching keywords stay unchanged', async () => {
  const store = new I18nStore(snapshot('en'));
  const manifest = manifests.get('events')!;
  const bytes = JSON.stringify(manifest);
  const [commands] = createModelProviders({
    manifest: manifest as unknown as PaletteManifestLike,
    ...options(store),
    lists: true,
  });
  const items = () =>
    commands.items!() as import('../../command-palette/types.js').PaletteItem[];
  const en = items();
  const create = en.find((x) => x.id === 'create:' + event.objectRef)!;
  expect(create.title).toBe('New event');
  const canon = en.map(({ id, href, keywords }) => ({ id, href, keywords }));
  store.snapshot = snapshot('es');
  expect(items().find((x) => x.id === create.id)?.title).toBe(
    'Nuevo registro de evento',
  );
  expect(items().find((x) => x.id === 'list:' + event.objectRef)?.title).toBe(
    'Eventos',
  );
  expect(
    items().map(({ id, href, keywords }) => ({ id, href, keywords })),
  ).toEqual(canon);
  store.snapshot = snapshot('en');
  expect(items().find((x) => x.id === create.id)?.title).toBe(create.title);
  const custom = structuredClone(manifest) as unknown as PaletteManifestLike;
  const object = Object.values(custom.objects).find(
    (x) => x.qualifiedName === event.objectRef,
  )!;
  object.decoratorConfig = {
    ...object.decoratorConfig,
    ui: { label: 'Events' },
  };
  store.snapshot = snapshot('es');
  const [customCommands] = createModelProviders({
    manifest: custom,
    ...options(store),
    lists: true,
  });
  expect(
    (customCommands.items!() as typeof en).find(
      (x) => x.id === 'list:' + event.objectRef,
    )?.title,
  ).toBe('Events');
  const foreign = structuredClone(custom);
  const entry = Object.values(foreign.objects).find(
    (x) => x.qualifiedName === event.objectRef,
  )!;
  entry.qualifiedName = '@foreign/host:Event';
  entry.decoratorConfig = {};
  foreign.objects = { '@foreign/host:Event': entry };
  const [foreignCommands] = createModelProviders({
    manifest: foreign,
    ...options(store),
    lists: true,
  });
  expect(
    (foreignCommands.items!() as typeof en).find(
      (x) => x.id === 'list:@foreign/host:Event',
    )?.title,
  ).toBe('Events');
  const partial = new I18nStore({
    locale: 'es',
    messages: { 'events.models.Event.label': 'Evento' },
  });
  const [partialCommands] = createModelProviders({
    manifest: manifest as unknown as PaletteManifestLike,
    ...options(partial),
    lists: true,
  });
  expect(
    (partialCommands.items!() as typeof en).find(
      (x) => x.id === 'list:' + event.objectRef,
    )?.title,
  ).toBe('Events');
  expect(JSON.stringify(manifest)).toBe(bytes);
});
it('preserves public generated field and enum presentation hints without changing CSV headers, automatic matching or canonical values', () => {
  const definition = {
    ...event,
    fields: {
      ...event.fields,
      name: { ...event.fields.name, labelKey: 'ui.screens.name' },
    },
  };
  const fields = fieldsFromCollectionDefinition(definition);
  expect(fields.find((x) => x.name === 'name')?.labelKey).toBe(
    'ui.screens.name',
  );
  expect(fields.find((x) => x.name === 'status')?.enumLabelKeys).toEqual(
    event.fields.status.enumLabelKeys,
  );
  const canonical = JSON.stringify(fields);
  const rows = [{ name: 'Caller', status: 'scheduled' }];
  const csv = buildExportFile({ fields, rows, headerStyle: 'label' });
  const store = new I18nStore(snapshot('en'));
  store.snapshot = snapshot('es');
  expect(store.t(fields.find((x) => x.name === 'name')!.labelKey!)).toBe(
    'Nombre',
  );
  expect(buildExportFile({ fields, rows, headerStyle: 'label' })).toEqual(csv);
  expect(autoMapColumns(['Name', 'Status'], fields)).toEqual(
    autoMapColumns(['Name', 'Status'], JSON.parse(canonical)),
  );
  const custom = fieldsFromCollectionDefinition({
    ...definition,
    fields: {
      name: { type: 'text', label: 'Name', labelKey: 'ui.screens.name' },
    },
  });
  expect(custom.find((x) => x.name === 'name')).toMatchObject({
    label: 'Name',
  });
  expect(custom.find((x) => x.name === 'name')?.labelKey).toBeUndefined();
  const inherited = fieldsFromCollectionDefinition({
    fields: {
      name: Object.assign(Object.create({ labelKey: 'ui.screens.name' }), {
        type: 'text',
      }),
    },
  });
  expect(inherited.find((x) => x.name === 'name')?.labelKey).toBeUndefined();
  const seeded = fieldsFromCollectionDefinition(definition, {
    policy: { name: { label: 'Name', labelKey: 'ui.screens.name' } },
  });
  expect(seeded.find((x) => x.name === 'name')?.labelKey).toBe(
    'ui.screens.name',
  );
  expect(JSON.stringify(fields)).toBe(canonical);
  expect(rows[0].status).toBe('scheduled');
});
it('carries actual public enum maps through status columns and requires finite member, literal and null precedence', () => {
  const store = new I18nStore(snapshot('es'));
  const field = event.fields.status;
  expect(field.enumLabelKeys?.scheduled).toBe(
    'events.fields.Event.status.values.scheduled.label',
  );
  expect(screenEnumLabel('scheduled', field, options(store))).toBe(
    'Programado',
  );
  expect(screenEnumLabel('foreign_status', field, options(store))).toBe(
    'foreign_status',
  );
  expect(
    screenEnumLabel(
      'scheduled',
      { ...field, enumLabels: { scheduled: 'Scheduled' } },
      options(store),
    ),
  ).toBe('Scheduled');
  expect(
    screenEnumLabel(
      'scheduled',
      { ...field, enumLabels: { scheduled: '' } },
      options(store),
    ),
  ).toBe('');
  expect(
    screenEnumLabel(
      'scheduled',
      { ...field, enumLabelKeys: { scheduled: null } },
      options(store),
    ),
  ).toBe('scheduled');
  expect(
    screenEnumLabel(
      'scheduled',
      { ...field, enum: ['completed'] },
      options(store),
    ),
  ).toBe('scheduled');
  expect(
    screenEnumLabel(
      'scheduled',
      {
        enumLabelKeys: Object.create({
          scheduled: field.enumLabelKeys?.scheduled,
        }),
      },
      options(store),
    ),
  ).toBe('scheduled');
  expect(
    screenEnumLabel(
      'scheduled',
      { ...field, enumLabelKeys: { scheduled: 'foreign.unknown' } },
      options(store),
    ),
  ).toBe('scheduled');
  expect(
    screenEnumLabel(
      'scheduled',
      field,
      options(new I18nStore({ locale: 'es', messages: {} })),
    ),
  ).toBe('scheduled');
  const columns = relatedColumns(
    event,
    { status: ['status'], createdAt: ['date'] },
    options(store),
  );
  expect(columns.find((c) => c.key === 'status')?.enumLabelKeys).toEqual(
    field.enumLabelKeys,
  );
  expect(columns.find((c) => c.key === 'createdAt')?.label).toBe(
    'Fecha de creación',
  );
  const projected = resolveRecordColumns([], columns);
  const column = projected.find((c) => c.key === 'status')!;
  expect(formatRecordCell(column, 'scheduled', options(store))).toBe(
    'Programado',
  );
  expect(
    formatRecordCell(
      { ...column, role: undefined },
      'scheduled',
      options(store),
    ),
  ).toBe('Programado');
  expect(formatRecordCell(column, 'not_a_member', options(store))).toBe(
    'not_a_member',
  );
  expect(
    relatedColumns(
      {
        ...event,
        fields: {
          ...event.fields,
          createdAt: { ...event.fields.createdAt, label: 'Created at' },
        },
      },
      { createdAt: ['date'] },
      options(store),
    )[0].label,
  ).toBe('Created at');
});
it('uses known cookbook nouns without rewriting field literals or English-inflecting Spanish labels; preserves legacy no-translator contract separately', () => {
  const store = new I18nStore(snapshot('es'));
  const catalog = catalogFromManifests([
    manifests.get('events') as unknown as CookbookManifest,
  ]);
  const book = {
    $schema: 'https://happyvertical.com/schemas/smrt/cookbook/v1.json',
    version: 1,
    recipes: [],
    features: [event.objectRef],
    policies: [],
  } as const;
  const shell = buildCookbookShell({
    cookbook: structuredClone(book),
    catalog,
    ...options(store),
    dataWidgets: true,
  });
  const raw = freeze<ScreenCollectionDefinition>({
    ...event,
    fields: {
      ...event.fields,
      caller: {
        type: 'text' as const,
        label: 'Event notes',
        description: 'An event description',
        labelKey: 'app.literal',
      },
    },
  });
  const bytes = JSON.stringify(raw);
  const def = cookbookScreenDefinition(
    shell,
    raw,
    undefined,
    store.t,
    store.hasMessage,
  );
  expect(def.label).toBe('Eventos');
  expect(def.singularLabel).toBe('Evento');
  expect(def.fields.caller).toBe(raw.fields.caller);
  expect(def.fields.parentId.label).toBe(raw.fields.parentId.label);
  expect(def.fields.parentId.labelKey).toBe(raw.fields.parentId.labelKey);
  expect(store.t(def.fields.parentId.labelKey!)).toBe(
    'ID del elemento superior',
  );
  expect(def.fields.parentId.type).toBe(raw.fields.parentId.type);
  expect(JSON.stringify(raw)).toBe(bytes);
  const model = catalog.models.find((x) => x.id === event.objectRef)!;
  expect(
    entryDescription(
      undefined,
      { ...model, description: undefined },
      store.t,
      store.hasMessage,
    ),
  ).toContain('evento');
  expect(entryDescription('', model, store.t, store.hasMessage)).toBe('');
  expect(entryDescription(null, model, store.t, store.hasMessage)).toBe('');
  const explicit = buildCookbookShell({
    cookbook: {
      ...structuredClone(book),
      layout: {
        version: 1,
        items: {
          'item:events:Event': { label: 'Events', singularLabel: 'Event' },
        },
      },
    },
    catalog,
    ...options(store),
  });
  expect(
    cookbookScreenDefinition(
      explicit,
      raw,
      undefined,
      store.t,
      store.hasMessage,
    ),
  ).toMatchObject({ label: 'Events', singularLabel: 'Event' });
});
for (const kind of [
  'edit',
  'record',
  'table',
  'import',
  'list',
  'detail',
] as const) {
  it(`updates mounted ${kind} owning captions en→es→en and keeps wire values unchanged`, async () => {
    const definition = freeze({
      ...event,
      fields: {
        ...event.fields,
        name: { ...event.fields.name, labelKey: 'ui.screens.name' },
        status: {
          ...event.fields.status,
          enum: Object.keys(event.fields.status.enumLabelKeys ?? {}),
        },
      },
    });
    const row = freeze({ id: 'one', name: 'Caller', status: 'scheduled' });
    const bytes = JSON.stringify({ definition, row });
    const view = render(Harness, {
      definition,
      row,
      snapshot: snapshot('en'),
      kind,
    });
    const caption = (locale: string) =>
      kind === 'import'
        ? locale === 'es'
          ? 'Nombre'
          : 'Name'
        : locale === 'es'
          ? 'Programado'
          : 'Scheduled';
    await screen.findAllByText(caption('en'));
    await view.rerender({ snapshot: snapshot('es') });
    await screen.findAllByText(caption('es'));
    await view.rerender({ snapshot: snapshot('en') });
    await screen.findAllByText(caption('en'));
    expect(JSON.stringify({ definition, row })).toBe(bytes);
  });
}
it('updates all20 built-in icon captions at mount while icon IDs and SVG artwork stay canonical', async () => {
  const view = render(Harness, {
    definition: event,
    row: { id: 'one' },
    snapshot: snapshot('en'),
    kind: 'icons',
  });
  const user = userEvent.setup();
  await user.click(
    screen.getByRole('button', { name: 'Edit section Operations' }),
  );
  await user.click(screen.getByRole('button', { name: 'Icon of Operations' }));
  expect(view.container.querySelectorAll('[data-icon-option]')).toHaveLength(
    20,
  );
  const before = [...view.container.querySelectorAll('[data-icon-option]')].map(
    (el) => ({
      id: el.getAttribute('data-icon-option'),
      svg: el.querySelector('svg')?.innerHTML,
    }),
  );
  await screen.findByRole('button', { name: 'Use shopping bag icon' });
  await view.rerender({ snapshot: snapshot('es') });
  await screen.findByRole('button', { name: 'Usar el icono bolsa de compras' });
  const esStore = new I18nStore(snapshot('es'));
  for (const icon of before) {
    const key =
      SHELL_SECTION_ICON_LABEL_KEYS[
        icon.id as keyof typeof SHELL_SECTION_ICON_LABEL_KEYS
      ];
    expect(key).toBeDefined();
    await screen.findByRole('button', {
      name: esStore.t('ui.shell_layout_editor.icon_option', {
        icon: esStore.t(key!),
      }),
    });
  }
  expect(
    [...view.container.querySelectorAll('[data-icon-option]')].map((el) => ({
      id: el.getAttribute('data-icon-option'),
      svg: el.querySelector('svg')?.innerHTML,
    })),
  ).toEqual(before);
  await view.rerender({ snapshot: snapshot('en') });
  await screen.findByRole('button', { name: 'Use shopping bag icon' });
});

it('honors explicit formatters and literal/null enum overrides before presentation while unknown field members remain literal', async () => {
  const store = new I18nStore(snapshot('es'));
  const field = event.fields.status;
  expect(
    formatScreenValue(
      { kind: 'text', definition: { ...field, format: 'date' } },
      'scheduled',
      options(store),
    ),
  ).toBe('scheduled');
  const at = '2026-01-02T03:04:05.000Z';
  expect(
    formatScreenValue(
      {
        kind: 'datetime',
        definition: {
          enumLabelKeys: { [at]: field.enumLabelKeys!.scheduled! },
        },
      },
      at,
      { ...options(store), locale: 'es', timeZone: 'UTC' },
    ),
  ).toBe(
    new Intl.DateTimeFormat('es', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(new Date(at)),
  );
  expect(
    formatScreenValue(
      {
        kind: 'money',
        definition: {
          enumLabelKeys: { '123': field.enumLabelKeys!.scheduled! },
        },
      },
      123,
      { ...options(store), currency: 'USD', locale: 'es' },
    ),
  ).toBe(
    new Intl.NumberFormat('es', { style: 'currency', currency: 'USD' }).format(
      1.23,
    ),
  );
  for (const kind of ['list', 'detail'] as const) {
    const row = freeze({ id: 'one', status: 'scheduled' });
    const literal = {
      ...event,
      fields: {
        ...event.fields,
        status: { ...field, enumLabels: { scheduled: 'Scheduled' } },
      },
    };
    const view = render(Harness, {
      kind,
      definition: literal,
      row,
      snapshot: snapshot('es'),
    });
    await screen.findAllByText('Scheduled');
    await view.rerender({
      definition: {
        ...event,
        fields: {
          ...event.fields,
          status: { ...field, enumLabelKeys: { scheduled: null } },
        },
      },
    });
    await screen.findAllByText('scheduled');
    await view.rerender({
      definition: event,
      row: { ...row, status: 'unknown_status' },
    });
    await screen.findAllByText('unknown_status');
    cleanup();
  }
});
