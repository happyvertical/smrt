/**
 * `@happyvertical/smrt-core/operation-surface`: REST, MCP, CLI and WebMCP
 * adapters over one list of hand-written application operations (#6018).
 *
 * One `invoke` path authenticates, authorizes, validates and runs, so the
 * surfaces cannot drift. Tenant and actor come only from the host. A field
 * named in `secretFields` is write-only: it never reaches the `around` hook,
 * a confirmation prompt, a command line or an error message.
 *
 * Pure and browser-safe.
 */

export * from './recipe-relationships.js';

/** The JSON Schema subset operation inputs use. */

export interface OperationSchema {
  type: string | string[];
  description?: string;
  properties?: Record<string, OperationSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: OperationSchema;
  enum?: string[];
  minLength?: number;
  maxLength?: number;
  maxItems?: number;
}

export interface HostOperationDefinition<Name extends string = string> {
  name: Name;
  /** MCP and WebMCP tool name. */
  tool: string;
  description: string;
  /** Permission slug a caller needs. */
  permission: string;
  effect: 'read' | 'write' | 'destructive';
  /**
   * The same request again changes nothing more. Where such an operation
   * tells one request from the next by a key (a posting, a set-up), the key
   * is a string `operationId` in its input, and a host that keeps a record
   * of the operations it ran reads it there. One that is idempotent by
   * nature (setting a value) has none.
   */
  idempotent: boolean;
  /** The operation talks to a service outside the application. */
  openWorld: boolean;
  /** Path relative to the host's mount. */
  http: { method: 'GET' | 'POST'; path: string };
  cli: { command: readonly [string, string] };
  inputSchema: OperationSchema;
  /** Top-level string inputs that are credentials (write-only). */
  secretFields?: readonly string[];
}

/** Trusted identity, built by the host from its session or credential. */
export interface OperationContext {
  tenantId: string;
  actor: { type: 'user' | 'agent' | 'system'; id: string };
}

export type OperationErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'invalid'
  | 'unavailable'
  | 'internal';

const STATUS: Record<OperationErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  invalid: 400,
  unavailable: 503,
  internal: 500,
};

/** A failure whose message is safe to show a caller. */
export class OperationError extends Error {
  readonly status: number;
  constructor(
    readonly code: OperationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OperationError';
    this.status = STATUS[code];
  }
}

export const REDACTED_OPERATION_SECRET = '[redacted]';
const MAX_BODY_LENGTH = 64 * 1024;

/** A copy of `input` with every secret field replaced. */
export function redactOperationInput(
  operation: Pick<HostOperationDefinition, 'secretFields'>,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const copy = { ...input };
  for (const field of operation.secretFields ?? [])
    if (copy[field] !== undefined) copy[field] = REDACTED_OPERATION_SECRET;
  return copy;
}

/**
 * Check a value against an operation schema. Returns a reason that names the
 * declared path but never echoes a value or an unknown key, or null.
 */
export function validateOperationInput(
  schema: OperationSchema,
  value: unknown,
  path = 'input',
): string | null {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const actual =
    value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (!types.includes(actual)) return `${path} must be ${types.join(' or ')}`;
  if (typeof value === 'string') {
    if (schema.enum && !schema.enum.includes(value))
      return `${path} is not an allowed value`;
    if (value.includes('\u0000')) return `${path} has an invalid character`;
    if (value.length < (schema.minLength ?? 0)) return `${path} is too short`;
    if (value.length > (schema.maxLength ?? Number.POSITIVE_INFINITY))
      return `${path} is too long`;
  } else if (Array.isArray(value)) {
    if (value.length > (schema.maxItems ?? Number.POSITIVE_INFINITY))
      return `${path} has too many items`;
    for (const [index, entry] of value.entries()) {
      const reason = schema.items
        ? validateOperationInput(schema.items, entry, `${path}[${index}]`)
        : null;
      if (reason) return reason;
    }
  } else if (actual === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? [])
      if (!Object.hasOwn(record, key) || record[key] === undefined)
        return `${path}.${key} is required`;
    for (const [key, entry] of Object.entries(record)) {
      const property =
        schema.properties && Object.hasOwn(schema.properties, key)
          ? schema.properties[key]
          : undefined;
      if (!property) {
        // An open object (`additionalProperties: true`) is the caller's own.
        if (schema.additionalProperties === true) continue;
        return `${path} has a field that is not accepted`;
      }
      if (entry === undefined) continue;
      const reason = validateOperationInput(property, entry, `${path}.${key}`);
      if (reason) return reason;
    }
  }
  return null;
}

