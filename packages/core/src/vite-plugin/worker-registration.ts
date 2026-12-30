/**
 * Compiled application registration for out-of-bundle Node processes (#3117).
 *
 * A SvelteKit app registers its own `@smrt()` objects through the generated
 * `smrt-register.ts`, which only the Vite build compiles — and adapter-node
 * re-bundles the server from its own entries, so that module never exists as
 * an importable file in `build/`. A deployed task or schedule worker is plain
 * ESM run by `node`, so without this artifact `ObjectRegistry.getClass()`
 * cannot resolve any application object and every app-defined job throws
 * `Unknown object type` before its method runs.
 *
 * After a production build, this compiles that same generated module into
 * `.smrt/runtime/register.js`: one ESM entry that registers the app's local
 * objects AND its consumed packages' objects (via the `.smrt/register.js` it
 * imports), with each class's package-qualified identity and isolated
 * manifest exactly as the web server registers them. Application sources are
 * bundled; package imports stay external and are resolved from `node_modules`
 * at runtime, except Oxc's decorator helper. Oxc injects that helper into
 * transformed application classes but applications do not declare it, so the
 * artifact bundles it. `@happyvertical/*` packages stay external so the worker
 * and `@happyvertical/smrt-core` share one registry.
 */

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve as resolveImport } from 'import-meta-resolve';
import { findInstalledPackageJson } from '../manifest/installed-package-manifest.js';
import { importProjectVite } from '../utils/import-project-vite.js';
import { resolvesToTypeScriptSource } from '../utils/resolve-typescript-source.js';
import type { SmrtAlias, SmrtResolvedConfig } from './plugin-contract.js';

/** Directory (under the project root) the compiled registration is written to. */
export const WORKER_REGISTRATION_DIR = '.smrt/runtime';

/** Entry file name inside {@link WORKER_REGISTRATION_DIR}. */
export const WORKER_REGISTRATION_ENTRY = 'register.js';

/** Project-relative path a worker imports: `.smrt/runtime/register.js`. */
export const WORKER_REGISTRATION_PATH = `${WORKER_REGISTRATION_DIR}/${WORKER_REGISTRATION_ENTRY}`;

/** Is `child` the project root or inside it (and not under node_modules)? */
function isProjectSource(projectRoot: string, child: string): boolean {
  const rel = relative(projectRoot, child);
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  return !rel.split(/[\\/]/).includes('node_modules');
}

/**
 * The resolved aliases that point at the application's own sources (e.g.
 * SvelteKit's `#lib` → `src/lib`). Aliases that map a package name elsewhere
 * are dropped: the compiled registration must import packages exactly as the
 * deployed process resolves them, from `node_modules`.
 */
export function projectSourceAliases(
  projectRoot: string,
  aliases: readonly SmrtAlias[] | undefined,
): SmrtAlias[] {
  return (aliases ?? []).filter(
    (alias) =>
      typeof alias.replacement === 'string' &&
      isAbsolute(alias.replacement) &&
      isProjectSource(projectRoot, alias.replacement),
  );
}

interface WorkerRegistrationAlias extends SmrtAlias {
  /** A selected map entry delegated to Node must shadow broader local entries. */
  packageImportExternal?: true;
  packageImportPattern?: { projectRoot: string; target: string };
}

