import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';

const packageName = '@mlc-ai/web-llm';
const vendorDir = '_app/immutable/vendor';
const workerEntry = normalizePath(
  fileURLToPath(new URL('../src/lib/assistant/llm.worker.ts', import.meta.url)),
);

/** Share the SDK across the standalone Planner's separate page and worker builds. */
export function hostedWebLlm(): {
  client: Plugin;
  worker: () => Plugin[];
} {
  let runtime:
    | { fileName: string; source: string; licenseName: string; license: Buffer }
    | undefined;

  function vendor() {
    if (runtime) return runtime;
    const entry = new URL(import.meta.resolve(packageName));
    const source = readFileSync(entry, 'utf8').replace(
      /^\/\/# sourceMappingURL=index\.js\.map\s*$/m,
      '',
    );
    const hash = createHash('sha256').update(source).digest('hex');
    const license = readFileSync(new URL('../LICENSE', entry));
    const licenseHash = createHash('sha256').update(license).digest('hex');
    runtime = {
      fileName: `${vendorDir}/web-llm-${hash}.js`,
      source,
      licenseName: `${vendorDir}/web-llm-LICENSE-${licenseHash}.txt`,
      license,
    };
    return runtime;
  }

  function vendorImport() {
    // Both SvelteKit's JS chunks and Vite's workers are one directory below
    // _app/immutable. Verify placement against the emitted chunk filenames.
    return `../vendor/${posix.basename(vendor().fileName)}`;
  }

  function checkImports(
    chunks: Readonly<
      Record<
        string,
        | { type: 'asset' }
        | {
            type: 'chunk';
            fileName: string;
            imports: readonly string[];
            dynamicImports: readonly string[];
          }
      >
    >,
    kind: 'client' | 'worker',
  ): void {
    const reference = vendorImport();
    let found = false;
    for (const chunk of Object.values(chunks)) {
      if (chunk.type !== 'chunk') continue;
      const imports = kind === 'client' ? chunk.dynamicImports : chunk.imports;
      if (!imports.includes(reference)) continue;
      found = true;
      if (
        posix.normalize(
          posix.join(posix.dirname(chunk.fileName), reference),
        ) !== vendor().fileName
      ) {
        throw new Error(
          `Hosted WebLLM import has the wrong base in ${chunk.fileName}`,
        );
      }
    }
    if (!found) throw new Error(`Hosted WebLLM ${kind} import is missing`);
  }

  return {
    client: {
      name: 'smrt-planner-hosted-web-llm',
      apply: 'build',
      enforce: 'pre',
      applyToEnvironment: (environment) => environment.name === 'client',
      buildStart() {
        const { fileName, source, licenseName, license } = vendor();
        this.emitFile({ type: 'asset', fileName, source });
        this.emitFile({
          type: 'asset',
          fileName: licenseName,
          source: license,
        });
      },
      resolveId(source) {
        return source === packageName
          ? { id: vendorImport(), external: true }
          : null;
      },
      generateBundle(_options, chunks) {
        checkImports(chunks, 'client');
      },
    },
    worker: () => {
      let sharesRuntime = false;
      return [
        {
          name: 'smrt-planner-hosted-web-llm-worker',
          apply: 'build',
          enforce: 'pre',
          options(options) {
            sharesRuntime =
              typeof options.input === 'string' &&
              normalizePath(options.input) === workerEntry;
          },
          resolveId(source) {
            return sharesRuntime && source === packageName
              ? { id: vendorImport(), external: true }
              : null;
          },
          outputOptions(options) {
            // The published source already creates a module worker. Keep native
            // ESM imports here while leaving unrelated workers' output alone.
            if (sharesRuntime) return { ...options, format: 'es' };
          },
          generateBundle(options, chunks) {
            if (!sharesRuntime) return;
            if (options.format !== 'es') {
              throw new Error(
                'Hosted WebLLM worker output must be an ES module',
              );
            }
            checkImports(chunks, 'worker');
          },
        },
      ];
    },
  };
}
