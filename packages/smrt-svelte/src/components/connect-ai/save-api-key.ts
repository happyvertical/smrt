/** Server-only: save one API key screen as a single change. */
import {
  bindInferenceKey,
  CUSTOMIZE_INFERENCE_PERMISSION,
  createInferencePreferences,
  type InferenceControllerSession,
  InferenceKeyOriginError,
  type InferencePreferenceStoreLike,
  type InferencePreferences,
  type InferenceSettingsHost,
  inferenceKeyOrigin,
  inferenceProviderConfigFromKey,
  validateInferencePreferences,
} from '@happyvertical/smrt-inference/server';
import { requestApiKeyModels } from './api-key-models.js';
import type { ApiKeyChange, ApiKeyModel } from './types.js';

type UserResolver = Pick<
  ReturnType<InferenceSettingsHost['userResolver']>,
  'resolveBindings' | 'write'
>;
type Bindings = Awaited<ReturnType<UserResolver['resolveBindings']>>;

/** The same stores, all writing through one open transaction. */
export interface ApiKeyStores {
  resolver: UserResolver;
  preferences: InferencePreferenceStoreLike;
  /** Make the API key the AI in use. Omit where saving a key selects nothing. */
  select?(): Promise<void>;
}

export type ApiKeyOutcome =
  | { ok: true }
  | {
      ok: false;
      status: number;
      error: string;
      /** A `ui.connect_ai.*` message, for the screen to show in its language. */
      errorPresentation: { key: string; variables: Record<string, never> };
    };

const PROBLEMS = {
  'ui.connect_ai.key_denied': [403, 'You cannot change this setting.'],
  'ui.connect_ai.key_service_needed': [400, 'Choose a service.'],
  'ui.connect_ai.key_needed': [400, 'Enter the API key of this service.'],
  'ui.connect_ai.key_address_needed': [400, 'Enter the service address.'],
  'ui.connect_ai.key_address_invalid': [400, 'Check the service address.'],
  'ui.connect_ai.key_address_insecure': [
    400,
    'The service address must use https.',
  ],
  'ui.connect_ai.key_model_needed': [400, 'Enter a model.'],
  'ui.connect_ai.key_model_invalid': [400, 'Check the model.'],
  'ui.connect_ai.key_model_unlisted': [502, 'The models are not available.'],
  'ui.connect_ai.key_refused': [400, 'The service did not accept the key.'],
  'ui.connect_ai.key_not_saved': [500, 'The key was not saved.'],
} as const;
type Problem = keyof typeof PROBLEMS;

class Refused extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
  }
}

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

function originOf(service: {
  provider?: string;
  preset?: string;
  baseUrl?: string;
}): string | null {
  try {
    return inferenceKeyOrigin(service);
  } catch {
    return null;
  }
}

/**
 * Whether the user's stored key belongs to the service the saved choices name.
 * True while nothing is named or stored: then no screen can name a wrong one.
 */
export function apiKeyMatchesService(
  stored: Bindings['user'] | null | undefined,
  named: InferencePreferences,
): boolean {
  const key = stored as { hasApiKey?: boolean; source?: string } | undefined;
  if (!key?.hasApiKey || key.source === 'hosted') return true;
  if (!named.provider || (named.mode && named.mode !== 'byo')) return true;
  const service = originOf(named);
  return service !== null && service === originOf(stored as object);
}

/**
 * Whether a connection configured outside the settings (the environment, or
 * `smrt.config.ts`) may answer for the saved choices: only for the service they
 * name, and never for a local address. With nothing named, it may.
 */
export function connectionMatchesService(
  connection: { provider?: string; baseUrl?: string },
  named: InferencePreferences,
): boolean {
  if (named.mode === 'local') return false;
  if (!named.provider || (named.mode && named.mode !== 'byo')) return true;
  const service = originOf(named);
  if (service) return service === originOf(connection);
  // A gateway or cloud without one public address is known by its name alone.
  return (
    !named.baseUrl &&
    named.provider.toLowerCase() === connection.provider?.toLowerCase()
  );
}

/**
 * Refuse choices that would replace a local AI by a service nothing can answer
 * for yet. The screen keeps them until the key is there and saves both at once.
 */
