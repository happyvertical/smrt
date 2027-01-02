import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// esbuild includes module names in the file. Keep checkout paths out of it.
const WORKSPACE = resolve(import.meta.dirname, '../../../..');

/** Native speedups `ws` tries to load and works without. */
const OPTIONAL = ['bufferutil', 'utf-8-validate'];

/** The licences of the packages esbuild put in the file. */
async function licences(inputs) {
  const roots = new Set();
  for (const input of Object.keys(inputs)) {
    const root = /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(input)?.[0];
    if (root) roots.add(resolve(WORKSPACE, root));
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
export async function bundleComputer(entry, directory) {
  const outfile = join(directory, 'computer.mjs');
  await mkdir(directory, { recursive: true });
  const { build } = await import('esbuild');
  const { metafile } = await build({
    entryPoints: [entry],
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
    absWorkingDir: WORKSPACE,
    metafile: true,
    logLevel: 'warning',
  });
  await writeFile(`${outfile}.licenses.txt`, await licences(metafile.inputs));
}
