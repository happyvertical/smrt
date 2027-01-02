import { createPublicKey } from 'node:crypto';
import { parsePublicKey } from '../../wrapper/scripts/minisign.mjs';
import { deepFreeze } from '../internal/freeze.js';
import {
  isBundleId,
  isDisplayText,
  isEnvPrefix,
  isLoopbackRoute,
  isPortablePath,
  isRelayUrl,
  isSlug,
  isValidText,
  vaultRelayOrigin,
} from '../internal/grammar.js';
import {
  hasClosedKeys,
  isRecord,
  parseStrictJson,
} from '../internal/strict-json.js';
import { type DisabledGroup, isPackagePattern } from './graph.js';
import { isSafeName, readRegularText, type TreeFs } from './paths.js';
import { isSecretName } from './prune.js';
import type { AcknowledgedImport } from './scan-imports.js';
import { isSupportedTarget, type TargetTriple } from './targets.js';
import { BundleTreeError, MAX_ERROR_SUBJECTS } from './tree-errors.js';

/**
 * The product's desktop configuration, `smrt-desktop.json` at the
 * application root (design 4.2). One strict-JSON document with a closed
 * schema: unknown keys, duplicate keys, wrong types and out-of-grammar values
 * are rejected, and no error message echoes a value.
 *
 * ```json
 * {
 *   "version": 1,
 *   "productId": "smrt-start",
 *   "bundleId": "com.happyvertical.smrt-start",
 *   "displayName": "SMRT Start",
 *   "bridge": { "envPrefix": "SMRT_START", "mcpPath": "/api/mcp" },
 *   "sidecar": { "healthRoute": "/api/_runtime/health", "dataDirectory": "runtime" },
 *   "features": { "default": [], "custom": {} },
 *   "exclude": [],
 *   "maxSizeMB": 350,
 *   "workerBundle": false,
 *   "shellPackages": [],
 *   "relay": { "url": "wss://relay.example/" },
 *   "vault": { "url": "https://vault.example" },
 *   "nativeExceptions": [],
 *   "requiredNativePackages": {},
 *   "acknowledgedDynamicImports": []
 * }
 * ```
 */

export const PRODUCT_CONFIG_FILE = 'smrt-desktop.json';
export const PRODUCT_CONFIG_MAX_BYTES = 64 * 1024;

export const DEFAULT_SIDECAR_ARGS: readonly string[] = Object.freeze([
  'app/build/index.js',
]);
export const DEFAULT_HEALTH_ROUTE = '/api/_runtime/health';
export const DEFAULT_DATA_DIRECTORY = 'runtime';

// ---------------------------------------------------------------------------
// Feature catalog
// ---------------------------------------------------------------------------

export interface FeatureDefinition {
  readonly description: string;
  /** Package names or `*` patterns removed unless the feature is enabled. */
  readonly packages: readonly string[];
  /** False for the build toolchain, which a production bundle never carries. */
  readonly enableable: boolean;
}

/**
 * Built-in feature catalog. Everything in a feature is excluded unless the
 * feature is enabled. A product may add features (`features.custom`) but not
 * redefine these.
 */
