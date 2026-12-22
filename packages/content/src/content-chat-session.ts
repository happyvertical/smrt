import type { ResolvedPrompt } from '@happyvertical/smrt-prompts';

type SessionContext = Record<string, unknown>;

export interface ContentChatAISelection {
  profile: string | null;
  provider: string | null;
  model: string | null;
  allowedModels: string[] | null;
  temperature: number | null;
  maxTokens: number | null;
}

export interface ContentEditorInteractionInput {
  fields?: Record<string, unknown> | null;
  currentEditorState?: unknown;
  references?: string | null;
}

const CONTENT_PROMPT_DELIMITER = 'SMRT_CONTENT_FIELD';

function readString(
  context: SessionContext,
  key: keyof ContentChatAISelection,
): string | null {
  const value = context[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readNumber(
  context: SessionContext,
  key: keyof ContentChatAISelection,
): number | null {
  const value = context[key];
  return typeof value === 'number' ? value : null;
}

export function inferProviderFromModel(model: string): string {
  const normalized = model.toLowerCase();
  const providerPrefix = normalized.match(/^([a-z0-9_-]+)\//)?.[1];
  if (providerPrefix === 'openrouter') {
    return 'openrouter';
  }
  if (providerPrefix === 'anthropic') {
    return 'anthropic';
  }
  if (providerPrefix === 'gemini' || providerPrefix === 'google') {
    return 'gemini';
  }
  if (providerPrefix === 'openai') {
    return 'openai';
  }

  const modelTokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  if (
    modelTokens.includes('claude') ||
    modelTokens.includes('sonnet') ||
    modelTokens.includes('haiku') ||
    modelTokens.includes('opus')
  ) {
    return 'anthropic';
  }

  if (modelTokens.includes('gemini')) {
    return 'gemini';
  }

  return 'openai';
}

export function getContentChatAISelection(
  context: SessionContext,
): ContentChatAISelection {
  const allowedModels = context.allowedModels;
  return {
    profile: readString(context, 'profile'),
    provider: readString(context, 'provider'),
    model: readString(context, 'model'),
    allowedModels:
      Array.isArray(allowedModels) &&
      allowedModels.every((value) => typeof value === 'string')
        ? allowedModels
        : null,
    temperature: readNumber(context, 'temperature'),
    maxTokens: readNumber(context, 'maxTokens'),
  };
}

export function resolveContentChatModelSelection(
  context: SessionContext,
  requestedModel: string | null | undefined,
  fallbackModel: string,
): { model: string; provider: string } {
  const stored = getContentChatAISelection(context);
  const model = requestedModel || stored.model || fallbackModel;
  const provider =
    stored.provider && stored.model && model === stored.model
      ? stored.provider
      : inferProviderFromModel(model);

  return { model, provider };
}

export function buildContentChatModelUpdates(
  context: SessionContext,
  requestedModel: string | null | undefined,
  fallbackModel: string,
): Record<string, string | null> {
  const stored = getContentChatAISelection(context);
  const { model, provider } = resolveContentChatModelSelection(
    context,
    requestedModel,
    fallbackModel,
  );

  return {
    model,
    provider,
    ...(stored.profile && stored.model && model !== stored.model
      ? { profile: null }
      : {}),
  };
}

export function buildContentEditorSessionContext(
  contentId: string,
  prompt: ResolvedPrompt,
): SessionContext {
  return {
    contentId,
    ...(prompt.ai.profile ? { profile: prompt.ai.profile } : {}),
    ...(prompt.ai.provider ? { provider: prompt.ai.provider } : {}),
    ...(prompt.ai.model ? { model: prompt.ai.model } : {}),
    ...(prompt.ai.allowedModels
      ? { allowedModels: prompt.ai.allowedModels }
      : {}),
    ...(prompt.ai.temperature !== undefined
      ? { temperature: prompt.ai.temperature }
      : {}),
    ...(prompt.ai.maxTokens !== undefined
      ? { maxTokens: prompt.ai.maxTokens }
      : {}),
  };
}

function displayValue(value: unknown, fallback = '(empty)'): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : fallback;
  }

  if (value === undefined || value === null) {
    return fallback;
  }

  return String(value);
}

/**
 * Where the `<<<SMRT_` / `<<<END_SMRT_` opener ending at the last character
 * starts, or -1.
 */
function markerStart(chars: string[]): number {
  if (!/^smrt_$/i.test(chars.slice(-5).join(''))) return -1;
  let at = chars.length - 5;
  if (/^end_$/i.test(chars.slice(at - 4, at).join(''))) at -= 4;
  while (at > 0 && /\s/.test(chars[at - 1])) at--;
  return chars.slice(at - 3, at).join('') === '<<<' ? at - 3 : -1;
}

/**
 * Remove every `<<<…SMRT_…>>>` marker in one pass, including markers that only
 * form once an inner one is gone, so the result contains none.
 */
function removeDelimiterMarkers(value: string): string {
  const out: string[] = [];
  // The earliest unclosed opener; its marker runs to the next `>>>`.
  let open = -1;
  for (const char of value) {
    out.push(char);
    if (open === -1) {
      if (char === '_') open = markerStart(out);
    } else if (char === '>' && out.at(-2) === '>' && out.at(-3) === '>') {
      out.length = open;
      open = -1;
    }
  }
  return out.join('');
}

function delimitPromptValue(name: string, value: string): string {
  // Forged markers must not close the wrapper early or open a fake field.
  const sanitizedValue = removeDelimiterMarkers(value);
  return `<<<${CONTENT_PROMPT_DELIMITER} name=${name}>>>\n${sanitizedValue}\n<<<END_${CONTENT_PROMPT_DELIMITER}>>>`;
}

export function buildContentEditorInteractionVariables(
  input: ContentEditorInteractionInput,
): Record<string, string> {
  const fields = input.fields ?? {};

  return {
    title: delimitPromptValue('title', displayValue(fields.title)),
    description: delimitPromptValue(
      'description',
      displayValue(fields.description),
    ),
    type: displayValue(fields.type, 'article'),
    status: displayValue(fields.status, 'draft'),
    state: displayValue(fields.state, 'active'),
    body: delimitPromptValue(
      'body',
      displayValue(fields.body ?? input.currentEditorState),
    ),
    references: input.references ?? '',
  };
}
