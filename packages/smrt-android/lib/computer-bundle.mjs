import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTRY = join(
  dirname(fileURLToPath(import.meta.url)),
  'computer',
  'main.mjs',
);
/** Native speedups `ws` tries to load and works without. */
const OPTIONAL = ['bufferutil', 'utf-8-validate'];

/** The licences of the packages esbuild put in the file. */
async function licences(inputs) {
  const roots = new Set();
  for (const input of Object.keys(inputs)) {
    const root = /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(input)?.[0];
    // esbuild names files from its working directory, which is `/` here.
    if (root) roots.add(join('/', root));
  }
  const texts = [];
  for (const root of [...roots].sort()) {
    const name = (await readdir(root)).find((file) => /^licen[cs]e/i.test(file));
    if (!name) throw new Error(`${root} has no licence file`);
    texts.push(`${root.split('node_modules/').at(-1)}\n\n${await readFile(join(root, name), 'utf8')}`);
  }
  return texts.join('\n\n');
}

/**
 * "Connect to my computer" as one file. `platform: 'node'` matters: `ws` gives
 * bundlers for other platforms a stub that always throws.
 */
export async function bundleComputer(outfile) {
  const { build } = await import('esbuild');
  const { metafile } = await build({
    entryPoints: [ENTRY],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node26',
    external: OPTIONAL,
    // `ws` is CommonJS and requires Node's own modules.
    banner: {
      js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);",
    },
    absWorkingDir: '/',
    metafile: true,
    logLevel: 'warning',
  });
  await writeFile(`${outfile}.licenses.txt`, await licences(metafile.inputs));
}
