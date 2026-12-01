// Stands in for `quickjs-emscripten` in the child's bundle (the bundler's
// alias): the same API and the same WebAssembly, read from beside the bundle
// at start instead of through package resolution, which Node's permission
// model would refuse.
import { readFileSync } from 'node:fs';
import release from '@jitl/quickjs-wasmfile-release-sync';
import type { QuickJSSyncVariant } from 'quickjs-emscripten-core';

export * from 'quickjs-emscripten-core';

// Types say CommonJS, the bundler takes the ES module: accept either.
const variant = ('default' in release
  ? release.default
  : release) as unknown as QuickJSSyncVariant;

export const RELEASE_SYNC: QuickJSSyncVariant = {
  ...variant,
  importModuleLoader: (async () => {
    const loaded = await variant.importModuleLoader();
    const load = ('default' in loaded ? loaded.default : loaded) as (
      arg: object,
    ) => unknown;
    const wasmBinary = readFileSync(new URL('./quickjs.wasm', import.meta.url));
    return (arg: object) => load({ ...arg, wasmBinary });
  }) as unknown as QuickJSSyncVariant['importModuleLoader'],
};
