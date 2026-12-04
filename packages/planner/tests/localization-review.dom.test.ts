import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import { aiState } from '../src/lib/ai/instance.ts';
import { VoiceSession } from '../src/lib/assistant/voice.svelte.ts';
import {
  catalog,
  getModel,
  getModelByQualifiedName,
} from '../src/lib/catalog/index.ts';
import { cookbookStore } from '../src/lib/cookbook/store.svelte.ts';
import { defaultTaxCode } from '../src/lib/data/money.ts';
import { createMemoryDataSource } from '../src/lib/data/source.ts';
import { buildFeatureCards } from '../src/lib/features/catalogue.ts';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';
import { plannerCount } from '../src/lib/i18n/count.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { getLibraryCookbook } from '../src/lib/library/index.ts';
import { featureEntries, filterFeatures } from '../src/lib/recipes/features.ts';
import { getRecipe, recipes } from '../src/lib/recipes/index.ts';
import { recipeState } from '../src/lib/recipes/state.svelte.ts';
import Host from './localization-host.fixture.svelte';
import Fixture from './localization-review.fixture.svelte';

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((row) => row.locale === locale)
      .map((row) => [row.key, row.template]),
  ),
});
async function settle() {
  for (let i = 0; i < 8; i++) {
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
function container() {
  const target = document.createElement('div');
  document.body.append(target);
  return target;
}

it.each([
  0, 1, 2,
])('uses browser provider verb agreement for %i options after en/es/en switches', async (count) => {
  const original = buildFeatureCards(recipes, catalog.packages).find((card) =>
    card.providers.some((provider) => provider.browserOptions.length),
  );
  if (!original) throw new Error('Actual browser provider missing');
  const provider = original.providers.find(
    (provider) => provider.browserOptions.length,
  );
  if (!provider) throw new Error('Actual provider missing');
  const names = ['webllm', 'bitgpu'].slice(0, count);
  const card = {
    ...original,
    providers: [{ ...provider, browserOptions: names }],
  };
  const before = JSON.stringify(card),
    store = createI18nContext(snapshot('en')),
    target = container();
  const app = mount(Fixture, {
    target,
    props: { store, card, mode: 'feature' },
  });
  try {
    for (const locale of ['en', 'es', 'es_ES', 'en']) {
      const language = locale.startsWith('es') ? 'es' : 'en';
      store.snapshot = { ...snapshot(language), locale };
      await settle();
      const text =
        target.querySelector('[data-smrt-component="FeatureCard"]')
          ?.textContent ?? '';
      if (count) {
        expect(text).toContain(
          language === 'es'
            ? count === 1
              ? 'se ejecuta'
              : 'se ejecutan'
            : count === 1
              ? 'runs'
              : 'run',
        );
        expect(text).toContain('WebLLM');
        if (count === 2 && locale === 'es_ES')
          expect(text).toContain('WebLLM and BitGPU');
      } else {
        expect(text).not.toContain('se ejecut');
        expect(text).not.toContain('in the browser with no key');
      }
    }
    expect(JSON.stringify(card)).toBe(before);
  } finally {
    await unmount(app);
    target.remove();
  }
});

it('uses whole cookbook offer phrases while preserving the actual name and pending offer', async () => {
  const native = aiState.session.transport;
  native.reset();
  aiState.useChat(
    {
      message: async () =>
        JSON.stringify({
          reply: 'Mi café {name}',
          add: [],
          remove: [],
          cookbook: 'bakery',
        }),
    },
    'Test',
  );
  await native.sendMessage({
    threadId: 'planner',
    clientRequestId: 'localized-offer',
    content: 'I run a bakery',
  });
  const name = getLibraryCookbook('bakery')?.name;
  if (!name) throw new Error('Actual cookbook missing');
  const before = JSON.stringify(cookbookStore.snapshot()),
    store = createI18nContext(resolvePlannerSnapshot('en')),
    target = container();
  const app = mount(Fixture, { target, props: { store, mode: 'assistant' } });
  try {
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      const offer = target.querySelector('.smrt-browser-assistant__offer');
      expect(offer).not.toBeNull();
      expect(offer?.querySelector('strong')?.textContent).toBe(
        locale === 'es' ? `Recetario ${name}` : `${name} cookbook`,
      );
      expect(offer?.querySelector('button')?.textContent?.trim()).toBe(
        locale === 'es'
          ? `Añadir el recetario ${name}`
          : `Add ${name} cookbook`,
      );
      expect(offer?.getAttribute('aria-label')).toBe(
        locale === 'es'
          ? `Añadir el recetario ${name}`
          : `Add the ${name} cookbook`,
      );
      const menu = offer?.querySelector('.smrt-browser-assistant__offer-menu');
      expect(menu?.textContent).toContain(
        locale === 'es' ? 'Contabilidad' : 'Accounting',
      );
      expect(menu?.textContent).toContain('Cafe orders');
      expect(target.textContent).toContain('Mi café {name}');
    }
    expect(JSON.stringify(cookbookStore.snapshot())).toBe(before);
    expect(aiState.session.offers.pending()?.cookbookId).toBe('bakery');
  } finally {
    await unmount(app);
    target.remove();
    native.reset();
  }
});

it.each([
  0, 1, 2,
])('renders the reachable search hidden count %i with singular/plural en/es/en', async (count) => {
  const all = featureEntries(catalog, recipes);
  const queries = [
    ...new Set(all.flatMap((entry) => [entry.name, ...entry.fieldNames])),
  ];
  const query = queries.find(
    (query) =>
      filterFeatures(all, query).filter((entry) => entry.plumbing).length ===
      count,
  );
  if (!query) throw new Error(`No actual search producing hidden=${count}`);
  const store = createI18nContext(snapshot('en')),
    target = container();
  const app = mount(Fixture, { target, props: { store, mode: 'records' } });
  try {
    await settle();
    const input = target.querySelector<HTMLInputElement>(
      'input[type="search"]',
    );
    if (!input) throw new Error('Search missing');
    input.value = query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = snapshot(locale);
      await settle();
      const text =
        target.querySelector('[data-smrt-part="count"]')?.textContent ?? '';
      if (count)
        expect(text).toContain(
          locale === 'es'
            ? `(${count} ${count === 1 ? 'oculto' : 'ocultos'})`
            : `(${count} hidden)`,
        );
      else expect(text).not.toMatch(/hidden|ocult/);
    }
  } finally {
    await unmount(app);
    target.remove();
  }
});

