import type { AIInterface, ChatOptions } from '@happyvertical/ai';
import type { InferenceTarget } from '@happyvertical/smrt-core';
import { AssistantTurnUserError } from './assistant-turn.js';

const MAX_CONTEXT = 32_768;
const LOCAL_ENDPOINTS = new Set([
  'http://127.0.0.1:11434',
  'http://localhost:11434',
]);

type LocalChatOptions = ChatOptions & { contextLength?: number };

function validContext(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 4;
}

function outputLimit(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : Infinity;
}

function modelfileContext(parameters: unknown): number | undefined {
  if (typeof parameters !== 'string') return undefined;
  const last = Array.from(
    parameters.matchAll(/^num_ctx[\t ]+(\d+)[\t \r]*$/gm),
  ).at(-1);
  const value = Number(last?.[1]);
  return validContext(value) ? value : undefined;
}

/** Only a host-verified native cookbook choice can request this policy. */
export function localOllamaContext(target: InferenceTarget) {
  const requested = target.params?.cookbookLocalOllamaContext;
  if (requested === undefined) return undefined;
  const { model: configuredModel, baseUrl } = target;
  const model = configuredModel?.replace(/:local$/i, '');
  if (
    target.source !== 'local' ||
    target.provider !== 'ollama' ||
    target.apiKey !== 'smrt-local' ||
    !configuredModel ||
    !model ||
    /(?::(?:cloud|local)|-cloud)$/i.test(model) ||
    !baseUrl ||
    !LOCAL_ENDPOINTS.has(baseUrl) ||
    !validContext(requested)
  ) {
    throw new AssistantTurnUserError(
      'Choose the configured local Ollama model again in Connect AI.',
      'local_ollama_selection_required',
    );
  }
  return {
    model: configuredModel,
    // A daemon must resolve this specific request as local. A preflight
    // alone cannot protect a later round if the same tag is replaced.
    wireModel: `${model}${model.lastIndexOf(':') > model.lastIndexOf('/') ? '' : ':latest'}:local`,
    endpoint: baseUrl,
    contextLength: Math.min(requested, MAX_CONTEXT),
    strictContext: true as const,
    rejectRedirects: true as const,
  };
}

export async function boundLocalOllamaChat(
  ai: AIInterface,
  policy: NonNullable<ReturnType<typeof localOllamaContext>>,
  configuredContext: unknown,
  configuredOutput: unknown,
): Promise<AIInterface> {
  if (!('supportsStrictContext' in ai) || ai.supportsStrictContext !== true) {
    throw new AssistantTurnUserError(
      'The installed Ollama client cannot run the assistant within its context budget.',
      'local_ollama_context_unsupported',
    );
  }
  // The metadata request carries only the wire model name and can never
  // follow a redirect. Ollama reports the model's architecture maximum.
  let modelContext: unknown;
  let modelDefault: number | undefined;
  try {
    const signal = AbortSignal.timeout(3000);
    const version = await fetch(`${policy.endpoint}/api/version`, {
      redirect: 'error',
      signal,
    });
    const reportedVersion: unknown = version.ok
      ? (await version.json())?.version
      : undefined;
    const release =
      typeof reportedVersion === 'string'
        ? /^0\.(\d+)\.(\d+)$/.exec(reportedVersion)
        : null;
    // 0.40.22 is verified to enforce both strict context and :local intent.
    if (
      !release ||
      Number(release[1]) < 40 ||
      (Number(release[1]) === 40 && Number(release[2]) < 22)
    ) {
      throw new Error('Unsupported Ollama daemon version');
    }
    const response = await fetch(`${policy.endpoint}/api/show`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: policy.wireModel }),
      redirect: 'error',
      signal,
    });
    if (response.ok) {
      const reported = await response.json();
      const metadata = reported?.model_info;
      const architecture = metadata?.['general.architecture'];
      if (
        typeof architecture === 'string' &&
        !reported.remote_host &&
        !reported.remote_model
      ) {
        modelContext = metadata[`${architecture}.context_length`];
        modelDefault = modelfileContext(reported.parameters);
      }
    }
  } catch {
    // Never expose the endpoint's response or provider diagnostics.
  }
  if (!validContext(modelContext)) {
    throw new AssistantTurnUserError(
      'Ollama could not verify the installed local model and its context size. Check the model in Inference settings.',
      'local_ollama_model_unverified',
    );
  }
  const clientContext = Math.min(
    policy.contextLength,
    modelContext,
    modelDefault ?? Infinity,
    validContext(configuredContext) ? configuredContext : Infinity,
  );
  const chat = async (
    messages: Parameters<AIInterface['chat']>[0],
    options?: LocalChatOptions,
  ) => {
    if (
      messages.some(
        ({ content }) =>
          Array.isArray(content) &&
          content.some(
            (part) =>
              part.type === 'image_url' &&
              !part.image_url.url.startsWith('data:'),
          ),
      )
    ) {
      throw new AssistantTurnUserError(
        'The local Ollama assistant cannot load linked images. Upload the image directly.',
        'local_ollama_remote_image',
      );
    }
    // Ollama checks the fully formatted prompt, including model-specific
    // tool syntax and every previous result, without truncation or shifting.
    // Keep at least three quarters of the window available to that prompt.
    const contextLength = validContext(options?.contextLength)
      ? Math.min(clientContext, options.contextLength)
      : clientContext;
    const maxOutput = Math.floor(contextLength / 4);
    const boundedOptions: LocalChatOptions & { strictContext: true } = {
      ...options,
      model: policy.wireModel,
      contextLength,
      strictContext: true,
      continueOnLength: false,
      maxTokens: Math.min(
        outputLimit(options?.maxTokens),
        outputLimit(configuredOutput),
        maxOutput,
      ),
    };
    try {
      const reply = await ai.chat(messages, boundedOptions);
      return reply.model === policy.wireModel
        ? { ...reply, model: policy.model }
        : reply;
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'CONTEXT_LENGTH_EXCEEDED'
      ) {
        throw new AssistantTurnUserError(
          'This conversation exceeds Ollama’s local context budget. Start a new chat or ask a smaller question.',
          'local_ollama_context_exceeded',
        );
      }
      throw error;
    }
  };
  return new Proxy(ai, {
    get(target, property) {
      if (property === 'chat') return chat;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