export const FEATURE_CATALOG: Readonly<Record<string, FeatureDefinition>> =
  deepFreeze({
    toolchain: {
      description: 'Build toolchain that must never ship in a runtime bundle',
      packages: [
        'vite',
        'rolldown',
        '@rolldown/*',
        'esbuild',
        '@esbuild/*',
        'lightningcss*',
        'typescript',
        'tsx',
        // Compile-time only. `@oxc-project/runtime` is NOT here: it holds the
        // decorator helpers that compiled SMRT models import at run time.
        'oxc-*',
        '@oxc-parser/*',
        '@oxc-transform/*',
        '@oxc-resolver/*',
        '@oxc-minify/*',
        '@oxc-project/types',
        '@types/*',
      ],
      enableable: false,
    },
    'google-apis': {
      description: 'Google API client libraries',
      packages: ['googleapis', 'googleapis-common'],
      enableable: true,
    },
    duckdb: {
      description: 'DuckDB engine and its native bindings',
      packages: ['@duckdb/*'],
      enableable: true,
    },
    'vector-sqlite': {
      description: 'SQLite vector search extension',
      packages: ['sqlite-vss*'],
      enableable: true,
    },
    images: {
      description: 'Image processing, vision models and SVG rendering',
      packages: [
        '@happyvertical/images',
        'sharp',
        '@img/*',
        '@resvg/*',
        '@mediapipe/*',
        'jimp',
        '@jimp/*',
        'satori',
      ],
      enableable: true,
    },
    'ai-providers': {
      description: 'All cloud AI provider SDKs (the three below together)',
      packages: ['@google/genai', 'openai', '@anthropic-ai/sdk'],
      enableable: true,
    },
    'ai-anthropic': {
      description: 'Anthropic SDK (Claude), one of ai-providers',
      packages: ['@anthropic-ai/sdk'],
      enableable: true,
    },
    'ai-openai': {
      description: 'OpenAI SDK, one of ai-providers',
      packages: ['openai'],
      enableable: true,
    },
    'ai-google': {
      description: 'Google Gemini SDK, one of ai-providers',
      packages: ['@google/genai'],
      enableable: true,
    },
    browser: {
      description:
        'Browser automation (installed only by an explicit product opt-in)',
      packages: [
        '@happyvertical/spider',
        'crawlee',
        '@crawlee/*',
        '@happyvertical/browser',
        'playwright',
        'playwright-core',
        'puppeteer*',
        '@puppeteer/*',
      ],
      enableable: true,
    },
    documents: {
      description: 'Document extraction and parsing',
      packages: [
        '@happyvertical/documents',
        '@kreuzberg/*',
        'kreuzberg',
        'officeparser',
      ],
      enableable: true,
    },
    'local-ml': {
      description: 'Local transformer models and ONNX runtimes',
      packages: [
        '@huggingface/transformers',
        '@xenova/transformers',
        '@mlc-ai/web-llm',
        '@mlc-ai/web-runtime',
        'onnxruntime-*',
      ],
      enableable: true,
    },
    ocr: {
      description: 'Optical character recognition',
      packages: [
        '@happyvertical/ocr',
        '@gutenye/ocr-models',
        'tesseract.js*',
        'onnxruntime-*',
      ],
      enableable: true,
    },
    pdf: {
      description: 'PDF processing',
      // The PDF reader imports the small OCR package when it loads, even with
      // OCR off. The engines and models stay with the `ocr` feature.
      packages: ['@happyvertical/pdf', '@happyvertical/ocr', 'pdfjs-dist'],
      enableable: true,
    },
  });

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface NativeException {
  /** Glob under `app/node_modules`; matching files are deleted, never shipped. */
  readonly path: string;
  readonly reason: string;
}

/** Private PDF routing. Exact segments; :id matches one ASCII identifier. */
export interface PrivateDocumentsPolicy {
  readonly routes: readonly string[];
}

/** The product's relay for phone access, handed to the app shell. */
export interface ProductRelay {
  /** The relay's own URL, for example `wss://relay.example/`. */
  readonly url: string;
  /**
   * A private CA's certificate: a portable app-relative `.crt` or `.cer` path
   * that is also listed in `runtimeFiles`.
   */
  readonly caFile?: string;
}

/** The product's vault backup relay, handed to the app shell. */
export interface ProductVault {
  /** The relay's origin, for example `https://vault.example`. */
  readonly url: string;
}

/** The product's hosted service, where an owner may connect this computer. */
export interface ProductServiceAccount {
  /** The service's origin, for example `https://service.example`. */
  readonly origin: string;
  /** Keys that sign what a plan includes: key id to Ed25519 SPKI PEM. */
  readonly entitlementKeys: Readonly<Record<string, string>>;
}

/** Native window preference; unsupported platforms always remain opaque. */
export interface ProductTheme {
  readonly preset?: string;
  readonly palette?: string;
  readonly scheme?: 'system' | 'light' | 'dark';
  readonly density?: 'comfortable' | 'compact';
  readonly windowMaterial: 'none' | 'auto' | 'vibrancy' | 'mica' | 'acrylic';
}

