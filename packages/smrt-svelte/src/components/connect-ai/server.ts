/** Server-only, framework-neutral mounts over inference's status and vendor sign-in APIs. */
import {
  AGENT_TOOL_INFO,
  AGENT_TOOLS,
  type ChatGPTPlanConnection,
  type createAgentCliService,
  type InferenceEngineId,
  type InferenceEngineStatus,
  inferenceEngineStatus,
  isAgentTool,
  isChatGPTAuthorizationUrl,
} from '@happyvertical/smrt-inference/server';

export {
  type ApiKeyOutcome,
  type ApiKeyStores,
  apiKeyMatchesService,
  apiKeyWithService,
  connectionMatchesService,
  listApiKeyModels,
  refuseServiceWithoutKey,
  saveApiKeyChoice,
} from './save-api-key.js';

import type { ConnectAiLocalServer, ConnectAiState } from './types.js';

/** Authenticated bindings: the host must verify owner, tenant and settings authority first. */
export interface ConnectAiServerBinding {
  engine(): Promise<InferenceEngineId | null>;
  select(engine: InferenceEngineId): Promise<void>;
  /** Persist a local-only intent tied to the shown revision. False means stale. */
  selectLocal?(revision: string): Promise<boolean>;
  /** Optional, with `stop`: opaque sha256 revision of the saved choice, if any. */
  selection?(): Promise<string | null>;
  /** Optional, with `stop`: whether the owner's last choice was to use no AI. */
  stopped?(): Promise<boolean>;
  /** Forget exactly that choice, and nothing else, so that no AI is used. */
  stop?(selection: string): Promise<'stopped' | 'changed' | 'denied'>;
  /** Optional local host-owned, fixed loopback choices. */
  localServers?(): Promise<{
    servers: ConnectAiLocalServer[];
    active: string | null;
  }>;
  useLocalServer?(
    id: string,
  ): Promise<'selected' | 'unknown' | 'unavailable' | 'changed' | 'denied'>;
  cli: Pick<
    ReturnType<typeof createAgentCliService>,
    'cliStatus' | 'agentLogin'
  >;
  chatgpt: Pick<ChatGPTPlanConnection, 'status' | 'start' | 'signOut'> &
    Partial<Pick<ChatGPTPlanConnection, 'cancel'>>;
  /** Resolve the current user's API binding through inference. Never return a key. */
  apiStatus(): Promise<
    InferenceEngineStatus & { localProvider?: 'ollama'; localRevision?: string }
  >;
}

/** Fetch-style request event, structurally compatible with SvelteKit. */
export interface ConnectAiRequestEvent {
  request: Request;
  url: URL;
}

/**
 * Mount GET status and POST actions at one host-owned route. authorize is required
 * and runs on EVERY request, including polls. No process-wide user bindings are cached.
 */
