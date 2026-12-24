/** Server-only: the models one API key may use, as its service lists them. */
import type { InferencePreferences } from '@happyvertical/smrt-inference/server';
import type { ApiKeyModel } from './types.js';

const MAX_BYTES = 8_000_000;
const MAX_MODELS = 1_000;
const TIMEOUT_MS = 15_000;
/** Listed beside the chat models by some services, and unable to chat. */
const NOT_CHAT =
  /embed|moderation|whisper|transcribe|tts|dall-e|image|sora|audio|realtime|davinci|babbage/i;

/** Chat models, newest first where the service says when each came out. */
export function apiKeyModelsFrom(listing: unknown): ApiKeyModel[] {
  const body = listing as { data?: unknown; models?: unknown } | null;
  const rows = [body?.data, body?.models].find(Array.isArray) ?? [];
  const found = new Map<string, ApiKeyModel & { at: number; chat: boolean }>();
  for (const row of rows as Array<Record<string, unknown> | null>) {
    const id = String(row?.id ?? row?.name ?? '').replace(/^models\//, '');
    if (!row || !id || id.length > 200 || /\s/.test(id) || found.has(id))
      continue;
    const label = [row.display_name, row.displayName, row.id && row.name].find(
      (name) => typeof name === 'string' && name.trim(),
    ) as string | undefined;
    const outputs = (row.architecture as { output_modalities?: unknown } | null)
      ?.output_modalities;
    const methods = row.supportedGenerationMethods;
    const at =
      typeof row.created === 'number'
        ? row.created * 1_000
        : Date.parse(String(row.created_at ?? ''));
    found.set(id, {
      id,
      label: label?.trim().slice(0, 200) ?? id,
      at: Number.isFinite(at) ? at : 0,
      chat:
        !NOT_CHAT.test(id) &&
        (!Array.isArray(outputs) || outputs.includes('text')) &&
        (!Array.isArray(methods) || methods.includes('generateContent')),
    });
  }
  const all = [...found.values()];
  const chat = all.filter((model) => model.chat);
  return (chat.length ? chat : all)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_MODELS)
    .map(({ id, label }) => ({ id, label }));
}

/**
 * Ask the service itself. Inference's own probe makes the request, so the key
 * goes to the address it is bound to and no redirect is followed.
 */
export async function requestApiKeyModels(
  service: InferencePreferences & { preset?: string },
  key: string,
  request: typeof fetch = fetch,
): Promise<ApiKeyModel[] | 'refused' | 'unavailable'> {
  const { inferenceProbeUrl, probeInferenceCandidate } = await import(
    '@happyvertical/smrt-inference/node'
  );
  const { provider, preset } = service;
  const target = { provider, ...(preset ? { preset } : {}) };
  const baseUrl =
    service.baseUrl ?? inferenceProbeUrl(target)?.replace(/\/models$/, '');
  if (!baseUrl) return 'unavailable';
  let models: ApiKeyModel[] = [];
  const answer = await probeInferenceCandidate(
    { ...target, baseUrl, apiKey: key },
    {
      env: {},
      timeoutMs: TIMEOUT_MS,
      fetch: async (url, init) => {
        const response = await request(url, init);
        if (!response.ok) return response;
        const text = await response.text();
        if (text.length <= MAX_BYTES)
          try {
            models = apiKeyModelsFrom(JSON.parse(text));
          } catch {
            // Not a listing: the person types the name instead.
          }
        return new Response('{}', { status: response.status });
      },
    },
  );
  if (answer.status === 401 || answer.status === 403) return 'refused';
  return answer.reachable && models.length ? models : 'unavailable';
}
