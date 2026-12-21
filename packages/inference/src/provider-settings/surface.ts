/**
 * Host-agnostic adapters for text-provider settings. Keys are stored only
 * through the user resolver (smrt-secrets, envelope encrypted), are never
 * returned, and reach only the endpoint they were saved for.
 */
import { createLogger } from '@happyvertical/logger';
import {
  INFERENCE_PRESETS,
  isInferencePresetId,
} from '@happyvertical/smrt-core';
import {
  createOperationSurface,
  type OperationContext,
  OperationError,
  type OperationSurface,
  type OperationSurfaceOptions,
} from '@happyvertical/smrt-core/operation-surface';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { inferenceProbeUrl, probeInferenceCandidate } from '../node.js';
import type { InferenceProviderConfig } from '../provider-config.js';
import {
  invalidateUserInferenceResolvers,
  type UserInferenceResolver,
} from '../resolver.js';
import { redactInferenceSecret } from '../settings/keys.js';
import {
  createInferenceEndpointPolicy,
  type InferenceEndpointPolicy,
  isInferenceVendorId,
  normalizeInferenceBaseUrl,
  VENDOR_BASE_URLS,
} from './endpoints.js';
import {
  INFERENCE_SETTINGS_OPERATIONS,
  type InferenceProviderTestResult,
  type InferenceProviderView,
  type InferenceSettingsOperationName,
  type InferenceSettingsView,
  OPENAI_COMPATIBLE_PROVIDER,
} from './operations.js';

const logger = createLogger({ level: 'info' });

/** Stored for a keyless server, so no environment key is ever borrowed. */
const KEYLESS = 'smrt-local';
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/;
const KEY = /^[\x21-\x7e]+$/;

export interface InferenceSettingsSurfaceOptions
  extends Pick<
    OperationSurfaceOptions<InferenceSettingsOperationName>,
    'permit' | 'around'
  > {
  /**
   * The resolver inference calls use (`createUserInferenceResolver` or
   * `createInferenceSettingsHost().userResolver()`), without a `principal`
   * override.
   */
  resolver: UserInferenceResolver;
  /** Operator-allowed OpenAI-compatible base URLs. Default: none. */
  allowedBaseUrls?: readonly string[];
  /** Test seam for the connection test. */
  fetch?: typeof fetch;
}

export type InferenceSettingsSurface =
  OperationSurface<InferenceSettingsOperationName>;

type Level = 'user' | 'tenant';
interface Stored {
  user?: InferenceProviderConfig;
  tenant?: InferenceProviderConfig;
}

const invalid = (message: string) => new OperationError('invalid', message);

/** The wire provider and endpoint a stored binding names. */
function endpointOf(config: InferenceProviderConfig) {
  if (config.preset) {
    if (!isInferencePresetId(config.preset)) return null;
    // Match the runtime binding: an explicit endpoint wins, otherwise use
    // the preset's default. An invalid explicit endpoint must fail closed.
    const baseUrl = normalizeInferenceBaseUrl(
      config.baseUrl ?? INFERENCE_PRESETS[config.preset].baseUrl,
    );
    const vendor = normalizeInferenceBaseUrl(VENDOR_BASE_URLS.openrouter);
    if (config.preset === 'openrouter' && baseUrl === vendor)
      return {
        choice: 'openrouter',
        wire: 'openai',
        baseUrl: VENDOR_BASE_URLS.openrouter,
      };
    return {
      choice: OPENAI_COMPATIBLE_PROVIDER,
      wire: 'openai',
      baseUrl,
    };
  }
  if (!config.provider) return null;
  const baseUrl = normalizeInferenceBaseUrl(config.baseUrl);
  const provider = config.provider;
  if (
    isInferenceVendorId(provider) &&
    baseUrl === normalizeInferenceBaseUrl(VENDOR_BASE_URLS[provider])
  )
    return { choice: provider, wire: provider, baseUrl };
  return {
    choice: provider === 'openai' ? OPENAI_COMPATIBLE_PROVIDER : provider,
    wire: provider,
    baseUrl,
  };
}

