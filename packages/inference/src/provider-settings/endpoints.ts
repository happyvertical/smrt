/**
 * Which endpoints a tenant or user may make the server call (#6018). A tenant
 * never types an address the server then connects to: the choices are the
 * vendors' own public endpoints plus the exact base URLs the application
 * operator lists. No DNS preflight stands in for this, because the provider
 * SDKs resolve names and follow redirects themselves.
 */
import { INFERENCE_PRESETS } from '@happyvertical/smrt-core';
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
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export interface InferenceEndpointPolicy {
  /** Operator-allowed OpenAI-compatible base URLs. */
  baseUrls: readonly string[];
  /** Whether stored settings may connect to `baseUrl`. */
  allows(baseUrl: unknown): boolean;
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
  const allowed = new Set([
    ...Object.values(VENDOR_BASE_URLS).map(
      (url) => normalizeInferenceBaseUrl(url) as string,
    ),
    ...baseUrls,
  ]);
  return {
    baseUrls,
    allows(baseUrl) {
      const normalized = normalizeInferenceBaseUrl(baseUrl);
      return normalized !== null && allowed.has(normalized);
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
 * Re-check the policy when a stored binding is used, so a row written by
 * another path, or before the operator narrowed the list, is not called.
 * Register the returned resolver:
 * `registerUserInferenceResolver(guardInferenceEndpoints(resolver, urls))`.
 */
export function guardInferenceEndpoints(
  resolver: UserInferenceResolver,
  allowedBaseUrls: readonly string[] = [],
): UserInferenceResolver {
  const policy = createInferenceEndpointPolicy(allowedBaseUrls);
  return {
    ...resolver,
    async resolve(request, context) {
      const resolution = await resolver.resolve(request, context);
      // Only stored user and tenant bindings report these modes.
      if (
        !resolution ||
        resolution.unavailable ||
        (resolution.mode !== 'byo' && resolution.mode !== 'local') ||
        policy.allows(resolution.target.baseUrl)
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
