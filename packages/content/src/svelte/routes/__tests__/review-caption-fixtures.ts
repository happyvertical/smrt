import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { render } from '@happyvertical/smrt-vitest/svelte';
import { type Component, tick } from 'svelte';
import { messageCatalog } from '../../../i18n/catalog.js';
import workbench from '../../../workbench.js';
import Harness from './review-caption-harness.svelte';

export const client =
  workbench.routeModules[0].routes.contributions.props.client;

export function renderLocalized(
  component: Component<never>,
  viewProps: Record<string, unknown>,
) {
  const store = createI18nContext();
  async function setLocale(
    locale: 'en' | 'es',
    overrides: Record<string, string> = {},
  ) {
    const messages = Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    );
    store.snapshot = { locale, messages: { ...messages, ...overrides } };
    await tick();
  }
  void setLocale('en');
  const view = render(Harness, {
    props: {
      store,
      component: component as Component<Record<string, unknown>>,
      viewProps,
    },
  });
  return { ...view, setLocale, store };
}
