/**
 * Node-only CI validator for bundled Capacitor Android shells (#6569, slice U1).
 *
 * Runs with zero Android SDK, JDK, or Gradle toolchain by inspecting the
 * generated `capacitor.config.json`, `capacitor.plugins.json`, `package.json`,
 * `AndroidManifest.xml`, optional `network_security_config.xml`, and
 * `android/app/build.gradle`.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BundledAppEnvironment } from './config.js';

/** Machine-readable validation error codes emitted by {@link validateBundledApp}. */
export type BundledAppValidationCode =
  | 'MISSING_CONFIG'
  | 'INVALID_CONFIG'
  | 'WRONG_APP_ID'
  | 'SERVER_URL_IN_RELEASE'
  | 'CLEARTEXT_TRAFFIC'
  | 'DISALLOWED_PLUGIN'
  | 'DISALLOWED_PERMISSION'
  | 'DEBUGGABLE_BUILD'
  | 'UNSIGNED_RELEASE'
  | 'NATIVE_BRIDGE_ENABLED'
  | 'WILDCARD_NAVIGATION';

/** One concrete misconfiguration reported by {@link validateBundledApp}. */
export interface ValidationIssue {
  code: BundledAppValidationCode;
  message: string;
  file?: string;
}

/** Result of {@link validateBundledApp}. */
export interface ValidationResult {
  ok: boolean;
  errors: ValidationIssue[];
}

/** Input options for {@link validateBundledApp}. */
export interface ValidateBundledAppOptions {
  /** Capacitor shell project directory (used to locate default files). */
  projectDir: string;
  /** Expected reverse-domain Android application ID. */
  expectedAppId: string;
  /** Target environment (default: `'production'`). */
  environment?: BundledAppEnvironment;
  /** Declared Capacitor plugin class/name allow-list (falls back to `plugins.SmrtBundledApp.allowedPlugins`). */
  allowedPlugins?: readonly string[];
  /** Declared Android permission allow-list (falls back to `plugins.SmrtBundledApp.allowedPermissions`). */
  allowedPermissions?: readonly string[];
  /** Require an explicit non-debug release signingConfig in Gradle (default: `true` for production/staging). */
  requireReleaseSigning?: boolean;
  /** Forbid `CapacitorHttp` / `CapacitorCookies` being enabled (default: `true`). */
  forbidNativeCookieBridge?: boolean;
  /** Override paths relative to `projectDir` or absolute. */
  configPath?: string;
  pluginsJsonPath?: string;
  manifestPath?: string;
  /** Optional Gradle merged manifest path (takes precedence over source manifest union for permission checks). */
  mergedManifestPath?: string;
  /** Additional plugin/library manifests whose permissions should be unioned before checking `allowedPermissions`. */
  extraManifestPaths?: readonly string[];
  networkSecurityConfigPath?: string;
  gradlePath?: string;
  packageJsonPath?: string;
}

const BUILTIN_CONFIG_KEYS = new Set([
  'CapacitorHttp',
  'CapacitorCookies',
  'SmrtBundledApp',
]);

function resolveFile(
  projectDir: string,
  override: string | undefined,
  candidates: string[],
): string | undefined {
  if (override) {
    const abs = resolve(projectDir, override);
    return existsSync(abs) ? abs : undefined;
  }
  for (const rel of candidates) {
    const abs = join(projectDir, rel);
    if (existsSync(abs)) return abs;
  }
  return undefined;
}

function readJson(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

/** Extract a balanced `{ ... }` block starting at the first `{` after `headerPattern`. */
function extractBlock(text: string, headerPattern: RegExp): string | null {
  const match = headerPattern.exec(text);
  if (!match) return null;
  const openIndex = text.indexOf('{', match.index);
  if (openIndex === -1) return null;
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex + 1, i);
    }
  }
  return null;
}

function stripGradleComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/[^\n]*/gu, '');
}