export async function refuseServiceWithoutKey(options: {
  change: InferencePreferences;
  saved: InferencePreferences;
  /** Read only when it matters: other saves must work without the key store. */
  stored(): Promise<Bindings['user'] | null | undefined>;
  /** The connection of the environment, where the host answers with one. */
  configured?(): { provider?: string; baseUrl?: string } | undefined;
  translate?: InferenceControllerSession['translate'];
}): Promise<Extract<ApiKeyOutcome, { ok: false }> | undefined> {
  const { change, saved } = options;
  if (saved.mode !== 'local' || change?.mode !== 'byo') return undefined;
  const configured = options.configured?.();
  if (configured && connectionMatchesService(configured, change))
    return undefined;
  const stored = await options.stored();
  if (
    (stored as { hasApiKey?: boolean } | undefined)?.hasApiKey &&
    apiKeyMatchesService(stored, change)
  )
    return undefined;
  return refusal('ui.connect_ai.key_needed', options.translate);
}

function refusal(
  problem: Problem,
  translate: InferenceControllerSession['translate'],
): Extract<ApiKeyOutcome, { ok: false }> {
  const [status, message] = PROBLEMS[problem];
  const translated = translate?.(problem);
  return {
    ok: false,
    status,
    error: translated && translated !== problem ? translated : message,
    errorPresentation: { key: problem, variables: {} },
  };
}

function checkAddress(provider: string, baseUrl: string | undefined) {
  if (!baseUrl) {
    if (!originOf({ provider }))
      throw new Refused('ui.connect_ai.key_address_needed');
    return;
  }
  const url = URL.parse(baseUrl);
  if (!url || !/^https?:$/.test(url.protocol))
    throw new Refused('ui.connect_ai.key_address_invalid');
  if (originOf({ baseUrl })) return;
  throw new Refused(
    url.protocol === 'http:' && !url.username && !url.password
      ? 'ui.connect_ai.key_address_insecure'
      : 'ui.connect_ai.key_address_invalid',
  );
}

function bind(key: string, choices: InferencePreferences, preset?: string) {
  try {
    return inferenceProviderConfigFromKey(
      bindInferenceKey({
        provider: choices.provider as string,
        key,
        ...(preset ? { preset } : {}),
        ...(choices.baseUrl ? { baseUrl: choices.baseUrl } : {}),
      }),
      { model: choices.model },
    );
  } catch (cause) {
    // Service, key and address were checked, so only a preset's model is left.
    if (cause instanceof InferenceKeyOriginError && !choices.model)
      throw new Refused('ui.connect_ai.key_model_needed');
    throw cause;
  }
}

/**
 * The key already stored for this very service. Read inside the transaction:
 * another tab may have just saved a newer one.
 */
async function storedKey(
  resolver: UserResolver,
  choices: InferencePreferences,
) {
  const { user } = await resolver.resolveBindings({ redact: false });
  const stored = user as
    | { apiKey?: string; source?: string; baseUrl?: string }
    | undefined;
  if (
    !stored?.apiKey ||
    stored.source === 'hosted' ||
    originOf(stored) !== originOf(choices)
  )
    throw new Refused('ui.connect_ai.key_needed');
  return stored.apiKey;
}

/**
 * Save the service, its key and the choice of engine, or none of them.
 *
 * Everything that can be checked is checked before the first write. The writes
 * share one transaction, and what was stored is read back inside it: unless
 * this key is the one its named service gets, all of it rolls back. The key is
 * never returned or put in an error.
 */