export interface ProductConfig {
  /** Bundle the Apple Foundation Models helper for the macOS arm64 target. */
  readonly appleFoundationModels?: boolean;
  readonly cloudOrigin?: string;
  readonly privateDocuments?: PrivateDocumentsPolicy;
  /** Absent: the app shell is configured with no relay. */
  readonly relay?: ProductRelay;
  /** Absent: the app shell is configured with no vault backup. */
  readonly vault?: ProductVault;
  /** Absent: no hosted service is shown and none is ever asked. */
  readonly serviceAccount?: ProductServiceAccount;
  readonly version: 1;
  readonly productId: string;
  readonly bundleId: string;
  readonly displayName: string;
  readonly bridge?: { readonly envPrefix: string; readonly mcpPath: string };
  readonly sidecar: {
    readonly executable?: string;
    readonly workingDirectory?: 'app';
    readonly args: readonly string[];
    readonly healthRoute: string;
    readonly dataDirectory: string;
    readonly ownerClaimRoute?: string;
  };
  readonly features: {
    readonly default: readonly string[];
    readonly custom: Readonly<
      Record<string, { readonly packages: readonly string[] }>
    >;
  };
  readonly exclude: readonly string[];
  /** Public runtime assets copied to the bundled app root. */
  readonly runtimeFiles?: readonly string[];
  readonly maxSizeMB?: number;
  /**
   * Build the app shell's split worker bundle at bundle time (the
   * `worker_bundle` stage, smrt#6349) and start the sidecar with
   * `SMRT_APP_SHELL_WORKER=auto`. Default `false` (absent).
   */
  readonly workerBundle?: boolean;
  /**
   * The SMRT packages whose recipes an app of this product may turn on
   * (package names, each a dependency of the product). The sidecar starts
   * with them in `SMRT_APP_SHELL_PACKAGES`; with `workerBundle` their modules
   * are packed into the worker bundle, which is the only way a packed worker
   * can run a package's recipe. Default: none.
   */
  readonly shellPackages?: readonly string[];
  /**
   * The product accent colour for the app shell: one `#rrggbb` colour, plus an
   * optional dark-mode variant. Restrained use only (primary buttons, links,
   * focus rings, the selected nav item, the attention count); the shell checks
   * contrast and ignores a colour that cannot read.
   */
  readonly accent?: string;
  readonly accentDark?: string;
  /** Default appearance; legacy preset strings remain accepted as shorthand. */
  readonly theme?: ProductTheme;
  /**
   * The product's Help: a portable app-relative directory of Markdown chapters.
   * Its files must be listed in `runtimeFiles` so they ship in the bundle.
   */
  readonly manual?: string;
  /**
   * Installer icons (`smrt desktop build`): portable app-relative paths to
   * `.png`, `.ico` or `.icns` files. Owner input; there is no default.
   */
  readonly icons?: readonly string[];
  /**
   * The public half of the Tauri updater key (`smrt desktop build`). A public
   * value the owner commits; never a private key and never defaulted.
   */
  readonly updaterPublicKey?: string;
  /** A consumer-owned static HTTPS feed, enabled only with a valid public key. */
  readonly updaterEndpoint?: string;
  /** Explicit Linux .deb updater opt-in; requires the consumer feed and key. */
  readonly linuxUpdater?: boolean;
  readonly nativeExceptions: readonly NativeException[];
  /** Installed package names that must contain a Node addon on each target. */
  readonly requiredNativePackages?: Readonly<
    Partial<Record<string, readonly string[]>>
  >;
  readonly acknowledgedDynamicImports: readonly AcknowledgedImport[];
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function bad(field: string): never {
  throw new BundleTreeError('config_invalid_field', { field });
}

const featureName = /^[a-z][a-z0-9-]{0,31}$/;
const globPath = /^(?:[A-Za-z0-9@._*+~-]+\/)*[A-Za-z0-9@._*+~-]+$/;
/**
 * The Node flags a product may put before the entry script of its sidecar:
 * an ALLOWLIST, because Node has far too many options that load code, change
 * trust or widen the process (`--conditions`/`-C`, `--security-revert`,
 * `--insecure-http-parser`, `--experimental-config-file`,
 * `--env-file-if-exists`, `--require`, `--import`, `--loader`, `--inspect*`,
 * ...) to enumerate as a denylist, and new ones appear in every release. The
 * set is deliberately tiny: a V8 heap ceiling is the one flag a desktop
 * product has a reason to set. Matching is exact and `=`-joined (no abbreviation,
 * no `--flag value` form, no `_` spelling); anything else is rejected and the
 * product asks for a new entry here. After the entry script only plain values
 * are accepted (they are the script's arguments, not Node's), and `--` is
 * never accepted.
 */
export const SIDECAR_NODE_FLAG_ALLOWLIST: readonly RegExp[] = Object.freeze([
  // The V8 old-generation ceiling in MiB (10 to 999999).
  /^--max-old-space-size=[1-9][0-9]{1,5}$/,
]);

const SCRIPT_PATH = /\.(?:m?js|cjs)$/;

function stringArray(
  value: unknown,
  field: string,
  max: number,
  accept: (item: unknown) => boolean,
  unique = true,
): string[] {
  if (!Array.isArray(value) || value.length > max) bad(field);
  const items = value as unknown[];
  if (!items.every(accept)) bad(field);
  if (unique && new Set(items).size !== items.length) bad(field);
  return items as string[];
}

/** Keep the legacy unused-key format, but require a usable key for a feed. */
function parseUpdaterPublicKey(value: unknown, hasEndpoint: boolean): string {
  if (
    typeof value !== 'string' ||
    value.length < 16 ||
    value.length > 512 ||
    !/^[A-Za-z0-9+/=]+$/.test(value)
  ) {
    bad('updaterPublicKey');
  }
  if (hasEndpoint) {
    try {
      parsePublicKey(value);
    } catch {
      bad('updaterPublicKey');
    }
  }
  return value;
}

const dnsHostname =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function parseUpdaterEndpoint(value: unknown): string {
  const field = 'updaterEndpoint';
  if (
    !isValidText(value) ||
    value.length > 2048 ||
    /[\s\\?#{}]|%7[bd]|%(?![0-9a-f]{2})/i.test(value)
  ) {
    bad(field);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    bad(field);
  }
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.href !== value ||
    url.hostname.length > 253 ||
    !dnsHostname.test(url.hostname) ||
    url.hostname.endsWith('.localhost') ||
    url.hostname.endsWith('.local')
  ) {
    bad(field);
  }
  return value;
}

function parseArgs(value: unknown): string[] {
  const field = 'sidecar.args';
  if (!Array.isArray(value) || value.length === 0 || value.length > 16) {
    bad(field);
  }
  const items = value as unknown[];
  let seenScript = false;
  const flags = new Set<string>();
  for (const item of items) {
    if (!isValidText(item) || item.length === 0 || item.length > 256) {
      bad(field);
    }
    const arg = item as string;
    if (arg.startsWith('-')) {
      // Node options exist only before the script, and only the allowlist.
      if (
        seenScript ||
        flags.has(arg.split('=')[0] as string) ||
        !SIDECAR_NODE_FLAG_ALLOWLIST.some((allowed) => allowed.test(arg))
      ) {
        bad(field);
      }
      flags.add(arg.split('=')[0] as string);
    } else if (!seenScript) {
      // The first plain argument is the script node runs.
      if (!isPortablePath(arg) || !SCRIPT_PATH.test(arg)) bad(field);
      seenScript = true;
    } else if (!(isPortablePath(arg) || /^[0-9]+$/.test(arg))) {
      bad(field);
    }
  }
  if (!seenScript) bad(field);
  return items as string[];
}

function parseSidecar(value: unknown): ProductConfig['sidecar'] {
  if (value === undefined) {
    return {
      args: DEFAULT_SIDECAR_ARGS,
      healthRoute: DEFAULT_HEALTH_ROUTE,
      dataDirectory: DEFAULT_DATA_DIRECTORY,
    };
  }
  if (!isRecord(value)) bad('sidecar');
  const record = value as Record<string, unknown>;
  if (
    !hasClosedKeys(
      record,
      [],
      [
        'executable',
        'args',
        'healthRoute',
        'dataDirectory',
        'ownerClaimRoute',
        'workingDirectory',
      ],
    )
  ) {
    bad('sidecar');
  }
  const healthRoute = record.healthRoute ?? DEFAULT_HEALTH_ROUTE;
  if (!isLoopbackRoute(healthRoute)) bad('sidecar.healthRoute');
  const dataDirectory = record.dataDirectory ?? DEFAULT_DATA_DIRECTORY;
  if (!isPortablePath(dataDirectory)) bad('sidecar.dataDirectory');
  const out: {
    -readonly [K in keyof ProductConfig['sidecar']]: ProductConfig['sidecar'][K];
  } = {
    args:
      record.args === undefined ? DEFAULT_SIDECAR_ARGS : parseArgs(record.args),
    healthRoute,
    dataDirectory,
  };
  if (Object.hasOwn(record, 'workingDirectory')) {
    if (record.workingDirectory !== 'app') bad('sidecar.workingDirectory');
    out.workingDirectory = 'app';
  }
  if (record.executable !== undefined) {
    if (typeof record.executable !== 'string') bad('sidecar.executable');
    out.executable = record.executable as string;
  }
  if (record.ownerClaimRoute !== undefined) {
    if (!isLoopbackRoute(record.ownerClaimRoute))
      bad('sidecar.ownerClaimRoute');
    out.ownerClaimRoute = record.ownerClaimRoute;
  }
  return out;
}

/** Identical canonical route grammar to wrapper documents.rs. */
export function isPrivateDocumentRoute(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 256 || !value.startsWith('/'))
    return false;
  const segments = value.slice(1).split('/');
  return (
    segments.length >= 2 &&
    segments.every(
      (segment) =>
        (segment === ':id' || /^[A-Za-z0-9_-]+$/.test(segment)) &&
        ![
          'auth',
          'login',
          'logout',
          'setup',
          'owner',
          'owner-link',
          'owner-claim',
          'proof',
          'token',
          '_runtime',
          'mcp',
          'ownerlink',
          'ownerclaim',
          'owner_link',
          'owner_claim',
          'sign-in',
          'sign-out',
          'signin',
          'signout',
          '_auth',
          '_owner',
          'oauth',
          'callback',
          'session',
          'sessions',
          'secret',
          'credential',
          'credentials',
          'onboarding',
        ].includes(segment.toLowerCase()),
    )
  );
}