/** Structurally a `HostOperationToolDefinition` of `smrt-app-mcp`. */
export interface OperationHostTool {
  name: string;
  description: string;
  effect: 'read' | 'write' | 'destructive';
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

export interface OperationSurfaceOptions<Name extends string> {
  operations: readonly HostOperationDefinition<Name>[];
  /** Runs one permitted, valid call. Throw {@link OperationError} to explain. */
  run: (
    name: Name,
    context: OperationContext,
    input: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  /**
   * Rules a schema cannot express, run before `around` sees the input.
   * Return a reason that echoes no value, or null.
   */
  validate?: (name: Name, input: Record<string, unknown>) => string | null;
  /**
   * Whether the caller holds `operation.permission`. Only `true` allows;
   * without it every operation is refused.
   */
  permit?: (request: {
    operation: HostOperationDefinition<Name>;
    context: OperationContext;
  }) => boolean | Promise<boolean>;
  /** Host-owned execution scope over the admitted operation, without input. */
  runScoped?: (
    call: {
      operation: HostOperationDefinition<Name>;
      context: OperationContext;
    },
    run: () => Promise<Record<string, unknown>>,
  ) => Promise<Record<string, unknown>>;
  /** Wraps each permitted, valid call (audit). Secrets arrive redacted. */
  around?: (
    call: {
      operation: HostOperationDefinition<Name>;
      context: OperationContext;
      input: Record<string, unknown>;
    },
    run: () => Promise<Record<string, unknown>>,
  ) => Promise<Record<string, unknown>>;
  /**
   * Told about an unexpected failure: the operation and the error's class
   * name only, never its message, which may carry input.
   */
  onUnexpected?: (failure: { operation: string; errorName: string }) => void;
}

export interface OperationSurface<Name extends string> {
  operations: readonly HostOperationDefinition<Name>[];
  /** The single path every surface goes through. */
  invoke(
    name: Name,
    context: OperationContext | null,
    input?: unknown,
  ): Promise<Record<string, unknown>>;
  /**
   * Serve one REST request. `path` is relative to the host's mount and
   * `context` comes from the host's session or credential (null: 401). The
   * host owns origin/CSRF checks for cookie sessions.
   */
  rest(
    request: Request,
    options: { path: string; context: OperationContext | null },
  ): Promise<Response>;
  /** MCP workflow tools; pass each through `toMcpWorkflowTool`. */
  mcpTools(options: {
    /** Identity for the server-authenticated MCP principal; null refuses. */
    context: (principal: {
      tenantId?: string | null;
    }) => OperationContext | null;
  }): OperationHostTool[];
  /** MCP tool name to the permission it requires (`toolScopes`). */
  toolScopes(): Record<string, readonly string[]>;
}

/** Copy only identity fields, so nothing else the host holds travels on. */
function identity(
  context: OperationContext | null | undefined,
): OperationContext {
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
    throw new OperationError('unauthenticated', 'Sign in to continue.');
  return { tenantId, actor: { type, id } };
}

async function requestInput(
  request: Request,
): Promise<Record<string, unknown>> {
  const invalid = (message: string) => new OperationError('invalid', message);
  if ([...new URL(request.url).searchParams].length)
    throw invalid('Query parameters are not accepted.');
  if (request.method === 'GET') return {};
  // JSON only: a cross-site form cannot send it without a preflight.
  const type = request.headers.get('content-type')?.split(';')[0]?.trim();
  if (type?.toLowerCase() !== 'application/json')
    throw invalid('The request body must be application/json.');
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_LENGTH) throw invalid('The request is too large.');
  const body = await request.text();
  if (body.length > MAX_BODY_LENGTH) throw invalid('The request is too large.');
  if (!body) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    // The parser's own message quotes the body.
    throw invalid('The request body is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw invalid('The request body must be an object.');
  return parsed as Record<string, unknown>;
}

export function createOperationSurface<Name extends string>(
  options: OperationSurfaceOptions<Name>,
): OperationSurface<Name> {
  const { operations } = options;

  const describe = (error: unknown, operation: string): OperationError => {
    if (error instanceof OperationError) return error;
    try {
      options.onUnexpected?.({
        operation,
        errorName: error instanceof Error ? error.name : typeof error,
      });
    } catch {
      // Reporting never changes the answer.
    }
    return new OperationError('internal', 'The operation failed.');
  };

  const invoke: OperationSurface<Name>['invoke'] = async (
    name,
    caller,
    raw,
  ) => {
    try {
      const operation = operations.find((entry) => entry.name === name);
      if (!operation) throw new OperationError('not_found', 'Not found.');
      const context = identity(caller);
      if (
        (await options.permit?.({
          operation,
          context: identity(context),
        })) !== true
      )
        throw new OperationError(
          'forbidden',
          'You do not have permission to do this.',
        );
      const input = (raw ?? {}) as Record<string, unknown>;
      const reason =
        validateOperationInput(operation.inputSchema, input) ??
        options.validate?.(operation.name, input);
      if (reason) throw new OperationError('invalid', reason);
      // Copied, so a hook cannot change what runs.
      const execute = () =>
        options.run(operation.name, identity(context), { ...input });
      let started = false;
      const run = () => {
        if (!options.runScoped) return execute();
        if (started)
          throw new OperationError(
            'conflict',
            'The operation already started.',
          );
        started = true;
        return options.runScoped(
          { operation: { ...operation }, context: identity(context) },
          execute,
        );
      };
      return await (options.around
        ? options.around(
            {
              operation,
              context: identity(context),
              input: redactOperationInput(operation, input),
            },
            run,
          )
        : run());
    } catch (error) {
      throw describe(error, String(name));
    }
  };

  return {
    operations,
    invoke,
    async rest(request, { path, context }) {
      const reply = (body: unknown, status = 200) =>
        Response.json(body, {
          status,
          headers: { 'cache-control': 'no-store' },
        });
      const parts = (value: string) => value.split('/').filter(Boolean);
      const wanted = parts(path).join('/');
      const operation = operations.find(
        (entry) =>
          entry.http.method === request.method &&
          parts(entry.http.path).join('/') === wanted,
      );
      try {
        if (!operation) throw new OperationError('not_found', 'Not found.');
        // Refuse an anonymous caller before reading what they sent.
        const trusted = identity(context);
        return reply(
          await invoke(operation.name, trusted, await requestInput(request)),
        );
      } catch (error) {
        const failure = describe(error, operation?.name ?? 'unknown');
        return reply(
          { error: { code: failure.code, message: failure.message } },
          failure.status,
        );
      }
    },
    mcpTools({ context }) {
      return operations.map((operation) => ({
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
          const failure = describe(error, operation.name);
          return { code: failure.code, message: failure.message };
        },
      }));
    },
    toolScopes: () =>
      Object.fromEntries(
        operations.map((operation) => [operation.tool, [operation.permission]]),
      ),
  };
}

/** Server-side participants for one package-owned operation. */
export interface RecipeSurfaceTransaction {
  /** The call's verified transaction database. Do not retain it. */
  readonly database: unknown;
  /** Invoke the operation granted on a declared sibling binding. */
  invoke(
    bindingId: string,
    operation: string,
    input?: unknown,
  ): Promise<Record<string, unknown>>;
}

/** What a host mount gives a package's recipe surface. */
export interface RecipeSurfaceHost {
  /**
   * The application's database handle (a `DatabaseInterface`), read per call.
   * Typed `unknown` to keep database drivers outside this module.
   */
  database: () => Promise<unknown>;
  /** Effective permissions bound by the host to the authenticated principal. */
  permissions?: () => readonly string[];
  /** Run the package's business writes and approved sibling operations atomically. */
  transaction?: <T>(
    run: (scope: RecipeSurfaceTransaction) => Promise<T>,
  ) => Promise<T>;
  /** The runtime's own secrets master key, or null to use the environment. */
  secretMasterKey: () => Promise<string | null>;
}

/**
 * What a package publishes so a host can mount its recipe's operations
 * without glue: the operations, the permissions they need and how to build
 * the surface. Pass it to the host framework's mount
 * (`createRecipeSurfaceMount` in `smrt-app-runtime/sveltekit`).
 */
export interface RecipeSurfaceDefinition {
  /** The cookbook recipe id. */
  recipeId: string;
  operations: readonly HostOperationDefinition[];
  /** Catalog entries for every slug in `operations`; never a grant. */
  permissions: readonly {
    slug: string;
    name: string;
    description: string;
    category: string;
  }[];
  create(
    host: RecipeSurfaceHost,
    options: Pick<
      OperationSurfaceOptions<string>,
      'permit' | 'around' | 'runScoped'
    >,
  ): Promise<OperationSurface<string>>;
  /** Server start, for packages that register something process-wide. */
  init?: (host: RecipeSurfaceHost) => Promise<void>;
  /**
   * Questions this recipe answers for other packages, by the question's
   * name (`'<package>:<question>'`, named by the package that asks or the
   * one that owns the subject). A host runs them through
   * {@link RecipeSurfaceFactoryHost.check}; see {@link RecipeSurfaceCheck}.
   */
  checks?: Readonly<Record<string, RecipeSurfaceCheck>>;
  /**
   * The settings an owner approves for this recipe's bindings, by binding
   * id: how to read saved settings and whether they still name real things.
   * A host stores what `normalize` accepts and hands it back through
   * {@link RecipeSurfaceFactoryHost.bindingSettings}.
   */
  bindings?: Readonly<Record<string, RecipeSurfaceBindingSettings>>;
  /**
   * How a person fills in an operation: a title, what it does, and a label
   * and widget per input field. Presentation only: the operation's
   * `inputSchema` stays the authority for what is valid, and a host shows a
   * form only for an operation the definition has.
   */
  forms?: readonly OperationFormSpec[];
}

/** One input field of an {@link OperationFormSpec}, by its property name. */
export interface OperationFormField {
  label: string;
  widget?: 'date' | 'reference';
  /** For a reference: the qualified name of the model picked from. */
  model?: string;
  maxLength?: number;
  optionLabels?: Readonly<Record<string, string>>;
  /** Offer only records whose field holds one of these values. */
  among?: { field: string; values: readonly string[] };
  /** Start from this field of the record being changed. */
  from?: string;
}

/** The form a package wrote for one of its operations. */
export interface OperationFormSpec {
  recipeId: string;
  /** The operation's `name`. */
  operation: string;
  title: string;
  /** What running it does, in a sentence a person reads before confirming. */
  consequence: string;
  /** What to say when it worked. */
  success: string;
  /** The field that names the record this task changes, when it changes one. */
  record?: string;
  /** The list a person fills in row by row. Any other list has one row. */
  list?: string;
  fields: Readonly<Record<string, OperationFormField>>;
}

/** What a check is asked about, on the asking operation's database handle. */
export interface RecipeSurfaceCheckInput {
  /** The asking call's database handle (its transaction when it has one). */
  database: unknown;
  tenantId: string;
  /** What the question is about, in the shape the question's owner documents. */
  subject: Readonly<Record<string, unknown>>;
}

/**
 * One package's answer to another's question about its own records: a reason
 * against, safe to show the person, or nothing when it has no objection. It
 * reads and never writes. A change one package makes to another's records is
 * not a check: that is an operation, called through
 * {@link RecipeSurfaceTransaction.invoke}.
 */
export type RecipeSurfaceCheck = (
  input: RecipeSurfaceCheckInput,
) => string | undefined | Promise<string | undefined>;

/** What a host learns from asking the recipes that are on. */
export interface RecipeSurfaceCheckAnswer {
  /** False when no recipe that is on answers this question. */
  answered: boolean;
  /** The first reason against, when any recipe gave one. */
  reason?: string;
}

/** How a recipe reads and re-checks the approved settings of one binding. */
export interface RecipeSurfaceBindingSettings {
  /** The settings in the package's own shape, or null when they are not valid. */
  normalize(settings: unknown): unknown | null;
  /**
   * Do the settings name things that exist for this tenant now? `check` asks
   * the other recipes that are on (the host's
   * {@link RecipeSurfaceFactoryHost.check}, bound to this call).
   */
  validate(input: {
    database: unknown;
    tenantId: string;
    settings: unknown;
    check(
      name: string,
      subject: Readonly<Record<string, unknown>>,
    ): Promise<RecipeSurfaceCheckAnswer>;
  }): boolean | Promise<boolean>;
}

/**
 * What a host supplies when it asks a package for its recipe surface: the
 * facts only the host knows. Every factory takes this one argument, so a host
 * mounts any package's operations the same way.
 */
export interface RecipeSurfaceFactoryHost {
  /**
   * The Profile id the trusted caller's writes are attributed to, or null
   * when the host has no Profile for that caller: never another kind of id.
   * Read from the host's own records, never from the request. On null a
   * package refuses the caller, unless the host set `allowUnattributed`.
   */
  resolveActorProfileId(
    context: OperationContext,
    database: unknown,
  ): string | null | Promise<string | null>;
  /**
   * True when the host has no Profile for some of its callers and keeps its
   * own record of who ran each operation. Then, on a null answer from
   * `resolveActorProfileId`, a package whose records allow it writes one
   * with no Profile (Inventory's stock movements do) instead of refusing.
   * Left out, every write is attributed or refused. The host can still
   * refuse one caller by throwing an `OperationError` from the resolver.
   */
  allowUnattributed?: boolean;
  /**
   * True when the host hands every operation its own open transaction, so a
   * package refuses a handle that is not one instead of writing outside it.
   */
  requireTransaction?: boolean;
  /**
   * The settings the owner approved for one binding of a recipe (which
   * location, which unit per product), read on the call's own database
   * handle, or null when nothing is approved. The package checks their shape
   * itself; the host only keeps them. A host that keeps none leaves this out,
   * and a recipe that needs approved settings then answers unavailable.
   */
  bindingSettings?(input: {
    recipeId: string;
    bindingId: string;
    context: OperationContext;
    database: unknown;
  }): unknown | Promise<unknown>;
  /**
   * Ask the other recipes that are on a question about their own records
   * (is this location in use, may this code change): every
   * {@link RecipeSurfaceDefinition.checks} entry of that name is run on the
   * call's database handle. A package asks here instead of importing a
   * sibling it does not depend on, so a host wires no package to another.
   * Left out, a recipe that must have an answer refuses and one that only
   * welcomes an objection goes ahead.
   */
  check?(input: {
    name: string;
    subject: Readonly<Record<string, unknown>>;
    context: OperationContext;
    database: unknown;
  }): Promise<RecipeSurfaceCheckAnswer>;
}

/**
 * The one shape of a package's recipe-surface export. A recipe names it in
 * `static operationSurface` as `'<module specifier>#<ExportName>'`, the
 * manifest carries that name, and a host imports it and calls it with its
 * {@link RecipeSurfaceFactoryHost}.
 */
export type RecipeSurfaceFactory = (
  host: RecipeSurfaceFactoryHost,
) => RecipeSurfaceDefinition;

/**
 * Run the named check of every definition in `definitions`: how a host
 * implements {@link RecipeSurfaceFactoryHost.check} over the recipes it has
 * mounted. The asking recipe's own entry is skipped by the caller if it must
 * not answer itself.
 */
export async function runRecipeSurfaceChecks(
  definitions: Iterable<RecipeSurfaceDefinition>,
  name: string,
  input: RecipeSurfaceCheckInput,
): Promise<RecipeSurfaceCheckAnswer> {
  let answered = false;
  for (const definition of definitions) {
    const check =
      definition.checks && Object.hasOwn(definition.checks, name)
        ? definition.checks[name]
        : undefined;
    if (typeof check !== 'function') continue;
    answered = true;
    const reason = await check(input);
    if (typeof reason === 'string' && reason) return { answered, reason };
  }
  return { answered };
}

const flagName = (property: string) =>
  property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const isSecret = (operation: HostOperationDefinition, property: string) =>
  operation.secretFields?.includes(property) === true;

/** One usage line per command. */
export function operationCliUsage(
  operations: readonly HostOperationDefinition[],
): string[] {
  return operations.map((operation) =>
    [
      ...operation.cli.command,
      ...Object.keys(operation.inputSchema.properties ?? {}).map((property) => {
        const name = flagName(property);
        const flag = isSecret(operation, property)
          ? `--${name}-env <variable> | --${name}-stdin`
          : `--${name} <value>`;
        return operation.inputSchema.required?.includes(property)
          ? flag
          : `[${flag}]`;
      }),
    ].join(' '),
  );
}

/** Where a command reads a credential from; never the command line itself. */
export type OperationSecretSource =
  | { from: 'env'; variable: string }
  | { from: 'stdin' };

function coerce(schema: OperationSchema, raw: string): unknown {
  const types = [schema.type].flat();
  if (raw === 'null' && types.includes('null')) return null;
  if (types.includes('string')) return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/**
 * Parse the words after the command group, e.g.
 * `['set-mine', '--locale', 'es']`. Lists are JSON. A secret field takes
 * `--<name>-env VARIABLE` or `--<name>-stdin`, resolved by `readSecret`.
 * Throws `TypeError`, naming no value, on a usage mistake.
 */
export async function parseOperationCommand<Name extends string>(
  operations: readonly HostOperationDefinition<Name>[],
  argv: readonly string[],
  readSecret?: (
    source: OperationSecretSource,
  ) => string | undefined | Promise<string | undefined>,
): Promise<{
  operation: HostOperationDefinition<Name>;
  input: Record<string, unknown>;
}> {
  const [verb, ...rest] = argv;
  const operation = operations.find((entry) => entry.cli.command[1] === verb);
  if (!operation) throw new TypeError('Unknown command.');
  const properties = operation.inputSchema.properties ?? {};
  const input: Record<string, unknown> = {};
  const seen = new Set<string>();
  const give = (property: string, value: unknown) => {
    if (seen.has(property))
      throw new TypeError(`--${flagName(property)} was given twice.`);
    seen.add(property);
    input[property] = value;
  };
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index];
    const equals = arg.indexOf('=');
    const flag = equals < 0 ? arg : arg.slice(0, equals);
    let value = equals < 0 ? undefined : arg.slice(equals + 1);
    const take = () => {
      const next = rest[index + 1];
      if (value === undefined && next !== undefined && !next.startsWith('--')) {
        value = next;
        index++;
      }
      return value;
    };
    const secret = (operation.secretFields ?? []).find(
      (field) =>
        flag === `--${flagName(field)}-env` ||
        flag === `--${flagName(field)}-stdin`,
    );
    if (secret) {
      let source: OperationSecretSource = { from: 'stdin' };
      if (flag.endsWith('-env')) {
        const variable = take();
        if (!variable) throw new TypeError(`${flag} requires a variable name.`);
        source = { from: 'env', variable };
      } else if (value !== undefined) {
        throw new TypeError(`${flag} takes no value.`);
      }
      const read = await readSecret?.(source);
      if (!read) throw new TypeError(`${flag} found no value.`);
      give(secret, read);
      continue;
    }
    const property = Object.keys(properties).find(
      (name) => `--${flagName(name)}` === flag,
    );
    // An unknown flag is not echoed: it may be a pasted credential.
    if (!property) throw new TypeError('Unknown or unsupported option.');
    if (isSecret(operation, property))
      throw new TypeError(
        `${flag} is not accepted: use ${flag}-env <variable> or ${flag}-stdin.`,
      );
    if (take() === undefined) throw new TypeError(`${flag} requires a value.`);
    give(property, coerce(properties[property], value as string));
  }
  return { operation, input };
}

