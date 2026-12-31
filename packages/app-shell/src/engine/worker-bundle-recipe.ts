// The esbuild recipe for the split worker bundle (#5213, #6349), published as
// `@happyvertical/smrt-app-shell/worker-bundle-recipe` so the package build
// (`tools/bundle-worker.mjs`) and any host that bundles the worker from a
// locked install tree (the desktop bundler) cannot drift apart. It is plain
// data plus the manifest writer: it never imports esbuild, the caller owns
// that (and its version).
//
// Rules this recipe keeps:
// - NEVER minify identifiers. smrt claims tables by class name
//   (`_smrt_billing_relationships`), and a mangled name collides. `keepNames`
//   also stops the bundler from renaming a colliding top-level class
//   (`Foo` -> `Foo2`), which would change its `.name`. Whitespace and syntax
//   minification gain nothing, so none is used.
// - Native add-ons and wasm stay external and resolve from this package at
//   run time, so the bundle must sit inside the package.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';

/** Modules the bundle must leave to the package's own `node_modules`. */
export const WORKER_BUNDLE_EXTERNALS: readonly string[] = [
  // The QuickJS variants each ship an `emscripten-module.wasm` the glue code
  // opens next to itself; they must stay where the package put them.
  'quickjs-emscripten',
  'quickjs-emscripten-core',
  '@jitl/*',
  '@duckdb/*',
  'duckdb',
  'libsql',
  // PGlite (the engine suite's PostgreSQL pass) loads its WebAssembly files
  // next to itself, like QuickJS above.
  '@electric-sql/pglite',
  // Optional peers the jobs and AI packages load with a lazy `import()` inside
  // a try/catch (BullJobStore, BullMQJobStore, CloudTasksJobStore, WebLLM).
  // They are CommonJS or emscripten code that reads `__dirname` (ESM has none)
  // and finds sibling files (`bull/lib/commands`, `master.js`, the gRPC protos,
  // WebLLM's wasm) next to itself, so a bundled copy would throw when first
  // used. External, they resolve from the host's install like the source
  // worker's do, and an absent peer fails with the stores' own "X is required"
  // message. `msgpackr-extract` (bullmq's addon) is looked up by `__dirname`.
  'bull',
  'bullmq',
  '@google-cloud/tasks',
  '@mlc-ai/web-llm',
  'msgpackr-extract',
  'pg-native',
  'better-sqlite3',
  'bufferutil',
  'utf-8-validate',
  'fsevents',
  '*.node',
];

/** Bundled CommonJS dependencies call `require`. */
export const WORKER_BUNDLE_BANNER =
  "import { createRequire as __smrtCreateRequire } from 'node:module';\nconst require = __smrtCreateRequire(import.meta.url);";

/** The bundle's entry file name inside its output directory. */
export const WORKER_BUNDLE_ENTRY = 'app-worker.js';

/** The manifest next to the entry (`worker-bundle/manifest.json`). */
export const WORKER_BUNDLE_MANIFEST = 'manifest.json';

/** The dist-relative entry whose digest the stale-bundle check compares. */
export const WORKER_BUNDLE_INPUT = 'dist/engine/app-worker.js';

/**
 * esbuild `build()` options for the worker bundle: the compiled worker entry
 * (`<package>/dist/engine/app-worker.js`) into `outdir`. `metafile` is on, the
 * manifest is made from it ({@link writeWorkerBundleManifest}).
 */
export function workerBundleOptions(args: {
  entry: string;
  outdir: string;
  /**
   * SMRT packages whose modules travel in the bundle
   * ({@link workerBundlePackages}): each module is one more entry of the same
   * split build, so it shares core and every other common module with the
   * worker instead of bringing a second copy.
   */
  packages?: readonly WorkerBundlePackageInput[];
}): Record<string, unknown> {
  const extra = Object.fromEntries(
    (args.packages ?? []).flatMap((pkg) =>
      Object.entries(pkg.modules).map(([file, name]) => [
        name,
        join(pkg.root, ...file.split('/')),
      ]),
    ),
  );
  return {
    entryPoints: Object.keys(extra).length
      ? { [WORKER_BUNDLE_ENTRY.replace(/\.js$/, '')]: args.entry, ...extra }
      : [args.entry],
    outdir: args.outdir,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'node',
    target: 'node26',
    keepNames: true,
    minify: false,
    legalComments: 'none',
    metafile: true,
    logLevel: 'warning',
    external: [...WORKER_BUNDLE_EXTERNALS],
    banner: { js: WORKER_BUNDLE_BANNER },
  };
}

/** A package's modules in the bundle, as the manifest records them. */
export interface WorkerBundlePackage {
  /** The package's `package.json` version the modules were bundled from. */
  version: string;
  /** Package-relative module file (`dist/index.js`) to its output file name. */
  modules: Record<string, string>;
}

/** A package to bundle: where it is and which of its modules are entries. */
export interface WorkerBundlePackageInput {
  name: string;
  version: string;
  /** The package's folder. */
  root: string;
  /** Package-relative module file to its entry name (the output, less `.js`). */
  modules: Record<string, string>;
}