function stripXmlComments(source: string): string {
  let current = source;
  while (true) {
    let next = '';
    let cursor = 0;
    let changed = false;
    while (cursor < current.length) {
      const start = current.indexOf('<!--', cursor);
      if (start === -1) {
        next += current.slice(cursor);
        break;
      }
      changed = true;
      next += current.slice(cursor, start);
      const end = current.indexOf('-->', start + 4);
      if (end === -1) break;
      cursor = end + 3;
    }
    if (!changed) return next;
    current = next;
  }
}

function parseManifestPermissionEntries(xml: string): {
  declared: string[];
  removed: string[];
} {
  const clean = stripXmlComments(xml);
  const perms = new Set<string>();
  const removed = new Set<string>();
  const tagPattern = /<uses-permission(?:-sdk-23)?\b([^>]*)\/?>/giu;
  for (const match of clean.matchAll(tagPattern)) {
    const attrs = match[1] ?? '';
    const nameMatch = /android:name\s*=\s*["']([^"']+)["']/iu.exec(attrs);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    if (/tools:node\s*=\s*["']remove["']/iu.test(attrs)) {
      removed.add(name);
    } else {
      perms.add(name);
    }
  }
  return { declared: [...perms], removed: [...removed] };
}

function ownAndroidManifestPath(): string | undefined {
  const candidate = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../android/src/main/AndroidManifest.xml',
  );
  return existsSync(candidate) ? candidate : undefined;
}

function discoverPluginManifestPaths(
  projectDir: string,
  pluginsJsonPath: string | undefined,
  extraManifestPaths: readonly string[] | undefined,
): Array<{ file: string; xml: string }> {
  const seen = new Set<string>();
  const results: Array<{ file: string; xml: string }> = [];
  const add = (filePath: string | undefined) => {
    if (!filePath || seen.has(filePath) || !existsSync(filePath)) return;
    seen.add(filePath);
    results.push({ file: filePath, xml: readFileSync(filePath, 'utf8') });
  };
  for (const extra of extraManifestPaths ?? []) {
    add(resolve(projectDir, extra));
  }
  if (pluginsJsonPath && existsSync(pluginsJsonPath)) {
    try {
      const list = readJson(pluginsJsonPath);
      if (Array.isArray(list)) {
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const entry = item as Record<string, unknown>;
          const pkg = typeof entry.pkg === 'string' ? entry.pkg.trim() : '';
          const classpath =
            typeof entry.classpath === 'string' ? entry.classpath.trim() : '';
          // This package ships SmrtDevicePlugin with CAMERA/RECORD_AUDIO/location permissions.
          if (
            classpath.startsWith('com.happyvertical.smrt.capacitor.app.') ||
            pkg === 'SmrtDevice' ||
            pkg === '@happyvertical/smrt-capacitor-app'
          ) {
            add(ownAndroidManifestPath());
          }
          if (pkg.startsWith('@') || /^[a-z0-9][a-z0-9._-]*$/iu.test(pkg)) {
            add(
              join(
                projectDir,
                'node_modules',
                pkg,
                'android/src/main/AndroidManifest.xml',
              ),
            );
          }
        }
      }
    } catch {
      // Malformed capacitor.plugins.json is reported by the plugin allow-list check.
    }
  }
  return results;
}

function normalizePluginId(raw: string): string {
  return raw.trim();
}