export function mountConnectAiRoutes<E extends ConnectAiRequestEvent>(options: {
  authorize(event: E): Promise<ConnectAiServerBinding | null>;
  /** Desktop hosts may open the validated URL. Otherwise return a new-tab link. */
  openBrowser?(url: string): Promise<boolean>;
  /** Compatibility for hosts that let an API engine remain selected without a key. */
  allowUnconfiguredApiSelection?: boolean;
  /** Include inference's non-secret remote revocation confirmation for existing host routes. */
  includeSignOutConfirmation?: boolean;
  /** Whether this host permits terminal assistants. Enabled for existing integrations by default. */
  supportsCli?: boolean;
}) {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      },
    });
  const error = (status: number, code: string) => json({ code }, status);
  const known = (value: unknown): value is InferenceEngineId =>
    value === 'api' || value === 'chatgpt' || isAgentTool(value);
  const validRevision = (value: unknown): value is string =>
    typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const validLocalBinding = (
    binding: ConnectAiServerBinding,
    api: Awaited<ReturnType<ConnectAiServerBinding['apiStatus']>>,
  ) =>
    api.localProvider === 'ollama'
      ? validRevision(api.localRevision) &&
        typeof binding.selectLocal === 'function'
      : api.localProvider === undefined && api.localRevision === undefined;
  const apiStatus = async (binding: ConnectAiServerBinding) => {
    const api = await binding.apiStatus();
    return validLocalBinding(binding, api) ? api : { configured: false };
  };
  const state = async (
    binding: ConnectAiServerBinding,
  ): Promise<ConnectAiState> => {
    const [engine, tools, chatgpt, api, selection, stopped] = await Promise.all(
      [
        binding.engine(),
        Promise.all(
          (options.supportsCli === false ? [] : AGENT_TOOLS).map(
            async (tool) => {
              const found = await binding.cli.cliStatus(tool, { fresh: true });
              return {
                tool,
                installUrl: AGENT_TOOL_INFO[tool].installUrl,
                installed: found.installed,
                signedIn: found.signedIn,
                ...(found.ready !== undefined ? { ready: found.ready } : {}),
                ...(found.startError ? { startError: found.startError } : {}),
                login: binding.cli.agentLogin().snapshot(tool).state,
              };
            },
          ),
        ),
        binding.chatgpt.status(),
        apiStatus(binding),
        binding.stop ? binding.selection?.() : undefined,
        binding.stop ? binding.stopped?.() : undefined,
      ],
    );
    const status =
      engine &&
      known(engine) &&
      (!isAgentTool(engine) || options.supportsCli !== false)
        ? await inferenceEngineStatus(engine, {
            cliStatus: async (tool) =>
              tools.find((found) => found.tool === tool)!,
            chatgpt: { status: async () => chatgpt },
            apiStatus: async () => api,
          })
        : undefined;
    // Explicit projection: never spread host settings, account details or SDK errors.
    return {
      engine: known(engine) ? engine : null,
      configured: status?.configured === true,
      ...(selection ? { selection } : {}),
      ...(stopped ? { stopped: true as const } : {}),
      tools,
      ...(options.supportsCli === false
        ? { cliAvailable: false as const }
        : {}),
      chatgpt: {
        signedIn: chatgpt.signedIn,
        signingIn: chatgpt.signingIn,
        ...(chatgpt.error ? { error: { code: chatgpt.error.code } } : {}),
      },
      apiReady: api.configured,
      ...(api.configured && api.localProvider === 'ollama' && api.localRevision
        ? {
            apiLocalProvider: 'ollama' as const,
            apiLocalRevision: api.localRevision,
          }
        : {}),
    };
  };
  return {
    async GET(event: E): Promise<Response> {
      if (event.request.method !== 'GET')
        return error(405, 'method_not_allowed');
      try {
        const binding = await options.authorize(event);
        if (!binding) return error(403, 'not_allowed');
        return json(await state(binding));
      } catch {
        return error(503, 'connect_ai_unavailable');
      }
    },
    async POST(event: E): Promise<Response> {
      if (event.request.method !== 'POST')
        return error(405, 'method_not_allowed');
      if (
        event.request.headers.get('origin') !== event.url.origin ||
        new URL(event.request.url).origin !== event.url.origin
      )
        return error(403, 'invalid_origin');
      if (
        event.request.headers
          .get('content-type')
          ?.split(';')[0]
          .trim()
          .toLowerCase() !== 'application/json'
      )
        return error(415, 'invalid_content_type');
      try {
        const binding = await options.authorize(event);
        if (!binding) return error(403, 'not_allowed');
        const reader = event.request.body?.getReader();
        if (!reader) return error(400, 'invalid_request');
        let bytes = new Uint8Array(0);
        try {
          while (true) {
            const part = await reader.read();
            if (part.done) break;
            if (bytes.length + part.value.length > 1024) {
              await reader.cancel();
              return error(413, 'request_too_large');
            }
            const next = new Uint8Array(bytes.length + part.value.length);
            next.set(bytes);
            next.set(part.value, bytes.length);
            bytes = next;
          }
        } finally {
          reader.releaseLock();
        }
        let body: Record<string, unknown>;
        try {
          const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
            return error(400, 'invalid_request');
          body = parsed as Record<string, unknown>;
        } catch {
          return error(400, 'invalid_request');
        }
        if (body.action === 'local-servers') {
          if (Object.keys(body).length !== 1)
            return error(400, 'invalid_request');
          if (!binding.localServers)
            return error(404, 'local_servers_unavailable');
          return json(await binding.localServers());
        }
        if (body.action === 'use-local-server') {
          if (
            Object.keys(body).length !== 2 ||
            typeof body.id !== 'string' ||
            !/^[a-z0-9-]{1,64}$/.test(body.id)
          )
            return error(400, 'invalid_request');
          if (!binding.useLocalServer)
            return error(404, 'local_servers_unavailable');
          const outcome = await binding.useLocalServer(body.id);
          if (outcome === 'unknown') return error(400, 'unknown_server');
          if (outcome === 'denied') return error(403, 'not_allowed');
          if (outcome === 'changed')
            return error(409, 'engine_selection_changed');
          if (outcome === 'unavailable') return error(409, 'engine_not_ready');
          return json({ ok: true });
        }
        if (body.action === 'stop') {
          if (Object.keys(body).length !== 2 || !validRevision(body.selection))
            return error(400, 'invalid_request');
          if (!binding.stop) return error(404, 'stop_unavailable');
          const outcome = await binding.stop(body.selection);
          if (outcome === 'denied') return error(403, 'not_allowed');
          if (outcome === 'changed')
            return error(409, 'engine_selection_changed');
          return json({ ok: true });
        }
        if (body.action === 'select') {
          if (!known(body.engine)) return error(400, 'unknown_engine');
          if (isAgentTool(body.engine) && options.supportsCli === false)
            return error(409, 'engine_not_supported');
          const expected = body.localRevision;
          if (
            expected !== undefined &&
            (body.engine !== 'api' || !validRevision(expected))
          )
            return error(400, 'invalid_local_revision');
          const currentApi =
            body.engine === 'api' ? await binding.apiStatus() : undefined;
          if (currentApi && !validLocalBinding(binding, currentApi))
            return error(409, 'engine_not_ready');
          const ready =
            currentApi ??
            (await inferenceEngineStatus(body.engine, {
              cliStatus: (tool) => binding.cli.cliStatus(tool, { fresh: true }),
              chatgpt: binding.chatgpt,
              apiStatus: () => binding.apiStatus(),
            }));
          const activeRevision =
            'localRevision' in ready ? ready.localRevision : undefined;
          if (expected !== activeRevision)
            return error(409, 'engine_selection_changed');
          if (
            !ready.configured &&
            !(body.engine === 'api' && options.allowUnconfiguredApiSelection)
          )
            return error(409, 'engine_not_ready');
          if (validRevision(expected)) {
            if (!(await binding.selectLocal?.(expected)))
              return error(409, 'engine_selection_changed');
          } else {
            await binding.select(body.engine);
          }
          return json({ ok: true });
        }
        if (body.action === 'connect') {
          if (!isAgentTool(body.tool)) return error(400, 'unknown_tool');
          if (options.supportsCli === false)
            return error(409, 'engine_not_supported');
          const found = await binding.cli.cliStatus(body.tool, { fresh: true });
          if (!found.installed) return error(409, 'cli_missing');
          if (found.signedIn === null) return error(502, 'cli_no_answer');
          if (found.signedIn && found.ready !== true)
            return error(409, 'engine_not_ready');
          if (found.signedIn) {
            await binding.select(body.tool);
            return json({ ok: true });
          }
          const result = await binding.cli.agentLogin().start(body.tool);
          return json({ result });
        }
        if (body.action === 'chatgpt-start') {
          const before = await binding.chatgpt.status();
          if (before.signedIn && !before.signingIn)
            return json({ signedIn: true });
          const { authorizationUrl } = await binding.chatgpt.start();
          if (!isChatGPTAuthorizationUrl(authorizationUrl))
            return error(502, 'invalid_authorization_url');
          const opened = before.signingIn
            ? false
            : ((await options.openBrowser?.(authorizationUrl)) ?? false);
          return json(opened ? { opened } : { opened, authorizationUrl });
        }
        if (body.action === 'chatgpt-cancel') {
          if (!binding.chatgpt.cancel)
            return error(409, 'chatgpt_cancel_unavailable');
          try {
            await binding.chatgpt.cancel();
          } catch (cause) {
            if (
              (cause as { code?: unknown })?.code ===
              'chatgpt_cancel_unavailable'
            )
              return error(409, 'chatgpt_cancel_unavailable');
            throw cause;
          }
          return json({ ok: true });
        }
        if (body.action === 'chatgpt-sign-out') {
          const out = await binding.chatgpt.signOut();
          return json({
            ok: true,
            ...(options.includeSignOutConfirmation
              ? { remoteRevocationConfirmed: out.remoteRevocationConfirmed }
              : {}),
          });
        }
        return error(400, 'unknown_action');
      } catch {
        return error(503, 'connect_ai_unavailable');
      }
    },
  };
}
