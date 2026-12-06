import type { Component } from 'svelte';
import { flushSync, mount } from 'svelte';
import { messageCatalog } from '../../../i18n/catalog.js';
import ComponentLocaleHarness from './ComponentLocaleHarness.svelte';

function snapshot(locale: 'en' | 'es', overrides?: Record<string, string>) {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
      ...overrides,
    },
  };
}

export function mountLocalized<Props extends Record<string, unknown>>(
  component: Component<Props>,
  props: Props,
) {
  const harness = mount(ComponentLocaleHarness<Props>, {
    target: document.body,
    props: { component, props, snapshot: snapshot('en') },
  });
  flushSync();

  return {
    harness,
    switchLocale(locale: 'en' | 'es', overrides?: Record<string, string>) {
      harness.switchSnapshot(snapshot(locale, overrides));
      flushSync();
    },
  };
}
