import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick } from 'svelte';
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

const params = new URLSearchParams(location.search),
  mode = params.get('mode') ?? 'feature',
  count = Number(params.get('count') ?? 0);
const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((row) => row.locale === locale)
      .map((row) => [row.key, row.template]),
  ),
});
const store = createI18nContext(snapshot('en')),
  target = document.getElementById('app');
if (!target) throw new Error('Review target missing');
if (mode === 'ai') {
  cookbookStore.reset();
  location.hash = '#/ai/';
  mount(Host, { target, props: { store } });
} else if (mode === 'assistant') {
  aiState.session.transport.reset();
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
  await aiState.session.transport.sendMessage({
    threadId: 'planner',
    clientRequestId: 'browser-offer',
    content: 'I run a bakery',
  });
  mount(Fixture, { target, props: { store, mode: 'assistant' } });
} else if (mode === 'records')
  mount(Fixture, { target, props: { store, mode: 'records' } });
else {
  const original = buildFeatureCards(recipes, catalog.packages).find((card) =>
    card.providers.some((provider) => provider.browserOptions.length),
  );
  const provider = original?.providers.find(
    (provider) => provider.browserOptions.length,
  );
  if (!original || !provider) throw new Error('Actual provider missing');
  mount(Fixture, {
    target,
    props: {
      store,
      mode: 'feature',
      card: {
        ...original,
        providers: [
          {
            ...provider,
            browserOptions: ['WebLLM', 'Transformers.js'].slice(0, count),
          },
        ],
      },
    },
  });
}
const all = featureEntries(catalog, recipes),
  queries = [
    ...new Set(all.flatMap((entry) => [entry.name, ...entry.fieldNames])),
  ];
Object.assign(window, {
  reviewLocale: async (locale: string) => {
    store.snapshot = snapshot(locale);
    for (let i = 0; i < 8; i++) await tick();
  },
  reviewName: getLibraryCookbook('bakery')?.name,
  reviewQuery: (count: number) =>
    queries.find(
      (query) =>
        filterFeatures(all, query).filter((entry) => entry.plumbing).length ===
        count,
    ),
  reviewReady: true,
});
