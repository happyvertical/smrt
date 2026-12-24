/** The existing template inference page, exposed as a controller-bound host mount. */

import type { SmrtRuntimeLocals } from '@happyvertical/smrt-app-runtime/sveltekit';
import { createInferenceEndpointPolicy } from '@happyvertical/smrt-inference/provider-settings';
import type {
  InferenceControllerSession,
  InferenceSettingsController,
  InferenceSettingsOutcome,
} from '@happyvertical/smrt-inference/server';
import {
  inferenceHistoryResponse,
  inferenceTranscriptResponse,
} from '@happyvertical/smrt-inference/server';
import type {
  ApiKeyChange,
  ApiKeyModel,
} from '@happyvertical/smrt-svelte/connect-ai';
import type { ApiKeyOutcome } from '@happyvertical/smrt-svelte/connect-ai/server';
import type { Actions, ServerLoad } from '@sveltejs/kit';
import { error, fail } from '@sveltejs/kit';
import type { createCookbookHost } from './server.js';
import type { SettingErrorPresentation } from './sveltekit-client.js';

export interface SettingsSession {
  tenantId: string;
  userId: string;
  can(permission: string): boolean;
  translate?: InferenceControllerSession['translate'];
}
export const requireSettingsSession = (input: unknown): SettingsSession => {
  const locals = input as SmrtRuntimeLocals;
  if (!locals.user?.id || !locals.tenantId) error(401, 'Sign in required');
  const permissions = new Set(locals.permissions ?? []);
  const messages = (
    locals as SmrtRuntimeLocals & {
      i18n?: { messages: Record<string, string> };
    }
  ).i18n?.messages;
  return {
    tenantId: locals.tenantId,
    userId: locals.user.id,
    can: (permission) => permissions.has(permission),
    ...(messages
      ? {
          translate: (
            key: string,
            variables: Record<string, string | number> = {},
          ) =>
            (messages[key] ?? key).replace(
              /\{([A-Za-z_][\w]*)\}/g,
              (token, name) =>
                Object.hasOwn(variables, name)
                  ? String(variables[name])
                  : token,
            ),
        }
      : {}),
  };
};
export async function readPayload<T>(request: Request): Promise<T> {
  const raw = (await request.formData()).get('payload');
  if (typeof raw !== 'string') error(400, 'Missing payload');
  try {
    return JSON.parse(raw) as T;
  } catch {
    error(400, 'Invalid payload');
  }
}

/** A host's controller; `connectKey` saves an API key screen as one change. */
export interface ApiKeySettingsController extends InferenceSettingsController {
  connectKey?(
    session: InferenceControllerSession,
    change: ApiKeyChange,
  ): Promise<ApiKeyOutcome>;
  /** Ask the service which models the key may use. Saves nothing. */
  listModels?(
    session: InferenceControllerSession,
    change: ApiKeyChange,
  ): Promise<
    { ok: true; models: ApiKeyModel[] } | Extract<ApiKeyOutcome, { ok: false }>
  >;
}

