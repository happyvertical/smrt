// Bundle the engine worker (`dist/engine/app-worker.js`) into a few split files
// under `worker-bundle/` (#5213), with a `manifest.json` (#6349). A worker
// thread loads about 500 modules and keeps their source text on its heap; the
// bundle loads the same code from far fewer, and a worker is about half the
// resident size (see agents/engine.md, "Worker footprint"). The esbuild recipe
// (externals, banner, keepNames, never minify identifiers) is
// `@happyvertical/smrt-app-shell/worker-bundle-recipe`, shared with any host
// that bundles from its own locked tree. Selection: SMRT_APP_SHELL_WORKER
// (`bundle` strict, `auto` with fallback), or a host's `workerUrl`.
//
// The package's own build bundles the engine alone. A product that offers SMRT
// packages bundles their modules with it, as entries of the same build:
//   node tools/bundle-worker.mjs --packages <name,name> --from <a file of the
//   product> [--outdir <a folder inside this package>]
// (the desktop bundler does this from `shell.packages`; the packed-package
// test does it for Products, Inventory and Commerce).
import { readFileSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import {
  workerBundleOptions,
  workerBundlePackages,
  writeWorkerBundleManifest,
} from '../dist/engine/worker-bundle-recipe.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'dist/engine/app-worker.js');
// Outside `dist/` on purpose: the package `files` list publishes `dist/`, and
// this output (22 MiB) is built by the host that wants it, not shipped.
const { values } = parseArgs({
  options: {
    packages: { type: 'string' },
    from: { type: 'string' },
    outdir: { type: 'string' },
  },
});
const outdir = values.outdir
  ? resolve(values.outdir)
  : join(root, 'worker-bundle');
// The bundle's externals (native add-ons, wasm) resolve from this package.
const inside = relative(root, outdir);
if (!inside || inside.startsWith('..') || isAbsolute(inside))
  throw new Error('--outdir must be a folder inside this package');
const names = (values.packages ?? '')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);
if (names.length && !values.from)
  throw new Error('--packages needs --from: a file the packages are found from');
const packages = names.length
  ? workerBundlePackages(names, pathToFileURL(resolve(values.from)))
  : undefined;

rmSync(outdir, { recursive: true, force: true });
const result = await build(
  workerBundleOptions({ entry, outdir, ...(packages ? { packages } : {}) }),
);
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const esbuildPkg = JSON.parse(
  readFileSync(join(root, 'node_modules/esbuild/package.json'), 'utf8'),
);
writeWorkerBundleManifest({
  metafile: result.metafile,
  outdir,
  packageRoot: root,
  appShellVersion: pkg.version,
  esbuildVersion: esbuildPkg.version,
  ...(packages ? { packages } : {}),
});
const outputs = Object.entries(result.metafile.outputs);
const bytes = outputs.reduce((n, [, o]) => n + o.bytes, 0);
console.log(
  `[bundle-worker] ${outputs.length} files, ${(bytes / 1048576).toFixed(1)} MiB -> ${relative(root, outdir)}/app-worker.js${names.length ? ` with ${names.join(', ')}` : ''}`,
);
