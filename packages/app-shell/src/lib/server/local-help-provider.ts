import type { LocalTextProvider } from '@happyvertical/smrt-desktop/local-inference';

// Startup imports this published entry outside the SvelteKit server bundle.
// The registry symbol lets both module instances see the same host selection.
const slot = Symbol.for('@happyvertical/smrt-app-shell/local-help-provider');
interface Installation {
  provider: LocalTextProvider;
}
const registry = globalThis as Record<symbol, Installation | undefined>;

/**
 * Select the Help provider from trusted product startup code before importing
 * the shell's `./start` or `./embed` entry. The provider must run on-device.
 * Returns a function that removes this installation when the host stops.
 */
export function installLocalHelpProvider(
  provider: LocalTextProvider,
): () => void {
  if (registry[slot])
    throw new Error('A local Help provider is already installed.');
  const installation = { provider };
  registry[slot] = installation;
  return () => {
    if (registry[slot] === installation) delete registry[slot];
  };
}

export function localHelpProvider(): LocalTextProvider | undefined {
  return registry[slot]?.provider;
}