const hasKey = (config: InferenceProviderConfig) =>
  !!config.apiKey && config.apiKey !== KEYLESS;

function view(
  config: InferenceProviderConfig | undefined,
  policy: InferenceEndpointPolicy,
): InferenceProviderView | null {
  if (!config) return null;
  const endpoint = endpointOf(config);
  return {
    provider: endpoint?.choice ?? '',
    model: config.model ?? null,
    baseUrl:
      endpoint?.choice === OPENAI_COMPATIBLE_PROVIDER ? endpoint.baseUrl : null,
    hasApiKey: hasKey(config),
    usable: !!endpoint && policy.allows(endpoint.baseUrl, endpoint.wire),
    managed: config.source === 'hosted',
    off: config.mode === 'off',
  };
}

/** The endpoint a save names, or why it is refused. Names no value. */
function target(
  input: Record<string, unknown>,
  policy: InferenceEndpointPolicy,
): { baseUrl: string } | { reason: string } {
  const choice = String(input.provider);
  const model = String(input.model);
  // A key pasted into another field would be returned or audited.
  if (!MODEL.test(model) || redactInferenceSecret(model) !== model)
    return { reason: 'That is not a model name.' };
  const key = input.apiKey === undefined ? null : String(input.apiKey);
  if (key !== null && (!KEY.test(key) || key === KEYLESS))
    return { reason: 'That is not an API key.' };
  if (isInferenceVendorId(choice))
    return input.baseUrl === undefined
      ? { baseUrl: VENDOR_BASE_URLS[choice] }
      : { reason: 'That provider does not take a base URL.' };
  if (choice !== OPENAI_COMPATIBLE_PROVIDER || !policy.baseUrls.length)
    return { reason: 'That provider is not offered.' };
  const wanted = normalizeInferenceBaseUrl(input.baseUrl);
  return wanted && policy.baseUrls.includes(wanted)
    ? { baseUrl: wanted }
    : { reason: 'That base URL is not allowed by this application.' };
}

/** The config to store for one save. */
function nextConfig(
  input: Record<string, unknown>,
  current: InferenceProviderConfig | undefined,
  policy: InferenceEndpointPolicy,
): Record<string, unknown> {
  const checked = target(input, policy);
  if ('reason' in checked) throw invalid(checked.reason);
  const { baseUrl } = checked;
  const choice = String(input.provider);
  const model = String(input.model);
  const binding =
    choice === 'openrouter'
      ? { preset: choice, model }
      : {
          provider: isInferenceVendorId(choice) ? choice : 'openai',
          baseUrl,
          model,
        };

  // A stored key stays only with the endpoint it was saved for.
  const stored = current ? endpointOf(current) : null;
  const kept =
    current &&
    stored?.choice === choice &&
    normalizeInferenceBaseUrl(stored.baseUrl) ===
      normalizeInferenceBaseUrl(baseUrl)
      ? current.apiKey
      : undefined;
  const apiKey =
    (input.apiKey as string | undefined) ??
    kept ??
    (isInferenceVendorId(choice) ? undefined : KEYLESS);
  if (!apiKey) throw invalid('An API key is required.');
  return {
    ...binding,
    apiKey,
    // Tier bindings and a deliberate "off" survive a change of provider.
    ...(current?.tiers ? { tiers: current.tiers } : {}),
    ...(current?.mode === 'off' ? { mode: 'off' } : {}),
  };
}