/** Validate a Capacitor Android bundled-app shell without running Android tools. */
export function validateBundledApp(
  options: ValidateBundledAppOptions,
): ValidationResult {
  const projectDir = resolve(options.projectDir);
  const environment = options.environment ?? 'production';
  const isRelease = environment === 'production' || environment === 'staging';
  const requireReleaseSigning = options.requireReleaseSigning ?? isRelease;
  const forbidNativeCookieBridge = options.forbidNativeCookieBridge ?? true;
  const errors: ValidationIssue[] = [];

  const configPath = resolveFile(projectDir, options.configPath, [
    'android/app/src/main/assets/capacitor.config.json',
    'capacitor.config.json',
  ]);
  if (!configPath) {
    return {
      ok: false,
      errors: [
        {
          code: 'MISSING_CONFIG',
          message:
            'No capacitor.config.json found (expected synced Android asset or project root config).',
        },
      ],
    };
  }

  let config: Record<string, unknown>;
  try {
    const parsed = readJson(configPath);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('must be a JSON object');
    }
    config = parsed as Record<string, unknown>;
  } catch (error) {
    return {
      ok: false,
      errors: [
        {
          code: 'INVALID_CONFIG',
          file: configPath,
          message: `Failed to parse capacitor.config.json: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }

  // 1. App ID (config)
  if (config.appId !== options.expectedAppId) {
    errors.push({
      code: 'WRONG_APP_ID',
      file: configPath,
      message: `Expected appId ${JSON.stringify(options.expectedAppId)}, got ${JSON.stringify(config.appId)}.`,
    });
  }

  const server =
    config.server &&
    typeof config.server === 'object' &&
    !Array.isArray(config.server)
      ? (config.server as Record<string, unknown>)
      : {};
  const android =
    config.android &&
    typeof config.android === 'object' &&
    !Array.isArray(config.android)
      ? (config.android as Record<string, unknown>)
      : {};
  const plugins =
    config.plugins &&
    typeof config.plugins === 'object' &&
    !Array.isArray(config.plugins)
      ? (config.plugins as Record<string, unknown>)
      : {};
  const meta =
    plugins.SmrtBundledApp &&
    typeof plugins.SmrtBundledApp === 'object' &&
    !Array.isArray(plugins.SmrtBundledApp)
      ? (plugins.SmrtBundledApp as Record<string, unknown>)
      : {};

  // 2. server.url in release/bundled build
  if (
    isRelease &&
    typeof server.url === 'string' &&
    server.url.trim().length > 0
  ) {
    errors.push({
      code: 'SERVER_URL_IN_RELEASE',
      file: configPath,
      message: `server.url (${JSON.stringify(server.url)}) must not be set in a ${environment} bundled build.`,
    });
  }

  // 3. Cleartext / mixed content / http apiBaseUrl
  if (server.cleartext === true) {
    errors.push({
      code: 'CLEARTEXT_TRAFFIC',
      file: configPath,
      message: 'server.cleartext must be false.',
    });
  }
  if (server.androidScheme === 'http') {
    errors.push({
      code: 'CLEARTEXT_TRAFFIC',
      file: configPath,
      message: 'server.androidScheme must not be http.',
    });
  }
  if (android.allowMixedContent === true) {
    errors.push({
      code: 'CLEARTEXT_TRAFFIC',
      file: configPath,
      message: 'android.allowMixedContent must be false.',
    });
  }
  if (
    isRelease &&
    typeof meta.apiBaseUrl === 'string' &&
    meta.apiBaseUrl.trim().toLowerCase().startsWith('http://')
  ) {
    errors.push({
      code: 'CLEARTEXT_TRAFFIC',
      file: configPath,
      message: `apiBaseUrl (${JSON.stringify(meta.apiBaseUrl)}) must use https in ${environment}.`,
    });
  }

  // Wildcard allowNavigation check
  if (Array.isArray(server.allowNavigation)) {
    for (const entry of server.allowNavigation) {
      if (typeof entry === 'string' && entry.includes('*')) {
        errors.push({
          code: 'WILDCARD_NAVIGATION',
          file: configPath,
          message: `server.allowNavigation must not contain wildcards: ${JSON.stringify(entry)}.`,
        });
      }
    }
  }

  // Native HTTP/Cookie bridge check
  if (forbidNativeCookieBridge) {
    for (const key of ['CapacitorHttp', 'CapacitorCookies']) {
      const entry = plugins[key];
      if (
        entry &&
        typeof entry === 'object' &&
        (entry as Record<string, unknown>).enabled === true
      ) {
        errors.push({
          code: 'NATIVE_BRIDGE_ENABLED',
          file: configPath,
          message: `plugins.${key}.enabled must be false in bundled bearer-session shells.`,
        });
      }
    }
  }

  // 4. WebView debugging flag in config
  if (isRelease && android.webContentsDebuggingEnabled === true) {
    errors.push({
      code: 'DEBUGGABLE_BUILD',
      file: configPath,
      message: `android.webContentsDebuggingEnabled must be false in ${environment} builds.`,
    });
  }

  // Allow-lists (explicit options win; else fall back to embedded SmrtBundledApp config).
  const allowedPluginsRaw =
    options.allowedPlugins ??
    (Array.isArray(meta.allowedPlugins)
      ? meta.allowedPlugins.filter((v): v is string => typeof v === 'string')
      : undefined);
  const allowedPermissionsRaw =
    options.allowedPermissions ??
    (Array.isArray(meta.allowedPermissions)
      ? meta.allowedPermissions.filter(
          (v): v is string => typeof v === 'string',
        )
      : undefined);

  const allowedPlugins =
    allowedPluginsRaw !== undefined
      ? new Set(allowedPluginsRaw.map(normalizePluginId).filter(Boolean))
      : undefined;
  const allowedPermissions =
    allowedPermissionsRaw !== undefined
      ? new Set(allowedPermissionsRaw.map((p) => p.trim()).filter(Boolean))
      : undefined;

  // 5. Plugin allow-list check (config.plugins + capacitor.plugins.json + package.json)
  if (allowedPlugins) {
    for (const pluginKey of Object.keys(plugins)) {
      if (BUILTIN_CONFIG_KEYS.has(pluginKey)) continue;
      if (!allowedPlugins.has(pluginKey)) {
        errors.push({
          code: 'DISALLOWED_PLUGIN',
          file: configPath,
          message: `Plugin ${JSON.stringify(pluginKey)} in capacitor.config.json is not on the declared allow-list.`,
        });
      }
    }
    const pluginsJsonPath = resolveFile(projectDir, options.pluginsJsonPath, [
      'android/app/src/main/assets/capacitor.plugins.json',
      'capacitor.plugins.json',
    ]);
    if (pluginsJsonPath) {
      try {
        const list = readJson(pluginsJsonPath);
        if (Array.isArray(list)) {
          for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            const entry = item as Record<string, unknown>;
            const pkg = typeof entry.pkg === 'string' ? entry.pkg : '';
            const classpath =
              typeof entry.classpath === 'string' ? entry.classpath : '';
            const simpleName = classpath.split('.').pop() ?? '';
            const ok =
              (pkg && allowedPlugins.has(pkg)) ||
              (classpath && allowedPlugins.has(classpath)) ||
              (simpleName && allowedPlugins.has(simpleName)) ||
              (simpleName.endsWith('Plugin') &&
                allowedPlugins.has(simpleName.slice(0, -'Plugin'.length)));
            if (!ok) {
              errors.push({
                code: 'DISALLOWED_PLUGIN',
                file: pluginsJsonPath,
                message: `Synced Capacitor plugin ${JSON.stringify(pkg || classpath)} is not on the declared allow-list.`,
              });
            }
          }
        }
      } catch (error) {
        errors.push({
          code: 'INVALID_CONFIG',
          file: pluginsJsonPath,
          message: `Failed to parse capacitor.plugins.json: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    const packageJsonPath = resolveFile(projectDir, options.packageJsonPath, [
      'package.json',
    ]);
    if (packageJsonPath) {
      try {
        const pkg = readJson(packageJsonPath) as Record<string, unknown>;
        const deps = {
          ...(pkg.dependencies && typeof pkg.dependencies === 'object'
            ? (pkg.dependencies as Record<string, unknown>)
            : {}),
        };
        for (const dep of Object.keys(deps)) {
          const isCapPlugin =
            (dep.startsWith('@capacitor/') &&
              dep !== '@capacitor/core' &&
              dep !== '@capacitor/android' &&
              dep !== '@capacitor/ios' &&
              dep !== '@capacitor/cli') ||
            dep === '@happyvertical/smrt-capacitor-session';
          if (isCapPlugin && !allowedPlugins.has(dep)) {
            errors.push({
              code: 'DISALLOWED_PLUGIN',
              file: packageJsonPath,
              message: `Plugin dependency ${JSON.stringify(dep)} in package.json is not on the declared allow-list.`,
            });
          }
        }
      } catch (error) {
        errors.push({
          code: 'INVALID_CONFIG',
          file: packageJsonPath,
          message: `Failed to parse package.json: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
  }

  // 6. AndroidManifest.xml checks (cleartext, debuggable, effective permissions)
  const resolvedPluginsJsonPath = resolveFile(
    projectDir,
    options.pluginsJsonPath,
    [
      'android/app/src/main/assets/capacitor.plugins.json',
      'capacitor.plugins.json',
    ],
  );
  const mergedManifestPath = resolveFile(
    projectDir,
    options.mergedManifestPath,
    [
      'android/app/build/intermediates/merged_manifest/release/processReleaseMainManifest/AndroidManifest.xml',
      'android/app/build/intermediates/merged_manifests/release/processReleaseManifest/AndroidManifest.xml',
    ],
  );
  const manifestPath = resolveFile(projectDir, options.manifestPath, [
    'android/app/src/main/AndroidManifest.xml',
  ]);
  const primaryManifestPath = mergedManifestPath ?? manifestPath;
  if (primaryManifestPath) {
    const manifestXml = stripXmlComments(
      readFileSync(primaryManifestPath, 'utf8'),
    );
    if (/android:usesCleartextTraffic\s*=\s*["']true["']/iu.test(manifestXml)) {
      errors.push({
        code: 'CLEARTEXT_TRAFFIC',
        file: primaryManifestPath,
        message:
          'AndroidManifest.xml enables android:usesCleartextTraffic="true".',
      });
    }
    if (
      isRelease &&
      /android:debuggable\s*=\s*["']true["']/iu.test(manifestXml)
    ) {
      errors.push({
        code: 'DEBUGGABLE_BUILD',
        file: primaryManifestPath,
        message: `AndroidManifest.xml enables android:debuggable="true" in a ${environment} build.`,
      });
    }
    if (allowedPermissions) {
      const hostEntries = parseManifestPermissionEntries(manifestXml);
      const removedByHost = new Set(hostEntries.removed);
      const effectiveByPermission = new Map<string, string>();
      for (const perm of hostEntries.declared) {
        if (!removedByHost.has(perm)) {
          effectiveByPermission.set(perm, primaryManifestPath);
        }
      }
      if (!mergedManifestPath) {
        for (const pluginManifest of discoverPluginManifestPaths(
          projectDir,
          resolvedPluginsJsonPath,
          options.extraManifestPaths,
        )) {
          const pluginEntries = parseManifestPermissionEntries(
            pluginManifest.xml,
          );
          for (const perm of pluginEntries.declared) {
            if (!removedByHost.has(perm) && !effectiveByPermission.has(perm)) {
              effectiveByPermission.set(perm, pluginManifest.file);
            }
          }
        }
      }
      for (const [perm, sourceFile] of [
        ...effectiveByPermission.entries(),
      ].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (!allowedPermissions.has(perm)) {
          errors.push({
            code: 'DISALLOWED_PERMISSION',
            file: sourceFile,
            message: `Android permission ${JSON.stringify(perm)} is not on the declared allow-list.`,
          });
        }
      }
    }
  }

  // 7. network_security_config.xml cleartext check
  const nscPath = resolveFile(projectDir, options.networkSecurityConfigPath, [
    'android/app/src/main/res/xml/network_security_config.xml',
  ]);
  if (nscPath) {
    const nscXml = stripXmlComments(readFileSync(nscPath, 'utf8'));
    if (/cleartextTrafficPermitted\s*=\s*["']true["']/iu.test(nscXml)) {
      errors.push({
        code: 'CLEARTEXT_TRAFFIC',
        file: nscPath,
        message: 'network_security_config.xml permits cleartext traffic.',
      });
    }
  }

  // 8. android/app/build.gradle checks (applicationId, debuggable release, unsigned release)
  const gradlePath = resolveFile(projectDir, options.gradlePath, [
    'android/app/build.gradle',
    'android/app/build.gradle.kts',
  ]);
  if (gradlePath) {
    const gradle = stripGradleComments(readFileSync(gradlePath, 'utf8'));
    const defaultConfigBlock = extractBlock(gradle, /\bdefaultConfig\s*\{/u);
    if (defaultConfigBlock) {
      const appIdMatch = /\bapplicationId\s*(?:=)?\s*["']([^"']+)["']/u.exec(
        defaultConfigBlock,
      );
      if (appIdMatch && appIdMatch[1] !== options.expectedAppId) {
        errors.push({
          code: 'WRONG_APP_ID',
          file: gradlePath,
          message: `Gradle defaultConfig.applicationId (${JSON.stringify(appIdMatch[1])}) does not match expected appId ${JSON.stringify(options.expectedAppId)}.`,
        });
      }
    }

    const buildTypesBlock = extractBlock(gradle, /\bbuildTypes\s*\{/u);
    const releaseBlock = buildTypesBlock
      ? extractBlock(buildTypesBlock, /\brelease\s*\{/u)
      : null;
    if (isRelease && releaseBlock) {
      if (/\b(?:isD|d)ebuggable\s*(?:=)?\s*true\b/u.test(releaseBlock)) {
        errors.push({
          code: 'DEBUGGABLE_BUILD',
          file: gradlePath,
          message: `Gradle buildTypes.release sets debuggable true in a ${environment} build.`,
        });
      }
      if (requireReleaseSigning) {
        const signingMatch =
          /\bsigningConfig\s*(?:=)?\s*signingConfigs(?:\.getByName\(\s*["']([^"']+)["']\s*\)|\.([a-zA-Z0-9_]+))/u.exec(
            releaseBlock,
          );
        const signingName = signingMatch?.[1] ?? signingMatch?.[2];
        if (!signingName) {
          errors.push({
            code: 'UNSIGNED_RELEASE',
            file: gradlePath,
            message:
              'Gradle buildTypes.release is missing a signingConfig (unsigned release build).',
          });
        } else if (signingName.toLowerCase() === 'debug') {
          errors.push({
            code: 'UNSIGNED_RELEASE',
            file: gradlePath,
            message:
              'Gradle buildTypes.release must not use the debug signingConfig.',
          });
        } else {
          const signingConfigsBlock = extractBlock(
            gradle,
            /\bsigningConfigs\s*\{/u,
          );
          const namedBlock = signingConfigsBlock
            ? extractBlock(
                signingConfigsBlock,
                new RegExp(
                  `\\b(?:create\\(\\s*["']${signingName}["']\\s*\\)|${signingName})\\s*\\{`,
                  'u',
                ),
              )
            : null;
          if (!namedBlock) {
            errors.push({
              code: 'UNSIGNED_RELEASE',
              file: gradlePath,
              message: `Gradle buildTypes.release references undefined signingConfigs.${signingName}.`,
            });
          }
        }
      }
    } else if (isRelease && requireReleaseSigning) {
      errors.push({
        code: 'UNSIGNED_RELEASE',
        file: gradlePath,
        message:
          'Gradle buildTypes.release block is missing; cannot verify release signing configuration.',
      });
    }
  }

  return { ok: errors.length === 0, errors };
}
