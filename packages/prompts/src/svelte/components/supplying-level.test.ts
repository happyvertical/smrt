import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import { messageCatalog } from '../../i18n/catalog.js';
import type { PromptSettingsView } from '../types.js';
import Harness from './__tests__/panel-locale-harness.svelte';

it.each([
  'default',
  'config',
  'app',
  'tenant',
  'future',
  'constructor',
  '__proto__',
  'toString',
  undefined,
])('keeps supplying-level fallback safe and reactive for %s', async (level) => {
  const messages = (locale: string) =>
    Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    );
  const target = document.createElement('div');
  document.body.append(target);
  const store = createI18nContext({ locale: 'en', messages: messages('en') });
  const row: PromptSettingsView = {
    key: 'raw-key',
    description: 'Raw description',
    effectiveTemplate: 'Raw template',
    supplyingLevel: level as PromptSettingsView['supplyingLevel'],
  };
  const instance = mount(Harness, { target, props: { store, prompts: [row] } });
  try {
    for (const locale of ['en', 'es', 'en']) {
      store.snapshot = { locale, messages: messages(locale) };
      await tick();
      const valid = ['default', 'config', 'app', 'tenant'].includes(level ?? '')
        ? level
        : 'default';
      expect(
        target.querySelector('.smrt-prompt-settings-panel__title-row')
          ?.textContent,
      ).toContain(messages(locale)[`prompts.interface.level_${valid}`]);
      expect(target.textContent).toContain('Raw description');
      expect(target.textContent).not.toContain('[native code]');
    }
  } finally {
    await unmount(instance);
    target.remove();
  }
});