export async function saveApiKeyChoice(options: {
  session: InferenceControllerSession;
  change: ApiKeyChange;
  /** The resolver in use, told to forget what it cached. */
  resolver: {
    invalidate(scope: { tenantId: string; userId?: string }): void;
  };
  /** The host answers only with a named model, so refuse to save without one. */
  needsModel?: boolean;
  /** Run `work` in one transaction that a throw rolls back. */
  transaction<T>(work: (stores: ApiKeyStores) => Promise<T>): Promise<T>;
}): Promise<ApiKeyOutcome> {
  const { session, resolver } = options;
  const change = (options.change ?? {}) as Partial<ApiKeyChange>;
  try {
    if (!session.can(CUSTOMIZE_INFERENCE_PERMISSION))
      throw new Refused('ui.connect_ai.key_denied');
    const provider = text(change.provider);
    if (!provider) throw new Refused('ui.connect_ai.key_service_needed');
    const baseUrl = text(change.baseUrl);
    const model = text(change.model);
    checkAddress(provider, baseUrl);
    const choices: InferencePreferences = {
      mode: 'byo',
      provider,
      ...(baseUrl ? { baseUrl } : {}),
      ...(model ? { model } : {}),
      ...(change.defaultTier ? { defaultTier: change.defaultTier } : {}),
    };
    const checked = validateInferencePreferences(choices);
    if (!checked.ok) {
      const path = checked.issues[0]?.path;
      throw new Refused(
        path === 'model'
          ? 'ui.connect_ai.key_model_invalid'
          : path === 'baseUrl'
            ? 'ui.connect_ai.key_address_invalid'
            : 'ui.connect_ai.key_service_needed',
      );
    }
    const typed = text(change.key);
    const preset = text(change.preset);
    const typedConfig = typed && bind(typed, choices, preset);

    try {
      await options.transaction(async (stores) => {
        const key = typed ?? (await storedKey(stores.resolver, choices));
        const config = typedConfig || bind(key, choices, preset);
        if (options.needsModel && !model)
          throw new Refused('ui.connect_ai.key_model_needed');
        const preferences = createInferencePreferences(stores.preferences);
        const current = await preferences.read();
        // A personal choice covers the shared one, so it has to agree.
        for (const scope of current.user
          ? (['tenant', 'user'] as const)
          : (['tenant'] as const)) {
          const written = await preferences.write(choices, {
            scope,
            revision: current.revisions[scope],
          });
          if (!written.ok) throw new Refused('ui.connect_ai.key_not_saved');
        }
        await stores.resolver.write('user', config);
        await stores.select?.();
        const [saved, bindings] = [
          (await preferences.read()).choices,
          await stores.resolver.resolveBindings({ redact: false }),
        ];
        if (
          saved.mode !== 'byo' ||
          saved.provider !== provider ||
          (bindings.user as { apiKey?: string } | undefined)?.apiKey !== key ||
          originOf(bindings.user as object) !== originOf(choices)
        )
          throw new Refused('ui.connect_ai.key_not_saved');
      });
    } finally {
      // A read during the transaction may have cached what it then undid.
      resolver.invalidate({
        tenantId: session.tenantId,
        ...(session.userId ? { userId: session.userId } : {}),
      });
    }
    return { ok: true };
  } catch (cause) {
    return refusal(
      cause instanceof Refused ? cause.problem : 'ui.connect_ai.key_not_saved',
      session.translate,
    );
  }
}

/**
 * The models a key may use, asked of its own service: the typed key, else the
 * one stored for that very service. Saves nothing.
 */
export async function listApiKeyModels(options: {
  session: InferenceControllerSession;
  change: ApiKeyChange;
  resolver: UserResolver;
  fetch?: typeof fetch;
}): Promise<
  { ok: true; models: ApiKeyModel[] } | Extract<ApiKeyOutcome, { ok: false }>
> {
  const { session } = options;
  const change = (options.change ?? {}) as Partial<ApiKeyChange>;
  try {
    if (!session.can(CUSTOMIZE_INFERENCE_PERMISSION))
      throw new Refused('ui.connect_ai.key_denied');
    const provider = text(change.provider);
    if (!provider) throw new Refused('ui.connect_ai.key_service_needed');
    const baseUrl = text(change.baseUrl);
    checkAddress(provider, baseUrl);
    const service = { provider, ...(baseUrl ? { baseUrl } : {}) };
    const preset = text(change.preset);
    const models = await requestApiKeyModels(
      { ...service, ...(preset ? { preset } : {}) },
      text(change.key) ?? (await storedKey(options.resolver, service)),
      options.fetch,
    );
    if (models === 'refused') throw new Refused('ui.connect_ai.key_refused');
    if (models === 'unavailable')
      throw new Refused('ui.connect_ai.key_model_unlisted');
    return { ok: true, models };
  } catch (cause) {
    return refusal(
      cause instanceof Refused
        ? cause.problem
        : 'ui.connect_ai.key_model_unlisted',
      session.translate,
    );
  }
}

/**
 * A key saved on its own, as the one change it should be: its service becomes
 * the named one, with the saved model when that was chosen for this service.
 * Null when the saved choice is not an API key (a local model, or none), which
 * a stored key must leave as it is.
 */
export function apiKeyWithService(
  change: ApiKeyChange,
  saved: InferencePreferences,
): ApiKeyChange | null {
  if (change.mode === 'byo') return change;
  if (saved.mode && saved.mode !== 'byo') return null;
  const same = !saved.provider || originOf(saved) === originOf(change);
  return {
    ...change,
    ...(same && saved.model ? { model: saved.model } : {}),
    ...(saved.defaultTier ? { defaultTier: saved.defaultTier } : {}),
  };
}
