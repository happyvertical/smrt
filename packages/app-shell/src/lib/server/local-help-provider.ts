import type {
  LocalInferenceTarget,
  LocalTextProvider,
} from '@happyvertical/smrt-desktop/local-inference';
import {
  type HelpTargetCatalog,
  LOCAL_HELP_TARGET_ID,
  type LocalHelpBlock,
} from '../help.ts';

// Startup imports this published entry outside the SvelteKit server bundle.
// The registry symbol lets both module instances see the same host selection.
const slot = Symbol.for('@happyvertical/smrt-app-shell/local-help-provider');

interface InstalledTarget {
  provider: LocalTextProvider;
  target: LocalInferenceTarget;
  blocked?: LocalHelpBlock;
}
interface Installation {
  targets: ReadonlyMap<string, InstalledTarget>;
  defaultTargetId: string;
}
const registry = globalThis as Record<symbol, Installation | undefined>;

/**
 * Register on-device Help providers from trusted startup code before importing
 * the shell's `./start` or `./embed` entry. The first target is the default.
 * A host can list a candidate while preventing its use until qualification.
 */
export function installLocalHelpProviders(
  providers: readonly LocalTextProvider[],
  options: { blockedTargets?: Readonly<Record<string, LocalHelpBlock>> } = {},
): () => void {
  if (registry[slot])
    throw new Error('Local Help providers are already installed.');
  const first = providers[0];
  if (!first) throw new Error('Install at least one local Help provider.');
  const targets = new Map<string, InstalledTarget>();
  for (const provider of providers) {
    const { id, label, kind } = provider.target;
    if (!LOCAL_HELP_TARGET_ID.test(id) || targets.has(id))
      throw new Error('Local Help targets need distinct, canonical IDs.');
    targets.set(id, { provider, target: { id, label, kind } });
  }
  for (const [id, blocked] of Object.entries(options.blockedTargets ?? {})) {
    const target = targets.get(id);
    if (!target || blocked !== 'qualification-required')
      throw new Error('Invalid local Help target block.');
    target.blocked = blocked;
  }
  const installation = { targets, defaultTargetId: first.target.id };
  registry[slot] = installation;
  return () => {
    if (registry[slot] === installation) delete registry[slot];
  };
}

/** Register one provider as the only available choice and the default. */
export function installLocalHelpProvider(
  provider: LocalTextProvider,
): () => void {
  return installLocalHelpProviders([provider]);
}

export function localHelpTarget(id?: string): InstalledTarget | undefined {
  const installation = registry[slot];
  return installation?.targets.get(id ?? installation.defaultTargetId);
}

export function localHelpProvider(): LocalTextProvider | undefined {
  return localHelpTarget()?.provider;
}

/** Describe host registration only. A target may require a private status probe on Ask. */
export function localHelpTargetCatalog(): HelpTargetCatalog {
  const installation = registry[slot];
  return {
    defaultTargetId: installation?.defaultTargetId ?? null,
    targets: [...(installation?.targets.values() ?? [])].map(
      ({ target: { id, label, kind }, blocked }) => {
        return blocked
          ? { id, label, kind, state: 'unavailable', action: blocked }
          : { id, label, kind, state: 'check-on-ask' };
      },
    ),
  };
}
