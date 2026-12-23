/**
 * Which endpoints a tenant or user may make the server call (#6018). A tenant
 * never types an address the server then connects to: the choices are the
 * vendors' own public endpoints plus the exact base URLs the application
 * operator lists. No DNS preflight stands in for this, because the provider
 * SDKs resolve names and follow redirects themselves.
 */
import { INFERENCE_PRESETS } from '@happyvertical/smrt-core';
import { trimTrailingSlashes } from '../base-url.js';
import type { UserInferenceResolver } from '../resolver.js';
import {
  type InferenceProviderChoice,
  OPENAI_COMPATIBLE_PROVIDER,
} from './operations.js';

/** The base URL each vendor choice is stored with (its SDK's own). */
export const VENDOR_BASE_URLS = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  openrouter: INFERENCE_PRESETS.openrouter.baseUrl,
} as const;

export type InferenceVendorId = keyof typeof VENDOR_BASE_URLS;

const LABELS: Record<InferenceVendorId, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  openrouter: 'OpenRouter',
};

export const isInferenceVendorId = (id: string): id is InferenceVendorId =>
  Object.hasOwn(VENDOR_BASE_URLS, id);

/** One spelling of an endpoint, or null if it can never be allowed. */
export function normalizeInferenceBaseUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    if (
      (url.protocol !== 'https:' && url.protocol !== 'http:') ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    return `${url.origin}${trimTrailingSlashes(url.pathname)}`;
  } catch {
    return null;
  }
}

export interface InferenceEndpointPolicy {
  /** Operator-allowed OpenAI-compatible base URLs. */
  baseUrls: readonly string[];
  /**
   * Whether stored settings may connect `provider` to `baseUrl`. A vendor
   * provider uses its own endpoint; only the OpenAI wire also takes the
   * operator's listed base URLs (and OpenRouter's, which its preset uses).
   */
  allows(baseUrl: unknown, provider: unknown): boolean;
  choices(): InferenceProviderChoice[];
}

export function createInferenceEndpointPolicy(
  allowedBaseUrls: readonly string[] = [],
): InferenceEndpointPolicy {
  const baseUrls = allowedBaseUrls.map((value) => {
    const normalized = normalizeInferenceBaseUrl(value);
    // An operator mistake, so say which entry.
    if (!normalized)
      throw new TypeError(
        'allowedBaseUrls entries must be http(s) URLs without credentials, query or fragment',
      );
    return normalized;
  });
  const operator = new Set(baseUrls);
  const vendor = (id: InferenceVendorId) =>
    normalizeInferenceBaseUrl(VENDOR_BASE_URLS[id]) as string;
  return {
    baseUrls,
    allows(baseUrl, provider) {
      const normalized = normalizeInferenceBaseUrl(baseUrl);
      if (normalized === null || typeof provider !== 'string' || !provider)
        return false;
      if (provider === 'openai')
        return (
          normalized === vendor('openai') ||
          normalized === vendor('openrouter') ||
          operator.has(normalized)
        );
      if (isInferenceVendorId(provider)) return normalized === vendor(provider);
      return operator.has(normalized);
    },
    choices() {
      const choices: InferenceProviderChoice[] = (
        Object.keys(VENDOR_BASE_URLS) as InferenceVendorId[]
      ).map((id) => ({ id, label: LABELS[id], requiresApiKey: true }));
      if (baseUrls.length)
        choices.push({
          id: OPENAI_COMPATIBLE_PROVIDER,
          label: 'OpenAI-compatible',
          requiresApiKey: false,
          baseUrls: [...baseUrls],
        });
      return choices;
    },
  };
}

/**
 * Re-check the policy when a stored user or tenant binding is used, so one
 * written by another path, or before the operator narrowed the list, is not
 * called. Application config and override rows are the operator's own and are
 * not re-checked.
 * Register the returned resolver:
 * `registerUserInferenceResolver(guardInferenceEndpoints(resolver, urls))`.
 */
export function guardInferenceEndpoints(
  resolver: UserInferenceResolver,
  allowedBaseUrls: readonly string[] = [],
  options: {
    /** The operator's hosted gateway endpoints; never offered as choices. */
    hostedBaseUrls?: readonly string[];
  } = {},
): UserInferenceResolver {
  const policy = createInferenceEndpointPolicy(allowedBaseUrls);
  const hosted = new Set(
    createInferenceEndpointPolicy(options.hostedBaseUrls).baseUrls,
  );
  return {
    ...resolver,
    async resolve(request, context) {
      const resolution = await resolver.resolve(request, context);
      // Only stored user and tenant bindings report these modes.
      if (
        !resolution ||
        resolution.unavailable ||
        (resolution.mode !== 'byo' &&
          resolution.mode !== 'local' &&
          resolution.mode !== 'hosted')
      )
        return resolution;
      const { baseUrl, provider } = resolution.target;
      const normalized = normalizeInferenceBaseUrl(baseUrl);
      // A stored `hosted` label is not proof: the endpoint must be one too.
      if (
        (resolution.mode === 'hosted' &&
          normalized !== null &&
          hosted.has(normalized)) ||
        policy.allows(baseUrl, provider)
      )
        return resolution;
      return {
        tierResolved: resolution.tierResolved,
        target: {},
        via: 'resolver',
        mode: 'off',
        unavailable: 'unconfigured',
      };
    },
  };
}