it('updates the actual AI route document title after mounted en/es/en switching', async () => {
  cookbookStore.reset();
  location.hash = '#/ai/';
  const store = createI18nContext(snapshot('en')),
    target = container();
  const app = mount(Host, { target, props: { store } });
  try {
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = snapshot(locale);
      await settle();
      expect(document.title).toBe(
        locale === 'es' ? 'Modelos de IA' : 'AI models',
      );
    }
  } finally {
    await unmount(app);
    target.remove();
    location.hash = '';
    cookbookStore.reset();
  }
});

it.each([
  'features',
  'recipes',
] as const)('retains recipe IDs and reprojects a completed %s action', async (mode) => {
  const id = 'commerce.invoicing';
  const recipe = getRecipe(id);
  if (!recipe) throw new Error('Missing invoices recipe');
  const store = createI18nContext(resolvePlannerSnapshot('es'));
  const target = container();
  const previous = cookbookStore.snapshot();
  recipeState.clear();
  const app = mount(Fixture, { target, props: { store, mode } });
  const selector =
    mode === 'features'
      ? `input[aria-describedby^="feature-${id}-summary"]`
      : `input[aria-describedby^="card-${id}-summary"], input[aria-describedby^="sub-${id}-summary"]`;
  const status = () =>
    target
      .querySelector(
        '.smrt-' +
          (mode === 'features' ? 'features-panel' : 'recipe-cards') +
          '__notice',
      )
      ?.textContent?.trim();
  const press = () => {
    const input = target.querySelector<HTMLInputElement>(selector);
    if (!input || input.disabled)
      throw new Error('Missing available recipe toggle');
    input.click();
  };
  try {
    await settle();
    const before = [...recipeState.ids];
    press();
    await settle();
    const added = recipeState.ids.filter((key) => !before.includes(key));
    expect(added).toEqual(expect.arrayContaining([id, 'commerce.customers']));
    const applied = JSON.stringify(cookbookStore.snapshot());
    expect(getRecipe(id, store.t)?.label).not.toBe(recipe.label);
    for (const locale of ['es', 'en', 'es']) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      const names = added
        .map((key) => getRecipe(key, store.t)?.label ?? key)
        .join(', ');
      expect(status()).toBe(
        store.t(
          mode === 'features'
            ? 'planner.copy.added_value1_069f3d'
            : 'planner.copy.added_value1_to_the_menu_3a9dd1',
          { value1: names },
        ),
      );
      expect(JSON.stringify(cookbookStore.snapshot())).toBe(applied);
    }
    press();
    await settle();
    expect(recipeState.ids).not.toContain(id);
    expect(status()).toContain(getRecipe(id, store.t)?.label);
    store.snapshot = resolvePlannerSnapshot('en');
    await settle();
    expect(status()).toContain(recipe.label);
    expect(recipeState.ids).not.toContain(id);
  } finally {
    await unmount(app);
    cookbookStore.apply(previous);
    target.remove();
  }
});

