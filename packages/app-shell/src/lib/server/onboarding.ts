import { discoverLocalInferenceModels } from '@happyvertical/smrt-core/byo-inference';
// First-run onboarding and the assistant's engine choice, as owner-only JSON
// handlers (the route files under `src/routes/api/shell/onboarding/` are
// one-liners over these).
//
//   GET  /api/shell/onboarding[?fresh=1]  -> { onboarding, engine, apiReady,
//                                             tools: [{ tool, label, installed,
//                                             version?, signedIn, installUrl,
//                                             login }] }
//   POST /api/shell/onboarding/connect    { tool }
//        -> { result: 'ready' | 'login_started' | 'login_running' | 'missing' }
//   POST /api/shell/onboarding/engine     { engine }  -> { engine }
//   GET  /api/shell/onboarding/chatgpt    -> { chatgpt, model, models? }
//   POST /api/shell/onboarding/chatgpt    { action: 'start' | 'sign-out' |
//                                         'model', model? }
//        start -> { result: 'login_started', opened, authorizationUrl? }
//   POST /api/shell/onboarding/complete   { start: 'fresh' | 'blank' | 'template', attempt? }
//   POST /api/shell/onboarding/skip       -> { onboarding: 'skipped' }
//
// Sign in with ChatGPT (a preview for open source apps) opens OpenAI's own page:
// under the desktop wrapper this process opens the system browser, in a plain
// browser session the page gets the address for a normal new-tab link. The
// SDK's loopback listener receives the callback; no token is ever returned.
//
// "Connect" never handles a credential: it uses the CLI that is already on
// this machine and, when it is signed out, starts that CLI's OWN sign-in (it
// opens the vendor's page in the system browser). See agent-cli/tools.ts.
import {
  CUSTOMIZE_INFERENCE_PERMISSION,
  PERSONALIZE_INFERENCE_PERMISSION,
} from '@happyvertical/smrt-inference/server';
import type { ConnectAiState } from '@happyvertical/smrt-svelte/connect-ai';
import { mountConnectAiRoutes } from '@happyvertical/smrt-svelte/connect-ai/server';
import type { AssistantEngineId } from '../assistant/events.ts';
import {
  agentLogin,
  allCliStatus,
  asSettingsOwner,
  assistantSettings,
  cliStatus,
} from './agent-cli/service.ts';
import {
  CHATGPT_MODEL_PATTERN,
  isAssistantEngine,
  isWelcomeTemplateAttempt,
} from './agent-cli/settings.ts';
import { AGENT_TOOL_INFO, isAgentTool } from './agent-cli/tools.ts';
import {
  type AssistantConfigOptions,
  assistantStatus,
} from './assistant/config.ts';
import {
  chatgptEngineStatus,
  cliEngineStatus,
  cliTool,
} from './assistant/engine.ts';
import { finishOnboarding } from './changes.ts';
import { chatgptConnection, openSystemBrowser } from './chatgpt.ts';
import { isDesktopWrapper } from './desktop.ts';
import { requireLocalProfile, shellProfile } from './host.ts';
import { guarded, HttpError, json, ownerOf, readJson } from './http.ts';
import {
  asOwner,
  ownerSession,
  shellInference,
  shellInferenceController,
} from './inference.ts';
import { writeInferenceSettings } from './inference-settings-gate.ts';
import { principalFromLocals, requireOwner, runAs } from './owner.ts';

type Handler = ReturnType<typeof guarded>;

/**
 * The local model servers the welcome step offers, in display order. The
 * address is the server's own default; the probe in smrt-core decides which
 * of them answer. The id is the inference provider/preset a connection
 * is saved under.
 */
export const LOCAL_MODEL_SERVERS = [
  { id: 'ollama', label: 'Ollama', address: 'localhost:11434' },
  { id: 'lemonade', label: 'Lemonade', address: 'localhost:13305' },
] as const;

type LocalServerId = (typeof LOCAL_MODEL_SERVERS)[number]['id'];
const MODEL_ID = /^[!-~\u00a1-\uffff]{1,200}$/;

function isLocalServerId(value: unknown): value is LocalServerId {
  return LOCAL_MODEL_SERVERS.some((server) => server.id === value);
}

