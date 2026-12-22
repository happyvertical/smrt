import {
  resolveConfiguredAIProvider,
  tryResolveAIProviderConfig,
} from '@happyvertical/smrt-config';

/** The AI service a person chose in the host's settings. */
export interface AssistantService {
  provider?: string;
  /** Whether this configured connection belongs to that service. */
  accepts(connection: { provider?: string; baseUrl?: string }): boolean;
}

/**
 * The configured connection that may answer for `service`: the configuration's
 * own, or else the service's own key variable. `chosen` marks the latter.
 * `undefined` when only another service is configured. Throws
 * `AIProviderNotConfiguredError` when nothing is.
 */
export function configuredServiceConnection(service?: AssistantService) {
  const configured = resolveConfiguredAIProvider();
  if (!service || service.accepts(configured))
    return { connection: configured, chosen: false };
  const { env } = process;
  const chosen =
    !service.provider ||
    // Its key belongs to the address configured with it.
    configured.provider?.toLowerCase() === service.provider.toLowerCase() ||
    // The SDK would redirect or replace the key with these.
    env.HAVE_AI_BASE_URL?.trim() ||
    env.HAVE_AI_API_KEY?.trim()
      ? undefined
      : // No prefixes: a key that names no service is not known to be its own.
        tryResolveAIProviderConfig({
          explicit: { provider: service.provider },
          config: null,
          prefixes: [],
        });
  return chosen?.apiKey && service.accepts(chosen)
    ? { connection: chosen, chosen: true }
    : undefined;
}
