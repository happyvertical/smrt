import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import I18nHarness from '../../i18n/__tests__/AcceptedFindingsHarness.svelte';
import { messageCatalog } from '../../i18n/catalog.js';

// Capture what the shell hands the shared component; its own behaviour is
// pinned in smrt-svelte.
const seen = vi.hoisted(
  () => [] as { variant?: string; additionalProvidersLabel?: string }[],
);
vi.mock('@happyvertical/smrt-svelte/connect-ai', () => ({
  ConnectAi: (_anchor: unknown, props: (typeof seen)[number]) => {
    seen.push(props);
  },
}));
vi.mock('#lib/ui/layout.js', () => ({ refreshAssistantStatus: () => {} }));

const { default: ConnectAi } = await import('./ConnectAi.svelte');

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  seen.length = 0;
  document.body.innerHTML = '';
});
const show = async (variant: 'welcome' | 'settings') => {
  const store = createI18nContext();
  store.snapshot = {
    locale: 'en',
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === 'en')
        .map(({ key, template }) => [key, template]),
    ),
  };
  component = mount(I18nHarness, {
    target: document.body,
    props: {
      store,
      component: ConnectAi as Component<Record<string, unknown>>,
      viewProps: { variant },
    },
  });
  await tick();
  return seen.at(-1);
};

it('keeps the welcome step as QA’d: onboarding variant, no Other tools group', async () => {
  const props = await show('welcome');
  expect(props?.variant).toBe('onboarding');
  expect(props?.additionalProvidersLabel).toBeUndefined();
});

it('names the Other tools group in the settings variant', async () => {
  const props = await show('settings');
  expect(props?.variant).toBe('settings');
  expect(props?.additionalProvidersLabel).toBe('Other tools');
});
