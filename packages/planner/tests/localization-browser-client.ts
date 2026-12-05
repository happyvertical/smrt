import '@happyvertical/smrt-ui/styles/tokens.css';
import '@happyvertical/smrt-ui/styles/layers.css';
import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { hydrate, tick } from 'svelte';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';
import Fixture from './localization.fixture.svelte';

const snapshot = (locale: string, expand = false) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [
        message.key,
        expand
          ? `${message.template} — ${message.template} — ${message.template}`
          : message.template,
      ]),
  ),
});
const store = createI18nContext(snapshot('es'));
const target = document.getElementById('app');
if (!target) throw new Error('Fixture mount target missing');
hydrate(Fixture, { target, props: { store } });
Object.assign(window, {
  plannerLocale: async (locale: string, expand = false) => {
    store.snapshot = snapshot(locale, expand);
    await tick();
  },
  plannerHydrated: true,
});
