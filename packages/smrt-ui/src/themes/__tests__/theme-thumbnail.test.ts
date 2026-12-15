import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { expect, it, vi } from 'vitest';
import { happyverticalTheme } from '../happyvertical/index.js';
import type { ThemeContext } from '../types.js';
import Fixture from './theme-thumbnail.fixture.svelte';

it('scopes each decorative candidate to its preset, scheme and applicable palette', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((media: string) => ({
      matches: false,
      media,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  try {
    let host!: ThemeContext;
    const onhost = (context: ThemeContext) => {
      host = context;
    };
    const { container, rerender } = render(Fixture, { props: { onhost } });
    const thumbnails = Array.from(
      container.querySelectorAll('[data-smrt-component="ThemeThumbnail"]'),
    );
    const candidates = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-smrt-component="ThemeThumbnail"] [data-theme]',
      ),
    );
    expect(candidates.map((candidate) => candidate.dataset.theme)).toEqual([
      'glass',
      'smrt',
      'happyvertical',
    ]);
    expect(document.documentElement).toHaveAttribute('data-theme', 'native');
    for (const thumbnail of thumbnails) {
      expect(thumbnail).toHaveAttribute('aria-hidden', 'true');
      expect(
        thumbnail.querySelector(
          'button, input, a, select, textarea, [tabindex]',
        ),
      ).toBeNull();
    }

    host.setPalette('violet');
    await rerender({ onhost, colorScheme: 'dark' });
    expect(
      candidates.map((candidate) => candidate.dataset.colorScheme),
    ).toEqual(['dark', 'dark', 'dark']);
    for (const candidate of candidates.slice(0, 2)) {
      expect(candidate).toHaveAttribute('data-palette', 'violet');
      expect(candidate).toHaveAttribute('data-palette-picked');
    }
    const fixed = candidates[2];
    expect(fixed).not.toHaveAttribute('data-palette');
    expect(fixed).not.toHaveAttribute('data-palette-picked');
    expect(fixed.style.getPropertyValue('--smrt-color-primary').trim()).toBe(
      happyverticalTheme.dark.primary,
    );
    expect(document.documentElement).toHaveAttribute('data-theme', 'native');
    expect(document.documentElement).toHaveAttribute('data-palette', 'violet');

    host.clearPalette();
    await tick();
    expect(candidates[0]).not.toHaveAttribute('data-palette');
    expect(candidates[1]).not.toHaveAttribute('data-palette-picked');
  } finally {
    vi.unstubAllGlobals();
    for (const attribute of [
      'data-theme',
      'data-color-scheme',
      'data-palette',
      'data-palette-picked',
      'data-contrast',
      'data-smrt-theme-changing',
      'style',
    ]) {
      document.documentElement.removeAttribute(attribute);
    }
    document.documentElement.classList.remove('dark');
  }
});
