import { createTheme, registerTheme } from '@happyvertical/smrt-ui/themes';
import { render } from '@testing-library/svelte';
import { createRawSnippet, tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import AppShell from '../AppShell.svelte';

registerTheme(
  createTheme({
    id: 'app-shell-own-stylesheet',
    name: 'Own stylesheet',
    light: { primary: '#336699', background: '#ffffff' },
  }),
);

describe('AppShell inlineVariables', () => {
  it.each([
    [undefined, true],
    [false, false],
  ])('%s: writes a registered theme inline %s', async (value, inline) => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    const view = render(AppShell, {
      props: {
        preset: 'app-shell-own-stylesheet' as never,
        inlineVariables: value,
        chrome: false,
        children: createRawSnippet(() => ({ render: () => '<p>Body</p>' })),
      },
    });
    await tick();
    const style =
      view.container
        .querySelector('[data-smrt-component="ThemeProvider"]')
        ?.getAttribute('style') ?? '';
    expect(style.includes('--smrt-color-primary')).toBe(inline);
    view.unmount();
    vi.unstubAllGlobals();
  });
});