/** The folder of the package that owns `file` (the nearest `package.json` named `name`). */
export function packageFolder(file: string, name: string): string {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const json = join(dir, 'package.json');
    if (existsSync(json)) {
      const found = JSON.parse(readFileSync(json, 'utf8')) as { name?: string };
      if (found.name === name) return dir;
    }
    if (dir === dirname(dir))
      throw new Error(`${name}: could not find its package folder`);
  }
}

/**
 * The package-relative file an ES `import` of `specifier` (the package `name`,
 * or a subpath of it) loads: the package's `exports` entry under the `import`,
 * `node` or `default` condition.
 */
export function packageExportFile(
  root: string,
  name: string,
  specifier: string,
): string {
  const subpath = `.${specifier.slice(name.length)}`;
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    exports?: unknown;
  };
  const pick = (entry: unknown): string | undefined => {
    if (typeof entry === 'string') return entry;
    if (!entry || typeof entry !== 'object') return undefined;
    for (const condition of ['import', 'node', 'default']) {
      const found = pick((entry as Record<string, unknown>)[condition]);
      if (found) return found;
    }
    return undefined;
  };
  const exports = pkg.exports as Record<string, unknown> | undefined;
  const target = pick(
    exports && Object.keys(exports).some((k) => k.startsWith('.'))
      ? exports[subpath]
      : subpath === '.'
        ? exports
        : undefined,
  );
  if (!target) throw new Error(`${specifier} is not something ${name} exports`);
  return target.replace(/^\.\//, '');
}

/**
 * The modules of `packages` (package names, found from `from` like any
 * import) that an app worker imports when one of their recipes is on: the
 * module of every model class and of every recipe's operations, as each
 * package's manifest names them. The same reading the engine's recipe catalog
 * does at run time, so the bundle holds exactly what a worker would load.
 */
export function workerBundlePackages(
  packages: readonly string[],
  from: URL | string,
): WorkerBundlePackageInput[] {
  const require = createRequire(from);
  const read = [...new Set(packages)].sort().map((name) => {
    let file: string;
    try {
      file = require.resolve(`${name}/manifest`);
    } catch (cause) {
      throw new Error(
        `${name} is not installed where this app is built, or publishes no manifest`,
        { cause },
      );
    }
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as {
      packageName?: string;
      packageVersion?: string;
      objects?: Record<
        string,
        {
          className?: string;
          importPath?: string;
          collectionOf?: string;
          schema?: { tableName?: string };
        }
      >;
      recipes?: Array<{ operationSurface?: unknown }>;
    };
    if (manifest.packageName !== name)
      throw new Error(`${name}: its manifest names ${manifest.packageName}`);
    return { name, manifest, root: packageFolder(file, name) };
  });
  const out = new Map<string, WorkerBundlePackageInput>(
    read.map(({ name, manifest, root }) => [
      name,
      { name, version: String(manifest.packageVersion), root, modules: {} },
    ]),
  );
  const files: Array<[string, string]> = [];
  const add = (specifier: string) => {
    const owner = [...out.keys()]
      .filter((name) => specifier === name || specifier.startsWith(`${name}/`))
      .sort((a, b) => b.length - a.length)[0];
    if (!owner) throw new Error(`${specifier} is not an offered package`);
    const pkg = out.get(owner) as WorkerBundlePackageInput;
    const file = packageExportFile(pkg.root, owner, specifier);
    if (!files.some(([n, f]) => n === owner && f === file))
      files.push([owner, file]);
  };
  for (const { manifest } of read) {
    for (const object of Object.values(manifest.objects ?? {}))
      if (
        object.collectionOf === undefined &&
        object.schema?.tableName &&
        object.className &&
        object.importPath
      )
        add(object.importPath);
    for (const recipe of manifest.recipes ?? [])
      if (typeof recipe.operationSurface === 'string')
        add(
          recipe.operationSurface.slice(
            0,
            recipe.operationSurface.lastIndexOf('#'),
          ),
        );
  }
  files
    .sort(([a, x], [b, y]) =>
      a === b ? x.localeCompare(y) : a.localeCompare(b),
    )
    .forEach(([name, file], index) => {
      (out.get(name) as WorkerBundlePackageInput).modules[file] =
        `package-${index + 1}`;
    });
  return [...out.values()];
}

/** `worker-bundle/manifest.json`, schema 1. */
export interface WorkerBundleManifest {
  schema: 1;
  /** The app-shell `package.json` version the bundle was built from. */
  appShellVersion: string;
  esbuildVersion: string;
  /** Entry file name; its digest is `outputs[entry]`. */
  entry: string;
  /** sha256 over the sorted `path\0sha256` lines of `inputs`. */
  inputDigest: string;
  /** Output file name (relative to the bundle dir) to sha256. */
  outputs: Record<string, string>;
  /** Package-relative `dist/` input path to sha256 (what `inputDigest` covers). */
  inputs: Record<string, string>;
  /**
   * SMRT packages whose modules are in the bundle, by package name. Absent
   * when the bundle holds the engine alone: a worker from it cannot run a
   * package's recipe.
   */
  packages?: Record<string, WorkerBundlePackage>;
}

