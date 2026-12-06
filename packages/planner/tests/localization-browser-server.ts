import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { render } from 'svelte/server';
import { messageCatalog } from '../src/lib/i18n/catalog.ts';
import Fixture from './localization.fixture.svelte';

export function renderPage(locale: string) {
  const messages = Object.fromEntries(
    messageCatalog.messages
      .filter((message) => message.locale === locale)
      .map((message) => [message.key, message.template]),
  );
  return render(Fixture, {
    props: { store: createI18nContext({ locale, messages }) },
  });
}
