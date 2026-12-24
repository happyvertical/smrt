import type { AIInterface, ChatOptions } from '@happyvertical/ai';
import type { InferenceTarget } from '@happyvertical/smrt-core';
import { AssistantTurnUserError } from './assistant-turn.js';
import { isModelTimeoutError } from './tool-loop.js';

const MAX_CONTEXT = 32_768;

const LOCAL_AI_NOT_ANSWERING =
  "The AI on this computer isn't answering. Open the app that runs it, such as Ollama, and try again, or choose another AI in Settings.";
const LOCAL_ENDPOINTS = new Set([
  'http://127.0.0.1:11434',
  'http://localhost:11434',
]);

type LocalChatOptions = ChatOptions & { contextLength?: number };

function jsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validContext(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 4;
}

function explicitContext(value: unknown): number {
  if (value === undefined) return Infinity;
  if (validContext(value)) return value;
  throw new AssistantTurnUserError(
    'The configured local Ollama context limit is unusable. Check the model’s context settings.',
    'local_ollama_context_invalid',
  );
}

function outputLimit(value: unknown): number {
  if (value === undefined) return Infinity;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  throw new AssistantTurnUserError(
    'The configured local Ollama output limit is unusable. Check the model’s output settings.',
    'local_ollama_context_invalid',
  );
}

function modelfileContext(parameters: unknown): number | undefined {
  if (typeof parameters !== 'string') return undefined;
  const last = Array.from(
    parameters.matchAll(/^num_ctx[\t ]+(\S+)[\t \r]*$/gm),
  ).at(-1);
  if (!last || last[1] === '0') return undefined;
  return /^\d+$/.test(last[1]) ? Number(last[1]) : NaN;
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
  const configuredLimit = explicitContext(configuredContext);
  const configuredOutputLimit = outputLimit(configuredOutput);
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
  let problem: 'closed' | 'outdated' | 'model' = 'closed';
  try {
    // A closed Ollama refuses at once; a busy computer can take many seconds.
    const signal = AbortSignal.timeout(30_000);
    const version = await fetch(`${policy.endpoint}/api/version`, {
      redirect: 'error',
      signal,
    });
    problem = 'model';
    const versionBody: unknown = version.ok ? await version.json() : undefined;
    const reportedVersion = jsonRecord(versionBody)
      ? versionBody.version
      : undefined;
    const release =
      typeof reportedVersion === 'string'
        ? /^(\d+)\.(\d+)\.(\d+)$/.exec(reportedVersion)
        : null;
    // 0.40.22 and later enforce both strict context and :local intent.
    if (
      !release ||
      (Number(release[1]) === 0 &&
        (Number(release[2]) < 40 ||
          (Number(release[2]) === 40 && Number(release[3]) < 22)))
    ) {
      if (release) problem = 'outdated';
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
      const reported: unknown = await response.json();
      if (
        jsonRecord(reported) &&
        jsonRecord(reported.model_info) &&
        (reported.remote_host === undefined || reported.remote_host === '') &&
        (reported.remote_model === undefined || reported.remote_model === '') &&
        (reported.parameters === undefined ||
          typeof reported.parameters === 'string')
      ) {
        const architecture = reported.model_info['general.architecture'];
        if (typeof architecture === 'string') {
          modelContext = reported.model_info[`${architecture}.context_length`];
          modelDefault = modelfileContext(reported.parameters);
        }
      }
    }
  } catch {
    // Never expose the endpoint's response or provider diagnostics.
  }
  if (!validContext(modelContext)) {
    if (problem === 'closed')
      throw new AssistantTurnUserError(
        LOCAL_AI_NOT_ANSWERING,
        'local_ai_not_answering',
      );
    if (problem === 'outdated')
      throw new AssistantTurnUserError(
        'This version of Ollama is too old to use here. Update Ollama to 0.40.22 or newer, then try again.',
        'local_ollama_outdated',
      );
    throw new AssistantTurnUserError(
      'Ollama could not verify the installed local model and its context size. Check the model in Inference settings.',
      'local_ollama_model_unverified',
    );
  }
  const clientContext = Math.min(
    policy.contextLength,
    modelContext,
    explicitContext(modelDefault),
    configuredLimit,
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
    const contextLength = Math.min(
      clientContext,
      explicitContext(options?.contextLength),
    );
    const maxOutput = Math.floor(contextLength / 4);
    const boundedOptions: LocalChatOptions & { strictContext: true } = {
      ...options,
      model: policy.wireModel,
      contextLength,
      strictContext: true,
      continueOnLength: false,
      maxTokens: Math.min(
        outputLimit(options?.maxTokens),
        configuredOutputLimit,
        maxOutput,
      ),
    };
    try {
      const reply = await ai.chat(messages, boundedOptions);
      // With shifting disabled, Ollama may reduce generation to the space
      // after the prompt and mark the result as length-limited. A partial
      // tool call or business answer must not be accepted as complete.
      if (reply.finishReason === 'length') {
        throw new AssistantTurnUserError(
          'Ollama reached its local output budget before it finished. Ask a smaller question or start a new chat.',
          'local_ollama_output_limit',
        );
      }
      return reply.model === policy.wireModel
        ? { ...reply, model: policy.model }
        : reply;
    } catch (error) {
      if (error instanceof AssistantTurnUserError) throw error;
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
      if (options?.signal?.aborted || isModelTimeoutError(error)) {
        throw new DOMException('The local Ollama request ended.', 'AbortError');
      }
      throw new AssistantTurnUserError(
        'The local Ollama request failed. Check the model in Inference settings and try again.',
        'local_ollama_request_failed',
      );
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
