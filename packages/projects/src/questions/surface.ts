/**
 * Host-agnostic REST and MCP adapters over {@link ProjectQuestionsService}. One
 * `invoke` path authenticates, authorizes, validates and calls the service, so
 * the surfaces cannot drift. Tenant and actor come only from the host.
 */
import { createLogger } from '@happyvertical/logger';
import {
  coerceProjectQuestionValue,
  PROJECT_QUESTION_OPERATIONS,
  type ProjectQuestionOperation,
  type ProjectQuestionOperationName,
  validateProjectQuestionInput,
} from './operations.js';
import {
  type ProjectQuestionsService,
  projectQuestionErrorCode,
} from './service.js';
import type { ProjectQuestionContext } from './types.js';

const logger = createLogger({ level: 'info' });
const MAX_BODY_LENGTH = 256 * 1024;

export type ProjectQuestionSurfaceErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'invalid'
  | 'internal';

const STATUS: Record<ProjectQuestionSurfaceErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  invalid: 400,
  internal: 500,
};

/** A failure safe to show a caller. */
export class ProjectQuestionSurfaceError extends Error {
  readonly status: number;
  constructor(
    readonly code: ProjectQuestionSurfaceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProjectQuestionSurfaceError';
    this.status = STATUS[code];
  }
}

export interface ProjectQuestionSurfaceCall {
  operation: ProjectQuestionOperation;
  context: ProjectQuestionContext;
  input: Record<string, unknown>;
}

export interface ProjectQuestionSurfaceOptions {
  /**
   * The service, built with the host's `authorize`, `onAnswer` and
   * `resolveAsset`.
   */
  service: () => ProjectQuestionsService | Promise<ProjectQuestionsService>;
  /**
   * Whether the caller holds `operation.permission`. Only `true` allows;
   * without it every operation is refused. The service's `authorize` still
   * decides about the individual record.
   */
  permit?: (request: {
    operation: ProjectQuestionOperation;
    context: ProjectQuestionContext;
  }) => boolean | Promise<boolean>;
  /** Wraps each permitted, valid call, e.g. to audit writes. */
  around?: (
    call: ProjectQuestionSurfaceCall,
    run: () => Promise<Record<string, unknown>>,
  ) => Promise<Record<string, unknown>>;
}

/** Structurally a `HostOperationToolDefinition` of `smrt-app-mcp`. */
export interface ProjectQuestionHostTool {
  name: string;
  description: string;
  effect: 'read' | 'write';
  idempotent: boolean;
  openWorld: boolean;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  handler(call: {
    arguments: Record<string, unknown>;
    principal: { tenantId?: string | null } | null;
  }): Promise<Record<string, unknown>>;
  mapError(error: unknown): { code: string; message: string };
}

/** Already checked against the operation's schema. */
type Input = never;
const RUN: Record<
  ProjectQuestionOperationName,
  (
    service: ProjectQuestionsService,
    context: ProjectQuestionContext,
    input: Input,
  ) => Promise<Record<string, unknown>>
> = {
  ask: async (s, c, i) => ({ ...(await s.ask(c, i)) }),
  get: async (s, c, i) => ({
    question: await s.get(c, (i as { questionId: string }).questionId),
  }),
  list: async (s, c, i) => ({ ...(await s.list(c, i)) }),
  count: async (s, c, i) => ({ ...(await s.count(c, i)) }),
  answer: async (s, c, i) => ({ ...(await s.answer(c, i)) }),
  retryEffect: async (s, c, i) => ({ question: await s.retryEffect(c, i) }),
  dismiss: async (s, c, i) => ({ question: await s.dismiss(c, i) }),
  reopen: async (s, c, i) => ({ question: await s.reopen(c, i) }),
  assign: async (s, c, i) => ({ question: await s.assign(c, i) }),
  history: async (s, c, i) => ({
    entries: await s.history(c, (i as { questionId: string }).questionId),
  }),
};

