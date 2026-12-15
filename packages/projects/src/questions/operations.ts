/**
 * The one list of question operations. REST routes, MCP tools, CLI commands and
 * permission slugs all derive from it. Pure and browser-safe.
 */
import { externalProjectRefSchema } from '@happyvertical/smrt-attention';
import { PROJECT_WAITING_URGENCIES } from './waiting-details.js';

export type ProjectQuestionOperationName =
  | 'ask'
  | 'get'
  | 'list'
  | 'count'
  | 'answer'
  | 'retryEffect'
  | 'dismiss'
  | 'reopen'
  | 'assign'
  | 'history';

/** The JSON Schema subset the operation inputs use. */
export interface ProjectQuestionJsonSchema {
  type: string | string[];
  description?: string;
  properties?: Record<string, ProjectQuestionJsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: ProjectQuestionJsonSchema;
  enum?: string[];
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  maxItems?: number;
}

export interface ProjectQuestionOperation {
  /** Also the `ProjectQuestionsService` method. */
  name: ProjectQuestionOperationName;
  /** MCP and WebMCP tool name. */
  tool: string;
  description: string;
  /** Permission slug a caller needs for this operation. */
  permission: string;
  effect: 'read' | 'write';
  idempotent: boolean;
  /**
   * Whether a person must confirm before an agent acting in their page runs
   * it: every write does, reads never do.
   */
  confirmation: 'none' | 'user';
  /** The operation may run the host's answer effect. */
  openWorld: boolean;
  /** Path relative to the host's mount; `:questionId` is a path parameter. */
  http: { method: 'GET' | 'POST'; path: string };
  cli: { command: readonly [string, string] };
  inputSchema: ProjectQuestionJsonSchema;
}

type Schema = ProjectQuestionJsonSchema;

const text = (maxLength: number, minLength = 0): Schema => ({
  type: 'string',
  maxLength,
  ...(minLength ? { minLength } : {}),
});
const object = (
  properties: Record<string, Schema>,
  required: string[] = [],
): Schema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const actorType: Schema = {
  type: 'string',
  enum: ['user', 'agent', 'system'],
};
const target = object({ type: text(300, 1), id: text(200, 1) }, ['type', 'id']);
const owner = object({ type: actorType, id: text(200, 1) }, ['type', 'id']);
const nullableOwner: Schema = { ...owner, type: ['object', 'null'] };
const questionId = text(100, 1);
const expectedRevision: Schema = { type: 'integer', minimum: 1 };
const note = text(4000);
const requestKey = text(200);
const visibility: Schema = { type: 'string', enum: ['internal', 'client'] };

const option = object(
  {
    id: text(200, 1),
    label: text(500, 1),
    description: text(4000),
    recommended: { type: 'boolean' },
    media: object({ assetId: text(200, 1), label: text(500) }, ['assetId']),
  },
  ['id', 'label'],
);
const contextReference = object(
  {
    kind: {
      type: 'string',
      enum: ['spec', 'cookbook', 'conversation', 'asset', 'url', 'other'],
    },
    ref: text(2000, 1),
    label: text(500),
  },
  ['kind', 'ref'],
);
const waiting = object(
  {
    urgency: { type: 'string', enum: [...PROJECT_WAITING_URGENCIES] },
    brief: text(400, 1),
    recommendation: text(2000, 1),
    link: text(500),
    spend: {
      ...object(
        {
          amountMinor: { type: 'integer', minimum: 0 },
          currency: text(3, 3),
          recurring: { type: 'boolean' },
          unblocks: text(300, 1),
        },
        ['amountMinor', 'currency', 'recurring', 'unblocks'],
      ),
      type: ['object', 'null'],
    },
  },
  ['brief', 'recommendation'],
);

function operation(
  name: ProjectQuestionOperationName,
  verb: string,
  action: string,
  method: 'GET' | 'POST',
  path: string,
  description: string,
  inputSchema: Schema,
  traits: { idempotent?: boolean; openWorld?: boolean } = {},
): ProjectQuestionOperation {
  const read = method === 'GET';
  return Object.freeze({
    name,
    tool: `project_questions_${verb.replaceAll('-', '_')}`,
    description,
    permission: `projectquestions.${action}`,
    effect: read ? ('read' as const) : ('write' as const),
    idempotent: traits.idempotent ?? read,
    confirmation: read ? ('none' as const) : ('user' as const),
    openWorld: traits.openWorld ?? false,
    http: { method, path },
    cli: { command: ['project-questions', verb] as const },
    inputSchema,
  });
}

const one = '/questions/:questionId';
const byId = object({ questionId }, ['questionId']);
const revised = (
  extra: Record<string, Schema> = {},
  required: string[] = [],
): Schema =>
  object({ questionId, expectedRevision, ...extra }, [
    'questionId',
    'expectedRevision',
    ...required,
  ]);