it('reprojects the record-feature notice while retaining the selected model id', async () => {
  const target = container();
  const before = cookbookStore.snapshot();
  recipeState.clear();
  const entries = featureEntries(catalog, recipes);
  const chosen = entries.find(
    (entry) =>
      !entry.plumbing &&
      entries.filter(({ label }) => label === entry.label).length === 1 &&
      getModelByQualifiedName(entry.id)?.model.labelKey,
  );
  if (!chosen) throw new Error('No record feature with an owning model key');
  const key = getModelByQualifiedName(chosen.id)?.model.labelKey;
  if (!key) throw new Error('Missing record feature label key');
  const presentation = (locale: string) =>
    resolvePlannerSnapshot(
      locale,
      locale === 'es' ? { [key]: 'Registro de prueba' } : {},
    );
  const store = createI18nContext(presentation('es'));
  const app = mount(Fixture, { target, props: { store, mode: 'records' } });
  const status = () =>
    target.querySelector('p[role="status"]')?.textContent?.trim();
  try {
    await settle();
    const row = [...target.querySelectorAll('li')].find(
      (item) => item.querySelector('a')?.textContent === 'Registro de prueba',
    );
    const input = row?.querySelector('input');
    if (!input) throw new Error('Record switch missing');
    input.click();
    await settle();
    expect(recipeState.features).toEqual([chosen.id]);
    for (const locale of ['es', 'en', 'es']) {
      store.snapshot = presentation(locale);
      await settle();
      const caption = featureEntries(catalog, recipes, store).find(
        (entry) => entry.id === chosen.id,
      )?.label;
      expect(status()).toBe(
        store.t('planner.copy.added_value1_to_the_menu_3a9dd1', {
          value1: caption,
        }),
      );
      expect(recipeState.features).toEqual([chosen.id]);
    }
    input.click();
    await settle();
    expect(status()).toBe(
      store.t('planner.copy.removed_value1_from_the_menu_bdc79b', {
        value1: 'Registro de prueba',
      }),
    );
    expect(recipeState.features).toEqual([]);
  } finally {
    await unmount(app);
    cookbookStore.apply(before);
    target.remove();
  }
});

it('formats speech progress without changing numeric values', async () => {
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const target = container();
  const voice = new VoiceSession({
    storage: null,
    createModel: () => {
      throw new Error('Unexpected model download');
    },
  });
  voice.progress = 0.505;
  voice.status = 'downloading';
  const cancel = vi.spyOn(voice, 'cancel');
  const app = mount(Fixture, {
    target,
    props: { store, mode: 'numbers', voice },
  });
  try {
    for (const locale of ['en', 'es', 'fr-FR', 'ar-EG']) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      const expectedPercent = new Intl.NumberFormat(locale, {
        style: 'percent',
      }).format(0.51);
      const progress = target.querySelector('progress');
      expect(progress?.value).toBe(51);
      expect(progress?.max).toBe(100);
      expect(progress?.textContent).toBe(expectedPercent);
      expect(
        target.querySelector(
          '[data-smrt-component="VoiceTyping"] [role="status"]',
        )?.textContent,
      ).toContain(expectedPercent);
    }
    target
      .querySelector<HTMLButtonElement>(
        '[data-smrt-component="VoiceTyping"] button',
      )
      ?.click();
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    await unmount(app);
    target.remove();
  }
});