/** Project a failure to a safe code and message. */
export function describeProjectQuestionError(
  error: unknown,
): ProjectQuestionSurfaceError {
  if (error instanceof ProjectQuestionSurfaceError) return error;
  const code = projectQuestionErrorCode(error);
  if (code)
    return new ProjectQuestionSurfaceError(code, (error as Error).message);
  logger.error('Project question operation failed', {
    error: error instanceof Error ? error.message : String(error),
  });
  return new ProjectQuestionSurfaceError('internal', 'The operation failed.');
}

/** Copy only identity fields, so nothing else the host holds travels on. */
function identity(
  context: ProjectQuestionContext | null | undefined,
): ProjectQuestionContext {
  const tenantId = context?.tenantId;
  const type = context?.actor?.type;
  const id = context?.actor?.id;
  if (
    typeof tenantId !== 'string' ||
    !tenantId.trim() ||
    typeof id !== 'string' ||
    !id.trim() ||
    !(type === 'user' || type === 'agent' || type === 'system')
  )
    throw new ProjectQuestionSurfaceError(
      'unauthenticated',
      'Sign in to continue.',
    );
  return { tenantId, actor: { type, id } };
}

/** Match a request path, relative to the host's mount. */
export function matchProjectQuestionRoute(
  method: string,
  path: string,
): {
  operation: ProjectQuestionOperation;
  params: Record<string, string>;
} | null {
  const parts = path.split('/').filter(Boolean);
  let found: {
    operation: ProjectQuestionOperation;
    params: Record<string, string>;
  } | null = null;
  for (const operation of PROJECT_QUESTION_OPERATIONS) {
    const segments = operation.http.path.split('/').filter(Boolean);
    if (operation.http.method !== method || segments.length !== parts.length)
      continue;
    const params: Record<string, string> = {};
    const matches = segments.every((segment, index) => {
      if (!segment.startsWith(':')) return segment === parts[index];
      try {
        params[segment.slice(1)] = decodeURIComponent(parts[index]);
      } catch {
        return false;
      }
      return true;
    });
    // A literal path (`/questions/count`) beats a parameter.
    if (matches && (!found || !Object.keys(params).length))
      found = { operation, params };
  }
  return found;
}

async function requestInput(
  request: Request,
  operation: ProjectQuestionOperation,
  params: Record<string, string>,
): Promise<Record<string, unknown>> {
  const invalid = (message: string) =>
    new ProjectQuestionSurfaceError('invalid', message);
  // No prototype, so a `__proto__` key is an ordinary, refused field.
  const input: Record<string, unknown> = Object.create(null);
  const add = (key: string, value: unknown) => {
    if (key in input) throw invalid('A field was supplied more than once.');
    input[key] = value;
  };
  for (const [key, value] of Object.entries(params)) add(key, value);
  const query = new URL(request.url).searchParams;
  if (operation.http.method === 'GET') {
    const properties = operation.inputSchema.properties ?? {};
    for (const [key, value] of query)
      add(
        key,
        coerceProjectQuestionValue(
          Object.hasOwn(properties, key) ? properties[key] : undefined,
          value,
        ),
      );
    return { ...input };
  }
  if ([...query].length) throw invalid('Send input in the request body.');
  // JSON only: a cross-site form cannot send it without a preflight.
  const type = request.headers.get('content-type')?.split(';')[0]?.trim();
  if (type?.toLowerCase() !== 'application/json')
    throw invalid('The request body must be application/json.');
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_LENGTH) throw invalid('The request is too large.');
  const body = await request.text();
  if (body.length > MAX_BODY_LENGTH) throw invalid('The request is too large.');
  if (body) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw invalid('The request body is not valid JSON.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw invalid('The request body must be an object.');
    for (const [key, value] of Object.entries(parsed)) add(key, value);
  }
  return { ...input };
}

