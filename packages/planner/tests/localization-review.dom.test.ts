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
  const names = ['WebLLM', 'Transformers.js'].slice(0, count);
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
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = snapshot(locale);
      await settle();
      const text =
        target.querySelector('[data-smrt-component="FeatureCard"]')
          ?.textContent ?? '';
      if (count) {
        expect(text).toContain(
          locale === 'es'
            ? count === 1
              ? 'se ejecuta'
              : 'se ejecutan'
            : count === 1
              ? 'runs'
              : 'run',
        );
        expect(text).toContain('WebLLM');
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
    store = createI18nContext(snapshot('en')),
    target = container();
  const app = mount(Fixture, { target, props: { store, mode: 'assistant' } });
  try {
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = snapshot(locale);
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
