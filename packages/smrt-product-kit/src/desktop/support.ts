/**
 * Report a problem from a desktop app. The app talks to a hosted relay: a
 * product backend that mounts the kit's `./support` routes and holds the Work
 * secret. This client has no option for a secret, signing key or product key,
 * and sends none; the only credential on the wire is the guest token the relay
 * itself minted.
 */
import type { SupportCategory } from '@happyvertical/smrt-support-contract';
import {
  createMemoryTokenStore,
  createSupportApi,
  type SubmitSupportInput,
  type SupportApi,
  type SupportMedia,
  type TokenStore,
} from '../svelte/api.js';
import type { UpdateAwareness } from './update.js';

export interface DesktopSupportOptions {
  /**
   * Origin of the hosted relay, e.g. `https://relay.example.test`. Must be
   * https (http only for localhost), with no credentials, query or fragment.
   */
  relayUrl: string;
  /** Where the relay mounted the kit's routes. Default `/api/support`. */
  basePath?: string;
  /** Default: global `fetch`. */
  fetch?: typeof fetch;
  /** Where the relay's guest token is kept. Default: memory only. */
  tokenStore?: TokenStore;
  /** Adds app version, platform and update status to every report. */
  update?: UpdateAwareness;
}

export interface DesktopReportInput {
  category: SupportCategory;
  description: string;
  subject?: string;
  screenshot?: SupportMedia;
  /** Extra non-identifying fields, shown to the person before sending. */
  extra?: Record<string, unknown>;
}

export interface DesktopSupport {
  report(input: DesktopReportInput): ReturnType<SupportApi['submit']>;
  api: SupportApi;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Validate the relay origin and return it without a trailing slash. */
export function normalizeRelayUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Desktop support relayUrl is not a valid URL');
  }
  const secure =
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
  if (!secure) {
    throw new Error('Desktop support relayUrl must be https');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(
      'Desktop support relayUrl must not carry credentials, a query or a fragment',
    );
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export function createDesktopSupport(
  options: DesktopSupportOptions,
): DesktopSupport {
  const relay = normalizeRelayUrl(options.relayUrl);
  const basePath = (options.basePath ?? '/api/support').replace(/\/+$/, '');
  const api = createSupportApi({
    basePath: `${relay}${basePath.startsWith('/') ? '' : '/'}${basePath}`,
    fetch: options.fetch,
    tokenStore: options.tokenStore ?? createMemoryTokenStore(),
    allowGuest: true,
  });

  return {
    api,
    report(input: DesktopReportInput) {
      const app = options.update?.diagnostics();
      const payload: SubmitSupportInput = {
        category: input.category,
        description: input.description,
        ...(input.subject ? { subject: input.subject } : {}),
        ...(input.screenshot ? { screenshot: input.screenshot } : {}),
        ...(app
          ? {
              clientInfo: { version: app.appVersion, platform: app.platform },
              diagnostics: {
                app,
                ...(input.extra ? { product: input.extra } : {}),
              },
            }
          : input.extra
            ? { diagnostics: { product: input.extra } }
            : {}),
      };
      return api.submit(payload);
    },
  };
}