export function createInferenceSettingsSurface(
  options: InferenceSettingsSurfaceOptions,
): InferenceSettingsSurface {
  const { resolver } = options;
  const policy = createInferenceEndpointPolicy(options.allowedBaseUrls);

  const unavailable = (error: unknown): OperationError => {
    // The class name only: a message may carry stored or submitted values.
    logger.error('Inference secret storage failed', {
      errorName: error instanceof Error ? error.name : typeof error,
    });
    return new OperationError(
      'unavailable',
      'Secret storage is not available. Ask the operator to check it.',
    );
  };

  /** The caller's own stored layers, read fresh in their tenant context. */
  const read = async (userId: string | null, tenantId: string) => {
    resolver.invalidate({ tenantId });
    let map: Awaited<ReturnType<UserInferenceResolver['resolveBindings']>>;
    try {
      map = await resolver.resolveBindings({ redact: false });
    } catch (error) {
      throw unavailable(error);
    }
    // Fail closed if the resolver acts for anyone else.
    if (map.tenantId !== tenantId || (map.userId ?? null) !== userId)
      throw new OperationError('forbidden', 'The identity does not match.');
    return {
      user: map.user as InferenceProviderConfig | undefined,
      tenant: map.tenant as InferenceProviderConfig | undefined,
    } satisfies Stored;
  };

  const settingsView = (stored: Stored): InferenceSettingsView => {
    const mine = view(stored.user, policy);
    const tenant = view(stored.tenant, policy);
    const mode = stored.user?.mode ?? stored.tenant?.mode;
    return {
      providers: policy.choices(),
      mine,
      tenant,
      effective:
        mode === 'off'
          ? 'off'
          : mine?.provider
            ? 'mine'
            : tenant?.provider
              ? 'tenant'
              : 'application',
    };
  };

  const test = async (
    config: InferenceProviderConfig | undefined,
  ): Promise<InferenceProviderTestResult> => {
    const endpoint = config ? endpointOf(config) : null;
    if (!config || !endpoint)
      throw new OperationError('not_found', 'No provider is saved.');
    if (!endpoint.baseUrl || !policy.allows(endpoint.baseUrl, endpoint.wire))
      throw invalid('That endpoint is not allowed by this application.');
    // Vendors list models under a versioned path their SDK adds itself.
    const probeBase =
      endpoint.choice === 'anthropic' || endpoint.choice === 'gemini'
        ? inferenceProbeUrl({ provider: endpoint.wire })?.replace(
            /\/models$/,
            '',
          )
        : endpoint.baseUrl;
    const apiKey = hasKey(config) ? config.apiKey : undefined;
    const result = await probeInferenceCandidate(
      {
        provider: endpoint.wire,
        baseUrl: probeBase,
        ...(config.model ? { model: config.model } : {}),
        ...(apiKey ? { apiKey } : {}),
      },
      { env: {}, ...(options.fetch ? { fetch: options.fetch } : {}) },
    );
    return {
      reachable: result.reachable,
      status: result.status ?? null,
      durationMs: result.durationMs,
      detail: redactInferenceSecret(result.detail, apiKey),
    };
  };

  const run = async (
    name: InferenceSettingsOperationName,
    context: OperationContext,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const { tenantId } = context;
    const userId = context.actor.type === 'user' ? context.actor.id : null;
    const level: Level = name.endsWith('Mine') ? 'user' : 'tenant';
    if (name !== 'get' && level === 'user' && userId === null)
      throw new OperationError(
        'forbidden',
        'Only a person has their own provider.',
      );
    return withTenant({ tenantId, ...(userId ? { userId } : {}) }, async () => {
      const stored = await read(userId, tenantId);
      if (name === 'get') return { ...settingsView(stored) };
      const current = stored[level];
      if (name === 'testMine' || name === 'testTenant')
        return { ...(await test(current)) };
      if (current?.source === 'hosted')
        throw new OperationError(
          'conflict',
          'This provider is managed by the platform.',
        );
      const next = name.startsWith('set')
        ? nextConfig(input, current, policy)
        : null;
      try {
        if (next) await resolver.write(level, next);
        else await resolver.remove(level);
      } catch (error) {
        throw unavailable(error);
      } finally {
        invalidateUserInferenceResolvers({ tenantId });
      }
      return { ...settingsView(await read(userId, tenantId)) };
    });
  };

  return createOperationSurface<InferenceSettingsOperationName>({
    operations: INFERENCE_SETTINGS_OPERATIONS,
    permit: options.permit,
    around: options.around,
    validate: (name, input) => {
      if (name !== 'setMine' && name !== 'setTenant') return null;
      const checked = target(input, policy);
      return 'reason' in checked ? checked.reason : null;
    },
    onUnexpected: (failure) =>
      logger.error('Inference settings operation failed', failure),
    run,
  });
}
