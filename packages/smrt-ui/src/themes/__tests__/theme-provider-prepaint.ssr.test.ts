import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';

describe('host prepaint opt-in', () => {
  it('inherits the document tokens until mount, while ordinary SSR keeps its defaults', async () => {
    const server = await createServer({
      appType: 'custom',
      configFile: false,
      logLevel: 'silent',
      plugins: [svelte()],
      server: { middlewareMode: true },
    });
    try {
      const [{ default: Fixture }, { render }] = await Promise.all([
        server.ssrLoadModule(
          '/src/themes/__tests__/theme-provider-prepaint.fixture.svelte',
        ),
        server.ssrLoadModule('svelte/server'),
      ]);
      const root = (enabled: boolean) => {
        const el = document.createElement('div');
        el.innerHTML = render(Fixture, { props: { enabled } }).body;
        const result = el.querySelector(
          '[data-smrt-component="ThemeProvider"]',
        );
        if (!result) throw new Error('missing provider');
        return result;
      };
      const opted = root(true);
      for (const attribute of [
        'data-theme',
        'data-color-scheme',
        'data-palette',
        'data-contrast',
        'style',
      ]) {
        expect(opted.hasAttribute(attribute), attribute).toBe(false);
      }
      expect(root(false).getAttribute('data-theme')).toBe('studio');
      expect(root(false).getAttribute('data-color-scheme')).toBe('light');
    } finally {
      await server.close();
    }
  });
});
