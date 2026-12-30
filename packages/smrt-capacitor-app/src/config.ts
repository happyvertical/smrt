/**
 * Config builder for bundled Capacitor apps (#6569, slice U1).
 *
 * Produces a plain Capacitor-compatible configuration object with fail-closed
 * defaults for `production` and `staging` bundled builds: no `server.url`, no
 * cleartext traffic, no mixed content, no WebView debugging in production, and
 * native cookie/HTTP bridges disabled so bearer authentication stays explicit.
 */

export type BundledAppEnvironment = 'production' | 'staging' | 'development';

/** Structural Capacitor config shape (keeps `@capacitor/cli` optional). */
export interface BundledCapacitorConfig {
  appId: string;
  appName: string;
  webDir: string;
  appendUserAgent?: string;
  server: {
    url?: string;
    appStartPath?: string;
    cleartext: boolean;
    androidScheme: 'https' | 'http';
    allowNavigation: string[];
  };
  android: {
    allowMixedContent: boolean;
    webContentsDebuggingEnabled: boolean;
  };
  plugins: Record<string, Record<string, unknown>>;
}

/** Embedded metadata read by the Node-only validator (`./validate`). */
export interface SmrtBundledAppPluginConfig {
  environment: BundledAppEnvironment;
  apiBaseUrl: string;
  allowedPlugins: string[];
  allowedPermissions: string[];
  mode: 'bundled' | 'dev-server';
  [key: string]: unknown;
}

/** Input options for {@link defineBundledAppConfig}. */
export interface BundledAppConfigOptions {
  /** Reverse-domain Android application ID, e.g. `com.example.fieldapp`. */
  appId: string;
  /** Display name shown on the device launcher. */
  appName: string;
  /** Build environment controlling security invariants. */
  environment: BundledAppEnvironment;
  /** Base URL of the API server the bundled app calls over HTTPS. */
  apiBaseUrl: string;
  /** Directory containing the built static web app (default: `'www'`). */
  webDir?: string;
  /** Optional start path inside the bundled web directory (e.g. `'/app/'`). */
  appStartPath?: string;
  /** Optional WebView user-agent suffix (routing hint only, never auth). */
  appendUserAgent?: string;
  /**
   * Hostnames allowed to load inside the WebView (no scheme, path, port, or
   * wildcard `*`). Defaults to `[new URL(apiBaseUrl).hostname]`.
   */
  allowedNavigation?: readonly string[];
  /** Optional live-reload server URL, permitted ONLY in `development`. */
  serverUrl?: string;
  /** Permit loopback `http://` URLs in `development` only (default: `false`). */
  allowLocalHttp?: boolean;
  /** Enable WebView remote debugging in `development`/`staging` only (default: `false`). */
  debugWebView?: boolean;
  /** Declared Capacitor plugin names permitted in this shell. */
  allowedPlugins?: readonly string[];
  /** Declared Android manifest permission names permitted in this shell. */
  allowedPermissions?: readonly string[];
  /** Additional plugin configurations merged into `plugins`. */
  plugins?: Record<string, Record<string, unknown>>;
}

const VALID_APP_ID = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/u;
const VALID_ENVIRONMENTS: readonly BundledAppEnvironment[] = [
  'production',
  'staging',
  'development',
];
const VALID_HOST =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/iu;

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]'
  );
}

/** Return `true` if `appId` is a valid reverse-domain Android application ID. */
export function isValidAppId(appId: string): boolean {
  return VALID_APP_ID.test(appId);
}

function validateUrl(raw: string, label: string, allowLocalHttp: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new TypeError(`${label} must be a valid absolute URL: ${raw}`);
  }
  if (parsed.username || parsed.password) {
    throw new TypeError(`${label} must not contain credentials`);
  }
  if (parsed.search || parsed.hash) {
    throw new TypeError(`${label} must not contain query or hash components`);
  }
  const scheme = parsed.protocol.toLowerCase();
  if (scheme === 'https:') return parsed;
  if (scheme === 'http:' && allowLocalHttp && isLoopbackHost(parsed.hostname)) {
    return parsed;
  }
  throw new TypeError(
    `${label} must use https (cleartext is forbidden): ${raw}`,
  );
}

