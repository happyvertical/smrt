import { mount, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';

vi.mock('@happyvertical/smrt-svelte/cookbook', async () => ({
  CookbookApp: (await import('./TitleProbe.svelte')).default,
}));
vi.mock('@happyvertical/smrt-template-sveltekit/host/client', () => ({
  createCookbookAssistant: () => ({}),
}));
vi.mock('#lib/ApplicationShell.svelte', () => ({ default: () => {} }));
vi.mock('#lib/components/QaOverlay.svelte', () => ({ default: () => {} }));
vi.mock('#lib/local-dictation.js', () => ({
  localDictationSource: async () => null,
  watchLocalDictation: () => () => {},
}));

import Layout from '../../cookbook-template/src/routes/+layout.svelte';

it.each([
  ['the name the owner gave', 'Corner Shop', 'Tricia', 'Corner Shop'],
  ['the product', undefined, 'Tricia', 'Tricia'],
  ['the product when the name is blank', '', 'Tricia', 'Tricia'],
  ['the generic default', undefined, null, 'My app'],
])('names the app by %s', async (_, name, productName, expected) => {
  const target = document.createElement('div');
  document.body.append(target);
  const layout = mount(Layout, {
    target,
    props: {
      data: {
        i18n: { locale: 'en', messages: {} },
        direction: 'ltr',
        accentCss: '',
        productName,
        languageConfiguration: { enabledLocales: ['en'] },
        session: { authenticated: true, user: { id: 'owner' } },
        cookbookApp: { cookbook: { name, recipes: [] }, catalog: { recipes: [], models: [] } },
      },
      children: (() => {}) as never,
    } as never,
  });
  try {
    expect(target.querySelector('[data-test="app-title"]')?.textContent).toBe(expected);
  } finally {
    await unmount(layout);
    target.remove();
  }
});
