/** Shared read-only HTTP/MCP contract. Authority is always the host session. */
import type {
  AiPromptCompareOptions,
  AiPromptTemplateHistoryOptions,
} from '@happyvertical/smrt-core';
import { assertOperationPermission } from '@happyvertical/smrt-users';
import type {
  InferenceControllerSession,
  InferenceSettingsController,
} from './controller.js';
import {
  CUSTOMIZE_INFERENCE_PERMISSION,
  INFERENCE_PERMISSION_DEFINITIONS,
} from './preferences.js';

/** One permission check for HTTP, MCP and page callbacks; no ambient bypass. */
export async function assertInferenceHistoryPermission(
  session: InferenceControllerSession,
) {
  if (!session.userId || !session.tenantId)
    throw Object.assign(new Error('Not allowed'), { status: 403 });
  await assertOperationPermission({
    collection: 'inference',
    action: 'customize',
    userId: session.userId,
    tenantId: session.tenantId,
    permissionSet: session.can(CUSTOMIZE_INFERENCE_PERMISSION)
      ? [CUSTOMIZE_INFERENCE_PERMISSION]
      : [],
    allowSystemContextBypass: false,
    allowSuperAdminBypass: false,
    catalog: {
      permissions: [...INFERENCE_PERMISSION_DEFINITIONS],
      customPermissions: [],
      manifestPermissions: [],
      runtimePermissions: [...INFERENCE_PERMISSION_DEFINITIONS],
    },
  });
}

export type InferenceCompareRequest = Omit<
  AiPromptCompareOptions,
  'tenantId' | 'allowCrossTenant' | 'since' | 'until'
> & { since?: string; until?: string };
export type InferenceHistoryRequest = Omit<
  AiPromptTemplateHistoryOptions,
  'tenantId' | 'allowCrossTenant' | 'since' | 'until'
> & { since?: string; until?: string };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Invalid history request');
  return value as Record<string, unknown>;
}
function selector(value: unknown): AiPromptCompareOptions['a'] {
  const row = object(value);
  const keys = Object.keys(row);
  if (
    keys.length !== 1 ||
    !['templateHash', 'model', 'tier'].includes(keys[0]) ||
    typeof row[keys[0]] !== 'string' ||
    !(row[keys[0]] as string).trim()
  )
    throw new TypeError('Choose a template hash, model or tier');
  return { [keys[0]]: row[keys[0]] } as AiPromptCompareOptions['a'];
}
/** Validates untrusted JSON and rejects caller-supplied tenant authority. */
export function parseInferenceHistoryRequest(value: unknown, compare: boolean) {
  const row = object(value);
  const allowed = compare
    ? ['promptKey', 'a', 'b', 'since', 'until', 'transcriptLimit']
    : ['promptKey', 'since', 'until'];
  if (Object.keys(row).some((key) => !allowed.includes(key)))
    throw new TypeError('Unknown history request field');
  if (typeof row.promptKey !== 'string' || !row.promptKey.trim())
    throw new TypeError('Prompt key is required');
  const dates: { since?: Date; until?: Date } = {};
  for (const key of ['since', 'until'] as const) {
    if (row[key] === undefined) continue;
    if (typeof row[key] !== 'string' || !Number.isFinite(Date.parse(row[key])))
      throw new TypeError('Invalid report window');
    dates[key] = new Date(row[key]);
  }
  if (dates.since && dates.until && dates.since > dates.until)
    throw new TypeError('Invalid report window');
  if (
    row.transcriptLimit !== undefined &&
    (!Number.isInteger(row.transcriptLimit) ||
      Number(row.transcriptLimit) < 0 ||
      Number(row.transcriptLimit) > 500)
  )
    throw new TypeError('Invalid transcript limit');
  return {
    promptKey: row.promptKey.trim(),
    ...dates,
    ...(compare
      ? {
          a: selector(row.a),
          b: selector(row.b),
          ...(row.transcriptLimit !== undefined
            ? { transcriptLimit: row.transcriptLimit as number }
            : {}),
        }
      : {}),
  };
}

/** Both host catalogs use these names and closed schemas. */
export const INFERENCE_HISTORY_TOOLS = [
  {
    name: 'inference_prompt_history',
    operation: 'history',
    description: 'List recorded template hashes for a prompt in your tenant.',
  },
  {
    name: 'inference_prompt_compare',
    operation: 'compare',
    description:
      'Compare recorded prompt versions, models or tiers in your tenant; never runs prompts.',
  },
] as const;
const selectorSchema = {
  type: 'object',
  properties: {
    templateHash: { type: 'string' },
    model: { type: 'string' },
    tier: { type: 'string' },
  },
  minProperties: 1,
  maxProperties: 1,
  additionalProperties: false,
};
export function inferenceHistoryInputSchema(compare: boolean) {
  return {
    type: 'object' as const,
    properties: {
      promptKey: { type: 'string' },
      since: { type: 'string' },
      until: { type: 'string' },
      ...(compare
        ? {
            a: selectorSchema,
            b: selectorSchema,
            transcriptLimit: { type: 'integer', minimum: 0, maximum: 500 },
          }
        : {}),
    },
    required: compare ? ['promptKey', 'a', 'b'] : ['promptKey'],
    additionalProperties: false,
  };
}

