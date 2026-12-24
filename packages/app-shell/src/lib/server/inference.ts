// The shell's Inference settings, server side: the one smrt-inference host
// (secret store sealed under the runtime's master key, the user resolver keys
// are written through, the settings service), its registration for every
// inference call in this process, and the owner-only helpers the
// `/settings/inference` route calls. The assistant reads its provider and key
// through this same registered resolver (`assistant/config.ts`), so a key
// saved here is the key the next assistant turn uses.
//
// Owner only: every helper runs through `asOwner` (the same shell.db lookup as
// every other route) before a body is read; a member or a stranger is refused.
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  tryResolveAIProviderConfig,
  tryResolveConfiguredAIProvider,
} from '@happyvertical/smrt-config';
import { withEmbeddedWriteTransaction } from '@happyvertical/smrt-core';
import {
  CUSTOMIZE_INFERENCE_PERMISSION,
  createInferencePreferences,
  createInferenceSettingsController,
  createInferenceSettingsHost,
  type InferenceControllerSession,
  type InferencePreferences,
  type InferenceSettingsController,
  type InferenceSettingsHost,
  inferenceKeyOrigin,
  PERSONALIZE_INFERENCE_PERMISSION,
} from '@happyvertical/smrt-inference/server';
import { createPreferenceStore } from '@happyvertical/smrt-preferences';
import type { ApiKeyChange } from '@happyvertical/smrt-svelte/connect-ai';
import {
  type ApiKeyOutcome,
  apiKeyMatchesService,
  apiKeyWithService,
  connectionMatchesService,
  refuseServiceWithoutKey,
  saveApiKeyChoice,
} from '@happyvertical/smrt-svelte/connect-ai/server';
import './inference-registry.ts';
import { asSettingsOwner, assistantSettings } from './agent-cli/service.ts';
import { CHATGPT_ASSISTANT_CLASS, lazyChatgptConnection } from './chatgpt.ts';
import {
  getShellDb,
  getShellSecretMasterKey,
  shellDbSync,
  shellProfile,
} from './host.ts';
import {
  currentPrincipal,
  isOwner,
  type Principal,
  principalFromLocals,
  requireOwner,
  runAs,
} from './owner.ts';
import { isPostgresHandle } from './shell-tenancy.ts';

// Discovery, saved choices and execution share the same fixed endpoints.
// Local discovery never accepts a browser-provided URL or model.
export const LOCAL_MODEL_SERVERS = [
  {
    id: 'ollama',
    label: 'Ollama',
    address: 'localhost:11434',
    baseUrl: 'http://127.0.0.1:11434',
    provider: 'ollama',
  },
  {
    id: 'lemonade',
    label: 'Lemonade',
    address: 'localhost:13305',
    baseUrl: 'http://127.0.0.1:13305/v1',
    provider: 'openai',
  },
] as const;

export const LOCAL_MODEL_ID = /^[!-~\u00a1-\uffff]{1,200}$/;

export async function readShellInferenceDefaults() {
  return (
    await createInferencePreferences(
      await createPreferenceStore({ db: await getShellDb() }),
    ).read()
  ).choices;
}

export function selectedKeylessLocalServer(defaults: InferencePreferences) {
  if (defaults.mode !== 'local') return undefined;
  return LOCAL_MODEL_SERVERS.find(
    ({ id, baseUrl }) =>
      defaults.provider === id && defaults.baseUrl === baseUrl,
  );
}

type AiConnection = { provider?: string; baseUrl?: string };

function originOf(connection: AiConnection): string | null {
  try {
    return inferenceKeyOrigin(connection);
  } catch {
    return null;
  }
}

/**
 * The loaded smrt.config.ts `ai` block plus the environment. Server only. When
 * that is another service than the one `named`, the named service's own key
 * variable answers instead, where there is one.
 */
