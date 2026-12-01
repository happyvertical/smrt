// TEST ONLY: the published runner bundle with an attacker's door in its child.
// `bundleMethodRunner` makes the real bundle first; two scripts are then made
// again with ONE module of each replaced. It takes nothing from, and gives
// nothing to, the production bundler.
import { join } from 'node:path';
import { build, type Plugin } from 'esbuild';
import { bundleMethodRunner } from '../../../tools/bundle-method-runner.ts';
import { ESCAPE_MARK } from './request.ts';

const here = import.meta.dirname;
const root = join(here, '../../..');
const source = join(root, 'src/runner');

async function rebuild(
  outfile: string,
  entry: string,
  replaced: string,
  by: string,
): Promise<void> {
  let hits = 0;
  const swap: Plugin = {
    name: 'escape',
    setup(b) {
      b.onResolve({ filter: /^\.\// }, (args) => {
        if (args.path !== replaced || args.importer !== join(source, entry))
          return undefined;
        hits++;
        return { path: join(here, by) };
      });
    },
  };
  await build({
    absWorkingDir: root,
    entryPoints: [join(source, entry)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node26',
    packages: 'bundle',
    alias: { 'quickjs-emscripten': join(source, 'quickjs-bundled.ts') },
    define: {
      __RUNNER_VERSION__: '"escape-test"',
      __RUNNER_BUILD__: '"escape-test"',
    },
    plugins: [swap],
    logLevel: 'warning',
  });
  if (hits !== 1) throw new Error(`${replaced} was replaced ${hits} times`);
}

export async function bundleEscape(outdir: string): Promise<void> {
  await bundleMethodRunner(outdir);
  await rebuild(
    join(outdir, 'child.mjs'),
    'child.ts',
    './child-request.ts',
    'request.ts',
  );
  await rebuild(
    join(outdir, 'supervisor.mjs'),
    'main.ts',
    './isolated-launcher.ts',
    'launcher.ts',
  );
}

/** A request body that runs `code` (an ES module) in the child of that bundle. */
export const attackBody = (code: string, input: unknown = null): string =>
  `${ESCAPE_MARK}${JSON.stringify(code).slice(1)},"input":${JSON.stringify(input)}}`;