/** Call one operation through a host's REST mount. */
export function createOperationRestClient<Name extends string>(
  operations: readonly HostOperationDefinition<Name>[],
  options: {
    basePath: string;
    fetch?: typeof fetch;
    headers?: () => Record<string, string>;
  },
): (
  name: Name,
  input?: Record<string, unknown>,
) => Promise<Record<string, unknown>> {
  const base = options.basePath.replace(/\/+$/, '');
  return async (name, input = {}) => {
    const operation = operations.find((entry) => entry.name === name);
    if (!operation) throw new OperationError('not_found', 'Not found.');
    const write = operation.http.method === 'POST';
    const response = await (options.fetch ?? fetch)(
      `${base}${operation.http.path}`,
      {
        method: operation.http.method,
        credentials: 'same-origin',
        headers: {
          ...options.headers?.(),
          accept: 'application/json',
          ...(write ? { 'content-type': 'application/json' } : {}),
        },
        ...(write ? { body: JSON.stringify(input) } : {}),
      },
    );
    const body = (await response.json().catch(() => null)) as {
      error?: { code?: unknown; message?: unknown };
    } | null;
    if (!response.ok || !body) {
      const code = body?.error?.code;
      throw new OperationError(
        typeof code === 'string' && Object.hasOwn(STATUS, code)
          ? (code as OperationErrorCode)
          : 'internal',
        typeof body?.error?.message === 'string'
          ? body.error.message
          : 'The operation failed.',
      );
    }
    return body as Record<string, unknown>;
  };
}

