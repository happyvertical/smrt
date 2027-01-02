/** Session-bound actions and history endpoints for this application. */

import type { SmrtRuntimeLocals } from '@happyvertical/smrt-app-runtime/sveltekit';
import type {
  InferenceControllerSession,
  InferenceSettingsController,
  InferenceSettingsOutcome,
} from '@happyvertical/smrt-inference/server';
import {
  inferenceHistoryResponse,
  inferenceTranscriptResponse,
} from '@happyvertical/smrt-inference/server';
import type { Actions, ServerLoad } from '@sveltejs/kit';
import { error, fail } from '@sveltejs/kit';
import type { SettingErrorPresentation } from '../settings-client.js';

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

export function createInferenceSettingsPage(
  controller: InferenceSettingsController,
) {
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
    return controller.load(session, url.searchParams.get('by'));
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

  const actions: Actions = {
    saveDefaults: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const change = await readPayload<Payload<'saveDefaults'>>(request);
      let presentation: SettingErrorPresentation | undefined;
      const translate = session.translate;
      // The controller calls this only for producer-owned prose. Capture its
      // selected key at the UI boundary; custom exceptions never acquire hints.
      const outcome = await controller.saveDefaults(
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
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveKey'>>(request);
      return result(await controller.saveKey(session, change));
    },

    saveTier: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveTier'>>(request);
      return result(await controller.saveTier(session, change));
    },

    saveDefaultTier: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveDefaultTier'>>(request);
      return result(await controller.saveDefaultTier(session, change));
    },

    saveAlias: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveAlias'>>(request);
      return result(await controller.saveAlias(session, change));
    },

    saveFusion: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveFusion'>>(request);
      return result(await controller.saveFusion(session, change));
    },

    saveTranscripts: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const change = await readPayload<Payload<'saveTranscripts'>>(request);
      return result(await controller.saveTranscripts(session, change));
    },

    // Probes return a key-free result and write nothing, but they make the
    // server request an address the caller typed: the same people who may
    // save one may test one.
    testConnection: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const input = await readPayload<Payload<'testConnection'>>(request);
      return result(await controller.testConnection(session, input));
    },

    testCandidate: async ({ request, locals }) => {
      const session = requireSettingsSession(locals);
      const refusal = customizeRefusal(session);
      if (refusal) return refusal;
      const candidate = await readPayload<Payload<'testCandidate'>>(request);
      return result(await controller.testCandidate(session, candidate));
    },

    discoverModels: async ({ locals }) => {
      const session = requireSettingsSession(locals);
      return controller.discoverModels(session);
    },
  };

  return { load, actions };
}

export function createInferenceHistoryRoutes(
  controller: InferenceSettingsController,
  database: () => Promise<import('@happyvertical/sql').DatabaseInterface>,
) {
  return {
    POST: (event: { locals: unknown; request: Request }) =>
      inferenceHistoryResponse(
        controller,
        requireSettingsSession(event.locals),
        event.request,
      ),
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
