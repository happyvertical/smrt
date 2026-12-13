/**
 * @happyvertical/smrt-svelte/cookbook/server
 *
 * Node-only loading for a cookbook app's `+layout.server.ts` (#3749): read and
 * validate `smrt.cookbook.json`, read the installed packages' manifests and
 * return the plain-JSON data `CookbookApp` takes. Also re-exports the pure,
 * Svelte-free builder so a server can derive the shell without a DOM.
 */
import { access, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Cookbook } from '@happyvertical/smrt-types';
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog-tools';
import {
  type CookbookManifest,
  catalogFromManifests,
  narrowCatalog,
  packageIdOf,
} from './catalog.js';
import type { CookbookCatalog } from './types.js';

export type { CookbookAppProps } from './app-props.js';
export { buildCookbookShell } from './build.js';
export {
  type CookbookManifest,
  catalogFromManifests,
  narrowCatalog,
  packageIdOf,
} from './catalog.js';
export { resolveCookbookTheme } from './theme.js';
export type * from './types.js';

export const COOKBOOK_FILE = 'smrt.cookbook.json';

/** The result of validating a cookbook document (`validateCookbook` in smrt-core). */
export type CookbookValidation =
  | { ok: true; cookbook: Cookbook; warnings?: string[] }
  | { ok: false; errors: string[] };

export type CookbookValidator = (
  document: unknown,
  options?: { recipes?: Iterable<string> },
) => CookbookValidation;

/** What `+layout.server.ts` returns and `CookbookApp` takes. Plain JSON. */
export interface CookbookAppData {
  cookbook: Cookbook;
  /** Only the recipes and models the cookbook uses. */
  catalog: CookbookCatalog;
  /** The validator's warnings. */
  warnings: string[];
}

export interface LoadCookbookAppOptions {
  /** Project root; default `process.cwd()`. */
  root?: string;
  /** Cookbook file relative to `root`; default {@link COOKBOOK_FILE}. */
  file?: string;
  /**
   * Packages whose `manifest.json` to read. Default: every dependency of the
   * project's `package.json` that exports `./manifest.json`.
   */
  packages?: readonly string[];
  /**
   * The validator. Default: `validateCookbook` from
   * `@happyvertical/smrt-core/cookbook`, which the app depends on.
   */
  validate?: CookbookValidator;
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function defaultValidator(): Promise<CookbookValidator> {
  try {
    const mod = (await import(
      /* @vite-ignore */ '@happyvertical/smrt-core/cookbook'
    )) as { validateCookbook: CookbookValidator };
    return mod.validateCookbook;
  } catch (error) {
    throw new Error(
      'loadCookbookApp needs @happyvertical/smrt-core (it validates the ' +
        'cookbook); install it or pass `validate`. ' +
        (error instanceof Error ? error.message : String(error)),
    );
  }
}

/** Dependencies of the project that publish a manifest. */
async function manifestPackages(root: string): Promise<string[]> {
  const pkg = (await readJson(join(root, 'package.json'))) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).sort();
}

/**
 * Read a package's `manifest.json` through its `./manifest.json` (or
 * `./manifest`) export; `null` when the package has none or is not installed.
 */
export async function readInstalledManifest(
  root: string,
  packageName: string,
): Promise<CookbookManifest | null> {
  const require = createRequire(join(resolve(root), 'package.json'));
  for (const subpath of ['manifest.json', 'manifest']) {
    try {
      const path = require.resolve(`${packageName}/${subpath}`);
      const manifest = (await readJson(path)) as Partial<CookbookManifest>;
      if (manifest && typeof manifest === 'object' && manifest.packageName) {
        return manifest as CookbookManifest;
      }
    } catch {
      // Not exported or not installed: try the next subpath.
    }
  }
  return null;
}

/** Read the manifests of `packages`, skipping those that have none. */
export async function readInstalledManifests(
  root: string,
  packages?: readonly string[],
): Promise<CookbookManifest[]> {
  const names = packages ?? (await manifestPackages(root));
  const found = await Promise.all(
    names.map((name) => readInstalledManifest(root, name)),
  );
  return found.filter((m): m is CookbookManifest => m !== null);
}