export function configuredConnection(
  env: Readonly<Record<string, string | undefined>> = process.env,
  named?: InferencePreferences,
) {
  let configured: ReturnType<typeof tryResolveAIProviderConfig>;
  try {
    configured = tryResolveConfiguredAIProvider({ env });
  } catch {
    configured = tryResolveAIProviderConfig({ env, config: null });
  }
  if (!named?.provider || !configured) return configured;
  if (connectionMatchesService(configured, named)) return configured;
  // Its key belongs to the address configured with it.
  if (configured.provider?.toLowerCase() === named.provider.toLowerCase())
    return configured;
  // The SDK would redirect or replace the key with these.
  if (env.HAVE_AI_BASE_URL?.trim() || env.HAVE_AI_API_KEY?.trim())
    return configured;
  // No prefixes: a key that names no service is not known to be this one's.
  const chosen = tryResolveAIProviderConfig({
    explicit: { provider: named.provider },
    env,
    config: null,
    prefixes: [],
  });
  return chosen?.apiKey && connectionMatchesService(chosen, named)
    ? chosen
    : configured;
}

/** The saved choices when this principal is the app's owner. */
async function ownerDefaults(principal: { tenantId: string; userId?: string }) {
  const owner = currentPrincipal();
  if (
    !owner ||
    owner.id !== principal.userId ||
    owner.tenantId !== principal.tenantId ||
    !(await isOwner(owner))
  )
    return undefined;
  return readShellInferenceDefaults();
}

/**
 * The configured connection for a principal. `allowed` is false when the
 * owner's saved choices rule it out; `chosen` is true when those choices, and
 * not the configuration, picked it.
 */
export async function configuredConnectionFor(
  principal: Principal,
  env: Readonly<Record<string, string | undefined>>,
) {
  const defaults = await runAs(principal, () =>
    ownerDefaults({ tenantId: principal.tenantId, userId: principal.id }),
  );
  const connection = configuredConnection(env, defaults);
  if (!connection) return undefined;
  return {
    connection,
    allowed: !defaults || connectionMatchesService(connection, defaults),
    chosen: connection.sources.provider === 'explicit',
  };
}

/** Set while the caller brings the chosen service's own connection. */
const broughtConnection = new AsyncLocalStorage<true>();

/**
 * Resolve with the chosen service's own connection as the base. Every other
 * AI call runs on the process's connection, which stays refused.
 */
export function withChosenConnection<T>(work: () => Promise<T>): Promise<T> {
  return broughtConnection.run(true, work);
}

const readLocalSelection: NonNullable<
  Parameters<typeof createInferenceSettingsHost>[0]['readLocalSelection']
> = async (principal) => {
  const defaults = await ownerDefaults(principal);
  if (!defaults) return undefined;
  const local = (await shellProfile()) === 'local';
  if (local && defaults.mode === 'off') return { mode: 'off' };
  const server = local ? selectedKeylessLocalServer(defaults) : undefined;
  if (!server) {
    // A key answers only for the service or address the owner sees named.
    const { user, tenant } = await shellInference()
      .userResolver()
      .resolveBindings();
    const stored = [user, tenant].find(
      (config) => (config as { hasApiKey?: boolean } | undefined)?.hasApiKey,
    ) as (AiConnection & { source?: string }) | undefined;
    if (stored?.source === 'hosted') return undefined;
    if (defaults.mode === 'local') {
      const address = defaults.baseUrl ? originOf(defaults) : null;
      return stored && address && address === originOf(stored)
        ? undefined
        : { mode: 'local' };
    }
    if (stored)
      return apiKeyMatchesService(
        stored as Parameters<typeof apiKeyMatchesService>[0],
        defaults,
      )
        ? undefined
        : { mode: 'local' };
    // Without a saved key, AI calls run on the process's own connection.
    const configured =
      local && !broughtConnection.getStore()
        ? configuredConnection()
        : undefined;
    return !configured || connectionMatchesService(configured, defaults)
      ? undefined
      : { mode: 'local' };
  }
  if (!defaults.model || !LOCAL_MODEL_ID.test(defaults.model))
    return { mode: 'local' };
  return {
    mode: 'local',
    target: {
      provider: server.provider,
      baseUrl: server.baseUrl,
      model: defaults.model,
      // The core endpoint fence needs an endpoint/key pair. This fixed
      // placeholder is attached only in memory and only to this loopback URL.
      apiKey: 'smrt-local',
      source: 'local',
    },
  };
};

let host: InferenceSettingsHost | undefined;

/** The shell's inference host, built on first use over shell.db. */
export function shellInference(): InferenceSettingsHost {
  host ??= createShellInferenceHost();
  return host;
}

