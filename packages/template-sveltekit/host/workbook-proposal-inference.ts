import type { configuredAssistantAI } from '@happyvertical/smrt-chat/sveltekit';
import type { OnboardingAiDisclosure } from '@happyvertical/smrt-svelte/onboarding';

/** Issued by the host for a live, explicitly accepted, pinned engine choice. */
export interface WorkbookRevisionGrant {
  revision: string;
  ai: Pick<Awaited<ReturnType<typeof configuredAssistantAI>>, 'chat'>;
  destination?: OnboardingAiDisclosure['destination'];
  format?: 'json_schema' | 'json_object' | 'text';
  maxInputBytes?: number;
  maxOutputTokens?: number;
}

const MAX_RESPONSE_BYTES = 16_000;
const TIMEOUT_MS = 90_000;

export function workbookProposalFits(
  messages: OnboardingAiDisclosure['messages'],
  grant: Pick<WorkbookRevisionGrant, 'maxInputBytes'>,
) {
  return (
    grant.maxInputBytes === undefined ||
    messages.reduce(
      (bytes, { content }) => bytes + Buffer.byteLength(content),
      0,
    ) <= grant.maxInputBytes
  );
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'recipes', 'mappings'],
  properties: {
    status: { type: 'string', enum: ['revise', 'unsupported'] },
    recipes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'selected'],
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          selected: { type: 'boolean' },
        },
      },
    },
    mappings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['hint', 'field', 'column'],
        additionalProperties: false,
        properties: {
          hint: { type: 'integer', minimum: 0 },
          field: { type: 'string' },
          column: { type: ['integer', 'null'] },
        },
      },
    },
  },
};

export async function requestWorkbookProposal(options: {
  messages: OnboardingAiDisclosure['messages'];
  authorize(): Promise<WorkbookRevisionGrant | null>;
  signal?: AbortSignal;
}): Promise<
  | { status: 'suggested'; value: unknown }
  | { status: 'unavailable' | 'unsupported' | 'invalid' | 'changed' }
> {
  const { authorize, signal } = options;
  if (signal?.aborted) return { status: 'unavailable' };
  const excess = new AbortController();
  const requestSignal = AbortSignal.any([
    ...(signal ? [signal] : []),
    AbortSignal.timeout(TIMEOUT_MS),
    excess.signal,
  ]);
  let streamedBytes = 0;
  try {
    const grant = await authorize();
    if (!grant || requestSignal.aborted) return { status: 'unavailable' };
    if (!workbookProposalFits(options.messages, grant))
      return { status: 'unsupported' };
    const format = grant.format ?? 'json_schema';
    const response = await grant.ai.chat(options.messages, {
      ...(format === 'json_schema'
        ? {
            responseFormat: {
              type: 'json_schema' as const,
              // biome-ignore lint/style/useNamingConvention: SDK response-format field.
              json_schema: {
                name: 'workbook_revision',
                schema: SCHEMA,
                strict: true,
              },
            },
          }
        : format === 'json_object'
          ? { responseFormat: { type: 'json_object' as const } }
          : {}),
      toolChoice: 'none',
      continueOnLength: false,
      maxTokens: Math.min(grant.maxOutputTokens ?? 2048, 2048),
      timeout: TIMEOUT_MS,
      signal: requestSignal,
      onProgress: (delta) => {
        streamedBytes += Buffer.byteLength(delta);
        if (streamedBytes > MAX_RESPONSE_BYTES) excess.abort();
      },
    });
    if (excess.signal.aborted) return { status: 'invalid' };
    if (requestSignal.aborted) return { status: 'changed' };
    const current = await authorize();
    if (
      !current ||
      current.revision !== grant.revision ||
      current.maxInputBytes !== grant.maxInputBytes ||
      current.maxOutputTokens !== grant.maxOutputTokens ||
      (current.format ?? 'json_schema') !== format ||
      requestSignal.aborted
    )
      return { status: 'changed' };
    if (
      response.toolCalls?.length ||
      response.refusal ||
      response.truncated ||
      (response.parts ?? 1) !== 1 ||
      (response.finishReason && response.finishReason !== 'stop') ||
      typeof response.content !== 'string' ||
      Buffer.byteLength(response.content) > MAX_RESPONSE_BYTES
    )
      return { status: 'invalid' };
    let parsed: unknown;
    try {
      parsed = JSON.parse(response.content);
    } catch {
      return { status: 'invalid' };
    }
    return { status: 'suggested', value: parsed };
  } catch {
    // Provider diagnostics and workbook evidence never enter the response.
    if (excess.signal.aborted) return { status: 'invalid' };
    if (signal?.aborted) return { status: 'changed' };
    return { status: 'unavailable' };
  }
}