function parsePrivateDocuments(value: unknown): PrivateDocumentsPolicy {
  if (
    !isRecord(value) ||
    !hasClosedKeys(value as Record<string, unknown>, ['routes'])
  )
    bad('privateDocuments');
  const routes = stringArray(
    (value as Record<string, unknown>).routes,
    'privateDocuments.routes',
    16,
    isPrivateDocumentRoute,
  );
  if (routes.length === 0) bad('privateDocuments.routes');
  return { routes };
}

function parseFeatures(value: unknown): ProductConfig['features'] {
  if (value === undefined) return { default: [], custom: {} };
  if (!isRecord(value)) bad('features');
  const record = value as Record<string, unknown>;
  if (!hasClosedKeys(record, [], ['default', 'custom'])) bad('features');

  const custom: Record<string, { packages: string[] }> = Object.create(null);
  if (record.custom !== undefined) {
    if (!isRecord(record.custom)) bad('features.custom');
    const entries = Object.entries(record.custom as Record<string, unknown>);
    if (entries.length > 32) bad('features.custom');
    for (const [name, definition] of entries) {
      if (!featureName.test(name) || Object.hasOwn(FEATURE_CATALOG, name)) {
        bad('features.custom');
      }
      if (
        !isRecord(definition) ||
        !hasClosedKeys(definition as Record<string, unknown>, ['packages'])
      ) {
        bad('features.custom');
      }
      custom[name] = {
        packages: stringArray(
          (definition as Record<string, unknown>).packages,
          'features.custom',
          200,
          isPackagePattern,
        ),
      };
    }
  }
  const defaults =
    record.default === undefined
      ? []
      : stringArray(record.default, 'features.default', 32, (item) => {
          if (typeof item !== 'string' || !featureName.test(item)) return false;
          const known = FEATURE_CATALOG[item];
          return known !== undefined
            ? known.enableable
            : Object.hasOwn(custom, item);
        });
  return { default: defaults, custom };
}

