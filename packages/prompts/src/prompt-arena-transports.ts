import type { SmrtMCPServer } from '@happyvertical/smrt-core';
import { parseJsonRequestBody } from '@happyvertical/smrt-core/http';
import {
  type PromptArenaCaller,
  type PromptArenaDecision,
  PromptArenaError,
  type PromptArenaInput,
  type PromptArenaOperation,
  type PromptArenaService,
} from './prompt-arena.js';

/** Identical operation parameters for host REST routes and MCP tools. */
export interface PromptArenaOperationParams {
  list: Record<string, never>;
  execute: {
    key: string;
    draft: string;
    inputs: Array<{ fixtureId: string } | { input: PromptArenaInput }>;
  };
  read: { id: string };
  judge: { id: string; pairId: string; decision: PromptArenaDecision };
  results: { id: string };
  promote: { id: string; scopeType: 'app' | 'tenant' };
}
export type PromptArenaPermissionRequest = {
  [Operation in PromptArenaOperation]: {
    operation: Operation;
    caller: PromptArenaCaller;
    params: PromptArenaOperationParams[Operation];
  };
}[PromptArenaOperation];
export interface PromptArenaTransportOptions {
  arena: PromptArenaService;
  /** Host-authenticated request context for REST and MCP; never client arguments. */
  currentCaller(): PromptArenaCaller | Promise<PromptArenaCaller>;
  /**
   * Bind the host's assertOperationPermission() here. It must throw on denial;
   * explicit false / { allowed: false } decisions also deny. The same guard
   * runs for both transports, in addition to the arena's own authorization.
   */
  assertOperationPermission(
    request: PromptArenaPermissionRequest,
  ):
    | void
    | boolean
    | { allowed: boolean }
    | Promise<void | boolean | { allowed: boolean }>;
}

const MAX_ARGUMENT_BYTES = 110_000;
const text = { type: 'string', minLength: 1 };
const id = { type: 'string', minLength: 1, maxLength: 1000 };
const schema = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const schemas: Record<PromptArenaOperation, Record<string, unknown>> = {
  list: schema({}),
  execute: schema({
    key: id,
    draft: { ...text, maxLength: 100_000 },
    inputs: {
      type: 'array',
      minItems: 1,
      maxItems: 20,
      items: { oneOf: [schema({ fixtureId: id }), schema({ input: {} })] },
    },
  }),
  read: schema({ id }),
  judge: schema({
    id,
    pairId: id,
    decision: { type: 'string', enum: ['A', 'B', 'tie'] },
  }),
  results: schema({ id }),
  promote: schema({
    id,
    scopeType: { type: 'string', enum: ['app', 'tenant'] },
  }),
};
const operations = Object.keys(schemas) as PromptArenaOperation[];
const readOperations = new Set<PromptArenaOperation>([
  'list',
  'read',
  'results',
]);

function record(value: unknown): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    throw new PromptArenaError('Expected an object');
  return value as Record<string, unknown>;
}
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  const data = record(value);
  if (
    Object.keys(data).some((key) => !keys.includes(key)) ||
    keys.some((key) => !Object.hasOwn(data, key))
  ) {
    throw new PromptArenaError('Missing or unknown operation parameters');
  }
  return data;
}
function identifier(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value !== value.trim() ||
    value.length > 1000
  ) {
    throw new PromptArenaError(
      'A non-blank identifier of at most 1000 characters is required',
    );
  }
  return value;
}
function decode(
  operation: PromptArenaOperation,
  raw: unknown,
): PromptArenaPermissionRequest['params'] {
  const encoded = JSON.stringify(raw);
  if (
    encoded &&
    new TextEncoder().encode(encoded).byteLength > MAX_ARGUMENT_BYTES
  )
    throw new PromptArenaError('Arena request is too large', 413);
  const keys = Object.keys((schemas[operation]?.properties ?? {}) as object);
  if (!operations.includes(operation))
    throw new PromptArenaError('Unknown arena operation');
  const data = exact(raw, keys);
  if (operation === 'list') return {};
  if (operation === 'execute') {
    const key = identifier(data.key);
    if (
      typeof data.draft !== 'string' ||
      !data.draft.trim() ||
      data.draft.length > 100_000 ||
      !Array.isArray(data.inputs) ||
      data.inputs.length < 1 ||
      data.inputs.length > 20
    ) {
      throw new PromptArenaError('Invalid arena draft or inputs');
    }
    const inputs = data.inputs.map((selection) => {
      const selected = record(selection);
      if (Object.keys(selected).length !== 1)
        throw new PromptArenaError('Choose one input source');
      if (Object.hasOwn(selected, 'fixtureId'))
        return { fixtureId: identifier(selected.fixtureId) };
      if (!Object.hasOwn(selected, 'input'))
        throw new PromptArenaError('Unknown input source');
      return { input: selected.input as PromptArenaInput };
    });
    try {
      return structuredClone({ key, draft: data.draft, inputs });
    } catch {
      throw new PromptArenaError('Input must be JSON data');
    }
  }
  const experimentId = identifier(data.id);
  if (operation === 'read' || operation === 'results')
    return { id: experimentId };
  if (operation === 'judge') {
    if (!['A', 'B', 'tie'].includes(data.decision as string))
      throw new PromptArenaError('Unknown decision');
    return {
      id: experimentId,
      pairId: identifier(data.pairId),
      decision: data.decision as PromptArenaDecision,
    };
  }
  if (data.scopeType !== 'app' && data.scopeType !== 'tenant')
    throw new PromptArenaError('Unknown promotion scope');
  return { id: experimentId, scopeType: data.scopeType };
}

