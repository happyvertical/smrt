/**
 * #6137: what the server renders for palettes. The user's pick lives in
 * browser storage, so the server only ever knows the app default: the wrapper
 * carries `data-palette` from the prop, never `data-palette-picked`, and a
 * registered custom palette's rules are in <head>. The pre-hydration script
 * stamps the pick on <html>; the stylesheet's `html[data-palette-picked]` rule
 * covers the wrapper until it hydrates.
 */
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';

describe('ThemeProvider palettes on the server (#6137)', () => {
  it('stamps the app default, never a pick, and emits custom palette rules in head', async () => {
    const server = await createServer({
      appType: 'custom',
      configFile: false,
      logLevel: 'silent',
      plugins: [svelte()],
      server: { middlewareMode: true },
    });
    try {
      const [{ default: Fixture }, { render }, palettes] = await Promise.all([
        server.ssrLoadModule(
          '/src/themes/__tests__/theme-provider-palette.fixture.svelte',
        ),
        server.ssrLoadModule('svelte/server'),
        server.ssrLoadModule('/src/themes/create-palette.ts'),
      ]);
      const parse = (props: object) => {
        const out = render(Fixture, { props });
        const el = document.createElement('div');
        el.innerHTML = out.body;
        const roots = el.querySelectorAll<HTMLElement>(
          '[data-smrt-component="ThemeProvider"]',
        );
        return { host: roots[0], inner: roots[1], head: out.head as string };
      };

      const none = parse({});
      expect(none.host.hasAttribute('data-palette')).toBe(false);
      expect(none.host.hasAttribute('data-palette-picked')).toBe(false);
      expect(none.head).not.toContain('data-smrt-palettes');

      const violet = parse({ hostPalette: 'violet' });
      expect(violet.host.getAttribute('data-palette')).toBe('violet');
      expect(violet.host.hasAttribute('data-palette-picked')).toBe(false);
      // a nested provider inherits it rather than becoming a blue island
      expect(violet.inner.getAttribute('data-palette')).toBe('violet');
      expect(violet.inner.hasAttribute('data-palette-picked')).toBe(false);

      // unknown ids fall back to the default: nothing stamped
      expect(
        parse({ hostPalette: 'chartreuse' }).host.hasAttribute('data-palette'),
      ).toBe(false);

      palettes.registerPalette(
        palettes.createPalette({
          id: 'ssr-forest',
          name: 'Forest',
          light: { primary: '#14532d' },
          dark: { primary: '#86efac' },
        }),
      );
      const custom = parse({ hostPalette: 'ssr-forest' });
      expect(custom.host.getAttribute('data-palette')).toBe('ssr-forest');
      expect(custom.head).toContain('data-smrt-palettes');
      expect(custom.head).toContain('[data-palette="ssr-forest"]');
      expect(custom.head).toContain('#14532d');
    } finally {
      await server.close();
    }
  });
});