function parseRequiredNativePackages(
  value: unknown,
): NonNullable<ProductConfig['requiredNativePackages']> {
  const field = 'requiredNativePackages';
  if (!isRecord(value)) bad(field);
  const packages: Partial<Record<TargetTriple, readonly string[]>> = {};
  for (const [target, names] of Object.entries(value)) {
    if (!isSupportedTarget(target)) bad(field);
    packages[target] = stringArray(
      names,
      field,
      MAX_ERROR_SUBJECTS - 1, // The target is the first diagnostic subject.
      (name) =>
        isPackagePattern(name) &&
        !name.includes('*') &&
        name.split('/').every(isSafeName),
    ).sort();
  }
  return packages;
}

function parseNativeExceptions(value: unknown): NativeException[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) bad('nativeExceptions');
  return (value as unknown[]).map((item) => {
    if (
      !isRecord(item) ||
      !hasClosedKeys(item as Record<string, unknown>, ['path', 'reason'])
    ) {
      bad('nativeExceptions');
    }
    const { path, reason } = item as Record<string, unknown>;
    if (
      typeof path !== 'string' ||
      path.length > 256 ||
      !globPath.test(path) ||
      path.split('/').some((part) => part === '.' || part === '..') ||
      !isDisplayText(reason, 256)
    ) {
      bad('nativeExceptions');
    }
    return { path: path as string, reason: reason as string };
  });
}

function parseAcknowledged(value: unknown): AcknowledgedImport[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) {
    bad('acknowledgedDynamicImports');
  }
  const accept = (text: unknown) =>
    isValidText(text) &&
    text.length > 0 &&
    text.length <= 214 &&
    !/[\p{Cc}\s]/u.test(text);
  return (value as unknown[]).map((item) => {
    if (
      !isRecord(item) ||
      !hasClosedKeys(item as Record<string, unknown>, ['from', 'specifier'])
    ) {
      bad('acknowledgedDynamicImports');
    }
    const { from, specifier } = item as Record<string, unknown>;
    if (!accept(from) || !accept(specifier)) bad('acknowledgedDynamicImports');
    return { from: from as string, specifier: specifier as string };
  });
}

function parseTheme(value: unknown): ProductTheme | undefined {
  if (value === undefined) return undefined;
  // Retain the original preset-only product configuration.
  const theme = typeof value === 'string' ? { preset: value } : value;
  if (
    !isRecord(theme) ||
    !hasClosedKeys(
      theme,
      [],
      ['preset', 'palette', 'scheme', 'density', 'windowMaterial'],
    )
  )
    bad('theme');
  const allowed: Record<string, readonly string[]> = {
    preset: ['smrt', 'material', 'studio', 'glass', 'happyvertical', 'native'],
    palette: [
      'blue',
      'violet',
      'teal',
      'green',
      'orange',
      'rose',
      'charcoal-gold',
    ],
    scheme: ['system', 'light', 'dark'],
    density: ['comfortable', 'compact'],
    windowMaterial: ['none', 'auto', 'vibrancy', 'mica', 'acrylic'],
  };
  for (const [key, values] of Object.entries(allowed)) {
    if (
      theme[key] !== undefined &&
      (typeof theme[key] !== 'string' || !values.includes(theme[key]))
    )
      bad(`theme.${key}`);
  }
  return {
    ...theme,
    windowMaterial: theme.windowMaterial ?? 'none',
  } as ProductTheme;
}