export const sha256 = (data: Buffer | string): string =>
  createHash('sha256').update(data).digest('hex');

/** The digest of an `inputs` map (sorted paths, so it is order-free). */
export function workerBundleInputDigest(
  inputs: Record<string, string>,
): string {
  const h = createHash('sha256');
  for (const k of Object.keys(inputs).sort()) h.update(`${k}\0${inputs[k]}\n`);
  return h.digest('hex');
}

/** Metafile shape the manifest reads (esbuild's `metafile`). */
interface BuildMetafile {
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
}

/**
 * Write `manifest.json` into `outdir` from a finished build's metafile.
 * `packageRoot` is the app-shell directory (`dist/` inputs are digested
 * relative to it); metafile paths are relative to `cwd` (the build's working
 * directory, `process.cwd()` by default).
 */
export function writeWorkerBundleManifest(args: {
  metafile: BuildMetafile;
  outdir: string;
  packageRoot: string;
  appShellVersion: string;
  esbuildVersion: string;
  cwd?: string;
  /** What {@link workerBundleOptions} was given. */
  packages?: readonly WorkerBundlePackageInput[];
}): WorkerBundleManifest {
  const cwd = args.cwd ?? process.cwd();
  const distPrefix = `dist${sep}`;
  const inputs: Record<string, string> = {};
  for (const key of Object.keys(args.metafile.inputs)) {
    const abs = resolve(cwd, key);
    const rel = relative(args.packageRoot, abs);
    if (!rel.startsWith(distPrefix)) continue;
    inputs[rel.split(sep).join('/')] = sha256(readFileSync(abs));
  }
  const outputs: Record<string, string> = {};
  for (const key of Object.keys(args.metafile.outputs)) {
    const abs = resolve(cwd, key);
    const rel = relative(args.outdir, abs);
    if (rel.startsWith('..') || !rel.endsWith('.js')) continue;
    outputs[rel.split(sep).join('/')] = sha256(readFileSync(abs));
  }
  const packages: Record<string, WorkerBundlePackage> = {};
  for (const pkg of args.packages ?? []) {
    const modules: Record<string, string> = {};
    for (const [file, name] of Object.entries(pkg.modules)) {
      if (!Object.hasOwn(outputs, `${name}.js`))
        throw new Error(`the bundle has no output for ${pkg.name}/${file}`);
      modules[file] = `${name}.js`;
    }
    packages[pkg.name] = { version: pkg.version, modules };
  }
  if (args.packages?.length)
    assertOneCopyEach(Object.keys(args.metafile.inputs), cwd);
  const manifest: WorkerBundleManifest = {
    schema: 1,
    appShellVersion: args.appShellVersion,
    esbuildVersion: args.esbuildVersion,
    entry: WORKER_BUNDLE_ENTRY,
    inputDigest: workerBundleInputDigest(inputs),
    outputs: Object.fromEntries(Object.entries(outputs).sort()),
    inputs: Object.fromEntries(Object.entries(inputs).sort()),
    ...(args.packages?.length ? { packages } : {}),
  };
  writeFileSync(
    join(args.outdir, WORKER_BUNDLE_MANIFEST),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
}

/**
 * A SMRT package keeps registries in module state (core's object registry
 * above all): two copies in one worker would each hold half the models. esbuild
 * joins modules by their real path, so a package that enters the bundle from
 * two folders (two installed versions, a nested copy) is two copies. Refuse
 * that at build time, where the product's packaging can still be fixed.
 */
function assertOneCopyEach(inputs: readonly string[], cwd: string): void {
  const owners = new Map<string, string | null>();
  const ownerOf = (dir: string): string | null => {
    const known = owners.get(dir);
    if (known !== undefined) return known;
    let found: string | null = null;
    try {
      const pkg = JSON.parse(
        readFileSync(join(dir, 'package.json'), 'utf8'),
      ) as { name?: unknown };
      if (typeof pkg.name === 'string') found = `${pkg.name}\0${dir}`;
    } catch {
      // No package.json here: the owner is further up.
    }
    if (found === null && dir !== dirname(dir)) found = ownerOf(dirname(dir));
    owners.set(dir, found);
    return found;
  };
  const folders = new Map<string, Set<string>>();
  for (const key of inputs) {
    const owner = ownerOf(dirname(resolve(cwd, key)));
    if (!owner) continue;
    const [name, dir] = owner.split('\0');
    if (!name.startsWith('@happyvertical/smrt-')) continue;
    folders.set(name, (folders.get(name) ?? new Set()).add(dir));
  }
  for (const [name, dirs] of [...folders].sort(([a], [b]) =>
    a.localeCompare(b),
  ))
    if (dirs.size > 1)
      throw new Error(
        `${name} is in the bundle from more than one folder (${[...dirs].sort().join(', ')}): a worker needs one copy`,
      );
}
