import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import { aiState } from '../src/lib/ai/instance.ts';
import { catalog } from '../src/lib/catalog/index.ts';
import { cookbookStore } from '../src/lib/cookbook/store.svelte.ts';
import { buildFeatureCards } from '../src/lib/features/catalogue.ts';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';
import { getLibraryCookbook } from '../src/lib/library/index.ts';
import { featureEntries, filterFeatures } from '../src/lib/recipes/features.ts';
import { recipes } from '../src/lib/recipes/index.ts';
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