function parseCloudOrigin(value: unknown): string {
  if (typeof value !== 'string') bad('cloudOrigin');
  const url = URL.parse(value);
  if (
    url === null ||
    url.protocol !== 'https:' ||
    url.port === '0' ||
    (value !== url.origin && value !== `${url.origin}/`)
  ) {
    bad('cloudOrigin');
  }
  const labels = url.hostname.split('.');
  const last = labels.at(-1);
  if (
    url.hostname.length > 253 ||
    labels.length < 2 ||
    last === 'localhost' ||
    /^[0-9]+$/.test(last ?? '') ||
    labels.some(
      (label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    )
  ) {
    bad('cloudOrigin');
  }
  return url.origin;
}

function parseRelay(value: unknown, runtimeFiles: unknown): ProductRelay {
  if (
    !isRecord(value) ||
    !hasClosedKeys(value as Record<string, unknown>, ['url'], ['caFile'])
  ) {
    bad('relay');
  }
  const { url, caFile } = value as Record<string, unknown>;
  if (!isRelayUrl(url)) bad('relay.url');
  if (caFile === undefined) return { url: url as string };
  if (
    !isPortablePath(caFile) ||
    !/\.(?:crt|cer)$/.test(caFile as string) ||
    // A deny-listed name (a `.key` directory, say) would fail the bundle.
    (caFile as string).split('/').some((name) => isSecretName(name, 'dir')) ||
    !Array.isArray(runtimeFiles) ||
    !runtimeFiles.includes(caFile)
  ) {
    bad('relay.caFile');
  }
  return { url: url as string, caFile: caFile as string };
}

function parseVault(value: unknown): ProductVault {
  if (
    !isRecord(value) ||
    !hasClosedKeys(value as Record<string, unknown>, ['url'], [])
  ) {
    bad('vault');
  }
  const url = vaultRelayOrigin((value as Record<string, unknown>).url);
  if (url === undefined) bad('vault.url');
  return { url: url as string };
}

const ENTITLEMENT_KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_ENTITLEMENT_KEYS = 8;

/** A public Ed25519 key as SPKI PEM; a private one is never taken. */
function isEd25519PublicPem(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 1024 ||
    !/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/.test(
      value,
    )
  )
    return false;
  try {
    return createPublicKey(value).asymmetricKeyType === 'ed25519';
  } catch {
    return false;
  }
}

function parseServiceAccount(value: unknown): ProductServiceAccount {
  if (
    !isRecord(value) ||
    !hasClosedKeys(
      value as Record<string, unknown>,
      ['origin', 'entitlementKeys'],
      [],
    )
  ) {
    bad('serviceAccount');
  }
  const { origin: given, entitlementKeys } = value as Record<string, unknown>;
  // The rule of `vault.url`.
  const origin = vaultRelayOrigin(given);
  if (origin === undefined) bad('serviceAccount.origin');
  if (!isRecord(entitlementKeys)) bad('serviceAccount.entitlementKeys');
  const keys = Object.entries(entitlementKeys as Record<string, unknown>);
  if (
    keys.length === 0 ||
    keys.length > MAX_ENTITLEMENT_KEYS ||
    keys.some(
      ([id, pem]) => !ENTITLEMENT_KEY_ID.test(id) || !isEd25519PublicPem(pem),
    )
  ) {
    bad('serviceAccount.entitlementKeys');
  }
  return {
    origin: origin as string,
    entitlementKeys: Object.fromEntries(keys) as Record<string, string>,
  };
}

/**
 * Parse `smrt-desktop.json` text. Throws `BundleTreeError`:
 * `config_invalid_json`, `config_duplicate_keys`, `invalid_product_config`
 * (not an object, unknown or missing top-level keys),
 * `config_unsupported_version` or `config_invalid_field` (with `field`).
 */
