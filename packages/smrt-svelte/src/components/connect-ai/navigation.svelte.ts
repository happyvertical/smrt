import { connectAiScreenFromUrl, connectAiScreenUrl } from './client.js';
import type { ConnectAiScreen } from './types.js';

/**
 * Keep the open Connect AI screen in the page address, so the browser's Back
 * button leaves a screen and a reload returns to it. Call it while a component
 * initializes, with the framework's reactive URL and its navigation function
 * (`() => page.url` and `goto` in SvelteKit), then `bind:screen={nav.screen}`.
 * The screen changes at once; the address follows. Opening a screen adds a
 * history entry and returning to the choices replaces it.
 */
export function connectAiNavigation(
  url: () => Pick<URL, 'href'>,
  navigate: (
    href: string,
    options: { replace: boolean; reset: false },
  ) => unknown,
): { screen: ConnectAiScreen } {
  let screen = $derived(connectAiScreenFromUrl(url()));
  return {
    get screen() {
      return screen;
    },
    set screen(next) {
      if (next === screen) return;
      screen = next;
      void navigate(connectAiScreenUrl(url(), next), {
        replace: next === 'choices',
        reset: false,
      });
    },
  };
}