function localPackageTarget(
  projectRoot: string,
  target: string,
  checkDirectory = true,
): boolean {
  // Delegate URL escapes, query/fragment targets and invalid package segments
  // to Node rather than interpreting them as Vite filesystem aliases.
  if (
    !target.startsWith('./') ||
    /[%?#\\]/.test(target) ||
    [...target].some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  )
    return false;
  if (
    target
      .slice(2)
      .split('/')
      .some(
        (part) =>
          part === '.' ||
          part === '..' ||
          part.toLowerCase() === 'node_modules',
      )
  )
    return false;
  const path = resolve(projectRoot, target);
  return (
    isProjectSource(projectRoot, path) &&
    (!checkDirectory || !(existsSync(path) && statSync(path).isDirectory()))
  );
}

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function aliasReplacement(value: string): string {
  return value.replaceAll('$', () => '$$');
}

/** Node-precedence map entries; unsupported selections stay external, not absent. */
export function projectImportAliases(
  projectRoot: string,
  imports: unknown,
): WorkerRegistrationAlias[] {
  if (!imports || typeof imports !== 'object' || Array.isArray(imports))
    return [];
  const entries = Object.entries(imports).filter(
    ([key]) =>
      key.startsWith('#') &&
      key !== '#' &&
      !key.startsWith('#/') &&
      key.indexOf('*') === key.lastIndexOf('*'),
  );
  entries.sort(([a], [b]) => {
    const ai = a.indexOf('*');
    const bi = b.indexOf('*');
    if (ai === -1) return bi === -1 ? 0 : -1;
    if (bi === -1) return 1;
    return bi - ai || b.length - a.length;
  });
  return entries.map(([specifier, target]) => {
    const star = specifier.indexOf('*');
    const find =
      star === -1
        ? new RegExp(`^${escapePattern(specifier)}$`)
        : new RegExp(
            `^${escapePattern(specifier.slice(0, star))}(.+)${escapePattern(specifier.slice(star + 1))}$`,
          );
    const wildcard =
      specifier.endsWith('/*') &&
      typeof target === 'string' &&
      target.endsWith('/*') &&
      target.indexOf('*') === target.lastIndexOf('*');
    const supported =
      typeof target === 'string' &&
      (wildcard || (star === -1 && !target.includes('*'))) &&
      localPackageTarget(
        projectRoot,
        wildcard ? target.replace('*', '__smrt_import__') : target,
        !wildcard,
      );
    if (!supported)
      return {
        find,
        replacement: specifier,
        packageImportExternal: true as const,
      };
    const replacement = wildcard
      ? `${aliasReplacement(resolve(projectRoot, target.slice(0, -2)))}/$1`
      : aliasReplacement(resolve(projectRoot, target));
    return {
      find,
      replacement,
      ...(wildcard ? { packageImportPattern: { projectRoot, target } } : {}),
    };
  });
}

function matchesAlias(id: string, alias: SmrtAlias): boolean {
  const { find } = alias;
  if (typeof find === 'string') return id === find || id.startsWith(`${find}/`);
  find.lastIndex = 0;
  return find.test(id);
}

function encodeRelativeModuleSpecifier(relFsPath: string): string {
  const encoded = relFsPath
    .split(sep)
    .map((segment) =>
      segment === '.' || segment === '..'
        ? segment
        : segment
            .replaceAll('%', '%25')
            .replaceAll('#', '%23')
            .replaceAll('?', '%3F'),
    )
    .join('/');
  return encoded.startsWith('.') ? encoded : `./${encoded}`;
}

function tryResolveFileFromDir(
  specifier: string,
  fromDir: string,
): { realPath: string; fileUrl: string } | null {
  try {
    const fileUrl = resolveImport(
      specifier,
      pathToFileURL(join(fromDir, 'package.json')).href,
    );
    if (!fileUrl.startsWith('file:')) return null;
    return {
      realPath: realpathSync(fileURLToPath(fileUrl)),
      fileUrl,
    };
  } catch {
    return null;
  }
}

function resolveDivergentImporterExternal(
  id: string,
  importer: string | undefined,
  projectRoot: string | undefined,
): { realPath: string; fileUrl: string } | null {
  if (
    !projectRoot ||
    !importer ||
    importer.startsWith('\0') ||
    !isAbsolute(importer) ||
    id.startsWith('.') ||
    id.startsWith('\0') ||
    id.startsWith('#') ||
    id.startsWith('node:') ||
    isAbsolute(id)
  ) {
    return null;
  }
  const importerDir = dirname(importer);
  if (importerDir === projectRoot) {
    return null;
  }
  const importerResolved = tryResolveFileFromDir(id, importerDir);
  if (!importerResolved) {
    return null;
  }
  const rootResolved = tryResolveFileFromDir(id, projectRoot);
  if (rootResolved?.realPath === importerResolved.realPath) {
    return null;
  }
  return importerResolved;
}

/**
 * Rollup `external` predicate: bundle relative, absolute (resolved), virtual,
 * project-alias imports, Oxc decorator runtime helpers, and bare workspace
 * providers whose ESM `import` condition resolves to TypeScript source
 * (#6628); keep compiled JavaScript packages external so the worker and
 * `@happyvertical/smrt-core` share one live `ObjectRegistry`.
 */
export function createWorkerRegistrationExternal(
  aliases: readonly WorkerRegistrationAlias[],
  projectRoot?: string,
  deferDivergentImporterExternals = false,
): (id: string, importer?: string) => boolean {
  const tsResolutionMemo = new Map<string, boolean>();
  const isTypeScriptBarePackage = (id: string, importer?: string): boolean => {
    if (!projectRoot || id.startsWith('node:')) return false;
    const importerDir =
      importer && isAbsolute(importer) && !importer.startsWith('\0')
        ? dirname(importer)
        : projectRoot;
    const check = (dir: string): boolean => {
      const key = `${dir}\0${id}`;
      let cached = tsResolutionMemo.get(key);
      if (cached === undefined) {
        cached = resolvesToTypeScriptSource(id, dir);
        tsResolutionMemo.set(key, cached);
      }
      return cached;
    };
    return (
      check(importerDir) || (importerDir !== projectRoot && check(projectRoot))
    );
  };

  return (id, importer) => {
    if (id.startsWith('.') || id.startsWith('\0') || isAbsolute(id)) {
      return false;
    }
    const alias = aliases.find((candidate) => matchesAlias(id, candidate));
    if (alias) {
      if (alias.packageImportExternal) return true;
      if (alias.packageImportPattern && alias.find instanceof RegExp) {
        const subpath = alias.find.exec(id)?.[1];
        const { projectRoot: aliasRoot, target } = alias.packageImportPattern;
        if (
          !subpath ||
          !localPackageTarget(
            aliasRoot,
            target.replaceAll('*', () => subpath),
          )
        )
          return true;
      }
      return false;
    }
    // Vite/Oxc lowers legacy decorators to imports from this package. It is a
    // core build dependency, not a consumer dependency, so bundle its root and
    // helper subpaths into the standalone worker artifact.
    if (
      id === '@oxc-project/runtime' ||
      id.startsWith('@oxc-project/runtime/')
    ) {
      return false;
    }
    if (isTypeScriptBarePackage(id, importer)) {
      return false;
    }
    // Defer divergent importer-local compiled JS dependencies to the plugin's
    // `resolveId` hook so Rollup/Rolldown does not short-circuit them as bare
    // specifiers unresolvable from `.smrt/runtime` (#6628).
    if (
      deferDivergentImporterExternals &&
      resolveDivergentImporterExternal(id, importer, projectRoot) !== null
    ) {
      return false;
    }
    return true;
  };
}

/**
 * Preserve importer-scoped resolution for compiled JavaScript dependencies
 * imported by a bundled TypeScript-source provider (#6628). Under strict
 * `pnpm` package isolation, a transitive dependency installed only inside the
 * provider's package graph cannot be resolved as a bare specifier from
 * `.smrt/runtime/` or `.smrt/runtime/chunks/` at runtime (or may resolve to a
 * different version at the project root). Rewriting only divergent targets to
 * chunk-accurate relative external paths keeps module singletons and directory
 * relocatability intact without bundling JS packages.
 */
function createWorkerTransitiveExternalPlugin(
  aliases: readonly WorkerRegistrationAlias[],
  projectRoot: string,
  outDir: string,
) {
  const isDefaultExternal = createWorkerRegistrationExternal(
    aliases,
    projectRoot,
    false,
  );
  const rewrittenTargets = new Map<string, string>();

  return {
    name: 'smrt:worker-transitive-external',
    resolveId(
      id: string,
      importer?: string,
    ): { id: string; external: true } | null {
      if (!isDefaultExternal(id, importer)) {
        return null;
      }
      const divergent = resolveDivergentImporterExternal(
        id,
        importer,
        projectRoot,
      );
      if (!divergent) {
        return null;
      }
      const canonicalUrl = pathToFileURL(divergent.realPath).href;
      rewrittenTargets.set(canonicalUrl, divergent.realPath);
      return { id: canonicalUrl, external: true };
    },
    renderChunk(
      code: string,
      chunk: { fileName: string },
    ): { code: string; map: null } | null {
      if (rewrittenTargets.size === 0) {
        return null;
      }
      const chunkDir = dirname(join(outDir, chunk.fileName));
      let nextCode = code;
      for (const [canonicalUrl, realPath] of rewrittenTargets) {
        if (!nextCode.includes(canonicalUrl)) continue;
        const rel = relative(chunkDir, realPath);
        if (!rel || isAbsolute(rel)) continue;
        const normalizedRel = encodeRelativeModuleSpecifier(rel);
        nextCode = nextCode.replaceAll(canonicalUrl, normalizedRel);
      }
      return nextCode === code ? null : { code: nextCode, map: null };
    },
  };
}

/**
 * Fail fast when `.smrt/register.js` contains an un-hoisted transitive
 * `importSmrtDependency(specifier, providerPackageName)` call whose target
 * resolves to TypeScript source (#6628). Rollup cannot bundle `@vite-ignore`
 * runtime-hook imports, and plain Node cannot execute decorated `.ts` files
 * inside `node_modules`.
 */
function assertNoTransitiveTypeScriptWorkerImports(projectRoot: string): void {
  const consumerRegisterPath = join(projectRoot, '.smrt', 'register.js');
  if (!existsSync(consumerRegisterPath)) return;
  let source: string;
  try {
    source = readFileSync(consumerRegisterPath, 'utf8');
  } catch {
    return;
  }

  const pattern =
    /importSmrtDependency\(\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*\)/g;
  const unbundleable: Array<{ specifier: string; provider: string }> = [];
  for (const match of source.matchAll(pattern)) {
    try {
      const specifier = JSON.parse(match[1]) as string;
      const provider = JSON.parse(match[2]) as string;
      const providerPkgJson = findInstalledPackageJson(provider, projectRoot);
      if (
        providerPkgJson &&
        resolvesToTypeScriptSource(specifier, dirname(providerPkgJson))
      ) {
        unbundleable.push({ specifier, provider });
      }
    } catch {
      // Ignore malformed non-JSON matches in hand-authored test fixtures.
    }
  }

  if (unbundleable.length > 0) {
    const details = unbundleable
      .map(
        ({ specifier, provider }) =>
          `'${specifier}' (loaded transitively through '${provider}')`,
      )
      .join(', ');
    throw new Error(
      `[smrt] Cannot compile worker registration (${WORKER_REGISTRATION_PATH}): ${details} resolves to TypeScript source behind a runtime import hook that plain Node cannot execute. Publish compiled JavaScript exports from the provider package, or add the package as a direct dependency of the application so Vite can transpile its @smrt() constructors into ${WORKER_REGISTRATION_PATH} (#6628).`,
    );
  }
}

export interface BuildWorkerRegistrationOptions {
  /** The application root (where `.smrt/` lives). */
  projectRoot: string;
  /** The generated `smrt-register.ts` to compile. */
  registrationFile: string;
  /** The consumer build's resolved config (aliases, decorator transform, mode). */
  resolvedConfig: Pick<SmrtResolvedConfig, 'mode' | 'oxc' | 'resolve'>;
}

/**
 * Compile the generated registration into `.smrt/runtime/register.js`.
 * Returns the absolute output path. Throws on failure: a worker without it
 * cannot run any application-defined job, so the build must fail closed.
 */
export async function buildWorkerRegistration(
  options: BuildWorkerRegistrationOptions,
): Promise<string> {
  const { projectRoot, registrationFile, resolvedConfig } = options;
  assertNoTransitiveTypeScriptWorkerImports(projectRoot);
  const outDir = resolve(projectRoot, WORKER_REGISTRATION_DIR);
  const aliases: WorkerRegistrationAlias[] = projectSourceAliases(
    projectRoot,
    resolvedConfig.resolve.alias,
  );
  const packageFile = join(projectRoot, 'package.json');
  if (existsSync(packageFile)) {
    aliases.push(
      ...projectImportAliases(
        projectRoot,
        JSON.parse(readFileSync(packageFile, 'utf8')).imports,
      ),
    );
  }
  const { build } = await importProjectVite(projectRoot, 'Worker registration');
  await build({
    configFile: false,
    envFile: false,
    root: projectRoot,
    mode: resolvedConfig.mode,
    logLevel: 'warn',
    clearScreen: false,
    publicDir: false,
    // No consumer plugins: the generated module is plain TypeScript over the
    // app's decorated classes, and re-running smrtPlugin here would recurse.
    plugins: [
      createWorkerTransitiveExternalPlugin(aliases, projectRoot, outDir),
    ],
    define: {
      __SMRT_WORKER_COMPILED__: 'true',
    },
    resolve: { alias: aliases.filter((alias) => !alias.packageImportExternal) },
    oxc:
      resolvedConfig.oxc === false
        ? false
        : {
            ...resolvedConfig.oxc,
            decorator: {
              legacy: true,
              emitDecoratorMetadata: true,
              ...resolvedConfig.oxc?.decorator,
            },
          },
    // Externalization is decided by `external` below, not Vite's SSR
    // heuristics, so a package import can never be inlined into the bundle
    // unless it resolves to TypeScript source (#6628).
    ssr: { target: 'node', noExternal: true },
    build: {
      ssr: registrationFile,
      outDir,
      emptyOutDir: true,
      copyPublicDir: false,
      minify: false,
      sourcemap: true,
      reportCompressedSize: false,
      rollupOptions: {
        external: createWorkerRegistrationExternal(aliases, projectRoot, true),
        output: {
          format: 'es',
          entryFileNames: WORKER_REGISTRATION_ENTRY,
          chunkFileNames: 'chunks/[name]-[hash].js',
        },
      },
    },
  });
  return join(outDir, WORKER_REGISTRATION_ENTRY);
}