/**
 * Load and validate the project's cookbook and resolve it against the
 * installed packages' recipes. Throws when the cookbook is missing or invalid
 * (the message lists every problem), including a recipe no installed package
 * declares.
 */
export async function loadCookbookApp(
  options: LoadCookbookAppOptions = {},
): Promise<CookbookAppData> {
  const root = resolve(options.root ?? process.cwd());
  const file = options.file ?? COOKBOOK_FILE;
  const validate = options.validate ?? (await defaultValidator());
  let document: unknown;
  try {
    document = await readJson(join(root, file));
  } catch (error) {
    throw new Error(
      `Cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const manifests = await readInstalledManifests(root, options.packages);
  const full = catalogFromManifests(manifests);
  const result = validate(document, {
    recipes: full.recipes.map((r) => r.id),
  });
  if (!result.ok) {
    throw new Error(
      `${file} is not a valid cookbook:\n- ${result.errors.join('\n- ')}`,
    );
  }
  const { cookbook } = result;
  const warnings = [...(result.warnings ?? [])];
  return {
    cookbook,
    catalog: narrowCatalog(full, {
      recipes: cookbook.recipes,
      features: cookbook.features ?? [],
    }),
    warnings,
  };
}

/**
 * The message catalogs of everything the cookbook shows: smrt-ui, smrt-svelte
 * and every installed package that declares one of its recipes or owns one of
 * its models. Feed them to `assembleApplicationCatalog` (and to a language
 * settings surface), so navigation and panel captions follow the language.
 * Like manifests, a package must be a dependency of the project; one without
 * an `i18n/catalog` is skipped and shows its English fallbacks.
 */
export async function loadCookbookCatalogs(
  app: Pick<CookbookAppData, 'cookbook' | 'catalog'>,
  options: Pick<LoadCookbookAppOptions, 'root' | 'packages'> = {},
): Promise<ApplicationMessageCatalog[]> {
  const root = resolve(options.root ?? process.cwd());
  const require = createRequire(join(root, 'package.json'));
  const applied = new Set(app.cookbook.recipes);
  const modelPackages = new Set(
    app.catalog.models.map((model) => model.id.split(':')[0]),
  );
  const base = await Promise.all([
    import('@happyvertical/smrt-ui/i18n/catalog'),
    import('../../i18n/catalog.js'),
  ]);
  const catalogs: ApplicationMessageCatalog[] = base.map(
    (module) => module.messageCatalog,
  );
  for (const manifest of await readInstalledManifests(root, options.packages)) {
    const used =
      modelPackages.has(manifest.packageName) ||
      modelPackages.has(packageIdOf(manifest.packageName)) ||
      catalogFromManifests([manifest]).recipes.some((r) => applied.has(r.id));
    if (!used) continue;
    const path = catalogPath(require, manifest.packageName);
    if (!path) continue;
    const module = (await import(
      /* @vite-ignore */ pathToFileURL(path).href
    )) as { messageCatalog?: ApplicationMessageCatalog };
    if (module.messageCatalog) catalogs.push(module.messageCatalog);
  }
  return catalogs;
}

/**
 * A package's built `i18n/catalog`. Several packages export it for `import`
 * only, which `require.resolve` cannot see; it sits beside the manifest.
 */
function catalogPath(
  require: NodeJS.Require,
  packageName: string,
): string | null {
  try {
    return require.resolve(`${packageName}/i18n/catalog`);
  } catch {
    // Not exported for `require`.
  }
  for (const subpath of ['manifest.json', 'manifest']) {
    try {
      const path = join(
        dirname(require.resolve(`${packageName}/${subpath}`)),
        'i18n',
        'catalog.js',
      );
      require.resolve(path);
      return path;
    } catch {
      // Not exported, or no catalog.
    }
  }
  return null;
}

/** Whether `root` has a cookbook file (for apps that fall back to a plain shell). */
export async function hasCookbook(
  root: string = process.cwd(),
  file: string = COOKBOOK_FILE,
): Promise<boolean> {
  try {
    await access(join(resolve(root), file));
    return true;
  } catch {
    return false;
  }
}