export function createInferenceSettingsPage(
  controller: ApiKeySettingsController,
  assistantSettings?: ReturnType<
    typeof createCookbookHost
  >['assistantSettings'],
) {
  const inferenceSettingsController = () => controller;
  type Payload<K extends keyof InferenceSettingsController> = Parameters<
    InferenceSettingsController[K]
  >[1];

  /** An outcome from the controller as the page's action result. */
  function result<T extends Record<string, unknown>>(
    outcome: InferenceSettingsOutcome<T>,
    errorPresentation = (
      outcome as { errorPresentation?: SettingErrorPresentation }
    ).errorPresentation,
  ) {
    if (outcome.ok) return outcome;
    return fail(outcome.status, {
      error: outcome.error,
      ...(errorPresentation ? { errorPresentation } : {}),
    });
  }

  const load = (async ({ locals, url, depends }) => {
    depends('smrt:inference-settings');
    const session = requireSettingsSession(locals);
    // No key is ever sent to the browser, only whether one is stored.
    return {
      ...(await inferenceSettingsController().load(
        session,
        url.searchParams.get('by'),
      )),
      ...(assistantSettings
        ? {
            assistant: await assistantSettings.read({
              locals,
              url,
            } as Parameters<typeof assistantSettings.read>[0]),
          }
        : {}),
    };
  }) satisfies ServerLoad;

  function customizeRefusal(session: SettingsSession) {
    if (controller.canCustomize(session)) return null;
    const key = 'inference.presentation.not_allowed';
    const translated = session.translate?.(key);
    return fail(403, {
      error:
        translated === undefined || translated === key
          ? 'You are not allowed to change this setting.'
          : translated,
    });
  }

  const assistantConflictPresentation = {
    key: 'template_sveltekit.inference_settings_page.the_change_was_refused',
    variables: {},
  } satisfies SettingErrorPresentation;

  const actions: Actions = {
    saveAssistant: async (event) => {
      if (!assistantSettings) error(404, 'Unavailable');
      const payload = await readPayload<
        Parameters<typeof assistantSettings.write>[1]
      >(event.request);
      const outcome = await assistantSettings.write(event, payload);
      return outcome.ok
        ? outcome
        : fail(outcome.reason === 'conflict' ? 409 : 400, {
            error: 'The change was refused.',
            ...(outcome.reason === 'conflict'
              ? { errorPresentation: assistantConflictPresentation }
              : {}),
          });
    },
    resetAssistant: async (event) => {
      if (!assistantSettings) error(404, 'Unavailable');
      const payload = await readPayload<{ revision: string | null }>(
        event.request,
      );
      const outcome = await assistantSettings.reset(event, payload.revision);
      return outcome.ok
        ? outcome
        : fail(outcome.reason === 'conflict' ? 409 : 400, {
            error: 'The change was refused.',
            ...(outcome.reason === 'conflict'
              ? { errorPresentation: assistantConflictPresentation }
              : {}),
          });
    },
    saveDefaults: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const change = await readPayload<Payload<'saveDefaults'>>(request);
      let presentation: SettingErrorPresentation | undefined;
      const translate = session.translate;
      // The controller calls this only for producer-owned prose. Capture its
      // selected key at the UI boundary; custom exceptions never acquire hints.
      const outcome = await inferenceSettingsController().saveDefaults(
        {
          ...session,
          translate: (key, variables = {}) => {
            const text = translate?.(key, variables) ?? key;
            presentation = { key, variables };
            return text;
          },
        },
        change,
      );
      return result(outcome, presentation);
    },

    // Owner only: refused before the body is read; the key is stored through
    // the user resolver (as the `inference.provider-config` secret) and never
    // comes back to the browser.
    saveKey: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const controller = inferenceSettingsController();
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveKey'>>(request);
      return result(await controller.saveKey(session, change));
    },

    // The Connect AI key screen: the service, its key and the choice to use it
    // are saved together or not at all. Refused before the body is read.
    connectKey: async ({ request, locals }) => {
      if (!controller.connectKey) error(404, 'Unavailable');
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const outcome = await controller.connectKey(
        session,
        await readPayload<ApiKeyChange>(request),
      );
      return outcome.ok ? outcome : result(outcome, outcome.errorPresentation);
    },

    listModels: async ({ request, locals }) => {
      if (!controller.listModels) error(404, 'Unavailable');
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const outcome = await controller.listModels(
        session,
        await readPayload<ApiKeyChange>(request),
      );
      return outcome.ok ? outcome : result(outcome, outcome.errorPresentation);
    },

    saveTier: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveTier'>>(request);
      return result(
        await inferenceSettingsController().saveTier(session, change),
      );
    },

    saveDefaultTier: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveDefaultTier'>>(request);
      return result(
        await inferenceSettingsController().saveDefaultTier(session, change),
      );
    },

    saveAlias: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveAlias'>>(request);
      return result(
        await inferenceSettingsController().saveAlias(session, change),
      );
    },

    saveFusion: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveFusion'>>(request);
      return result(
        await inferenceSettingsController().saveFusion(session, change),
      );
    },

    saveTranscripts: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveTranscripts'>>(request);
      return result(
        await inferenceSettingsController().saveTranscripts(session, change),
      );
    },

    // Probes return a key-free result and write nothing, but they make the
    // server request an address the caller typed: the same people who may
    // save one may test one.
    testConnection: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const input = await readPayload<Payload<'testConnection'>>(request);
      return result(
        await inferenceSettingsController().testConnection(session, input),
      );
    },

    testCandidate: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const candidate = await readPayload<Payload<'testCandidate'>>(request);
      return result(
        await inferenceSettingsController().testCandidate(session, candidate),
      );
    },

    discoverModels: async ({ locals }) => {
      const session = requireSettingsSession(locals);
      return inferenceSettingsController().discoverModels(session);
    },
  };

  return { load, actions };
}

type KeyPage = Pick<
  Awaited<ReturnType<InferenceSettingsController['load']>>,
  'defaults' | 'providers'
>;
/** The API key screen's id for an OpenAI-compatible service at any address. */
export const OTHER_KEY_SERVICE = 'other';
/**
 * What the API key screen lists: the vendors smrt-inference offers for an API
 * key and chat, by its names and in its order, then any OpenAI-compatible
 * address. AI settings still lists, and keeps, every other saved choice, so one
 * of those opens here with nothing chosen.
 */
export function apiKeyServices({ defaults, providers }: KeyPage): KeyPage {
  const policy = createInferenceEndpointPolicy();
  const services = policy.choices().flatMap(({ id, label, requiresApiKey }) => {
    const option = providers.find((candidate) => candidate.id === id);
    return option && requiresApiKey
      ? [{ ...option, label, requiresApiKey }]
      : [];
  });
  const openai = services.find(({ id }) => id === 'openai');
  if (openai)
    services.push({
      ...openai,
      id: OTHER_KEY_SERVICE,
      label: 'Other (OpenAI-compatible)',
      baseUrl: 'https://example.com/v1',
      needsBaseUrl: true,
    });
  const provider =
    defaults.provider === 'openai' &&
    defaults.baseUrl &&
    !policy.allows(defaults.baseUrl, 'openai')
      ? OTHER_KEY_SERVICE
      : defaults.provider;
  const { defaultTier, keySet } = defaults;
  return {
    providers: services,
    defaults: services.some(({ id }) => id === provider)
      ? { ...defaults, provider }
      : { mode: 'byo', defaultTier, keySet },
  };
}

/** Both scaffold and cookbook host mount the same session-bound reads. */
export function createInferenceHistoryRoutes(
  controller: InferenceSettingsController,
  database: () => Promise<import('@happyvertical/sql').DatabaseInterface>,
) {
  return {
    // biome-ignore lint/style/useNamingConvention: SvelteKit HTTP method name.
    POST: (event: { locals: unknown; request: Request }) =>
      inferenceHistoryResponse(
        controller,
        requireSettingsSession(event.locals),
        event.request,
      ),
    // biome-ignore lint/style/useNamingConvention: SvelteKit HTTP method name.
    GET: async (event: { locals: unknown; request: Request }) => {
      const session = requireSettingsSession(event.locals);
      if (!session.can('inference.customize')) error(403, 'Not allowed');
      return inferenceTranscriptResponse(
        await database(),
        session,
        session.userId,
        event.request,
      );
    },
  };
}