function createShellInferenceHost(): InferenceSettingsHost {
  return createInferenceSettingsHost({
    database: getShellDb,
    readLocalSelection,
    masterKeyProvider: getShellSecretMasterKey,
    // Read only after `getShellDb()` has resolved (every route and every
    // stored-key read opens it first).
    overrides: () => ({ db: shellDbSync() }),
    // The desktop's one owner is the deployment. Hosted, an owner is the owner
    // of ONE tenant, so application-scope rows (which every tenant layers
    // under its own) are nobody's to write here.
    applicationScope: async () => (await shellProfile()) !== 'cloud',
    // Sign in with ChatGPT: only the assistant's own `chatgpt` engine asks for
    // the plan (by request name); no tier is ever moved onto it.
    chatgptPlan: {
      connection: lazyChatgptConnection,
      appliesTo: (request) => request.className === CHATGPT_ASSISTANT_CLASS,
      model: async () => {
        const owner = currentPrincipal();
        if (!owner) return undefined;
        const settings = await asSettingsOwner(owner, () =>
          assistantSettings().read(),
        );
        return settings.chatgptModel ?? undefined;
      },
    },
  });
}

/**
 * Register the user resolver for this process's inference calls. Lazy: no
 * database is touched until an inference call resolves a tier.
 */
export function installShellInference(): void {
  shellInference().install();
}

/** Tests only: forget the cached host (it holds a secret store on one db). */
export function resetShellInference(): void {
  host = undefined;
  controller = undefined;
}

/** The shell's controller: also saves an API key screen as one change. */
export interface ShellInferenceController extends InferenceSettingsController {
  connectKey(
    session: InferenceControllerSession,
    change: ApiKeyChange,
  ): Promise<ApiKeyOutcome | { ok: false; status: number; error: string }>;
}

let controller: ShellInferenceController | undefined;

/**
 * What the Inference page loads and saves (smrt-inference's controller, the
 * one the template uses too), over the shell's host and preference store.
 */
export function shellInferenceController(): ShellInferenceController {
  controller ??= withoutServerProbesInCloud(
    createInferenceSettingsController({
      host: shellInference(),
      preferenceStore: async () =>
        createPreferenceStore({ db: await getShellDb() }),
    }),
  );
  return controller;
}

const NO_PROBES = {
  ok: false as const,
  status: 403,
  error: 'This is not available on the hosted app.',
};

const NO_ENDPOINT = {
  ok: false as const,
  status: 403,
  error: 'A custom or local endpoint is not available on the hosted app.',
};

/**
 * The key is later SENT to its endpoint by the server: hosted, only a
 * provider's own public https endpoint may hold one, never an address the
 * owner typed (an internal-network request) or a local server.
 */
async function hostedEndpointRefusal(change: ApiKeyChange) {
  if ((await shellProfile()) !== 'cloud') return undefined;
  let origin: string | null = null;
  try {
    origin = inferenceKeyOrigin(change);
  } catch {
    origin = null; // the save refuses it with its own message
  }
  return change.baseUrl?.trim() || (origin && !origin.startsWith('https:'))
    ? { ...NO_ENDPOINT }
    : undefined;
}

/** One API key change in one transaction; `use` also makes it the AI in use. */
async function saveApiKey(
  session: InferenceControllerSession,
  change: ApiKeyChange,
  use: boolean,
): Promise<ApiKeyOutcome> {
  const owner = currentPrincipal();
  const allowed =
    !!owner &&
    owner.id === session.userId &&
    owner.tenantId === session.tenantId &&
    (await isOwner(owner));
  const database = await getShellDb();
  const save = () =>
    saveApiKeyChoice({
      session: allowed ? session : { ...session, can: () => false },
      change,
      resolver: shellInference().userResolver(),
      transaction: async (work) => {
        const run = (db: typeof database) =>
          work({
            resolver: createInferenceSettingsHost({
              database: async () => db,
              masterKeyProvider: getShellSecretMasterKey,
              overrides: () => ({ db }),
            }).userResolver(),
            preferences: createPreferenceStore({ db }),
            ...(use && owner
              ? {
                  select: () =>
                    asSettingsOwner(owner, async () => {
                      await assistantSettings(db).write({ engine: 'api' });
                    }),
                }
              : {}),
          });
        if (!isPostgresHandle(database))
          return withEmbeddedWriteTransaction(database, true, run);
        if (!database.transaction)
          throw new Error('the shell database cannot open a transaction');
        // The tenant-bound handle itself runs in its open transaction.
        return database.transaction(() => run(database));
      },
    });
  return owner
    ? runAs(
        {
          ...owner,
          scopes: [
            ...(owner.scopes ?? []),
            CUSTOMIZE_INFERENCE_PERMISSION,
            PERSONALIZE_INFERENCE_PERMISSION,
          ],
        },
        save,
      )
    : save();
}

