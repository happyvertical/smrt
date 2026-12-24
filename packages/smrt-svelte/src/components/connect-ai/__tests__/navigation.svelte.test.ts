import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import { connectAiNavigation } from '../navigation.svelte.js';

it('switches at once, adds an entry for a screen, replaces it for the choices, and follows the browser', () => {
  let url = $state.raw(new URL('https://app.test/settings?tab=1'));
  const navigate = vi.fn();
  const stop = $effect.root(() => {
    const nav = connectAiNavigation(() => url, navigate);
    $effect(() => void nav.screen);
    flushSync();
    expect(nav.screen).toBe('choices');
    nav.screen = 'chatgpt';
    expect(nav.screen).toBe('chatgpt');
    expect(navigate).toHaveBeenLastCalledWith('/settings?tab=1&ai=chatgpt', {
      replace: false,
      reset: false,
    });
    url = new URL('https://app.test/settings?tab=1&ai=chatgpt');
    flushSync();
    expect(nav.screen).toBe('chatgpt');
    // The browser's own Back changes only the address.
    url = new URL('https://app.test/settings?tab=1');
    flushSync();
    expect(nav.screen).toBe('choices');
    expect(navigate).toHaveBeenCalledTimes(1);
    url = new URL('https://app.test/settings?ai=local');
    flushSync();
    nav.screen = 'choices';
    expect(navigate).toHaveBeenLastCalledWith('/settings', {
      replace: true,
      reset: false,
    });
  });
  stop();
});