export function parseProductConfig(text: string): ProductConfig {
  if (typeof text !== 'string')
    throw new BundleTreeError('config_invalid_json');
  const parsed = parseStrictJson(
    text.charCodeAt(0) === 0xfeff ? text.slice(1) : text,
  );
  if (!parsed.ok) {
    throw new BundleTreeError(
      parsed.reason === 'syntax'
        ? 'config_invalid_json'
        : 'config_duplicate_keys',
    );
  }
  if (!isRecord(parsed.value))
    throw new BundleTreeError('invalid_product_config');
  const record = parsed.value as Record<string, unknown>;
  if (Object.hasOwn(record, 'version') && record.version !== 1) {
    throw new BundleTreeError('config_unsupported_version');
  }
  if (
    !hasClosedKeys(
      record,
      ['version', 'productId', 'bundleId', 'displayName'],
      [
        'bridge',
        'appleFoundationModels',
        'cloudOrigin',
        'privateDocuments',
        'relay',
        'vault',
        'serviceAccount',
        'sidecar',
        'features',
        'exclude',
        'runtimeFiles',
        'accent',
        'accentDark',
        'theme',
        'manual',
        'icons',
        'updaterPublicKey',
        'updaterEndpoint',
        'linuxUpdater',
        'maxSizeMB',
        'workerBundle',
        'shellPackages',
        'nativeExceptions',
        'requiredNativePackages',
        'acknowledgedDynamicImports',
      ],
    )
  ) {
    throw new BundleTreeError('invalid_product_config');
  }

  if (!isSlug(record.productId)) bad('productId');
  if (!isBundleId(record.bundleId)) bad('bundleId');
  if (!isDisplayText(record.displayName)) bad('displayName');

  let bridge: ProductConfig['bridge'];
  if (record.bridge !== undefined) {
    if (
      !isRecord(record.bridge) ||
      !hasClosedKeys(record.bridge as Record<string, unknown>, [
        'envPrefix',
        'mcpPath',
      ])
    ) {
      bad('bridge');
    }
    const { envPrefix, mcpPath } = record.bridge as Record<string, unknown>;
    if (!isEnvPrefix(envPrefix)) bad('bridge.envPrefix');
    if (!isLoopbackRoute(mcpPath)) bad('bridge.mcpPath');
    bridge = { envPrefix: envPrefix as string, mcpPath: mcpPath as string };
  }

  const sidecar = parseSidecar(record.sidecar);
  if (
    sidecar.executable !== undefined &&
    sidecar.executable !== `${record.productId}-node`
  ) {
    bad('sidecar.executable');
  }

  const exclude =
    record.exclude === undefined
      ? []
      : stringArray(record.exclude, 'exclude', 200, isPackagePattern);

  let maxSizeMB: number | undefined;
  if (record.maxSizeMB !== undefined) {
    if (
      typeof record.maxSizeMB !== 'number' ||
      !Number.isInteger(record.maxSizeMB) ||
      record.maxSizeMB < 1 ||
      record.maxSizeMB > 100_000
    ) {
      bad('maxSizeMB');
    }
    maxSizeMB = record.maxSizeMB as number;
  }

  if (
    record.workerBundle !== undefined &&
    typeof record.workerBundle !== 'boolean'
  ) {
    bad('workerBundle');
  }

  const hexColor = /^#[0-9a-fA-F]{6}$/;
  const theme = parseTheme(record.theme);
  if (record.accent !== undefined && !hexColor.test(String(record.accent)))
    bad('accent');
  if (record.accentDark !== undefined) {
    if (
      record.accent === undefined ||
      !hexColor.test(String(record.accentDark))
    )
      bad('accentDark');
  }
  if (
    record.manual !== undefined &&
    (!isPortablePath(record.manual) ||
      !Array.isArray(record.runtimeFiles) ||
      !record.runtimeFiles.some(
        (file) =>
          typeof file === 'string' &&
          file.startsWith(`${record.manual as string}/`),
      ))
  ) {
    bad('manual');
  }

  const updaterEndpoint =
    record.updaterEndpoint === undefined
      ? undefined
      : parseUpdaterEndpoint(record.updaterEndpoint);
  const updaterPublicKey =
    record.updaterPublicKey === undefined && updaterEndpoint === undefined
      ? undefined
      : parseUpdaterPublicKey(
          record.updaterPublicKey,
          updaterEndpoint !== undefined,
        );
  if (
    record.linuxUpdater !== undefined &&
    (typeof record.linuxUpdater !== 'boolean' ||
      (record.linuxUpdater && updaterEndpoint === undefined))
  ) {
    bad('linuxUpdater');
  }
  const cloudOrigin =
    record.cloudOrigin === undefined
      ? undefined
      : parseCloudOrigin(record.cloudOrigin);
  const apple = record.appleFoundationModels;
  if (apple !== undefined && typeof apple !== 'boolean') {
    bad('appleFoundationModels');
  }
  if (cloudOrigin !== undefined && apple === true) bad('appleFoundationModels');
  if (cloudOrigin !== undefined && record.privateDocuments !== undefined) {
    bad('privateDocuments');
  }

  const config: ProductConfig = {
    version: 1,
    productId: record.productId as string,
    bundleId: record.bundleId as string,
    displayName: record.displayName as string,
    ...(bridge === undefined ? {} : { bridge }),
    ...(apple === undefined ? {} : { appleFoundationModels: apple }),
    ...(cloudOrigin === undefined ? {} : { cloudOrigin }),
    ...(record.privateDocuments === undefined
      ? {}
      : { privateDocuments: parsePrivateDocuments(record.privateDocuments) }),
    ...(record.relay === undefined
      ? {}
      : { relay: parseRelay(record.relay, record.runtimeFiles) }),
    ...(record.vault === undefined ? {} : { vault: parseVault(record.vault) }),
    ...(record.serviceAccount === undefined
      ? {}
      : { serviceAccount: parseServiceAccount(record.serviceAccount) }),
    sidecar,
    features: parseFeatures(record.features),
    exclude,
    ...(record.runtimeFiles === undefined
      ? {}
      : {
          runtimeFiles: stringArray(
            record.runtimeFiles,
            'runtimeFiles',
            32,
            isPortablePath,
          ),
        }),
    ...(record.accent === undefined ? {} : { accent: record.accent as string }),
    ...(record.accentDark === undefined
      ? {}
      : { accentDark: record.accentDark as string }),
    ...(theme === undefined ? {} : { theme }),
    ...(record.manual === undefined ? {} : { manual: record.manual as string }),
    ...(record.icons === undefined
      ? {}
      : {
          icons: stringArray(
            record.icons,
            'icons',
            8,
            (item) => isPortablePath(item) && /\.(?:png|ico|icns)$/.test(item),
          ),
        }),
    ...(updaterPublicKey === undefined ? {} : { updaterPublicKey }),
    ...(updaterEndpoint === undefined ? {} : { updaterEndpoint }),
    ...(record.linuxUpdater === undefined
      ? {}
      : { linuxUpdater: record.linuxUpdater as boolean }),
    ...(maxSizeMB === undefined ? {} : { maxSizeMB }),
    ...(record.workerBundle === undefined
      ? {}
      : { workerBundle: record.workerBundle as boolean }),
    ...(record.shellPackages === undefined
      ? {}
      : {
          shellPackages: stringArray(
            record.shellPackages,
            'shellPackages',
            32,
            (item) =>
              typeof item === 'string' &&
              item.length <= 214 &&
              /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(item),
          ),
        }),
    nativeExceptions: parseNativeExceptions(record.nativeExceptions),
    ...(record.requiredNativePackages === undefined
      ? {}
      : {
          requiredNativePackages: parseRequiredNativePackages(
            record.requiredNativePackages,
          ),
        }),
    acknowledgedDynamicImports: parseAcknowledged(
      record.acknowledgedDynamicImports,
    ),
  };
  return deepFreeze(config);
}