export const PROJECT_QUESTION_OPERATIONS: readonly ProjectQuestionOperation[] =
  Object.freeze([
    operation(
      'ask',
      'ask',
      'ask',
      'POST',
      '/questions',
      'Ask a question about a record, optionally putting it on the waiting list.',
      object(
        {
          target,
          prompt: text(10_000, 1),
          options: { type: 'array', items: option, maxItems: 20 },
          owner: nullableOwner,
          visibility,
          contextReferences: {
            type: 'array',
            items: contextReference,
            maxItems: 50,
          },
          waiting,
          requestKey,
          externalProjectRef: {
            ...externalProjectRefSchema,
            required: [...externalProjectRefSchema.required],
          },
        },
        ['target', 'prompt'],
      ),
    ),
    operation(
      'get',
      'get',
      'read',
      'GET',
      one,
      'Read one question with its waiting record and effect state.',
      byId,
    ),
    operation(
      'list',
      'list',
      'list',
      'GET',
      '/questions',
      'List questions across records, most urgent then oldest first.',
      object({
        status: {
          type: 'string',
          enum: [
            'pending',
            'all',
            'open',
            'answered',
            'deferred',
            'dismissed',
            'superseded',
          ],
        },
        target,
        owner,
        waitingOnly: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer', minimum: 0 },
      }),
    ),
    operation(
      'count',
      'count',
      'count',
      'GET',
      '/questions/count',
      'Count pending questions and waiting items.',
      object({ target, owner }),
    ),
    operation(
      'answer',
      'answer',
      'answer',
      'POST',
      `${one}/answer`,
      'Answer a question. Choosing an authored option may perform what it stands for.',
      revised({
        answer: text(10_000),
        selectedOptionId: text(200),
        mediaAssetId: text(200),
        note,
        requestKey,
      }),
      { openWorld: true },
    ),
    operation(
      'retryEffect',
      'retry-effect',
      'retry-effect',
      'POST',
      `${one}/retry-effect`,
      'Run a failed or unfinished answer effect again.',
      byId,
      { openWorld: true },
    ),
    operation(
      'dismiss',
      'dismiss',
      'dismiss',
      'POST',
      `${one}/dismiss`,
      'Dismiss a question without answering it. A note is required.',
      revised({ note: text(4000, 1) }, ['note']),
    ),
    operation(
      'reopen',
      'reopen',
      'reopen',
      'POST',
      `${one}/reopen`,
      'Return an answered, dismissed or deferred question to open.',
      revised({ note }),
    ),
    operation(
      'assign',
      'assign',
      'assign',
      'POST',
      `${one}/assign`,
      'Assign a question to an owner, or clear the owner with null.',
      revised({ owner: nullableOwner, note }, ['owner']),
    ),
    operation(
      'history',
      'history',
      'history',
      'GET',
      `${one}/history`,
      'Read the lifecycle history of a question.',
      byId,
    ),
  ]);

/**
 * Check a value against an operation schema. Returns a reason that names the
 * path but never echoes the value, or null.
 */
export function validateProjectQuestionInput(
  schema: ProjectQuestionJsonSchema,
  value: unknown,
  path = 'input',
): string | null {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const actual =
    value === null
      ? 'null'
      : Array.isArray(value)
        ? 'array'
        : Number.isSafeInteger(value)
          ? 'integer'
          : typeof value;
  if (!types.includes(actual)) return `${path} must be ${types.join(' or ')}`;
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value))
      return `${path} has an invalid format`;
    if (schema.enum && !schema.enum.includes(value))
      return `${path} is not an allowed value`;
    if (value.includes('\u0000')) return `${path} has an invalid character`;
    if (value.length < (schema.minLength ?? 0)) return `${path} is too short`;
    if (value.length > (schema.maxLength ?? Number.POSITIVE_INFINITY))
      return `${path} is too long`;
  } else if (typeof value === 'number') {
    if (value < (schema.minimum ?? Number.NEGATIVE_INFINITY))
      return `${path} is below the minimum`;
    if (value > (schema.maximum ?? Number.POSITIVE_INFINITY))
      return `${path} is above the maximum`;
  } else if (Array.isArray(value)) {
    if (value.length > (schema.maxItems ?? Number.POSITIVE_INFINITY))
      return `${path} has too many items`;
    for (const [index, entry] of value.entries()) {
      const reason = schema.items
        ? validateProjectQuestionInput(schema.items, entry, `${path}[${index}]`)
        : null;
      if (reason) return reason;
    }
  } else if (actual === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? [])
      if (record[key] === undefined) return `${path}.${key} is required`;
    for (const [key, entry] of Object.entries(record)) {
      const property =
        schema.properties && Object.hasOwn(schema.properties, key)
          ? schema.properties[key]
          : undefined;
      if (!property) return `${path} has a field that is not accepted`;
      if (entry === undefined) continue;
      const reason = validateProjectQuestionInput(
        property,
        entry,
        `${path}.${key}`,
      );
      if (reason) return reason;
    }
  }
  return null;
}

/** Read a query-string or command-line value as the type the schema declares. */
export function coerceProjectQuestionValue(
  schema: ProjectQuestionJsonSchema | undefined,
  raw: string,
): unknown {
  const types = schema ? [schema.type].flat() : [];
  if (types.includes('string')) return raw;
  if (types.includes('integer'))
    return raw.trim() && Number.isFinite(Number(raw)) ? Number(raw) : raw;
  if (types.includes('boolean'))
    return raw === 'true' ? true : raw === 'false' ? false : raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
