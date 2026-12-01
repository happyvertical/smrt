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

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { importProjectVite } from '../utils/import-project-vite.js';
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

/** Local string import-map targets supported by the standalone worker bundle. */
export function projectImportAliases(
  projectRoot: string,
  imports: unknown,
): SmrtAlias[] {
  if (!imports || typeof imports !== 'object' || Array.isArray(imports))
    return [];
  const aliases: SmrtAlias[] = [];
  for (const [specifier, target] of Object.entries(imports)) {
    if (
      !specifier.startsWith('#') ||
      typeof target !== 'string' ||
      !target.startsWith('./')
    )
      continue;
    const wildcard = specifier.endsWith('/*') && target.endsWith('/*');
    if ((specifier.includes('*') || target.includes('*')) && !wildcard)
      continue;
    const replacement = resolve(
      projectRoot,
      wildcard ? target.slice(0, -2) : target,
    );
    if (!isProjectSource(projectRoot, replacement)) continue;
    aliases.push({
      find: wildcard
        ? specifier.slice(0, -2)
        : new RegExp(`^${specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      replacement,
    });
  }
  return aliases;
}

function matchesAlias(id: string, alias: SmrtAlias): boolean {
  const { find } = alias;
  if (typeof find === 'string') return id === find || id.startsWith(`${find}/`);
  find.lastIndex = 0;
  return find.test(id);
}

/**
 * Rollup `external` predicate: bundle relative, absolute (resolved), virtual,
 * and project-alias imports; keep every other bare specifier external.
 */
export function createWorkerRegistrationExternal(
  aliases: readonly SmrtAlias[],
): (id: string) => boolean {
  return (id) => {
    if (id.startsWith('.') || id.startsWith('\0') || isAbsolute(id)) {
      return false;
    }
    if (aliases.some((alias) => matchesAlias(id, alias))) return false;
    // Vite/Oxc lowers legacy decorators to imports from this package. It is a
    // core build dependency, not a consumer dependency, so bundle its root and
    // helper subpaths into the standalone worker artifact.
    if (
      id === '@oxc-project/runtime' ||
      id.startsWith('@oxc-project/runtime/')
    ) {
      return false;
    }
    return true;
  };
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
  const outDir = resolve(projectRoot, WORKER_REGISTRATION_DIR);
  const aliases = projectSourceAliases(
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
    plugins: [],
    resolve: { alias: aliases },
    oxc: resolvedConfig.oxc,
    // Externalization is decided by `external` below, not Vite's SSR
    // heuristics, so a package import can never be inlined into the bundle.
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
        external: createWorkerRegistrationExternal(aliases),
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