/** Route adapter used after the host authenticates a request. No framework dependency. */
export async function inferenceHistoryResponse(
  controller: InferenceSettingsController,
  session: InferenceControllerSession,
  request: Request,
): Promise<Response> {
  if (request.method !== 'POST')
    return Response.json(
      { error: 'Method not allowed' },
      { status: 405, headers: { allow: 'POST' } },
    );
  const operation = new URL(request.url).pathname.split('/').pop();
  if (operation !== 'history' && operation !== 'compare')
    return Response.json({ error: 'Not found' }, { status: 404 });
  try {
    const input = await request.json();
    const result =
      operation === 'history'
        ? await controller.history(session, input)
        : await controller.compare(session, input);
    return Response.json(result, { headers: { 'cache-control': 'no-store' } });
  } catch (cause) {
    const status =
      (cause as { status?: number }).status === 403
        ? 403
        : cause instanceof TypeError || cause instanceof SyntaxError
          ? 400
          : 503;
    return Response.json(
      {
        error:
          status === 403
            ? 'Not allowed'
            : status === 400
              ? 'Invalid history request'
              : 'History is unavailable',
      },
      { status, headers: { 'cache-control': 'no-store' } },
    );
  }
}

/** Audited transcript destination; hosts supply actor and verified session, never query authority. */
export async function inferenceTranscriptResponse(
  db: import('@happyvertical/sql').DatabaseInterface,
  session: InferenceControllerSession,
  actor: string,
  request: Request,
): Promise<Response> {
  if (!session.tenantId || !actor || !session.can('inference.customize'))
    return Response.json({ error: 'Not allowed' }, { status: 403 });
  try {
    await assertInferenceHistoryPermission({ ...session, userId: actor });
  } catch {
    return Response.json({ error: 'Not allowed' }, { status: 403 });
  }
  const query = new URL(request.url).searchParams;
  const allowed = [
    'callId',
    'promptKey',
    'templateHash',
    'label',
    'since',
    'until',
  ];
  if ([...query.keys()].some((key) => !allowed.includes(key)))
    return Response.json({ error: 'Invalid filters' }, { status: 400 });
  try {
    const { listAiTranscripts } = await import('@happyvertical/smrt-core');
    const window = parseInferenceHistoryRequest(
      {
        promptKey: query.get('promptKey') ?? 'transcript',
        ...(query.has('since') ? { since: query.get('since') } : {}),
        ...(query.has('until') ? { until: query.get('until') } : {}),
      },
      false,
    );
    const filters = Object.fromEntries(
      ['callId', 'promptKey', 'templateHash', 'label'].flatMap((key) =>
        query.has(key) ? [[key, query.get(key)!]] : [],
      ),
    );
    const result = await listAiTranscripts(db, {
      actor,
      reason: 'inference settings comparison',
      tenantId: session.tenantId,
      ...filters,
      since: window.since,
      until: window.until,
    });
    return Response.json(result, { headers: { 'cache-control': 'no-store' } });
  } catch (cause) {
    return Response.json(
      { error: 'Transcripts unavailable' },
      { status: cause instanceof TypeError ? 400 : 503 },
    );
  }
}

/** Structural MCP workflow definitions; mount with a verified host principal. */
export function createInferenceHistoryMcpTools(
  controller: InferenceSettingsController,
) {
  return INFERENCE_HISTORY_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: inferenceHistoryInputSchema(tool.operation === 'compare'),
    outputSchema: { type: 'object' as const, additionalProperties: true },
    effect: 'read' as const,
    idempotent: true,
    openWorld: false,
    async execute(context: {
      arguments: Record<string, unknown>;
      principal: {
        id?: string;
        tenantId?: string;
        scopes?: readonly string[];
      } | null;
    }) {
      const principal = context.principal;
      if (!principal?.id || !principal.tenantId)
        throw Object.assign(new Error('Not allowed'), { status: 403 });
      const output = await controller[tool.operation](
        {
          tenantId: principal.tenantId,
          userId: principal.id,
          can: (permission) => principal.scopes?.includes(permission) === true,
        },
        context.arguments,
      );
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(output) }],
        structuredContent: output,
      };
    },
  }));
}

/** MCP equivalent of the host transcript destination, with the same audit boundary. */
export function createInferenceTranscriptMcpTool(
  database: () => Promise<import('@happyvertical/sql').DatabaseInterface>,
) {
  return {
    name: 'inference_prompt_transcripts',
    description:
      'Read audited stored transcripts for your tenant, optionally filtered by exact call id.',
    inputSchema: {
      type: 'object' as const,
      properties: Object.fromEntries(
        ['callId', 'promptKey', 'templateHash', 'label', 'since', 'until'].map(
          (key) => [key, { type: 'string' }],
        ),
      ),
      additionalProperties: false,
    },
    outputSchema: { type: 'object' as const, additionalProperties: true },
    effect: 'read' as const,
    idempotent: true,
    openWorld: false,
    async execute(context: {
      arguments: Record<string, unknown>;
      principal: {
        id?: string;
        tenantId?: string;
        scopes?: readonly string[];
      } | null;
    }) {
      const principal = context.principal;
      if (
        !principal?.id ||
        !principal.tenantId ||
        !principal.scopes?.includes('inference.customize')
      )
        throw Object.assign(new Error('Not allowed'), { status: 403 });
      if (
        Object.values(context.arguments).some(
          (value) => typeof value !== 'string',
        )
      )
        throw new TypeError('Invalid transcript filters');
      const query = new URLSearchParams(
        context.arguments as Record<string, string>,
      );
      const response = await inferenceTranscriptResponse(
        await database(),
        {
          tenantId: principal.tenantId,
          userId: principal.id,
          can: (permission) => principal.scopes?.includes(permission) === true,
        },
        principal.id,
        new Request(
          `https://inference.invalid/api/inference/transcripts?${query}`,
        ),
      );
      if (!response.ok) throw new Error('Transcripts unavailable');
      const output = { transcripts: await response.json() };
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(output) }],
        structuredContent: output,
      };
    },
  };
}