it('shows the actual package field count with locale-specific digits', async () => {
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const target = container();
  const voice = new VoiceSession({
    storage: null,
    createModel: () => {
      throw new Error('Unexpected model download');
    },
  });
  const app = mount(Fixture, {
    target,
    props: { store, mode: 'numbers', voice },
  });
  try {
    const invoice = getModel('commerce', 'Invoice');
    const count = invoice?.fields.filter((field) => !field.system).length;
    expect(count).toBeGreaterThan(1);
    for (const locale of ['en', 'es', 'ar-EG']) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      const row = target.querySelector(
        'li a[href*="/m/commerce/Invoice/"]',
      )?.parentElement;
      expect(row?.querySelector('[data-smrt-part="meta"]')?.textContent).toBe(
        new Intl.NumberFormat(locale).format(count ?? 0) +
          (locale === 'es' ? ' campos' : ' fields'),
      );
    }
  } finally {
    await unmount(app);
    target.remove();
  }
});

it('uses localized stock model captions while preserving a caller’s relation label and model identity', async () => {
  const customer = getModel('commerce', 'Customer');
  const field = getModel('commerce', 'Invoice')?.fields.find(
    ({ name }) => name === 'customerId',
  );
  if (!customer || !field)
    throw new Error('Missing stock invoice customer relation');
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const target = container();
  const before = cookbookStore.snapshot();
  recipeState.add('commerce.customers');
  const pick = vi.fn();
  const source = createMemoryDataSource({ empty: [customer.id] });
  const app = mount(Fixture, {
    target,
    props: {
      store,
      model: customer,
      field,
      mode: 'captions',
      onpick: pick,
      source,
    },
  });
  try {
    await settle();
    const relation = () =>
      [...target.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) =>
          button.getAttribute('aria-label') ===
          (store.locale === 'es' ? 'Nuevo: Cliente' : 'New Customer'),
      );
    expect(relation()).toBeDefined();
    store.snapshot = resolvePlannerSnapshot('es');
    await settle();
    expect(relation()).toBeDefined();
    expect(target.textContent).toContain('Buyer ID');
    const options = target.querySelector(
      '[data-smrt-component="ModelOptions"]',
    );
    expect(options?.getAttribute('aria-label')).toBe('Opciones de Cliente');
    expect(options?.querySelector('h3')?.textContent).toBe(
      'Opciones de Cliente',
    );
    relation()?.click();
    await settle();
    expect(
      document
        .querySelector('dialog[data-smrt-component="RelationField"]')
        ?.getAttribute('aria-label'),
    ).toBe('Nuevo: Cliente');
    expect(field.related).toBe(customer.id);
    expect(pick).not.toHaveBeenCalled();
    const dialog = document.querySelector<HTMLDialogElement>(
      'dialog[data-smrt-component="RelationField"]',
    );
    const name = dialog?.querySelector<HTMLInputElement>('[id$="-name"]');
    if (!name) throw new Error('Customer name control missing');
    name.value = 'Exact buyer name {literal}';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    dialog?.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect(pick).toHaveBeenCalledOnce());
    const rows = await source.list(customer);
    expect(rows.map(({ id }) => id)).toEqual([pick.mock.calls[0]?.[0]]);
  } finally {
    await unmount(app);
    cookbookStore.apply(before);
    target.remove();
  }
});

it('uses the existing singular and plural field templates for zero, one and many', () => {
  const english = createI18nContext(resolvePlannerSnapshot('en'));
  const spanish = createI18nContext(resolvePlannerSnapshot('es'));
  expect(
    [0, 1, 2].map((count) => plannerCount(count, 'fields', 'en', english.t)),
  ).toEqual(['0 fields', '1 field', '2 fields']);
  expect(
    [0, 1, 2].map((count) => plannerCount(count, 'fields', 'es', spanish.t)),
  ).toEqual(['0 campos', '1 campo', '2 campos']);
});

