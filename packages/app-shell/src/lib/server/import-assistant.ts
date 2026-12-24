/** Bind workbook planning to the owner's assistant engine; chat owns the turn. */
import { join } from 'node:path';
import type {
  AIClient,
  AIInterface,
  AIMessage,
  ChatOptions,
} from '@happyvertical/ai';
import {
  type AssistantTurnDriver,
  AssistantTurnUserError,
  chatClientForTracking,
  runWorkflowStepTurn,
  type WorkflowStepTurnOptions,
} from '@happyvertical/smrt-chat';
import {
  createAgentCliTurnDriver,
  createChatGPTAssistantAI,
} from '@happyvertical/smrt-chat/engines';
import {
  createTrackedAiClient,
  InferenceUnavailableError,
  type TrackedAiClient,
} from '@happyvertical/smrt-core';
import {
  type AgentEngineDeps,
  engineTierModel,
  resolveEngineEffort,
  tokenCredentials,
} from '@happyvertical/smrt-inference/server';
import type { ResolvedPrompt } from '@happyvertical/smrt-prompts';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { AssistantEngineId } from '../assistant/events.ts';
import type { ImportPlanFailureReason } from '../ui/import.ts';
import { storeFor } from './agent-cli/credentials.ts';
import { cliStatus } from './agent-cli/service.ts';
import {
  AssistantNotConfiguredError,
  resolveChatGPTAssistantModel,
  resolveTrackedAssistantOptions,
} from './assistant/config.ts';
import { assistantEngine, statusFor } from './assistant/engine.ts';
import { productionAgent } from './assistant/routes.ts';
import {
  CHATGPT_SETTINGS_HREF,
  CHATGPT_TOOL_NAMESPACE,
  chatgptConnection,
} from './chatgpt.ts';
import { HttpError } from './http.ts';
import type { Principal } from './owner.ts';

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EADDRNOTAVAIL',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'UND_ERR_SOCKET',
]);

