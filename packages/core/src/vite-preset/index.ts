/**
 * Single-plugin Vite preset for SMRT applications.
 *
 * `plugins: [sveltekit(), smrt()]` replaces the hand-copied glue every app
 * carried: the Oxc legacy-decorator block, `smrtConsumer({...})` with an
 * explicit package list, and `smrtPlugin({...})` with the SvelteKit path
 * options. `smrtConsumer` and `smrtPlugin` stay public and unchanged.
 */

import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createLogger } from '@happyvertical/logger';
import { smrtConsumer } from '../consumer-plugin/index.js';
import {
  type HostToolNameDeclaration,
  type SmrtPluginOptions,
  smrtPlugin,
} from '../vite-plugin/index.js';
import { createDevNativeSsrModules } from '../vite-plugin/native-ssr.js';
import type {
  SmrtDecoratorConfig,
  SmrtUserConfig,
  SmrtVitePlugin,
} from '../vite-plugin/plugin-contract.js';
import {
  COOKBOOK_FILE,
  resolveCookbookHostedObjects,
} from './cookbook-exposure.js';

export interface SmrtPresetOptions {
  /** Opt-in deferred model registration for a SQLite activation host. Supply the AOT expose superset. */
  lazyActivation?: boolean;
  /**
   * SMRT packages whose object manifests this app consumes. Takes precedence
   * over `consumer.packages` in `smrt.config.ts`. An empty array declares that
   * the app consumes none. Tooling/UI packages must not be listed.
   */
  packages?: readonly string[];
  /**
   * Consumed package models to host over generated REST routes, as
   * provider-qualified refs (`@scope/pkg:Model`). This is an HTTP exposure
   * boundary: each model's own `api` config still applies, so an `api: false`
   * model stays closed. Omit to host no consumed-package REST routes unless
   * {@link cookbookExposure} is explicitly opted into (`true`). `[]` hosts
   * nothing and suppresses any legacy `smrt.cookbook.json` migration warning.
   */
  expose?: readonly string[];
  /**
   * Opt in to deriving `expose` from `smrt.cookbook.json` on every build
   * (runtime-composed cookbook hosts only; prefer `cookbookHostVite()` for
   * hosted applications or explicit `smrt({ expose: [...] })` for code-first
   * apps). Default `false`: ordinary code-first apps ignore
   * `smrt.cookbook.json` so a starter blueprint left on disk never overrides
   * REST exposure (#6623).
   */
  cookbookExposure?: boolean;
  /**
   * Fail when neither an explicit allowlist (including `[]`) nor an opted-in
   * `cookbookExposure: true` cookbook is supplied.
   */
  requireExposure?: boolean;
  /**
   * Project root. Omit to follow the root Vite/SvelteKit resolve (the launch
   * cwd); `smrt.config.ts` is searched from this value or `process.cwd()`.
   */
  projectRoot?: string;
  /** Directory of the app's own `@smrt()` objects. Default `src/lib/objects`. */
  objectsDir?: string;
  /** Generated type declarations. Default `src/lib/types/smrt-generated`. */
  typesDir?: string;
  /** Generated API routes. Default `src/routes/api`. */
  routesDir?: string;
  /** Directory holding the generated runtime config module. Default `src/lib/server`. */
  configPath?: string;
  /** File name of that module. Default `smrt.ts`. */
  configFileName?: string;
  /** Source globs scanned for objects. Default `<objectsDir>/**\/*.ts`. */
  include?: string[];
  /** Source globs excluded from the scan. Default test and spec files. */
  exclude?: string[];
  /**
   * Apply the Oxc legacy-decorator config. Default `true`. Values the app sets
   * under `oxc.decorator` itself are never overwritten.
   */
  decorators?: boolean;
  /**
   * Host-declared agent tool names (workflow, bespoke WebMCP and MCP tools),
   * forwarded unchanged to `smrtPlugin({ hostToolNames })`. A name two
   * different declarations claim, or that shadows a generated model tool,
   * fails the build; one operation (`declaredBy`) on several surfaces is
   * allowed. Omit to skip the check.
   */
  hostToolNames?: readonly HostToolNameDeclaration[];
  /** Share one verified generation snapshot between producer and consumer views. */
  generationSnapshot?: SmrtPluginOptions['generationSnapshot'];
}

export const SMRT_PRESET_DEFAULTS = {
  objectsDir: 'src/lib/objects',
  typesDir: 'src/lib/types/smrt-generated',
  routesDir: 'src/routes/api',
  configPath: 'src/lib/server',
  configFileName: 'smrt.ts',
  exclude: ['**/*.test.ts', '**/*.spec.ts'],
} as const;

function validatePackages(value: unknown, source: string): string[] {
  if (
    !Array.isArray(value) ||
    value.some((p) => typeof p !== 'string' || p.trim() === '')
  ) {
    throw new Error(
      `[smrt] ${source} must be an array of non-empty package names, got ${JSON.stringify(value)}.`,
    );
  }
  return [...new Set(value.map((p: string) => p.trim()))];
}

