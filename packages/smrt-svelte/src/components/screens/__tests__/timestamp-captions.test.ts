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
import { createServer } from 'vite';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { screenFieldSpanishMessages as eventSpanish } from '../../../../../events/src/i18n/screen-field-catalog.es.js';
import { screenFieldEnglishMessages as eventEnglish } from '../../../../../events/src/i18n/screen-field-messages.js';
import { messageCatalog } from '../../../i18n/catalog.js';
import { deriveScreenFields } from '../fields.js';
import type {
  ScreenCollectionDefinition,
  ScreenFieldDefinition,
  ScreenRecord,
} from '../types.js';
import Harness from './timestamp-caption-harness.svelte';

afterEach(cleanup);
type Manifest = ReturnType<ManifestAdapter['toManifest']>;
const repo = resolve(process.cwd(), '../..');
const timestampNames = ['createdAt', 'updatedAt'] as const;
const snapshot = (locale: string) => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
    ...(locale === 'es' ? eventSpanish : eventEnglish),
    'fields.synthetic.displayLabel.label':
      locale === 'es' ? 'Etiqueta de visualización' : 'Display label',
    'app.timestamp.label':
      locale === 'es' ? 'Fecha propia del anfitrión' : 'Host timestamp',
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
    packageName: '@happyvertical/smrt-' + directory,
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
      throw new Error('Expected public related schema ' + name);
    value.objects[target.qualifiedName] = structuredClone(target);
  }
  new ManifestGenerator().applyGenerationPasses(value, {
    packageName: '@happyvertical/smrt-' + directory,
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
  if (!value) throw new Error('Expected public collection ' + ref);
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

it('uses actual public emitted qualified timestamp hints while preserving field order, kinds, wire types and null/literal precedence', async () => {
  const store = new I18nStore(snapshot('es'));
  const derive = (definition: ScreenCollectionDefinition) =>
    deriveScreenFields(definition, null, {
      mode: 'view',
      include: timestampNames,
      translate: store.t,
      hasMessage: store.hasMessage,
    });
  const fields = derive(event);
  expect(fields.map((f) => f.name)).toEqual(timestampNames);
  for (const field of fields) {
    expect(event.fields[field.name].labelKey).toBe(
      `events.fields.Event.${field.name}.label`,
    );
    expect(field.label).toBe(
      field.name.toLowerCase().startsWith('created')
        ? 'Fecha de creación'
        : 'Fecha de actualización',
    );
    expect(field.type).toBe(event.fields[field.name].type);
  }
  const override = (field: Partial<ScreenFieldDefinition>) => ({
    ...event,
    fields: {
      ...event.fields,
      createdAt: { ...event.fields.createdAt, ...field },
    },
  });
  expect(
    derive(override({ label: 'Created at' })).find(
      (f) => f.name === 'createdAt',
    )?.label,
  ).toBe('Created at');
  expect(
    derive(override({ label: '' })).find((f) => f.name === 'createdAt')?.label,
  ).toBe('');
  expect(
    derive(override({ labelKey: null })).find((f) => f.name === 'createdAt')
      ?.label,
  ).toBe('Created at');
  expect(
    derive(override({ labelKey: 'foreign.timestamp.unknown' })).find(
      (f) => f.name === 'createdAt',
    )?.label,
  ).toBe('Created at');
  expect(
    derive(override({ labelKey: 'app.timestamp.label' })).find(
      (f) => f.name === 'createdAt',
    )?.label,
  ).toBe('Fecha propia del anfitrión');
  const absent = override({});
  delete absent.fields.createdAt.labelKey;
  expect(derive(absent).find((f) => f.name === 'createdAt')?.label).toBe(
    'Created at',
  );
  const inherited = override({});
  inherited.fields.createdAt = Object.assign(
    Object.create({ labelKey: 'app.timestamp.label' }),
    { type: 'datetime' },
  );
  expect(derive(inherited).find((f) => f.name === 'createdAt')?.label).toBe(
    'Created at',
  );
  const malformed = override({
    label: null,
  } as unknown as Partial<ScreenFieldDefinition>);
  expect(derive(malformed).find((f) => f.name === 'createdAt')?.label).toBe(
    'Fecha de creación',
  );
  expect(
    derive(override({ label: '<b>Caller timestamp</b>' })).find(
      (f) => f.name === 'createdAt',
    )?.label,
  ).toBe('<b>Caller timestamp</b>');
  const policy = {
    objectRef: event.objectRef,
    fields: {
      createdAt: {
        label: 'Created at',
        visibility: 'advanced' as const,
        required: false,
      },
    },
  };
  expect(
    deriveScreenFields(event, policy, {
      mode: 'view',
      include: ['createdAt'],
      translate: store.t,
      hasMessage: store.hasMessage,
    })[0].label,
  ).toBe('Created at');
  expect(
    deriveScreenFields(
      event,
      {
        ...policy,
        fields: { createdAt: { ...policy.fields.createdAt, label: '' } },
      },
      {
        mode: 'view',
        include: ['createdAt'],
        translate: store.t,
        hasMessage: store.hasMessage,
      },
    )[0].label,
  ).toBe('');
  expect(
    deriveScreenFields(event, null, {
      mode: 'edit',
      translate: store.t,
      hasMessage: store.hasMessage,
    }).some((f) => f.name === 'createdAt' || f.name === 'updatedAt'),
  ).toBe(false);
  expect(JSON.stringify(await scan('events'))).toBe(eventManifestJSON);
});
it('keeps literal/null creation overrides through the actual public emitter, and leaves unknown host timestamp metadata unguessed', async () => {
  const manifest = structuredClone(await scan('events'));
  const model = Object.values(manifest.objects).find(
    (m) => m.qualifiedName === '@happyvertical/smrt-events:Event',
  );
  if (!model) throw new Error('Expected the public Event model');
  model.fields.createdAt = { ...model.fields.createdAt, label: 'Created at' };
  model.fields.updatedAt = { ...model.fields.updatedAt, labelKey: null };
  const definition = pick(
    await emitted(manifest),
    '@happyvertical/smrt-events:Event',
  );
  expect(definition.fields.createdAt.label).toBe('Created at');
  expect(definition.fields.createdAt.labelKey).toBeUndefined();
  expect(definition.fields.updatedAt.labelKey).toBeNull();
  const store = new I18nStore(snapshot('es'));
  const fields = deriveScreenFields(definition, null, {
    mode: 'view',
    include: ['createdAt', 'updatedAt'],
    translate: store.t,
    hasMessage: store.hasMessage,
  });
  expect(fields.map((f) => f.label)).toEqual(['Created at', 'Updated at']);
  const host = {
    ...definition,
    objectRef: '@foreign/app:Event',
    fields: {
      createdAt: { type: 'datetime' as const },
      updatedAt: { type: 'datetime' as const },
    },
  };
  expect(
    deriveScreenFields(host, null, {
      mode: 'view',
      translate: store.t,
      hasMessage: store.hasMessage,
    }).map((f) => f.label),
  ).toEqual(['Created at', 'Updated at']);
});
it('updates actual RecipeScreens timestamp labels and existing Intl date output en→es→en while preserving readonly raw values and serialized definitions', async () => {
  const at = '2026-01-02T03:04:05.000Z';
  const row = freeze({
    id: 'event-one',
    name: 'Caller event',
    ...Object.fromEntries(timestampNames.map((name) => [name, at])),
  } satisfies ScreenRecord);
  const canonical = JSON.stringify(row);
  const definitionJSON = JSON.stringify(event);
  const en = freeze(snapshot('en'));
  const es = freeze(snapshot('es'));
  const esJSON = JSON.stringify(es);
  const view = render(Harness, {
    definition: event,
    row,
    snapshot: en,
    include: timestampNames,
  });
  await screen.findAllByText('Created at');
  const english = new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(at));
  expect((await screen.findAllByText(english)).length).toBeGreaterThan(0);
  await view.rerender({
    definition: event,
    row,
    snapshot: es,
    include: timestampNames,
  });
  expect((await screen.findAllByText('Fecha de creación')).length).toBe(1);
  expect(screen.getAllByText('Fecha de actualización')).toHaveLength(1);
  const spanish = new Intl.DateTimeFormat('es', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(at));
  expect(spanish).not.toBe(english);
  expect((await screen.findAllByText(spanish)).length).toBeGreaterThan(0);
  await view.rerender({
    definition: event,
    row,
    snapshot: en,
    include: timestampNames,
  });
  expect((await screen.findAllByText('Created at')).length).toBeGreaterThan(0);
  expect(screen.getAllByText(english).length).toBeGreaterThan(0);
  expect(JSON.stringify(row)).toBe(canonical);
  expect(JSON.stringify(event)).toBe(definitionJSON);
  expect(JSON.stringify(es)).toBe(esJSON);
});
it.each([
  ['commerce', 'Customer'],
  ['inventory', 'StockLevel'],
  ['inventory', 'StockMovement'],
])(
  'uses Name context for actual %s %s synthetic projections even with the settings Display label catalog registered',
  async (directory, name) => {
    const definition = pick(
      await emitted(await scan(directory)),
      `@happyvertical/smrt-${directory}:${name}`,
    );
    expect(definition.displayLabelField).toBe('displayLabel');
    expect(definition.displayLabelProjection).toBeTruthy();
    const store = new I18nStore(snapshot('es'));
    expect(store.hasMessage('fields.synthetic.displayLabel.label')).toBe(true);
    const derive = (d: ScreenCollectionDefinition) =>
      deriveScreenFields(d, null, {
        mode: 'view',
        include: ['displayLabel'],
        translate: store.t,
        hasMessage: store.hasMessage,
      });
    expect(derive(definition)[0].label).toBe('Nombre');
    const canonical = JSON.stringify(definition);
    const override = (field: Partial<ScreenFieldDefinition>) => ({
      ...definition,
      fields: {
        ...definition.fields,
        displayLabel: { ...definition.fields.displayLabel, ...field },
      },
    });
    expect(derive(override({ label: 'Name' }))[0].label).toBe('Name');
    expect(derive(override({ label: '' }))[0].label).toBe('');
    expect(derive(override({ labelKey: null }))[0].label).toBe('Name');
    expect(derive(override({ labelKey: 'foreign.unknown' }))[0].label).toBe(
      'Name',
    );
    expect(derive(override({ labelKey: 'app.timestamp.label' }))[0].label).toBe(
      'Fecha propia del anfitrión',
    );
    const row = freeze({
      id: 'record',
      displayLabel: 'Caller canonical display label',
    });
    const raw = JSON.stringify(row);
    const view = render(Harness, {
      definition,
      row,
      snapshot: snapshot('es'),
      view: 'list',
      include: ['displayLabel'],
    });
    expect(
      await screen.findByRole('columnheader', { name: /Nombre/ }),
    ).toBeTruthy();
    expect(
      screen.getAllByText('Caller canonical display label').length,
    ).toBeGreaterThan(0);
    expect(view.container.textContent).not.toContain(
      'Etiqueta de visualización',
    );
    expect(JSON.stringify(row)).toBe(raw);
    expect(JSON.stringify(definition)).toBe(canonical);
    expect(Object.keys(row)).toEqual(['id', 'displayLabel']);
  },
  30000,
);