const TIMEOUT_CODES = new Set([
  'AI_TIMEOUT',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

const IMPORT_MAX_TOKENS = 32_768;
const OLLAMA_IMPORT_DEFAULT_TOKENS = 4_096;
type ImportResponseFormat = { name: string; schema: Record<string, unknown> };

function ollamaImportJson(
  ai: AIClient,
  format: ImportResponseFormat,
): AIClient {
  const ollama = ai as AIClient & Pick<AIInterface, 'chat' | 'getCapabilities'>;
  return new Proxy(ollama, {
    get(target, property, receiver) {
      if (property === 'chat') {
        return async (messages: AIMessage[], options?: ChatOptions) => {
          const capabilities = await target
            .getCapabilities?.()
            .catch(() => undefined);
          const nativeSchema =
            capabilities &&
            'jsonSchema' in capabilities &&
            capabilities.jsonSchema === true;
          return target.chat(messages, {
            ...options,
            responseFormat: nativeSchema
              ? { type: 'json_schema', json_schema: format }
              : { type: 'json_object' },
            reasoning: { maxTokens: 0 },
          });
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** Classify positive evidence only. Routing's "transient" includes ambiguous
 * SDK failures and cannot establish that the network was the cause. */
export function importPlanFailure(
  error: unknown,
  engine: AssistantEngineId,
): ImportPlanFailureReason {
  if (
    error instanceof AssistantNotConfiguredError ||
    (error instanceof InferenceUnavailableError &&
      (error.reason === 'unconfigured' || error.reason === 'off'))
  )
    return 'engine_setup';
  if (error instanceof AssistantTurnUserError) {
    if (engine === 'chatgpt') {
      if (error.code === 'chatgpt_session_revoked') return 'engine_auth';
      if (error.code === 'chatgpt_usage_limit') return 'engine_limit';
    } else if (engine === 'codex' || engine === 'claude-code') {
      if (error.code === 'agent_cli_missing') return 'engine_setup';
      if (error.code === 'agent_cli_signed_out') return 'engine_auth';
      if (error.code === 'timeout') return 'engine_timeout';
    }
    return 'engine_unknown';
  }
  if (engine !== 'api') return 'engine_unknown';
  for (
    let cause = error, depth = 0;
    cause instanceof Error && depth < 6;
    depth++
  ) {
    const { code, status, statusCode, context } = cause as Error & {
      code?: string;
      status?: number;
      statusCode?: number;
      context?: { originalError?: unknown };
    };
    // A chain's last error does not establish why every candidate failed.
    if (code === 'INFERENCE_EXHAUSTED') break;
    if (code === 'RATE_LIMIT' || (status ?? statusCode) === 429)
      return 'engine_limit';
    if (code === 'AUTH_ERROR' || [401, 403].includes(status ?? statusCode ?? 0))
      return 'engine_auth';
    if (code && TIMEOUT_CODES.has(code)) return 'engine_timeout';
    if (code && NETWORK_CODES.has(code)) return 'engine_transport';
    cause = cause.cause ?? context?.originalError;
  }
  return 'engine_unknown';
}

export interface ImportAssistantOptions {
  engine?: (owner: Principal) => Promise<AssistantEngineId>;
  agent?: AgentEngineDeps;
  origin?: () => Promise<string | undefined>;
  /** Tests: a scripted external driver; production uses the shared CLI adapter. */
  driver?: AssistantTurnDriver;
}

/**
 * A local agent CLI driver for ONE tool-free turn: the only MCP endpoint it is
 * offered is `/mcp?scope=import-plan`, which has no tools (every call denied),
 * under a one-use `assistant.use` token. Shared by workbook planning and the
 * changes-waiting review; neither can reach any tool, approval or apply.
 */
export function createToollessCliDriver(input: {
  tool: 'claude-code' | 'codex';
  /** The person this turn runs for. */
  owner: Principal;
  root: string;
  origin: () => Promise<string | undefined>;
  agent?: AgentEngineDeps;
  /** Prefix of the per-attempt token holder (at most 80 characters in all). */
  holder: string;
  label: string;
}): AssistantTurnDriver {
  return createAgentCliTurnDriver({
    tool: input.tool,
    async bind() {
      const origin = await input.origin();
      if (!origin) throw new Error('The local app origin is unavailable');
      const agent = input.agent ?? productionAgent(input.owner);
      // A distinct holder per attempt: a late old worker cannot revoke
      // the new attempt's token. The only MCP endpoint offered has NO tools.
      const deps = input.agent
        ? agent
        : {
            ...agent,
            credentials: tokenCredentials(
              async () => {
                const { runtime } = await import('./smrt.ts');
                const store = (await runtime.localRuntime()).mcpTokens;
                return store && storeFor(store, input.owner);
              },
              {
                // One UUID already isolates this attempt from every other worker.
                holder: `${input.holder}-${crypto.randomUUID()}`,
                scopes: ['assistant.use'],
                label: input.label,
              },
            ),
            stateDir: async () => join(input.root, 'agent-cli'),
          };
      return {
        mcpUrl: new URL('/mcp?scope=import-plan', origin).href,
        deps,
        outputSchema: undefined,
        // The caller validates the JSON itself. Native schema modes must not
        // replace the plain JSON response.
        allowTool: () => false,
        approvals: {
          subscribe: () => () => {},
          get: async () => null,
        },
      };
    },
  });
}

/** Host binding only: no model loop, accounting, tool execution or persistence here. */
export function createImportAssistant(
  options: ImportAssistantOptions & {
    db: DatabaseInterface;
    root: string;
  },
) {
  const engineOf = options.engine ?? assistantEngine;
  return {
    async ready(owner: Principal) {
      const engine = await engineOf(owner);
      const status = await statusFor(engine, owner, {
        config: { tier: 'best' },
        cliStatus,
      });
      if (!status.configured) {
        const next =
          engine === 'chatgpt'
            ? 'Sign in with ChatGPT in Settings → Assistant, then try importing again.'
            : engine === 'api'
              ? 'Add an API key in Settings → Inference, or choose a connected engine in Settings → Assistant.'
              : 'Connect your local AI in Settings → Assistant, then try importing again.';
        throw new HttpError(
          409,
          `${status.message ?? 'Your assistant is not connected.'} ${next}`,
        );
      }
    },
    async plan(
      owner: Principal,
      input: {
        engine?: AssistantEngineId;
        prompt: ResolvedPrompt;
        parent: WorkflowStepTurnOptions['tracking']['parent'];
        signal: AbortSignal;
        origin?: string;
        tracked?: TrackedAiClient;
        /** Opt in to provider formatting for a workflow-owned JSON schema. */
        format?: ImportResponseFormat;
        /** Output limit of this workflow step, up to the import-wide ceiling. */
        maxTokens?: number;
      },
    ) {
      const engine = input.engine ?? (await engineOf(owner));
      const model =
        engine === 'chatgpt'
          ? await resolveChatGPTAssistantModel(owner, { tier: 'best' })
          : engineTierModel({ engine, tier: 'best' });
      const selection = {
        engine,
        tier: 'best' as const,
        ...(model ? { model } : {}),
        ...(resolveEngineEffort({
          tier: 'best',
          prompt: input.prompt.ai.effort,
        })
          ? {
              effort: resolveEngineEffort({
                tier: 'best',
                prompt: input.prompt.ai.effort,
              }),
            }
          : {}),
      };
      const ai =
        engine === 'chatgpt'
          ? await createChatGPTAssistantAI({
              connection: await chatgptConnection(),
              model,
              tier: 'best',
              toolNamespace: CHATGPT_TOOL_NAMESPACE,
              settingsHref: CHATGPT_SETTINGS_HREF,
            })
          : undefined;
      const apiOptions =
        engine === 'api' && !input.tracked
          ? await resolveTrackedAssistantOptions(
              owner,
              { tier: 'best' },
              { db: options.db, className: 'AppShellImport' },
            )
          : undefined;
      // A bound Ollama client has one authorized target. Unbound API routes
      // still select their candidate through prompt-specific tier routing.
      const format = input.format;
      const ollama =
        format &&
        apiOptions &&
        'binding' in apiOptions &&
        apiOptions.binding.label?.provider.toLowerCase() === 'ollama'
          ? apiOptions.binding
          : undefined;
      const label = { provider: engine, ...(model ? { model } : {}) };
      const providerOptions =
        apiOptions ??
        (ai
          ? {
              binding: {
                ai: chatClientForTracking(ai),
                label,
                source: 'byo' as const,
              },
            }
          : { label });
      const tracked =
        input.tracked ??
        createTrackedAiClient({
          db: options.db,
          tenantId: owner.tenantId,
          className: 'AppShellImport',
          transcript: false,
          ...(ollama && format
            ? {
                binding: { ...ollama, ai: ollamaImportJson(ollama.ai, format) },
              }
            : providerOptions),
        });
      const turnDriver =
        engine === 'claude-code' || engine === 'codex'
          ? (options.driver ??
            createToollessCliDriver({
              tool: engine,
              owner,
              root: options.root,
              origin: async () => (await options.origin?.()) ?? input.origin,
              agent: options.agent,
              holder: 'import-plan',
              label: 'Workbook planning',
            }))
          : undefined;
      return runWorkflowStepTurn({
        // The built-in runner replaces ai with the tracked client before calling it.
        ai: ai ?? {
          chat: async () => {
            throw new Error('Unbound import model');
          },
        },
        ...(turnDriver ? { turnDriver } : {}),
        principal: {
          runAsUserId: owner.id,
          tenantId: owner.tenantId,
          allowedTools: [],
        },
        selection,
        signal: input.signal,
        maxTokens: Math.min(
          input.maxTokens ??
            (ollama ? OLLAMA_IMPORT_DEFAULT_TOKENS : IMPORT_MAX_TOKENS),
          IMPORT_MAX_TOKENS,
        ),
        tracking: { tracked, prompt: input.prompt, parent: input.parent },
      });
    },
  };
}