function normalizeHostList(hosts: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of hosts) {
    const host = raw.trim().toLowerCase();
    if (
      !host ||
      host.includes('*') ||
      host.includes('/') ||
      host.includes(':')
    ) {
      throw new TypeError(
        `Invalid allowedNavigation hostname: ${JSON.stringify(raw)}`,
      );
    }
    if (!VALID_HOST.test(host) && !/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(host)) {
      throw new TypeError(
        `Invalid allowedNavigation hostname: ${JSON.stringify(raw)}`,
      );
    }
    out.add(host);
  }
  return [...out];
}

function normalizeStringList(values: readonly string[] | undefined): string[] {
  if (!values) return [];
  const out = new Set<string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed) out.add(trimmed);
  }
  return [...out].sort();
}

function normalizeStartPath(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    throw new TypeError(`appStartPath must start with a single '/': ${raw}`);
  }
  return trimmed;
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

/**
 * Build a validated Capacitor configuration for a bundled mobile shell (#6569).
 *
 * Throws `TypeError` immediately if any security invariant is violated (invalid
 * `appId`, `server.url` in `production`/`staging`, cleartext URLs, wildcard
 * navigation hosts, or WebView debugging enabled in `production`).
 */
export function defineBundledAppConfig(
  options: BundledAppConfigOptions,
): BundledCapacitorConfig {
  if (!isValidAppId(options.appId)) {
    throw new TypeError(
      `Invalid appId ${JSON.stringify(options.appId)}; expected a reverse-domain identifier such as com.example.fieldapp.`,
    );
  }
  const appName = options.appName.trim();
  if (!appName) {
    throw new TypeError('appName must be a non-empty string.');
  }
  if (!VALID_ENVIRONMENTS.includes(options.environment)) {
    throw new TypeError(
      `environment must be one of ${VALID_ENVIRONMENTS.join(', ')}; got ${JSON.stringify(options.environment)}.`,
    );
  }
  const isDev = options.environment === 'development';
  const allowLocalHttp = isDev && options.allowLocalHttp === true;
  const apiUrl = validateUrl(options.apiBaseUrl, 'apiBaseUrl', allowLocalHttp);
  const apiBaseUrl = `${apiUrl.origin}${trimTrailingSlashes(apiUrl.pathname)}`;

  const rawServerUrl = options.serverUrl?.trim();
  if (rawServerUrl && !isDev) {
    throw new TypeError(
      `serverUrl is forbidden in ${options.environment} builds; bundled release builds must serve local assets only.`,
    );
  }
  const serverUrl = rawServerUrl
    ? validateUrl(rawServerUrl, 'serverUrl', allowLocalHttp).toString()
    : undefined;

  if (options.environment === 'production' && options.debugWebView === true) {
    throw new TypeError('debugWebView must be false in production builds.');
  }

  const hosts = normalizeHostList(
    options.allowedNavigation ?? [
      apiUrl.hostname,
      ...(serverUrl ? [new URL(serverUrl).hostname] : []),
    ],
  );
  if (serverUrl) {
    const serverHost = new URL(serverUrl).hostname.toLowerCase();
    if (!hosts.includes(serverHost)) hosts.push(serverHost);
  }

  const webDir = (options.webDir ?? 'www').trim() || 'www';
  const appStartPath = normalizeStartPath(options.appStartPath);
  const allowedPlugins = normalizeStringList(options.allowedPlugins);
  const allowedPermissions = normalizeStringList(options.allowedPermissions);

  const metaPlugin: SmrtBundledAppPluginConfig = {
    environment: options.environment,
    apiBaseUrl,
    allowedPlugins,
    allowedPermissions,
    mode: serverUrl ? 'dev-server' : 'bundled',
  };

  return {
    appId: options.appId,
    appName,
    webDir,
    ...(options.appendUserAgent
      ? { appendUserAgent: options.appendUserAgent }
      : {}),
    server: {
      ...(serverUrl
        ? { url: serverUrl }
        : appStartPath
          ? { appStartPath }
          : {}),
      cleartext:
        allowLocalHttp &&
        (apiUrl.protocol === 'http:' ||
          serverUrl?.startsWith('http:') === true),
      androidScheme: 'https',
      allowNavigation: hosts,
    },
    android: {
      allowMixedContent: false,
      webContentsDebuggingEnabled: isDev
        ? options.debugWebView === true
        : options.environment === 'staging' && options.debugWebView === true,
    },
    plugins: {
      ...options.plugins,
      // Bundled apps call the API with explicit bearer headers over plain fetch.
      CapacitorHttp: { enabled: false },
      CapacitorCookies: { enabled: false },
      SmrtBundledApp: metaPlugin,
    },
  };
}