/** Which defaults answer right now (model IDs stay on the server). */
async function localServerStatus() {
  const found = await discoverLocalInferenceModels();
  return LOCAL_MODEL_SERVERS.map((server) => ({
    id: server.id,
    label: server.label,
    address: server.address,
    available: found.some(
      (entry) =>
        entry.service === server.id &&
        entry.available &&
        entry.models.some((model) => MODEL_ID.test(model)),
    ),
  }));
}

export interface OnboardingRoutes {
  state: Handler;
  localState: Handler;
  local: Handler;
  connect: Handler;
  engine: Handler;
  chatgpt: Handler;
  chatgptState: Handler;
  complete: Handler;
  skip: Handler;
}

async function ready(
  engine: AssistantEngineId,
  owner: Parameters<typeof assistantStatus>[0],
  config?: AssistantConfigOptions,
) {
  const tool = cliTool(engine);
  if (tool) return cliEngineStatus(tool, await cliStatus(tool)).configured;
  if (engine === 'chatgpt') return (await chatgptEngineStatus()).configured;
  return (await assistantStatus(owner, config)).configured;
}

export async function isOnboardingReady(
  owner: Parameters<typeof assistantStatus>[0],
  config?: AssistantConfigOptions,
): Promise<boolean> {
  const settings = await asSettingsOwner(owner, () =>
    assistantSettings().read(),
  );
  const engine = (await shellProfile()) === 'cloud' ? 'api' : settings.engine;
  return ready(engine, owner, config);
}