it('uses distinct current ready-dock captions for injected and configured host chat', async () => {
  const before = JSON.parse(JSON.stringify(aiState.inference));
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const target = container();
  const model = {
    message: async () => {
      throw new Error('Unexpected inference call');
    },
  };
  const app = mount(Fixture, { target, props: { store, mode: 'assistant' } });
  const caption = () =>
    target.querySelector('.smrt-browser-assistant__model-name')?.textContent;
  try {
    for (const [prepare, en, es] of [
      [
        () => aiState.useChat(model, 'Host model'),
        'Host model',
        'Modelo del anfitrión',
      ],
      [
        () =>
          aiState.configure({
            config: { mode: 'host', host: { endpoint: '/never-called' } },
          }),
        'Server',
        'Servidor',
      ],
      [
        () => {
          aiState.configure({ config: { mode: 'byo' } });
          aiState.session.useRemote(model, 'Server {literal}');
        },
        'Server {literal}',
        'Server {literal}',
      ],
    ] as const) {
      prepare();
      for (const [locale, expected] of [
        ['en', en],
        ['es', es],
        ['en', en],
      ]) {
        store.snapshot = resolvePlannerSnapshot(locale);
        await settle();
        expect(aiState.session.status).toBe('ready');
        expect(caption()).toBe(expected);
      }
    }
  } finally {
    await unmount(app);
    target.remove();
    aiState.configure({ config: before });
  }
});

it.each([
  [0, 'Out-of-scope', 'Fuera de ámbito'],
  [0.0825, 'Default 8.25%', 'Predeterminado 8,25 %'],
  [0.08123456, 'Default 8.123456%', 'Predeterminado 8,123456 %'],
] as const)('projects the generated tax caption at rate %s without altering canonical amounts', async (taxRate, en, es) => {
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const canonical = JSON.stringify(defaultTaxCode(taxRate));
  const target = container();
  const app = mount(Fixture, {
    target,
    props: { store, mode: 'tax', taxRate },
  });
  try {
    for (const [locale, expected] of [
      ['en', en],
      ['es', es],
      ['en', en],
    ]) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      const defaults = target.querySelector(
        '.smrt-app-settings__tax-codes > p',
      );
      expect(defaults?.querySelector('strong')?.textContent).toBe(expected);
      if (taxRate) {
        const percent = new Intl.NumberFormat(locale, {
          style: 'percent',
          maximumFractionDigits: 6,
        }).format(taxRate);
        expect(defaults?.textContent).toContain(
          (locale === 'es' ? 'Impuesto ' : 'Tax ') + percent,
        );
      } else {
        expect(defaults?.textContent).toContain(expected);
      }
      expect(
        target.querySelector('[data-tax-code="ca-gst"]')?.textContent,
      ).toContain('Canada GST 5%');
      expect(JSON.stringify(defaultTaxCode(taxRate))).toBe(canonical);
    }
  } finally {
    await unmount(app);
    target.remove();
  }
});

it('formats both real AI setup progress values only at their display boundary', async () => {
  const store = createI18nContext(resolvePlannerSnapshot('fr-FR'));
  const target = container();
  const session = aiState.session,
    voice = aiState.voice;
  const inference = JSON.parse(JSON.stringify(aiState.inference));
  const before = {
    status: session.status,
    progress: session.progress,
    voiceStatus: voice.status,
    voiceProgress: voice.progress,
    preparing: voice.preparing,
  };
  aiState.configure({ config: { mode: 'browser' } });
  session.status = 'loading';
  session.progress = { progress: 0.505, text: 'Raw download hint {literal}' };
  voice.status = 'downloading';
  voice.progress = 0.806;
  voice.preparing = false;
  const app = mount(Fixture, { target, props: { store, mode: 'downloads' } });
  try {
    for (const locale of ['fr-FR', 'ar-EG']) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      const progress = [...target.querySelectorAll('progress')];
      expect(progress.map((node) => [node.value, node.max])).toEqual([
        [51, 100],
        [81, 100],
      ]);
      expect(progress.map((node) => node.textContent?.trim())).toEqual(
        [0.51, 0.81].map((value) =>
          new Intl.NumberFormat(locale, { style: 'percent' }).format(value),
        ),
      );
      expect(target.textContent).toContain('Raw download hint {literal}');
    }
  } finally {
    await unmount(app);
    target.remove();
    aiState.configure({ config: inference });
    session.status = before.status;
    session.progress = before.progress;
    voice.status = before.voiceStatus;
    voice.progress = before.voiceProgress;
    voice.preparing = before.preparing;
  }
});

