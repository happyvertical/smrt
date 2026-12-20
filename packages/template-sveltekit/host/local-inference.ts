import type {
  createInferenceSettingsHost,
  InferencePreferences,
} from '@happyvertical/smrt-inference/server';
import { getPreferencePrincipal } from '@happyvertical/smrt-preferences';

export const COOKBOOK_OLLAMA_URL = 'http://127.0.0.1:11434';
const OLLAMA_ENDPOINTS = new Set([
  COOKBOOK_OLLAMA_URL,
  'http://localhost:11434',
]);

export function validCookbookLocalModel(value: unknown): value is string {
  return typeof value === 'string' && /^[!-~\u00a1-\uffff]{1,200}$/.test(value);
}

/** Only the supported, fixed Ollama inventory may become a choice. */
export function cookbookOllamaModels(discovered: unknown): string[] {
  if (!Array.isArray(discovered)) return [];
  const ollama = discovered.find(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      entry.service === 'ollama' &&
      entry.baseUrl === COOKBOOK_OLLAMA_URL &&
      Array.isArray(entry.models),
  );
  return ollama
    ? [...new Set<string>(ollama.models.filter(validCookbookLocalModel))]
    : [];
}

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
    const endpoint = baseUrl ?? COOKBOOK_OLLAMA_URL;
    if (
      provider !== 'ollama' ||
      !OLLAMA_ENDPOINTS.has(endpoint) ||
      !validCookbookLocalModel(model)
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
