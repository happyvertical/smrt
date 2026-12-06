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
import { modelSpanishMessages } from '../../../../../events/src/i18n/model-catalog.es.js';
import { modelEnglishMessages } from '../../../../../events/src/i18n/model-messages.js';
import { modelPluralSpanishMessages } from '../../../../../events/src/i18n/model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from '../../../../../events/src/i18n/model-plural-messages.js';
import { messageCatalog } from '../../../i18n/catalog.js';
import { screenTitles } from '../fields.js';
import { deriveRecordHeader } from '../record-header.js';
import { deriveScreenRelations } from '../relations.js';
import type { ScreenCollectionDefinition, ScreenRecord } from '../types.js';
import Harness from './model-title-harness.svelte';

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
    ...(locale === 'es' ? modelSpanishMessages : modelEnglishMessages),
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
it('localizes actual public generated singular/plural titles independently with current membership and preserves canonical definitions', () => {
  const store = new I18nStore(snapshot('en'));
  const bytes = JSON.stringify(event);
  expect(screenTitles(event, options(store))).toEqual({
    singular: 'Event',
    plural: 'Events',
  });
  store.snapshot = snapshot('es');
  expect(screenTitles(event, options(store))).toEqual({
    singular: 'Evento',
    plural: 'Eventos',
  });
  expect(
    deriveRecordHeader(event, [], { id: 'one' }, {}, options(store)).heading,
  ).toBe('Evento');
  expect(
    deriveRecordHeader(
      event,
      [],
      { id: 'one' },
      {},
      { ...options(store), title: 'Event' },
    ).heading,
  ).toBe('Event');
  const partial = new I18nStore({
    locale: 'es',
    messages: { 'events.models.Event.label': 'Evento' },
  });
  expect(screenTitles(event, options(partial))).toEqual({
    singular: 'Evento',
    plural: 'Events',
  });
  const pluralOnly = new I18nStore({
    locale: 'es',
    messages: { 'events.models.Event.plural_label': 'Eventos' },
  });
  expect(screenTitles(event, options(pluralOnly))).toEqual({
    singular: 'Event',
    plural: 'Eventos',
  });
  store.snapshot = snapshot('en');
  expect(screenTitles(event, options(store))).toEqual({
    singular: 'Event',
    plural: 'Events',
  });
  expect(JSON.stringify(event)).toBe(bytes);
  expect(JSON.stringify(manifests.get('events'))).toBe(eventManifestJSON);
});
it('preserves equal-English, empty, malformed null, missing-key and foreign host caption branches without Spanish inflection or key guessing', () => {
  const store = new I18nStore(snapshot('es'));
  expect(screenTitles({ ...event, label: 'Events' }, options(store))).toEqual({
    singular: 'Event',
    plural: 'Events',
  });
  expect(
    screenTitles({ ...event, singularLabel: 'Event' }, options(store)),
  ).toEqual({ singular: 'Event', plural: 'Eventos' });
  expect(
    screenTitles({ ...event, label: '', singularLabel: '' }, options(store)),
  ).toEqual({ singular: '', plural: '' });
  expect(
    screenTitles(
      {
        ...event,
        label: null,
        singularLabel: null,
      } as unknown as ScreenCollectionDefinition,
      options(store),
    ),
  ).toEqual({ singular: 'Evento', plural: 'Eventos' });
  for (const objectRef of [
    '@foreign/app:Event',
    'Event',
    '@happyvertical/smrt-events:NotInDictionary',
  ]) {
    const def = { ...event, objectRef };
    expect(screenTitles(def, options(store))).toEqual({
      singular: 'Event',
      plural: 'Events',
    });
  }
  expect(screenTitles(event, { translate: store.t })).toEqual({
    singular: 'Event',
    plural: 'Events',
  });
  expect(
    screenTitles(event, options(new I18nStore({ locale: 'es', messages: {} }))),
  ).toEqual({ singular: 'Event', plural: 'Events' });
});
it('threads current captions into indirect relationship and record header projections without modifying relation identity', () => {
  const parent = {
    ...event,
    name: 'parents',
    objectRef: '@foreign/app:Parent',
  };
  const child = {
    ...event,
    fields: { ...event.fields, parentId: { type: 'foreignKey' } },
    relationships: [
      { field: 'parentId', kind: 'foreignKey', relatedCollection: 'parents' },
    ],
  } as ScreenCollectionDefinition;
  const definitions = freeze({ parents: parent, events: child });
  const bytes = JSON.stringify(definitions);
  const store = new I18nStore(snapshot('en'));
  expect(
    deriveScreenRelations(definitions, parent.objectRef, options(store))[0]
      .label,
  ).toBe('Events');
  store.snapshot = snapshot('es');
  const relation = deriveScreenRelations(
    definitions,
    parent.objectRef,
    options(store),
  )[0];
  expect(relation.label).toBe('Eventos');
  expect(relation.model).toBe(event.objectRef);
  expect(relation.field).toBe('parentId');
  store.snapshot = snapshot('en');
  expect(
    deriveScreenRelations(definitions, parent.objectRef, options(store))[0]
      .label,
  ).toBe('Events');
  expect(JSON.stringify(definitions)).toBe(bytes);
});
for (const kind of [
  'recipe-list',
  'recipe-view',
  'list',
  'detail',
  'edit',
  'record',
] as const) {
  it(`updates ${kind} actual public definition headings en→es→en, preserving explicit title and readonly wire data`, async () => {
    const row = freeze({ id: 'one' });
    const bytes = JSON.stringify({ definition: event, row });
    const view = render(Harness, {
      definition: event,
      row,
      snapshot: freeze(snapshot('en')),
      kind,
    });
    const expected = (locale: string) =>
      kind === 'edit'
        ? locale === 'es'
          ? 'Editar evento'
          : 'Edit event'
        : kind === 'list' || kind === 'recipe-list'
          ? locale === 'es'
            ? 'Eventos'
            : 'Events'
          : locale === 'es'
            ? 'Evento'
            : 'Event';
    await screen.findByRole('heading', { name: expected('en') });
    await view.rerender({ snapshot: freeze(snapshot('es')) });
    await screen.findByRole('heading', { name: expected('es') });
    await view.rerender({ snapshot: freeze(snapshot('en')) });
    await screen.findByRole('heading', { name: expected('en') });
    if (!kind.startsWith('recipe')) {
      await view.rerender({ snapshot: freeze(snapshot('es')), title: 'Event' });
      await screen.findByRole('heading', { name: 'Event' });
    }
    expect(JSON.stringify({ definition: event, row })).toBe(bytes);
  });
}