it('formats actual child rows and all four generated tool counts with locale digits', async () => {
  const model = getModel('commerce', 'Invoice');
  const child = getModel('commerce', 'InvoiceLineItem');
  if (!model || !child) throw new Error('Stock invoice models missing');
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const source = createMemoryDataSource({ empty: [model.id, child.id] });
  const row = await source.create(child, {
    invoiceId: 'r101-parent',
    quantity: 1,
    unitPrice: 100,
  });
  const canonical = JSON.stringify(await source.list(child));
  const authored = [
    model.rest.length,
    model.mcp.length,
    model.cli.length,
    model.methods.filter((method) => method.aiCallable).length,
  ];
  const target = container();
  const app = mount(Fixture, {
    target,
    props: { store, mode: 'counted-tools', source, model, child },
  });
  try {
    await settle();
    const tools = target.querySelector('[data-smrt-component="ConnectTools"]');
    const disclosure = tools?.querySelector<HTMLButtonElement>(
      'button[aria-expanded="false"]',
    );
    disclosure?.click();
    for (const locale of ['en', 'ar-EG', 'en_US', 'en']) {
      const formatLocale = locale === 'en_US' ? 'en-US' : locale;
      store.snapshot = { ...resolvePlannerSnapshot(formatLocale), locale };
      await settle();
      expect(store.locale).toBe(locale);
      const fmt = new Intl.NumberFormat(formatLocale);
      expect(
        target.querySelector('[data-smrt-component="ChildRecords"] h3 small')
          ?.textContent,
      ).toBe(fmt.format(1));
      expect(
        [...(tools?.querySelectorAll('article h4 span') ?? [])].map(
          (node) => node.textContent,
        ),
      ).toEqual(authored.map((count) => fmt.format(count)));
      expect((await source.list(child))[0]?.id).toBe(row.id);
      expect(JSON.stringify(await source.list(child))).toBe(canonical);
    }
  } finally {
    await unmount(app);
    target.remove();
  }
});

it('projects already keyed speech advice while keeping the selected Moonshine ID', async () => {
  const store = createI18nContext(resolvePlannerSnapshot('en'));
  const voice = aiState.voice;
  const prior = { model: voice.model, status: voice.status };
  const target = container();
  voice.model = 'moonshine-tiny';
  voice.status = 'offer';
  const app = mount(Fixture, {
    target,
    props: { store, mode: 'speech-advice' },
  });
  try {
    for (const [locale, note] of [
      ['en', 'Fastest, less accurate'],
      ['es', 'El más rápido, menos preciso'],
    ]) {
      store.snapshot = resolvePlannerSnapshot(locale);
      await settle();
      expect(target.textContent).toContain(note);
      expect(target.querySelector('select')?.value).toBe('moonshine-tiny');
      expect(voice.model).toBe('moonshine-tiny');
    }
  } finally {
    await unmount(app);
    target.remove();
    voice.model = prior.model;
    voice.status = prior.status;
  }
});

it('finds a stock feature by its displayed Spanish badge and retains canonical search terms', async () => {
  const id = 'commerce.invoicing';
  const store = createI18nContext(resolvePlannerSnapshot('es'));
  const target = container();
  const app = mount(Fixture, { target, props: { store, mode: 'features' } });
  const selected = JSON.stringify(cookbookStore.snapshot());
  const card = () =>
    target.querySelector(`[id="feature-${id}-summary"]`)?.closest('li');

  try {
    await settle();
    const shownBadge = [
      ...(card()?.querySelectorAll('[data-smrt-part="badge"]') ?? []),
    ].find((badge) => badge.textContent?.trim() === 'Lista y formulario');
    expect(shownBadge?.textContent?.trim()).toBe('Lista y formulario');
    const input = target.querySelector<HTMLInputElement>(
      'input[type="search"]',
    );
    if (!input) throw new Error('Missing stock feature search');
    const query = async (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    };
    await query(shownBadge!.textContent!.trim());
    expect(card()).toBeTruthy();
    await query('missing-search-r107-control');
    expect(card()).toBeUndefined();
    await query(id);
    expect(card()).toBeTruthy();
    await query('List and form');
    expect(card()).toBeTruthy();
    store.snapshot = resolvePlannerSnapshot('en');
    await settle();
    expect(card()).toBeTruthy();
    await query('Lista y formulario');
    expect(card()).toBeUndefined();
    expect(JSON.stringify(cookbookStore.snapshot())).toBe(selected);
  } finally {
    await unmount(app);
    target.remove();
  }
});