function publicError(error: unknown): PromptArenaError {
  if (error instanceof PromptArenaError) return error;
  const status =
    error && typeof error === 'object' && 'status' in error
      ? error.status
      : undefined;
  if (status === 403) return new PromptArenaError('Arena access denied', 403);
  if (status === 413)
    return new PromptArenaError('Arena request is too large', 413);
  if (status === 400 || error instanceof TypeError)
    return new PromptArenaError('Invalid arena request');
  return new PromptArenaError('Arena operation failed', 500);
}
function json(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

/**
 * Real host-mountable REST handlers and MCP registrations over one dispatcher.
 * The host authenticates both transports and establishes request-local tenancy.
 * GET list/read/results accept query parameters; POST execute/judge/promote
 * accept bounded JSON. The host owns URLs, CSRF protection and MCP sessions.
 */
export function createPromptArenaTransports(
  options: PromptArenaTransportOptions,
) {
  async function dispatch(
    operation: PromptArenaOperation,
    raw: unknown,
  ): Promise<unknown> {
    try {
      const caller = { ...(await options.currentCaller()) };
      const params = decode(operation, raw);
      if (typeof options.assertOperationPermission !== 'function')
        throw new PromptArenaError('Arena access denied', 403);
      const decision = await options.assertOperationPermission(
        structuredClone({
          operation,
          caller,
          params,
        }) as PromptArenaPermissionRequest,
      );
      if (
        decision !== undefined &&
        decision !== true &&
        !(decision && typeof decision === 'object' && decision.allowed === true)
      ) {
        throw new PromptArenaError('Arena access denied', 403);
      }
      const arena = options.arena;
      switch (operation) {
        case 'list':
          return await arena.list(caller);
        case 'execute':
          return await arena.execute(
            caller,
            params as PromptArenaOperationParams['execute'],
          );
        case 'read':
          return await arena.read(
            caller,
            (params as PromptArenaOperationParams['read']).id,
          );
        case 'judge': {
          const { id, pairId, decision } =
            params as PromptArenaOperationParams['judge'];
          return await arena.judge(caller, id, pairId, decision);
        }
        case 'results':
          return await arena.results(
            caller,
            (params as PromptArenaOperationParams['results']).id,
          );
        case 'promote': {
          const { id, scopeType } =
            params as PromptArenaOperationParams['promote'];
          return await arena.promote(caller, id, scopeType);
        }
      }
    } catch (error) {
      throw publicError(error);
    }
  }
  const api = Object.fromEntries(
    operations.map((operation) => [
      operation,
      async (request: Request) => {
        const method = readOperations.has(operation) ? 'GET' : 'POST';
        if (request.method !== method) {
          const response = json({ error: `Use ${method}` }, 405);
          response.headers.set('allow', method);
          return response;
        }
        try {
          const query = new URL(request.url).searchParams;
          let params: unknown;
          if (method === 'GET') {
            const values: Record<string, string> = {};
            for (const [key, value] of query) {
              if (Object.hasOwn(values, key))
                throw new PromptArenaError('Repeated query parameter');
              Object.defineProperty(values, key, { value, enumerable: true });
            }
            params = values;
          } else {
            if (query.size)
              throw new PromptArenaError(
                'POST parameters belong in the JSON body',
              );
            params = await parseJsonRequestBody(request, MAX_ARGUMENT_BYTES);
          }
          return json(await dispatch(operation, params));
        } catch (error) {
          const failure = publicError(error);
          return json({ error: failure.message }, failure.status);
        }
      },
    ]),
  ) as Record<PromptArenaOperation, (request: Request) => Promise<Response>>;
  return {
    api,
    /** Call once at host MCP startup, using core's existing server addTool API. */
    registerMcp(server: Pick<SmrtMCPServer, 'addTool'>): void {
      for (const operation of operations) {
        server.addTool(
          {
            name: `prompt_arena_${operation}`,
            description: `${operation} a developer prompt arena experiment (host authorization required)`,
            inputSchema: structuredClone(schemas[operation]),
          },
          (params) => dispatch(operation, params),
        );
      }
    },
  };
}
