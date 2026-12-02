import { readFileSync } from 'node:fs';
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { getMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { deriveCapabilities } from '../src/lib/ai/status.ts';
import {
  createBrowserAssistantTransport,
  GREETING,
} from '../src/lib/assistant/transport.ts';
import { errorSummary, missingRequired } from '../src/lib/data/columns.ts';
import {
  formatMoney,
  formatPercent,
  formatValue,
  recordCount,
} from '../src/lib/data/format.ts';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';
import { localizePlannerRecipe } from '../src/lib/i18n/recipes.ts';
import { translatePlannerStock } from '../src/lib/i18n/stock.ts';
import {
  BUILT_IN_PRESETS,
  presentBuiltInPreset,
} from '../src/lib/inference/presets.ts';
import type { Recipe } from '../src/lib/recipes/types.ts';
import Fixture from './localization.fixture.svelte';

const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );
const english = messages('en');
const spanish = messages('es');
const keyFor = (template: string) =>
  (() => {
    const entry = Object.entries(english).find(
      ([, value]) => value === template,
    );
    if (!entry) throw new Error(`Missing fixture template: ${template}`);
    return entry[0];
  })();
const store = (locale: string) =>
  createI18nContext({ locale, messages: messages(locale) });

describe('planner localization inventory and server rendering', () => {
  it('ships exact Spanish for every discovered key and preserves all placeholders', () => {
    expect(Object.keys(english).length).toBeGreaterThan(500);
    expect(Object.keys(spanish).sort()).toEqual(Object.keys(english).sort());
    for (const [key, template] of Object.entries(english)) {
      expect(getMessagePlaceholders(spanish[key]), key).toEqual(
        getMessagePlaceholders(template),
      );
      expect(spanish[key].trim(), key).not.toBe('');
      // Byte units and the Spanish negative “No” match English naturally.
      if (!['{size} bytes', '{size} KB', 'No', 'Total'].includes(template))
        expect(spanish[key], key).not.toBe(template);
    }
  });

  it('renders independent server snapshots without importing lazy pages first', () => {
    const es = render(Fixture, { props: { store: store('es') } }).body;
    const en = render(Fixture, { props: { store: store('en') } }).body;
    expect(es).toContain('Especificaciones');
    expect(es).toContain('Ayuda de Mi café {name}');
    expect(es).not.toContain('planner.copy.');
    expect(en).toContain('Specs');
    expect(en).toContain('Mi café {name} help');
    expect(render(Fixture, { props: { store: store('es') } }).body).toBe(es);
  });

  it('uses explicit locales for count, money, percentage, dates and booleans', () => {
    const t = store('es').t;
    expect(recordCount(0, 'es', t)).toBe('0 registros');
    expect(recordCount(1, 'es', t)).toBe('1 registro');
    expect(recordCount(2, 'es', t)).toBe('2 registros');
    expect(recordCount(12000, 'es', t)).toContain(
      new Intl.NumberFormat('es').format(12000),
    );
    expect(formatMoney(123456, 'es')).toBe(
      new Intl.NumberFormat('es', {
        style: 'currency',
        currency: 'USD',
      }).format(1234.56),
    );
    expect(formatPercent(0.0825, 'es')).toBe(
      new Intl.NumberFormat('es', {
        style: 'percent',
        maximumFractionDigits: 2,
      }).format(0.0825),
    );
    expect(
      formatValue(
        { name: 'active', type: 'boolean', required: false },
        true,
        undefined,
        'es',
        t,
      ),
    ).toBe('Sí');
    expect(
      formatValue(
        { name: 'date', type: 'datetime', required: false },
        '2026-12-02T18:30:00Z',
        undefined,
        'es',
        t,
      ),
    ).toBe(
      new Intl.DateTimeFormat('es', {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(new Date('2026-12-02T18:30:00Z')),
    );
    expect(
      formatValue(
        { name: 'date', type: 'datetime', required: false },
        'not-a-date',
        undefined,
        'es',
        t,
      ),
    ).toBe('not-a-date');
    expect(
      formatValue(
        { name: 'name', type: 'text', required: false },
        'My bakery',
        undefined,
        'es',
        t,
      ),
    ).toBe('My bakery');
  });

  it('translates dynamic capability states while preserving provider model names', () => {
    const t = store('es').t;
    const result = deriveCapabilities(
      {
        think: {
          status: 'ready',
          model: 'My model {x}',
          progress: 1,
          downloaded: true,
        },
        hear: { status: 'ready', mic: true },
        speak: { supported: false, readAloud: false },
      },
      t,
    );
    expect(result[0].label).toBe('Pensar: My model {x} listo');
    expect(result[1].label).toContain('dictado listo');
    expect(result[2].label).toContain('no dispone de síntesis de voz');
    expect(translatePlannerStock('Unrecognised external detail', t)).toBe(
      'Unrecognised external detail',
    );
    expect(translatePlannerStock('Could not connect.', t)).toBe(
      'No se pudo conectar.',
    );
  });

  it('keeps the pure catalog entry point separate from components and registration', () => {
    for (const file of ['catalog.ts', 'catalog.generated.ts', 'spanish.ts']) {
      const source = readFileSync(
        new URL(`../src/lib/i18n/${file}`, import.meta.url),
        'utf8',
      );
      expect(source).not.toMatch(/\.svelte|defineMessages|from ['"]svelte['"]/);
    }
  });
});

it('projects recipe/form defaults without changing stored IDs, filters, defaults or custom data', () => {
  const recipe: Recipe = {
    id: 'custom.recipe',
    label: 'Authored project',
    labelKey: keyFor('Project'),
    summary: 'Custom summary',
    synonyms: [],
    models: [],
    requires: [],
    nav: [
      {
        model: 'app:Product',
        label: 'Authored name',
        labelKey: keyFor('Name'),
        filter: { field: 'status', value: 'Save' },
      },
    ],
    forms: [
      {
        kind: 'field-map',
        id: 'custom.form',
        label: 'Simple product',
        labelKey: keyFor('Simple product'),
        kindLabel: 'Simple',
        kindLabelKey: keyFor('Simple'),
        model: 'app:Product',
        records: [],
        fields: [
          {
            id: 'name',
            label: 'Name',
            labelKey: keyFor('Name'),
            to: 'product.name',
            default: 'Save',
          },
        ],
      },
    ],
    options: {
      'app:Product': {
        fields: {
          name: {
            label: 'Authored name',
            labelKey: keyFor('Name'),
            default: 'Save',
          },
        },
      },
    },
  };
  const before = JSON.stringify(recipe);
  const es = localizePlannerRecipe(recipe, store('es').t);
  expect(es.label).toBe('Proyecto');
  expect(es.nav[0].label).toBe('Nombre');
  expect(es.nav[0].filter).toEqual(recipe.nav[0].filter);
  expect(es.forms?.[0].label).toBe('Producto sencillo');
  expect(es.forms?.[0].fields[0].default).toBe('Save');
  expect(es.options?.['app:Product'].fields?.name.label).toBe('Nombre');
  expect(es.options?.['app:Product'].fields?.name.default).toBe('Save');
  expect(JSON.stringify(recipe)).toBe(before);
  expect(
    localizePlannerRecipe(
      { ...recipe, label: 'Save', labelKey: undefined },
      store('es').t,
    ).label,
  ).toBe('Save');
  expect(
    localizePlannerRecipe(
      { ...recipe, labelKey: 'unknown.future.key' },
      store('es').t,
    ).label,
  ).toBe(recipe.label);
});

it('translates validation failures and preserves field names and host preset labels', () => {
  const t = store('es').t;
  const fields = [
    {
      name: 'name',
      label: 'Mi café {x}',
      type: 'text' as const,
      required: true,
    },
  ];
  const errors = missingRequired(fields, {}, new Set(), t);
  expect(errors.name).toBe('Mi café {x} es obligatorio.');
  expect(errorSummary(fields, errors, t, 'es')).toBe(
    'No se puede guardar todavía: falta Mi café {x}.',
  );
  expect(missingRequired(fields, { name: 'Something' }, new Set(), t)).toEqual(
    {},
  );
  const custom = {
    id: 'mine',
    label: 'Server',
    baseUrl: 'https://example.test',
    cors: 'Custom server instructions',
  };
  expect(presentBuiltInPreset(custom, t)).toBe(custom);
  expect(presentBuiltInPreset(BUILT_IN_PRESETS[0], t).label).toBe(
    'Ollama (en este equipo)',
  );
});

it('localizes authored assistant defaults while preserving equal-looking seeded conversation text', async () => {
  const transport = createBrowserAssistantTransport({
    model: () => null,
    store: { ids: [], add() {}, remove() {} },
    recipes: [],
    now: () => 0,
  });
  const greeting = (await transport.loadMessages('planner'))[0];
  expect(transport.presentMessage?.(greeting, store('es').t)).toBe(
    '¿Qué te gustaría crear?',
  );
  transport.seed({
    id: 'old-thread',
    messages: [
      { role: 'assistant', content: GREETING },
      { role: 'user', content: 'Save' },
    ],
  });
  const seeded = await transport.loadMessages('planner');
  expect(transport.presentMessage?.(seeded[1], store('es').t)).toBe(GREETING);
  expect(transport.presentMessage?.(seeded[2], store('es').t)).toBe('Save');
  const reply = await transport.sendMessage({
    threadId: 'planner',
    content: 'hello',
    clientRequestId: 'test-localization',
  });
  expect(
    reply.assistantMessage &&
      transport.presentMessage?.(reply.assistantMessage, store('es').t),
  ).toContain('Descarga primero un modelo');
  transport.reset();
  expect(
    transport.presentMessage?.(
      (await transport.loadMessages('planner'))[0],
      store('en').t,
    ),
  ).toBe(GREETING);
});

it('projects schema keys and descriptions while respecting equal-looking custom policy text', async () => {
  const { fieldLabelMessageKey, fieldDescriptionMessageKey } = await import(
    '@happyvertical/smrt-core/ui-metadata'
  );
  const { presentFieldLabel, presentFieldDescription, presentViewField } =
    await import('../src/lib/i18n/fields.ts');
  const objectRef = '@happyvertical/smrt-commerce:Customer';
  const labelKey = fieldLabelMessageKey(objectRef, 'name');
  const descriptionKey = fieldDescriptionMessageKey(objectRef, 'name');
  if (!labelKey || !descriptionKey)
    throw new Error('Invalid fixture object ref');
  const dict: Record<string, string> = {
    [labelKey]: 'Nombre',
    [descriptionKey]: 'Nombre del cliente',
    'explicit.label': 'Etiqueta explícita',
  };
  const i18n = {
    t: (key: string) => dict[key] ?? key,
    hasMessage: (key: string) => Object.hasOwn(dict, key),
  };
  const field = {
    name: 'name',
    type: 'text' as const,
    required: true,
    description: 'Customer name',
    descriptionSource: 'code' as const,
  };
  expect(presentFieldLabel(field, objectRef, i18n)).toBe('Nombre');
  expect(
    presentFieldLabel(
      { ...field, labelKey: 'explicit.label' },
      objectRef,
      i18n,
    ),
  ).toBe('Etiqueta explícita');
  expect(
    presentFieldLabel({ ...field, labelKey: 'unknown' }, objectRef, i18n),
  ).toBe('Name');
  expect(presentFieldDescription(field, objectRef, i18n)).toBe(
    'Nombre del cliente',
  );
  expect(
    presentFieldDescription(
      { ...field, descriptionSource: undefined },
      objectRef,
      i18n,
    ),
  ).toBe('Customer name');
  expect(
    presentFieldDescription(
      { ...field, description: undefined },
      objectRef,
      i18n,
    ),
  ).toBeUndefined();
  const policy = {
    ...field,
    label: 'Name',
    labelKey,
    help: 'Customer name',
    helpKey: descriptionKey,
    labelSource: 'policy' as const,
    helpSource: 'policy' as const,
  };
  expect(presentViewField(policy, objectRef, i18n)).toMatchObject({
    label: 'Name',
    help: 'Customer name',
  });
  expect(policy.label).toBe('Name');
});

it('keeps receipt wire text and opaque errors while re-projecting explicit diagnostics in either language', async () => {
  const { formatPlannerReceipt } = await import('../src/lib/i18n/receipts.ts');
  const { PlannerPresentationError, withPlannerErrorPresentation } =
    await import('../src/lib/i18n/translate.ts');
  const { renderPlannerMessage, plannerErrorMessage } = await import(
    '../src/lib/i18n/stock.ts'
  );
  const receipt = {
    summary: 'Imported 12000 recipes.',
    summaryPresentation: {
      parts: [
        {
          key: 'cookbook.receipts.import_cookbook',
          fallback: 'Imported 12000 recipes.',
          variables: { count: 12000 },
        },
      ],
    },
  };
  expect(formatPlannerReceipt(receipt, store('es').t, 'es')).toContain(
    new Intl.NumberFormat('es').format(12000),
  );
  expect(formatPlannerReceipt(receipt, store('es').t, 'es')).toContain(
    'recetas',
  );
  expect(receipt.summary).toBe('Imported 12000 recipes.');
  const key = keyFor('Could not save.');
  const source = new PlannerPresentationError('Could not save.', { key });
  const presentation = plannerErrorMessage(source);
  expect(renderPlannerMessage(presentation, store('es').t, 'es')).toBe(
    'No se pudo guardar.',
  );
  expect(renderPlannerMessage(presentation, store('en').t, 'en')).toBe(
    'Could not save.',
  );
  expect(
    renderPlannerMessage(
      plannerErrorMessage(new Error('Could not save.')),
      store('es').t,
      'es',
    ),
  ).toBe('Could not save.');
  const domain = new Error('Domain error');
  expect(withPlannerErrorPresentation(domain, { key })).toBe(domain);
  expect(domain.message).toBe('Domain error');
  expect(
    renderPlannerMessage(plannerErrorMessage(domain), store('es').t, 'es'),
  ).toBe('No se pudo guardar.');
});

it('re-renders nested import warnings and theme enums without altering canonical cookbook values', async () => {
  const { parseCookbookText } = await import('../src/lib/cookbook/validate.ts');
  const { COOKBOOK_SCHEMA, COOKBOOK_VERSION } = await import(
    '../src/lib/cookbook/types.ts'
  );
  const { describeCookbook } = await import('../src/lib/cookbook/describe.ts');
  const input = {
    $schema: COOKBOOK_SCHEMA,
    version: COOKBOOK_VERSION,
    recipes: [],
    features: [],
    policies: [],
    theme: { colorScheme: 'dark', borderRadius: 'md', contrast: 'more' },
    overviews: { 'unknown-page': { version: 1 } },
  };
  const presenters: import('../src/lib/i18n/translate.ts').PlannerPresenter[] =
    [];
  const parsed = parseCookbookText(JSON.stringify(input), {
    onDrop: (present) => presenters.push(present),
  });
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.dropped?.[0]).toContain('was dropped');
  expect(presenters[0](store('es').t, 'es')).toContain('se ha descartado');
  expect(presenters[0](store('en').t, 'en')).toBe(parsed.dropped?.[0]);
  const summary = describeCookbook(parsed.cookbook, store('es').t, 'es');
  expect(summary.find((line) => line.id === 'theme')?.text).toContain('Oscuro');
  expect(parsed.cookbook.theme).toEqual(input.theme);
  const invalid = parseCookbookText('{}', { translate: store('es').t });
  expect(invalid.ok).toBe(false);
  if (!invalid.ok) expect(invalid.error).not.toContain('must');
});

it('only marks the parser-authored fallback for translation', async () => {
  const { parseChange, FALLBACK_REPLY } = await import(
    '../src/lib/assistant/change.ts'
  );
  expect(parseChange('', []).reply).toBe('');
  const fallback = parseChange('{"broken":', []);
  expect(fallback.reply).toBe(FALLBACK_REPLY);
  expect(fallback.replyKey && store('es').t(fallback.replyKey)).toBe(
    'Perdona, ¿puedes repetirlo?',
  );
  const model = parseChange(JSON.stringify({ reply: FALLBACK_REPLY }), []);
  expect(model.reply).toBe(FALLBACK_REPLY);
  expect(model.replyKey).toBeUndefined();
});

it('localizes authored unreadable report fragments while preserving provider fragments', async () => {
  const { parseReportIntent, specFromIntent } = await import(
    '../src/lib/reports/intent.ts'
  );
  const source = {
    id: 'things',
    label: 'Mi informe',
    schema: [{ name: 'id', type: 'string' as const }],
    model: { id: '@custom/app:Thing', name: 'Thing', fields: [] } as never,
  };
  const intent = parseReportIntent({
    source: 'things',
    period: 'bad_period',
    unreadable: ['the period'],
    filters: [{ field: 'status', op: 'bad_op', value: 'done' }],
  });
  if (!intent) throw new Error('Missing intent');
  const result = specFromIntent(
    intent,
    [source],
    new Date('2026-12-02T00:00:00Z'),
  );
  if (result.ok) throw new Error('Expected followup');
  const spanish = result.questionPresent?.(store('es').t, 'es');
  expect(spanish).toContain('the period'); // Raw provider prose has no code provenance.
  expect(spanish).toContain('el filtro status');
  expect(spanish).toContain('el período');
  expect(spanish).toContain('Mi informe');
  expect(JSON.stringify(intent)).not.toContain('planner.copy.');
});
