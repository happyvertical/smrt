// Bundle the engine worker (`dist/engine/app-worker.js`) into a few split files
// under `worker-bundle/` (#5213), with a `manifest.json` (#6349). A worker
// thread loads about 500 modules and keeps their source text on its heap; the
// bundle loads the same code from far fewer, and a worker is about half the
// resident size (see agents/engine.md, "Worker footprint"). The esbuild recipe
// (externals, banner, keepNames, never minify identifiers) is
// `@happyvertical/smrt-app-shell/worker-bundle-recipe`, shared with any host
// that bundles from its own locked tree. Selection: SMRT_APP_SHELL_WORKER
// (`bundle` strict, `auto` with fallback), or a host's `workerUrl`.
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  workerBundleOptions,
  writeWorkerBundleManifest,
} from '../dist/engine/worker-bundle-recipe.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'dist/engine/app-worker.js');
// Outside `dist/` on purpose: the package `files` list publishes `dist/`, and
// this output (22 MiB) is built by the host that wants it, not shipped.
const outdir = join(root, 'worker-bundle');

rmSync(outdir, { recursive: true, force: true });
const result = await build(workerBundleOptions({ entry, outdir }));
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
});
const outputs = Object.entries(result.metafile.outputs);
const bytes = outputs.reduce((n, [, o]) => n + o.bytes, 0);
console.log(
  `[bundle-worker] ${outputs.length} files, ${(bytes / 1048576).toFixed(1)} MiB -> worker-bundle/app-worker.js`,
);