export interface OperationWebMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
    untrustedContentHint: boolean;
  };
  execute: (
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ) => Promise<string>;
}

/**
 * Every operation as a WebMCP tool calling the same client the screen calls.
 * A write waits for the person, who sees the input with secrets redacted.
 */
export function createOperationWebMcpTools<Name extends string>(
  operations: readonly HostOperationDefinition<Name>[],
  dependencies: {
    call: (
      name: Name,
      input: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;
    /** Only `true` lets a write run. */
    confirm: (
      request: { operation: Name; input: Record<string, unknown> },
      signal?: AbortSignal,
    ) => boolean | Promise<boolean>;
    /** After a write succeeded. */
    changed?: (operation: Name, result: Record<string, unknown>) => void;
  },
): OperationWebMcpTool[] {
  return operations.map((operation) => {
    const write = operation.effect !== 'read';
    return {
      name: operation.tool,
      description: operation.description,
      inputSchema: operation.inputSchema as unknown as Record<string, unknown>,
      annotations: {
        readOnlyHint: !write,
        destructiveHint: operation.effect === 'destructive',
        idempotentHint: operation.idempotent,
        openWorldHint: operation.openWorld,
        untrustedContentHint: true,
      },
      async execute(args, options) {
        // Copied, so that what the person sees is what is sent.
        const input = JSON.parse(JSON.stringify(args ?? {})) as Record<
          string,
          unknown
        >;
        const reason = validateOperationInput(operation.inputSchema, input);
        if (reason) throw new OperationError('invalid', reason);
        if (write) {
          const allowed = await dependencies.confirm(
            {
              operation: operation.name,
              input: redactOperationInput(operation, input),
            },
            options?.signal,
          );
          if (allowed !== true || options?.signal?.aborted)
            throw new OperationError(
              'forbidden',
              'The person did not allow this action.',
            );
        }
        const result = await dependencies.call(operation.name, input);
        if (write) dependencies.changed?.(operation.name, result);
        return JSON.stringify(result);
      },
    };
  });
}