/** Resolve the declared consumer package and route lists: option first, then smrt.config. */
async function resolveConsumerSettings(
  options: SmrtPresetOptions,
  searchFrom: string,
): Promise<{ packages: string[]; routes?: string[] }> {
  let configPackages: unknown;
  let configRoutes: unknown;
  if (options.packages === undefined || options.expose === undefined) {
    try {
      const { loadConfig } = await import('@happyvertical/smrt-config');
      const config = await loadConfig({ cache: false, searchFrom });
      configPackages = config.consumer?.packages;
      configRoutes = config.consumer?.routes;
    } catch (error) {
      if (options.packages === undefined) {
        throw new Error(
          `[smrt] Could not read smrt.config to resolve consumer packages: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  let packages: string[];
  if (options.packages !== undefined) {
    packages = validatePackages(options.packages, 'smrt({ packages })');
  } else if (configPackages === undefined) {
    throw new Error(
      '[smrt] No consumer package list declared. Set `consumer: { packages: [...] }` in smrt.config.ts ' +
        '(use [] when the app consumes no SMRT packages) or pass `smrt({ packages })`. ' +
        'The list is explicit so runtime registration is deterministic; it is never inferred from package.json.',
    );
  } else {
    packages = validatePackages(
      configPackages,
      'smrt.config `consumer.packages`',
    );
  }

  const routes =
    configRoutes !== undefined
      ? validatePackages(configRoutes, 'smrt.config `consumer.routes`')
      : undefined;

  return { packages, ...(routes !== undefined ? { routes } : {}) };
}

function decoratorPlugin(): SmrtVitePlugin {
  return {
    name: 'smrt:decorators',
    // Vite merges a hook's result over the user config, so fill only the
    // values the app has not set itself.
    config(user: SmrtUserConfig) {
      const decorator = user.oxc ? user.oxc.decorator : undefined;
      const fill: SmrtDecoratorConfig = {};
      if (decorator?.legacy === undefined) fill.legacy = true;
      if (decorator?.emitDecoratorMetadata === undefined) {
        fill.emitDecoratorMetadata = true;
      }
      return Object.keys(fill).length
        ? { oxc: { decorator: fill } }
        : undefined;
    },
  };
}

/**
 * Packages SMRT's SvelteKit entries share with the app by identity. SvelteKit
 * recognizes `redirect()`/`fail()` results by class, so a server entry such as
 * `@happyvertical/smrt-app-runtime/sveltekit` must import the app's own copy.
 * Deduping selects the app peer for linked/workspace packages. The runtime
 * must also enter the SSR bundle: adapter-node bundles Kit itself, so leaving
 * runtime external would import a second Kit class through Node even when
 * both resolve to the same installed version.
 */
export const SMRT_SHARED_RUNTIME_PACKAGES = ['@sveltejs/kit'] as const;

function sharedRuntimePlugin(): SmrtVitePlugin {
  let isBuild = false;
  const native = createDevNativeSsrModules();
  return {
    name: 'smrt:shared-runtime',
    enforce: 'pre',
    resolveId(id, importer, options) {
      // ssr.external on the package root would externalize every subpath.
      // Keep only this exact entry external, preserving native dependencies.
      if (options.ssr && id === '@happyvertical/smrt-app-runtime') {
        if (isBuild) return { id, external: true };
        return this.resolve(id, importer, { ...options, skipSelf: true }).then(
          (resolved) => {
            if (resolved) native.register(resolved.id.split('?')[0], 'module');
            return resolved;
          },
        );
      }
    },
    configureServer(server) {
      native.configureServer(server);
    },
    config: {
      // Svelte's dependency crawler can add the broad runtime root to
      // external, which outranks noExternal for every subpath. Reconcile only
      // that root after the other config hooks; native entries stay explicit.
      order: 'post',
      handler(user, { command }) {
        if (user.ssr?.external === true) {
          throw new Error(
            'smrt() cannot preserve SvelteKit runtime identity with ssr.external: true. Use an explicit external package list so Kit-facing runtime wrappers can compile while native runtime entries stay external.',
          );
        }
        if (Array.isArray(user.ssr?.external)) {
          user.ssr.external = user.ssr.external.filter(
            (id) => id !== '@happyvertical/smrt-app-runtime',
          );
        }
        // Both modes compile Kit-facing wrappers against the app's Kit. The
        // exact root stays native through resolveId in builds and the shared
        // SSR transport in dev; never inline its native dependency graph.
        isBuild = command === 'build';
        return {
          resolve: { dedupe: [...SMRT_SHARED_RUNTIME_PACKAGES] },
          ssr: {
            noExternal: ['@happyvertical/smrt-app-runtime'],
            external: ['@happyvertical/smrt-app-runtime/sveltekit-runtime'],
          },
        };
      },
    },
  };
}

/**
 * SMRT Vite preset: decorators, dependency manifests, and app object
 * generation in one entry. Returns a promise because the package list is read
 * from `smrt.config.ts`; Vite accepts promised plugins.
 */
export async function smrt(
  options: SmrtPresetOptions = {},
): Promise<SmrtVitePlugin<unknown>[]> {
  const D = SMRT_PRESET_DEFAULTS;
  const objectsDir = options.objectsDir ?? D.objectsDir;
  const typesDir = options.typesDir ?? D.typesDir;
  const routesDir = options.routesDir ?? D.routesDir;
  const configPath = options.configPath ?? D.configPath;
  const configFileName = options.configFileName ?? D.configFileName;
  const rootOption = options.projectRoot
    ? { projectRoot: options.projectRoot }
    : {};

  const { packages, routes: configRoutes } = await resolveConsumerSettings(
    options,
    options.projectRoot ?? process.cwd(),
  );

  const plugins: SmrtVitePlugin<unknown>[] = [];
  if (options.decorators !== false) plugins.push(decoratorPlugin());
  plugins.push(sharedRuntimePlugin());
  // smrtConsumer must precede smrtPlugin, as in the template's hand-written form.
  const projectRoot = options.projectRoot ?? process.cwd();
  const explicitOption = options.expose !== undefined;
  const explicitConfigRoutes =
    !explicitOption &&
    options.cookbookExposure !== true &&
    configRoutes !== undefined;
  const explicit = explicitOption || explicitConfigRoutes;
  const hasCookbookFile = existsSync(join(projectRoot, COOKBOOK_FILE));
  const fromCookbook =
    !explicit && options.cookbookExposure === true && hasCookbookFile;
  if (!explicit && options.cookbookExposure !== true && hasCookbookFile) {
    createLogger({ level: 'info' }).warn(
      `[smrt] Ignoring ${COOKBOOK_FILE} for REST route exposure in code-first smrt() mode (#6623). ` +
        'Pass smrt({ expose: [...] }) or consumer.routes in smrt.config.ts (or [] to host no dependency routes), ' +
        'or opt into hosted cookbook mode via cookbookHostVite() / smrt({ cookbookExposure: true }).',
    );
  }
  if (options.requireExposure && !explicit && !fromCookbook) {
    throw new Error(
      `[smrt] No hosted model exposure configured. Set smrt({ expose: [...] }) or consumer.routes in smrt.config.ts (or [] for no hosted models), or pass smrt({ cookbookExposure: true }) with ${COOKBOOK_FILE} for hosted cookbook composition.`,
    );
  }
  const hosted = explicitOption
    ? validatePackages(options.expose, 'smrt({ expose })')
    : explicitConfigRoutes
      ? (configRoutes ?? [])
      : fromCookbook
        ? resolveCookbookHostedObjects(projectRoot, packages)
        : [];
  if (explicit || fromCookbook) {
    const source = explicitOption
      ? 'smrt({ expose })'
      : explicitConfigRoutes
        ? 'smrt.config consumer.routes'
        : COOKBOOK_FILE;
    createLogger({ level: 'info' }).info(
      `[smrt] Hosted model allowlist: ${source} (${hosted.length} selected)`,
    );
  }
  if (packages.length > 0) {
    plugins.push(
      smrtConsumer({
        ...(options.lazyActivation ? { lazyActivation: true } : {}),
        ...rootOption,
        ...(options.generationSnapshot
          ? { generationSnapshot: options.generationSnapshot }
          : {}),
        packages,
        generateTypes: true,
        typesDir,
        svelteKit:
          hosted.length > 0
            ? {
                objects: hosted,
                routesDir,
                objectsDir,
                configPath,
                configFileName,
              }
            : true,
      }),
    );
  } else {
    const staleRegister = join(projectRoot, '.smrt', 'register.js');
    if (existsSync(staleRegister)) {
      unlinkSync(staleRegister);
    }
  }
  const pluginOptions: SmrtPluginOptions = {
    ...rootOption,
    ...(options.generationSnapshot
      ? { generationSnapshot: options.generationSnapshot }
      : {}),
    consumedPackages: packages,
    include: options.include ?? [`${objectsDir}/**/*.ts`],
    exclude: options.exclude ?? [...D.exclude],
    generateTypes: true,
    typeDeclarationsPath: typesDir,
    svelteKit: {
      ...(options.lazyActivation ? { lazyActivation: true } : {}),
      enabled: true,
      routesDir,
      objectsDir,
      configPath,
      configFileName,
    },
  };
  if (options.hostToolNames)
    pluginOptions.hostToolNames = options.hostToolNames;
  plugins.push(smrtPlugin(pluginOptions));
  return plugins;
}
