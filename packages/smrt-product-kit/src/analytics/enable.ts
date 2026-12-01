import {
  createBrowserAnalytics,
  createMatomoProvider,
  resolveBrowserAnalyticsConfig,
  safeRoutePath,
} from '@happyvertical/smrt-analytics/browser';
import { type ProductEnv, readEnvValue } from '../env.js';

/** The variables the `analytics` binding provides. Nothing else drives this. */
export const MATOMO_URL_VARIABLE = 'MATOMO_URL';
export const MATOMO_SITE_ID_VARIABLE = 'MATOMO_SITE_ID';

export interface MatomoSettings {
  baseUrl: string;
  siteId: string;
}

/**
 * Read the two binding variables. Browsers only see public variables, so
 * `PUBLIC_MATOMO_URL` / `PUBLIC_MATOMO_SITE_ID` are accepted as the same
 * settings. Either one unset or blank means analytics is off (null).
 */
export function resolveMatomoSettings(env: ProductEnv): MatomoSettings | null {
  const baseUrl =
    readEnvValue(env, MATOMO_URL_VARIABLE) ??
    readEnvValue(env, `PUBLIC_${MATOMO_URL_VARIABLE}`);
  const siteId =
    readEnvValue(env, MATOMO_SITE_ID_VARIABLE) ??
    readEnvValue(env, `PUBLIC_${MATOMO_SITE_ID_VARIABLE}`);
  return baseUrl && siteId ? { baseUrl, siteId } : null;
}

/**
 * For a server `load`: the two variables to hand to the browser as page data
 * (the browser cannot read the server environment). Empty when unset.
 */
export function publicAnalyticsVariables(env: ProductEnv): ProductEnv {
  const settings = resolveMatomoSettings(env);
  return settings
    ? {
        [MATOMO_URL_VARIABLE]: settings.baseUrl,
        [MATOMO_SITE_ID_VARIABLE]: settings.siteId,
      }
    : {};
}

export interface KitAnalytics {
  /** True when both variables were set and valid, and a browser is present. */
  enabled: boolean;
  /**
   * Report a page view for a route template such as `/blog/[slug]`. Anything
   * else (absolute or off-origin URLs, query strings, fragments) is refused.
   */
  pageview(routeTemplate: string | null): boolean;
  dispose(): void;
}

export interface EnableAnalyticsOptions {
  /** Environment holding `MATOMO_URL` and `MATOMO_SITE_ID` (or `PUBLIC_` forms). */
  env: ProductEnv;
  /**
   * SvelteKit's `afterNavigate` (or any `(callback) => void` that runs the
   * callback on each client navigation, including the first). Call
   * `enableAnalytics` during component initialisation, as it requires.
   */
  afterNavigate: (callback: () => void) => void;
  /** The current route template: `() => page.route.id`. Never a pathname. */
  routeId: () => string | null | undefined;
  /** SvelteKit's `dev`. Development reports nothing unless allowed by the env. */
  development?: boolean;
  /** Transport injection for tests; production uses browser `fetch`. */
  fetch?: typeof fetch;
}

const NOOP: KitAnalytics = {
  enabled: false,
  pageview: () => false,
  dispose() {},
};

/**
 * One call to switch page-view analytics on, with no per-app tracker code.
 * Declare optional public variables with `defineEnvVars` in `src/env.ts` first
 * (`public: true`, `schema: (value) => value`), as shown in the package README:
 *
 * ```svelte
 * <script>
 *   import { afterNavigate } from '$app/navigation';
 *   import { page } from '$app/state';
 *   import * as env from '$app/env/public';
 *   import { dev } from '$app/env';
 *   import { enableAnalytics } from '@happyvertical/smrt-product-kit/analytics';
 *   enableAnalytics({ env, afterNavigate, routeId: () => page.route.id, development: dev });
 * </script>
 * ```
 *
 * With either variable unset (or outside a browser) it does nothing and never
 * registers a navigation hook. Pages are static route templates; the visitor's
 * path, query and fragment are never read.
 */
export function enableAnalytics(options: EnableAnalyticsOptions): KitAnalytics {
  const settings = resolveMatomoSettings(options.env);
  if (!settings || typeof window === 'undefined') return NOOP;

  // Map the binding variables onto the existing browser analytics contract;
  // both being set is what switches the kit on.
  const config = resolveBrowserAnalyticsConfig(
    {
      PUBLIC_ANALYTICS_ENABLED: 'true',
      PUBLIC_MATOMO_URL: settings.baseUrl,
      PUBLIC_MATOMO_SITE_ID: settings.siteId,
      PUBLIC_ANALYTICS_ALLOW_DEVELOPMENT: readEnvValue(
        options.env,
        'PUBLIC_ANALYTICS_ALLOW_DEVELOPMENT',
      ),
    },
    { development: options.development ?? false },
  );
  if (!config.enabled) return NOOP;

  const analytics = createBrowserAnalytics({
    enabled: true,
    development: config.development,
    allowDevelopment: config.allowDevelopment,
    provider: createMatomoProvider({
      baseUrl: config.baseUrl,
      siteId: config.siteId,
      fetch: options.fetch,
    }),
  });

  const pageview = (routeTemplate: string | null): boolean => {
    const path = routeTemplate ? safeRoutePath(routeTemplate) : null;
    // A route template is a bare path: no scheme or host, query or fragment.
    if (!path || path.startsWith('//') || /[?#]/.test(path)) return false;
    return analytics.pageview({ url: path });
  };

  options.afterNavigate(() => {
    pageview(options.routeId() ?? null);
  });

  return { enabled: true, pageview, dispose: () => analytics.dispose() };
}
