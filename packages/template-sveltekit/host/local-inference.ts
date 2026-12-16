import type {
  createInferenceSettingsHost,
  InferencePreferences,
} from '@happyvertical/smrt-inference/server';
import { getPreferencePrincipal } from '@happyvertical/smrt-preferences';

const OLLAMA_ENDPOINTS = new Set([
  'http://127.0.0.1:11434',
  'http://localhost:11434',
]);

/** Resolve an explicit, keyless Ollama selection for the local cookbook owner. */
export function createCookbookLocalSelection(options: {
  isLocal(): Promise<boolean>;
  isOwner(tenantId: string, userId: string): Promise<boolean>;
  readDefaults(): Promise<InferencePreferences>;
}): NonNullable<
  Parameters<typeof createInferenceSettingsHost>[0]['readLocalSelection']
> {
  return async ({ tenantId, userId }) => {
    const actor = getPreferencePrincipal();
    if (
      !userId ||
      actor?.userId !== userId ||
      actor.tenantId !== tenantId ||
      !(await options.isLocal()) ||
      !(await options.isOwner(tenantId, userId))
    ) {
      return undefined;
    }

    const { mode, provider, baseUrl, model } = await options.readDefaults();
    if (mode === 'off') return { mode: 'off' };
    if (mode !== 'local') return undefined;
    const endpoint = baseUrl ?? 'http://127.0.0.1:11434';
    if (
      provider !== 'ollama' ||
      !OLLAMA_ENDPOINTS.has(endpoint) ||
      !model ||
      !/^[!-~\u00a1-\uffff]{1,200}$/.test(model)
    )
      return { mode: 'local' };

    return {
      mode: 'local',
      target: {
        provider: 'ollama',
        baseUrl: endpoint,
        model,
        // The shared endpoint fence accepts this placeholder only on loopback.
        apiKey: 'smrt-local',
        source: 'local',
      },
    };
  };
}
