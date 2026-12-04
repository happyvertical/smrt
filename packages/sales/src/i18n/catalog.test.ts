import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localizeRecipeDefinition } from '@happyvertical/smrt-core/cookbook/engine';
import { getTestManifestPath } from '@happyvertical/smrt-vitest';
import { describe, expect, it } from 'vitest';
import { entryDescription } from '../../../planner/src/lib/recipes/sections.js';
import { messageCatalog } from './catalog.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';

const placeholders = (value: string) =>
  [...value.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)]
    .map((match) => match[1])
    .sort();
describe('package localization catalog', () => {
  it('publishes exact Spanish generated-field labels without mutating field identifiers', () => {
    expect(Object.keys(fieldEnglishMessages).sort()).toEqual(
      Object.keys(fieldSpanishMessages).sort(),
    );
    for (const [key, template] of Object.entries(fieldEnglishMessages)) {
      expect(
        messageCatalog.messages.find(
          (message) => message.key === key && message.locale === 'en',
        )?.template,
      ).toBe(template);
      expect(
        messageCatalog.messages.find(
          (message) => message.key === key && message.locale === 'es',
        )?.template,
      ).toBe(fieldSpanishMessages[key]);
      expect(fieldSpanishMessages[key]?.trim(), key).toBeTruthy();
    }
  });

  it('includes every statically referenced owned component key before lazy UI imports', () => {
    const keys = new Set(
      messageCatalog.messages
        .filter((message) => message.locale === 'en')
        .map((message) => message.key),
    );
    const walk = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? walk(join(directory, entry.name))
          : [join(directory, entry.name)],
      );
    for (const file of walk(
      fileURLToPath(new URL('../', import.meta.url)),
    ).filter(
      (file) => file.endsWith('.svelte') && !file.includes('__tests__'),
    )) {
      for (const match of readFileSync(file, 'utf8').matchAll(
        /B\[['"]([^'"]+)['"]\]/g,
      ))
        expect(keys.has(match[1]), `${file}: ${match[1]}`).toBe(true);
    }
  });

  it('catalogs authored metadata keys used by lazy discovery and generated field help', () => {
    const keys = new Set(
      messageCatalog.messages
        .filter((message) => message.locale === 'en')
        .map((message) => message.key),
    );
    const walk = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? walk(join(directory, entry.name))
          : [join(directory, entry.name)],
      );
    for (const file of walk(
      fileURLToPath(new URL('../', import.meta.url)),
    ).filter(
      (file) =>
        file.endsWith('.ts') &&
        !file.includes('__tests__') &&
        !file.endsWith('.test.ts'),
    )) {
      for (const match of readFileSync(file, 'utf8').matchAll(
        /(?:label|description|displayName|title|summary|help|noun|fallback|message)Key\s*[:=]\s*['"]([^'"]+)['"]/g,
      )) {
        if (match[1].startsWith('sales.') && !match[1].endsWith('.'))
          expect(keys.has(match[1]), `${file}: ${match[1]}`).toBe(true);
      }
    }
  });
  it('has one exact Spanish translation per English message with identical named variables', () => {
    const english = messageCatalog.messages.filter(
      (message) => message.locale === 'en',
    );
    const spanish = messageCatalog.messages.filter(
      (message) => message.locale === 'es',
    );
    expect(english.length).toBeGreaterThan(0);
    expect(new Set(english.map((message) => message.key)).size).toBe(
      english.length,
    );
    expect(new Set(spanish.map((message) => message.key)).size).toBe(
      spanish.length,
    );
    expect(spanish.map((message) => message.key).sort()).toEqual(
      english.map((message) => message.key).sort(),
    );
    for (const message of english) {
      const translated = spanish.find(
        (candidate) => candidate.key === message.key,
      );
      expect(translated?.template.trim(), message.key).toBeTruthy();
      expect(placeholders(translated!.template), message.key).toEqual(
        placeholders(message.template),
      );
      expect(translated!.template, message.key).not.toMatch(
        /^(?:ES:|Español:|\[es\])/,
      );
    }
  });
  it('supplies real Spanish interface copy independently of UI imports', () => {
    const spanish = messageCatalog.messages.filter(
      (message) => message.locale === 'es',
    );
    expect(spanish.some((message) => /[áéíóúñ¿¡]/.test(message.template))).toBe(
      true,
    );
    expect(messageCatalog.packageName).toBe('@happyvertical/smrt-sales');
  });
});

it('presents the complete Sales pipeline description in Planner discovery', () => {
  const catalog = JSON.parse(
    readFileSync(
      new URL('../../../planner/src/lib/catalog/catalog.json', import.meta.url),
      'utf8',
    ),
  );
  const model = catalog.packages
    .find(
      (entry: { packageName: string }) =>
        entry.packageName === messageCatalog.packageName,
    )
    .models.find(
      (entry: { name: string }) => entry.name === 'PipelineDefinition',
    );

  for (const [locale, expected] of [
    [
      'en',
      'PipelineDefinition names an ordered set of stages that opportunities move through. Tenants can configure several pipelines (for example, default, enterprise, and renewals) and reshape stages while retaining the Lead and Opportunity models.',
    ],
    [
      'es',
      'PipelineDefinition da nombre a un conjunto ordenado de etapas por las que avanzan las oportunidades. Cada organización puede configurar varios procesos (por ejemplo, default, enterprise y renewals) y reorganizar las etapas conservando los modelos Lead y Opportunity.',
    ],
  ]) {
    const messages = new Map(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    );
    const t = (key: string) => messages.get(key) ?? key;
    const has = (key: string) => messages.has(key);
    expect(entryDescription(undefined, model, t, has)).toBe(expected);
    expect(entryDescription('Host text', model, t, has)).toBe('Host text');
    expect(entryDescription('', model, t, has)).toBe('');
  }
});

it('projects scanned CRM navigation and keeps model field help on its own key', () => {
  type Recipe = Parameters<typeof localizeRecipeDefinition>[0] & {
    nav: { label: string; model: string }[];
  };
  const manifest = JSON.parse(readFileSync(getTestManifestPath(), 'utf8'));
  const recipe: Recipe | undefined = manifest.recipes.find(
    (entry: Recipe) => entry.id === 'sales.pipeline',
  );
  if (!recipe)
    throw new Error('Missing sales.pipeline in the scanned manifest');

  const original = JSON.stringify(recipe);
  const pipeline = '@happyvertical/smrt-sales:PipelineDefinition';
  const pipelineField = manifest.objects[pipeline].fields.key;
  expect(pipelineField.descriptionKey).toBe(
    'sales.fields.pipelinedefinition.key.description',
  );
  const visibility = Object.values(recipe.options ?? {}).flatMap((option) =>
    Object.values(option.fields ?? {}),
  );
  expect(visibility).toEqual(
    Array.from({ length: 17 }, () => ({ visibility: 'hidden' })),
  );

  for (const [locale, navCaption, fieldHelp] of [
    ['en', 'Pipelines', 'A short code for the pipeline.'],
    ['es', 'Flujos de ventas', 'Un código corto para el flujo de ventas.'],
  ]) {
    const messages = new Map(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    );
    const t = (key: string) => messages.get(key) ?? key;
    const localized = localizeRecipeDefinition(recipe, t);
    expect(localized.nav.find((entry) => entry.model === pipeline)?.label).toBe(
      navCaption,
    );
    expect(t(pipelineField.descriptionKey)).toBe(fieldHelp);
    expect(localized.options).toEqual(recipe.options);
  }
  expect(JSON.stringify(recipe)).toBe(original);
});
