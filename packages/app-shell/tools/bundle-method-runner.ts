// Bundle the method runner (#5781) into `dist/method-runner/`: three scripts,
// the QuickJS WebAssembly and nothing to resolve at run time, so the folder can
// be copied into an image on its own. See agents/method-runner.md.
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, type Metafile } from 'esbuild';

const root = join(import.meta.dirname, '..');
const source = join(root, 'src/runner');

export interface RunnerBundle {
  version: string;
  /** SHA-256 over the child and the WebAssembly: what runs the code. */
  build: string;
  /** Source files in each script, by output name. */
  inputs: Record<string, string[]>;
}

const inputsOf = (meta: Metafile) =>
  Object.values(meta.outputs).flatMap((o) =>
    Object.entries(o.inputs)
      .filter(([, i]) => i.bytesInOutput > 0)
      .map(([path]) => path),
  );

export async function bundleMethodRunner(outdir: string): Promise<RunnerBundle> {
  rmSync(outdir, { recursive: true, force: true });
  mkdirSync(outdir, { recursive: true });
  const { version } = JSON.parse(
    readFileSync(join(root, 'package.json'), 'utf8'),
  ) as { version: string };
  const inputs: Record<string, string[]> = {};
  const bundle = async (
    name: string,
    entry: string,
    define: Record<string, string> = {},
  ) => {
    const result = await build({
      absWorkingDir: root,
      entryPoints: [join(source, entry)],
      outfile: join(outdir, `${name}.mjs`),
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node26',
      // Nothing is left to resolve: a missing dependency fails the build.
      packages: 'bundle',
      alias: { 'quickjs-emscripten': join(source, 'quickjs-bundled.ts') },
      define,
      metafile: true,
      logLevel: 'warning',
    });
    inputs[name] = inputsOf(result.metafile);
  };
  await bundle('child', 'child.ts');
  await bundle('probe', 'probe.ts');
  copyFileSync(
    createRequire(import.meta.url).resolve(
      '@jitl/quickjs-wasmfile-release-sync/wasm',
    ),
    join(outdir, 'quickjs.wasm'),
  );
  const hash = createHash('sha256');
  for (const name of ['child.mjs', 'quickjs.wasm'])
    hash.update(readFileSync(join(outdir, name)));
  const digest = hash.digest('hex');
  await bundle('supervisor', 'main.ts', {
    __RUNNER_VERSION__: JSON.stringify(version),
    __RUNNER_BUILD__: JSON.stringify(digest),
  });
  writeFileSync(
    join(outdir, 'package.json'),
    `${JSON.stringify({ private: true, type: 'module', version }, null, 2)}\n`,
  );
  return { version, build: digest, inputs };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const outdir = join(root, 'dist/method-runner');
  const { build: digest } = await bundleMethodRunner(outdir);
  console.log(`[bundle-method-runner] ${digest.slice(0, 12)} -> dist/method-runner`);
}
