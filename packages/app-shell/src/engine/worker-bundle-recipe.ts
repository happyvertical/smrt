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
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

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
}): Record<string, unknown> {
  return {
    entryPoints: [args.entry],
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
  const manifest: WorkerBundleManifest = {
    schema: 1,
    appShellVersion: args.appShellVersion,
    esbuildVersion: args.esbuildVersion,
    entry: WORKER_BUNDLE_ENTRY,
    inputDigest: workerBundleInputDigest(inputs),
    outputs: Object.fromEntries(Object.entries(outputs).sort()),
    inputs: Object.fromEntries(Object.entries(inputs).sort()),
  };
  writeFileSync(
    join(args.outdir, WORKER_BUNDLE_MANIFEST),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
}
