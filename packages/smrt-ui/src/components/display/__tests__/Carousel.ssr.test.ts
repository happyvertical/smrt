import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';

describe('Carousel SSR', () => {
  it('renders accessible carousel markup, clamped active slide, counter, and thumbnails without JavaScript', async () => {
    const server = await createServer({
      appType: 'custom',
      configFile: false,
      logLevel: 'silent',
      plugins: [svelte()],
      server: { middlewareMode: true },
    });
    try {
      const [{ default: CarouselTestHarness }, { render }] = await Promise.all([
        server.ssrLoadModule(
          '/src/components/display/__tests__/CarouselTestHarness.svelte',
        ),
        server.ssrLoadModule('svelte/server'),
      ]);

      const items = [
        { id: '1', title: 'Slide One' },
        { id: '2', title: 'Slide Two' },
        { id: '3', title: 'Slide Three' },
      ];

      const { body } = render(CarouselTestHarness, {
        props: {
          items,
          index: 99,
          label: 'Gallery preview',
          useCustomThumbnails: true,
        },
      });

      expect(body).toContain('data-smrt-component="Carousel"');
      expect(body).toContain('aria-roledescription="carousel"');
      expect(body).toContain('aria-label="Gallery preview"');
      expect(body).toContain('Slide Three');
      expect(body).toContain('3 / 3');
      expect(body).toContain('aria-live="polite"');
      expect(body).toContain('aria-current="true"');

      const emptyResult = render(CarouselTestHarness, {
        props: {
          items: [],
          useCustomEmpty: true,
        },
      });
      expect(emptyResult.body).toContain('Nothing here yet');
    } finally {
      await server.close();
    }
  });
});