export interface ProjectQuestionSurface {
  operations: readonly ProjectQuestionOperation[];
  /** The single path every surface goes through. */
  invoke(
    name: ProjectQuestionOperationName,
    context: ProjectQuestionContext | null,
    input: unknown,
  ): Promise<Record<string, unknown>>;
  /**
   * Serve one REST request. `path` is relative to the host's mount and
   * `context` comes from the host's session or credential (null: 401). The
   * host owns origin/CSRF checks for cookie sessions.
   */
  rest(
    request: Request,
    options: { path: string; context: ProjectQuestionContext | null },
  ): Promise<Response>;
  /** MCP workflow tools; pass each through `toMcpWorkflowTool`. */
  mcpTools(options: {
    /** Identity for the server-authenticated MCP principal; null refuses. */
    context: (principal: {
      tenantId?: string | null;
    }) => ProjectQuestionContext | null;
  }): ProjectQuestionHostTool[];
  /** MCP tool name to the permission it requires (`toolScopes`). */
  toolScopes(): Record<string, readonly string[]>;
}

export function createProjectQuestionSurface(
  options: ProjectQuestionSurfaceOptions,
): ProjectQuestionSurface {
  const invoke: ProjectQuestionSurface['invoke'] = async (
    name,
    caller,
    raw,
  ) => {
    try {
      const operation = PROJECT_QUESTION_OPERATIONS.find(
        (entry) => entry.name === name,
      );
      if (!operation)
        throw new ProjectQuestionSurfaceError('not_found', 'Not found.');
      const context = identity(caller);
      if ((await options.permit?.({ operation, context })) !== true)
        throw new ProjectQuestionSurfaceError(
          'forbidden',
          'You do not have permission to do this.',
        );
      const input = raw ?? {};
      const reason = validateProjectQuestionInput(operation.inputSchema, input);
      if (reason) throw new ProjectQuestionSurfaceError('invalid', reason);
      const run = async () =>
        RUN[operation.name](await options.service(), context, input as Input);
      return await (options.around
        ? options.around(
            { operation, context, input: input as Record<string, unknown> },
            run,
          )
        : run());
    } catch (error) {
      throw describeProjectQuestionError(error);
    }
  };

  return {
    operations: PROJECT_QUESTION_OPERATIONS,
    invoke,
    async rest(request, { path, context }) {
      const reply = (body: unknown, status = 200) =>
        Response.json(body, {
          status,
          headers: { 'cache-control': 'no-store' },
        });
      try {
        const match = matchProjectQuestionRoute(request.method, path);
        if (!match)
          throw new ProjectQuestionSurfaceError('not_found', 'Not found.');
        // Refuse an anonymous caller before reading what they sent.
        const trusted = identity(context);
        const input = await requestInput(
          request,
          match.operation,
          match.params,
        );
        return reply(await invoke(match.operation.name, trusted, input));
      } catch (error) {
        const failure = describeProjectQuestionError(error);
        return reply(
          { error: { code: failure.code, message: failure.message } },
          failure.status,
        );
      }
    },
    mcpTools({ context }) {
      return PROJECT_QUESTION_OPERATIONS.map((operation) => ({
        name: operation.tool,
        description: operation.description,
        effect: operation.effect,
        idempotent: operation.idempotent,
        openWorld: operation.openWorld,
        inputSchema: operation.inputSchema as unknown as Record<
          string,
          unknown
        >,
        outputSchema: { type: 'object', additionalProperties: true },
        async handler({ arguments: args, principal }) {
          const trusted = principal ? context(principal) : null;
          // The identity may not leave the authenticated principal's tenant.
          const crossed =
            principal?.tenantId && principal.tenantId !== trusted?.tenantId;
          // `confirm` belongs to the MCP server's confirmation gate.
          const { confirm: _confirm, ...input } = args ?? {};
          return invoke(operation.name, crossed ? null : trusted, input);
        },
        mapError(error) {
          const failure = describeProjectQuestionError(error);
          return { code: failure.code, message: failure.message };
        },
      }));
    },
    toolScopes: () =>
      Object.fromEntries(
        PROJECT_QUESTION_OPERATIONS.map((operation) => [
          operation.tool,
          [operation.permission],
        ]),
      ),
  };
}