/** Read and parse a product configuration file (regular file, 64 KiB cap). */
export async function readProductConfig(
  path: string,
  options: { fs?: TreeFs } = {},
): Promise<ProductConfig> {
  return parseProductConfig(
    await readRegularText(path, PRODUCT_CONFIG_MAX_BYTES, options),
  );
}

// ---------------------------------------------------------------------------
// Feature resolution
// ---------------------------------------------------------------------------

export interface ResolvedFeatures {
  /** Enabled feature names, sorted and unique. */
  readonly enabled: readonly string[];
  /** One group per disabled feature, in catalog-then-custom name order. */
  readonly disabled: readonly DisabledGroup[];
}

/**
 * Combine the config's default features with the requested ones and return
 * the groups to remove. Unknown feature names, and enabling `toolchain`, are
 * `invalid_option` (field `features`).
 */
export function resolveFeatures(
  config: Pick<ProductConfig, 'features' | 'exclude'>,
  requested: readonly string[],
): ResolvedFeatures {
  const definitions = new Map<string, FeatureDefinition>(
    Object.entries(FEATURE_CATALOG),
  );
  for (const [name, definition] of Object.entries(config.features.custom)) {
    definitions.set(name, {
      description: 'Product feature',
      packages: definition.packages,
      enableable: true,
    });
  }
  const enabled = [
    ...new Set([...config.features.default, ...requested]),
  ].sort();
  for (const name of enabled) {
    const definition = definitions.get(name);
    if (definition === undefined || !definition.enableable) {
      throw new BundleTreeError('invalid_option', { field: 'features' });
    }
  }
  // A pattern that an enabled feature keeps is never removed by another
  // feature that lists it too (`ai-anthropic` inside `ai-providers`).
  const kept = new Set<string>();
  for (const name of enabled) {
    for (const pattern of definitions.get(name)?.packages ?? []) {
      kept.add(pattern);
    }
  }
  const disabled: DisabledGroup[] = [...definitions]
    .filter(([name]) => !enabled.includes(name))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, definition]) => ({
      label: `feature:${name}`,
      patterns: definition.packages.filter((pattern) => !kept.has(pattern)),
    }))
    .filter((group) => group.patterns.length > 0);
  if (config.exclude.length > 0) {
    disabled.push({ label: 'exclude', patterns: config.exclude });
  }
  return deepFreeze({ enabled, disabled });
}