/**
 * Hosted, the probes are refused: they make the SERVER connect to an address
 * the owner typed (an internal-network request), read the operator's key
 * variables for a configured candidate, and look at the server's own
 * loopback for local model servers. None of that is a tenant's to do.
 */
function withoutServerProbesInCloud(
  inner: InferenceSettingsController,
): ShellInferenceController {
  return {
    ...inner,
    async load(session, by) {
      const page = await inner.load(session, by);
      const { user } = await shellInference()
        .userResolver()
        .resolveBindings()
        .catch(() => ({ user: undefined }));
      return {
        ...page,
        defaults: {
          ...page.defaults,
          keySet:
            page.defaults.keySet && apiKeyMatchesService(user, page.defaults),
        },
      };
    },
    async connectKey(session, change) {
      return (
        (await hostedEndpointRefusal(change)) ??
        saveApiKey(session, change, true)
      );
    },
    async saveDefaults(session, change) {
      const local = (await shellProfile()) === 'local';
      return (
        (await refuseServiceWithoutKey({
          change,
          saved: await readShellInferenceDefaults(),
          stored: async () => {
            const { user, tenant } = await shellInference()
              .userResolver()
              .resolveBindings();
            return user ?? tenant;
          },
          configured: () =>
            local ? configuredConnection(process.env, change) : undefined,
          translate: session.translate,
        })) ?? inner.saveDefaults(session, change)
      );
    },
    // The service named on screen follows the key: there is one stored key. A
    // keyless local server gives way to it; any other mode stays as it is.
    async saveKey(session, change) {
      const refusal = await hostedEndpointRefusal(change);
      if (refusal) return refusal;
      const defaults = await readShellInferenceDefaults();
      const keyless =
        (await shellProfile()) === 'local' &&
        selectedKeylessLocalServer(defaults);
      const together = apiKeyWithService(
        change,
        keyless ? { defaultTier: defaults.defaultTier } : defaults,
      );
      return together
        ? saveApiKey(session, together, false)
        : inner.saveKey(session, change);
    },
    async testConnection(session, input) {
      if ((await shellProfile()) === 'cloud') return { ...NO_PROBES };
      return inner.testConnection(session, input);
    },
    async testCandidate(session, candidate) {
      if ((await shellProfile()) === 'cloud') return { ...NO_PROBES };
      return inner.testCandidate(session, candidate);
    },
    async discoverModels(session) {
      if ((await shellProfile()) === 'cloud') return { discovered: [] };
      return inner.discoverModels(session);
    },
  };
}

/**
 * The session the controller sees: the owner holds every right here. That is
 * the desktop's one-owner-one-deployment rule; hosted, the right is checked
 * against the SCOPE of each write by the host's `applicationScope`, so
 * `can: () => true` never reaches an app-scope row.
 */
export function ownerSession(owner: Principal): InferenceControllerSession {
  return { tenantId: owner.tenantId, userId: owner.id, can: () => true };
}

/**
 * Run `fn` as the verified owner of a SvelteKit request, inside the owner's
 * tenant context (the secret store, user resolver and preferences read the
 * ambient principal). Throws {@link PolicyError} (401 nobody, 403 not the
 * owner) before `fn` runs, so a refusal never reads a request body.
 */
export async function asOwner<T>(
  locals: {
    user?: { id?: unknown } | null;
    tenantId?: unknown;
    permissions?: unknown;
  },
  fn: (owner: Principal, session: InferenceControllerSession) => Promise<T>,
): Promise<T> {
  // The override resolver reads the database synchronously. Hosted, the
  // database is handed out only inside a tenant's context, so open it as the
  // request's own principal (nobody: the owner check below answers 401).
  const requester = principalFromLocals(locals);
  if (requester) await runAs(requester, () => getShellDb());
  const owner = await requireOwner(requester);
  return runAs(owner, () => fn(owner, ownerSession(owner)));
}