export function mountOnboardingRoutes(
  options: {
    config?: AssistantConfigOptions;
    /** Tests: opens the sign-in page. Default: the system browser. */
    openBrowser?: (url: string) => Promise<boolean>;
  } = {},
): OnboardingRoutes {
  const openBrowser = options.openBrowser ?? openSystemBrowser;
  const shared = mountConnectAiRoutes({
    async authorize(event: Parameters<Handler>[0]) {
      const owner = await requireOwner(principalFromLocals(event.locals));
      return {
        engine: () =>
          asSettingsOwner(
            owner,
            async () => (await assistantSettings().read()).engine,
          ),
        select: (engine) =>
          writeInferenceSettings(() =>
            asSettingsOwner(owner, async () => {
              await assistantSettings().write({ engine });
            }),
          ),
        cli: { cliStatus, agentLogin },
        chatgpt: await chatgptConnection(),
        apiStatus: () => assistantStatus(owner, options.config),
      };
    },
    openBrowser: (url) =>
      isDesktopWrapper() ? openBrowser(url) : Promise.resolve(false),
    allowUnconfiguredApiSelection: true,
    includeSignOutConfirmation: true,
  });
  const sharedAction = async (
    event: Parameters<Handler>[0],
    body: Record<string, unknown>,
  ) => {
    const response = await shared.POST({
      ...event,
      request: new Request(event.url, {
        method: 'POST',
        headers: {
          origin: event.url.origin,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    });
    const out = (await response.json()) as Record<string, unknown>;
    if (!response.ok) {
      if (out.code === 'cli_missing') return { result: 'missing' };
      if (out.code === 'cli_no_answer')
        throw new HttpError(
          502,
          `${AGENT_TOOL_INFO[body.tool as 'codex' | 'claude-code'].label} did not answer. Try again.`,
        );
      if (out.code === 'chatgpt_cancel_unavailable')
        throw new HttpError(
          409,
          'This version cannot cancel the browser sign-in yet. The link expires in ten minutes.',
        );
      if (out.code === 'engine_not_ready')
        throw new HttpError(
          409,
          body.engine === 'chatgpt'
            ? 'Sign in with ChatGPT first.'
            : 'That tool is not ready.',
        );
      throw new HttpError(response.status, 'Could not connect your AI.');
    }
    return out;
  };
  return {
    state: guarded(async (event) => {
      const owner = await ownerOf(event);
      if ((await shellProfile()) === 'cloud') {
        // Hosted: no local tool is probed and no sign-in is offered. The only
        // engine is the API key engine on the owner's own key.
        const settings = await asSettingsOwner(owner, () =>
          assistantSettings().read(),
        );
        return json({
          engine: 'api',
          hosted: true,
          tools: [],
          chatgpt: { signedIn: false, signingIn: false },
          onboarding: settings.onboarding,
          api: await assistantStatus(owner, options.config),
        });
      }
      // Use the same preflight-backed, secret-safe status projection as the
      // cookbook host. Shell metadata supplements it, never decides readiness.
      const response = await shared.GET(event);
      if (!response.ok)
        throw new HttpError(response.status, 'Could not check your AI.');
      const state = (await response.json()) as ConnectAiState;
      const [settings, tools, chatgpt] = await Promise.all([
        asSettingsOwner(owner, () => assistantSettings().read()),
        allCliStatus(), // shared.GET just refreshed this inference-owned cache.
        chatgptConnection().then((c) => c.status()),
      ]);
      return json({
        ...state,
        onboarding: settings.onboarding,
        chatgpt,
        tools: state.tools.map((t) => ({
          ...t,
          label: AGENT_TOOL_INFO[t.tool].label,
          version: tools.find((found) => found.tool === t.tool)?.version,
        })),
      });
    }),

    // The welcome step's "Local model" buttons. GET: which default servers
    // answer, and which one is bound. POST { server }: re-probe that server,
    // bind the first model it lists as the local model server (the same
    // `mode: 'local'` choice as Settings > Inference) and pick the API engine.
    // Only an id is accepted: the address and the model come from the probe.
    localState: guarded(async (event) => {
      await requireLocalProfile('Connecting a local model');
      const owner = await ownerOf(event);
      const servers = await localServerStatus();
      const defaults = await asOwner(event.locals, (_o, session) =>
        shellInferenceController().load(session, null),
      ).then(
        (page) =>
          (page as { defaults?: { mode?: string; provider?: string } })
            .defaults,
        () => undefined,
      );
      const settings = await asSettingsOwner(owner, () =>
        assistantSettings().read(),
      );
      const active =
        settings.engine === 'api' && defaults?.mode === 'local'
          ? (defaults.provider ?? null)
          : null;
      return json({ servers, active: isLocalServerId(active) ? active : null });
    }),

    local: guarded(async (event) => {
      await requireLocalProfile('Connecting a local model');
      const owner = await ownerOf(event);
      const body = await readJson(event.request);
      if (!isLocalServerId(body.server))
        throw new HttpError(400, 'unknown server');
      const server = LOCAL_MODEL_SERVERS.find((s) => s.id === body.server);
      const found = (await discoverLocalInferenceModels()).find(
        (entry) => entry.service === body.server,
      );
      const model =
        found?.available === true
          ? found.models.find((id) => MODEL_ID.test(id))
          : undefined;
      if (!server || !model)
        throw new HttpError(409, 'Not found. Start it, then tap it again.');
      // The preference store checks the principal's rights: the one desktop
      // owner holds them, as in Settings > Inference.
      const outcome = await writeInferenceSettings(() =>
        runAs(
          {
            ...owner,
            scopes: [
              ...(owner.scopes ?? []),
              CUSTOMIZE_INFERENCE_PERMISSION,
              PERSONALIZE_INFERENCE_PERMISSION,
            ],
          },
          async () => {
            // What Settings shows (mode, provider, model)...
            const saved = await shellInferenceController().saveDefaults(
              ownerSession(owner),
              {
                mode: 'local',
                provider: server.id,
                model,
              },
            );
            if (!saved.ok) return saved;
            // ...and what inference resolves: a keyless binding to the server.
            const resolver = shellInference().userResolver();
            await resolver.write(
              'user',
              server.id === 'ollama'
                ? {
                    provider: 'ollama',
                    baseUrl: 'http://127.0.0.1:11434',
                    model,
                    // The placeholder a keyless local server takes.
                    apiKey: 'smrt-local',
                  }
                : { preset: server.id, model },
            );
            await resolver.setMode('user', 'local');
            return saved;
          },
        ),
      );
      if (!outcome.ok)
        throw new HttpError(outcome.status, 'Could not connect your AI.');
      await sharedAction(event, { action: 'select', engine: 'api' });
      return json({ engine: 'api', server: server.id });
    }),

    connect: guarded(async (event) => {
      await requireLocalProfile('Connecting a local AI tool');
      const owner = await ownerOf(event);
      const body = await readJson(event.request);
      if (!isAgentTool(body.tool)) throw new HttpError(400, 'unknown tool');
      const tool = body.tool;
      const out = await sharedAction(event, { action: 'connect', tool });
      if (out.result === 'missing')
        return json({
          result: 'missing',
          installUrl: AGENT_TOOL_INFO[tool].installUrl,
        });
      if (out.ok) return json({ result: 'ready', engine: tool });
      return json({
        result: out.result === 'started' ? 'login_started' : 'login_running',
      });
    }),

    engine: guarded(async (event) => {
      await requireLocalProfile('Choosing an AI engine');
      const owner = await ownerOf(event);
      const body = await readJson(event.request);
      if (!isAssistantEngine(body.engine))
        throw new HttpError(400, 'unknown engine');
      await sharedAction(event, { action: 'select', engine: body.engine });
      return json({ engine: body.engine });
    }),

    chatgptState: guarded(async (event) => {
      await requireLocalProfile('Sign in with ChatGPT');
      const owner = await ownerOf(event);
      const connection = await chatgptConnection();
      const [status, settings] = await Promise.all([
        connection.status(),
        asSettingsOwner(owner, () => assistantSettings().read()),
      ]);
      // The model list is a call to OpenAI: only for a signed-in account.
      let models: { id: string; label: string }[] | undefined;
      if (status.signedIn) {
        try {
          models = await connection.models();
        } catch {
          models = undefined; // the page says the list is unavailable
        }
      }
      return json({
        chatgpt: status,
        model: settings.chatgptModel,
        ...(models ? { models } : {}),
      });
    }),

    chatgpt: guarded(async (event) => {
      await requireLocalProfile('Sign in with ChatGPT');
      const owner = await ownerOf(event);
      const body = await readJson(event.request);
      const connection = await chatgptConnection();
      if (body.action === 'start') {
        const out = await sharedAction(event, { action: 'chatgpt-start' });
        return json({ result: 'login_started', ...out });
      }
      if (body.action === 'cancel') {
        return json(await sharedAction(event, { action: 'chatgpt-cancel' }));
      }
      if (body.action === 'sign-out') {
        const out = await sharedAction(event, { action: 'chatgpt-sign-out' });
        const settings = await asSettingsOwner(owner, () =>
          assistantSettings().read(),
        );
        // Signed out of the plan: the engine falls back to nothing chosen.
        if (settings.engine === 'chatgpt')
          await writeInferenceSettings(() =>
            asSettingsOwner(owner, () =>
              assistantSettings().write({ engine: 'api' }),
            ),
          );
        return json({
          result: 'signed_out',
          remoteRevocationConfirmed: out.remoteRevocationConfirmed,
        });
      }
      if (body.action === 'model') {
        const model = typeof body.model === 'string' ? body.model : '';
        if (model && !CHATGPT_MODEL_PATTERN.test(model))
          throw new HttpError(400, 'unknown model');
        if (model) {
          const known = await connection.models().catch(() => []);
          if (!known.some((m) => m.id === model))
            throw new HttpError(400, 'unknown model');
        }
        await asSettingsOwner(owner, () =>
          assistantSettings().write({ chatgptModel: model || undefined }),
        );
        return json({ model: model || null });
      }
      throw new HttpError(400, 'unknown action');
    }),

    complete: guarded(async (event) => {
      const owner = await ownerOf(event);
      const body = await readJson(event.request);
      if (body.start === 'template') {
        if (!isWelcomeTemplateAttempt(body.attempt))
          throw new HttpError(400, 'invalid template attempt');
        const attempt = body.attempt;
        // This exact attempt passed the AI gate before staging. A provider
        // outage now cannot erase the already published start.
        await runAs(owner, () => finishOnboarding('fresh', { attempt }));
      } else {
        if (body.start !== 'fresh' && body.start !== 'blank')
          throw new HttpError(400, 'unknown start');
        if (!(await isOnboardingReady(owner, options.config)))
          throw new HttpError(409, 'Connect your AI first.');
        const start = body.start === 'blank' ? body.start : undefined;
        await runAs(owner, () => finishOnboarding('fresh', start));
      }
      return json({ onboarding: 'fresh' });
    }),

    skip: guarded(async (event) => {
      const owner = await ownerOf(event);
      await runAs(owner, () => finishOnboarding('skipped'));
      return json({ onboarding: 'skipped' });
    }),
  };
}

export const onboardingRoutes = mountOnboardingRoutes();
