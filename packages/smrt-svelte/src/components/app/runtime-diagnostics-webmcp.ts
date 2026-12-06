export const RUNTIME_DIAGNOSTICS_WEBMCP_TOOL_NAME =
  'smrt.runtime.diagnostics.read';

interface RuntimeDiagnosticsTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: {
    readonly readOnlyHint: true;
    readonly destructiveHint: false;
    readonly idempotentHint: true;
    readonly openWorldHint: false;
  };
  readonly execute: (args: Record<string, unknown>) => Promise<string>;
}

interface RuntimeDiagnosticsModelContext {
  registerTool(
    tool: RuntimeDiagnosticsTool,
    options: { signal: AbortSignal },
  ): void | Promise<void>;
}

export interface RuntimeDiagnosticsWebMcpOwner {
  readonly dispose: () => void;
}

export const RUNTIME_DIAGNOSTICS_ENDPOINT = '/api/_runtime/diagnostics';

export interface RegisterRuntimeDiagnosticsWebMcpOptions {
  /** Trusted host fetch implementation. May return a constructed Response. */
  readonly fetchFn?: typeof fetch;
  /** Same-origin diagnostics endpoint. Defaults to `/api/_runtime/diagnostics`. */
  readonly endpoint?: string;
  readonly modelContext?: RuntimeDiagnosticsModelContext;
}

/** Register exactly one page-user, read-only diagnostics tool for its owner. */
export function registerRuntimeDiagnosticsWebMcp(
  options: RegisterRuntimeDiagnosticsWebMcpOptions = {},
): RuntimeDiagnosticsWebMcpOwner | null {
  const modelContext =
    options.modelContext ??
    (
      globalThis as {
        document?: { modelContext?: RuntimeDiagnosticsModelContext };
      }
    ).document?.modelContext;
  if (!modelContext || typeof modelContext.registerTool !== 'function') {
    return null;
  }

  const controller = new AbortController();
  const tool = createRuntimeDiagnosticsTool(options.fetchFn, options.endpoint);
  try {
    const registration = modelContext.registerTool(tool, {
      signal: controller.signal,
    });
    void Promise.resolve(registration).catch(() => controller.abort());
  } catch {
    controller.abort();
  }
  return Object.freeze({ dispose: () => controller.abort() });
}

export function createRuntimeDiagnosticsWebMcpTool(
  fetchFn: typeof fetch,
  endpoint?: string,
): RuntimeDiagnosticsTool {
  return createRuntimeDiagnosticsTool(fetchFn, endpoint);
}

function createRuntimeDiagnosticsTool(
  fetchFn?: typeof fetch,
  endpoint: string = RUNTIME_DIAGNOSTICS_ENDPOINT,
): RuntimeDiagnosticsTool {
  const hasInjectedFetch = typeof fetchFn === 'function';
  return Object.freeze({
    name: RUNTIME_DIAGNOSTICS_WEBMCP_TOOL_NAME,
    description:
      'Read the authenticated, redacted application runtime diagnostics.',
    inputSchema: Object.freeze({
      type: 'object',
      properties: Object.freeze({}),
      additionalProperties: false,
    }),
    annotations: Object.freeze({
      readOnlyHint: true as const,
      destructiveHint: false as const,
      idempotentHint: true as const,
      openWorldHint: false as const,
    }),
    async execute() {
      try {
        const target = resolveEndpoint(endpoint, hasInjectedFetch);
        if (!target) return stableToolError('diagnostics_unavailable');

        const response = await (fetchFn ?? fetch)(target.input, {
          method: 'GET',
          mode: 'same-origin',
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        });
        if (!hasTrustedResponse(response, target.origin, hasInjectedFetch)) {
          return stableToolError('diagnostics_unavailable');
        }
        if (!response.ok) {
          return stableToolError(
            response.status === 401
              ? 'authentication_required'
              : response.status === 403
                ? 'authorization_denied'
                : 'diagnostics_unavailable',
          );
        }
        return JSON.stringify(await response.json());
      } catch {
        return stableToolError('diagnostics_unavailable');
      }
    },
  });
}

function resolveEndpoint(
  endpoint: string,
  hasInjectedFetch: boolean,
): { input: string; origin: string | undefined } | undefined {
  const location = globalThis.location;
  if (!location) {
    // Without a browser origin only host-injected relative endpoints can be
    // used. Two parser bases distinguish them from absolute or network paths.
    const origins = ['https://first.invalid', 'https://second.invalid'];
    if (
      hasInjectedFetch &&
      origins.every((origin) =>
        isSameOriginHttp(new URL(endpoint, origin), origin),
      )
    ) {
      return { input: endpoint, origin: undefined };
    }
    return undefined;
  }

  const origin = globalThis.origin ?? location.origin;
  const url = new URL(endpoint, globalThis.document?.baseURI ?? location.href);
  if (isSameOriginHttp(url, origin)) {
    // Preserve injected fetch inputs while pinning the actual browser request
    // to the URL already checked against the document's security origin.
    return { input: hasInjectedFetch ? endpoint : url.href, origin };
  }
  return undefined;
}

function hasTrustedResponse(
  response: Response,
  origin: string | undefined,
  hasInjectedFetch: boolean,
): boolean {
  if (
    response.type === 'opaque' ||
    response.type === 'opaqueredirect' ||
    response.type === 'error'
  ) {
    return false;
  }
  if (response.url === '') return hasInjectedFetch && !response.redirected;
  return (
    origin !== undefined && isSameOriginHttp(new URL(response.url), origin)
  );
}

function isSameOriginHttp(url: URL, origin: string): boolean {
  return (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.origin === origin &&
    !url.username &&
    !url.password
  );
}

function stableToolError(code: string): string {
  return JSON.stringify({ ok: false, error: { code } });
}
