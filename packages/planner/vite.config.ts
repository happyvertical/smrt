import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import {
  defaultClientConditions,
  defineConfig,
  searchForWorkspaceRoot,
} from 'vite';
import { hostedWebLlm } from './scripts/hosted-web-llm.ts';

// Local QA only: preview unreleased shell defaults without changing package dependencies.
const localPackages = [
  { variable: 'SMRT_CORE_LOCAL', name: '@happyvertical/smrt-core' },
  { variable: 'SMRT_SVELTE_LOCAL', name: '@happyvertical/smrt-svelte' },
  { variable: 'SMRT_UI_LOCAL', name: '@happyvertical/smrt-ui' },
];
const localAliases = localPackages.flatMap(({ variable, name }) => {
  const directory = process.env[variable];
  if (!directory) return [];
  const pkg = JSON.parse(
    readFileSync(resolve(directory, 'package.json'), 'utf8'),
  ) as {
    name: string;
    exports: Record<string, { svelte?: string; import?: string }>;
  };
  if (pkg.name !== name)
    throw new Error(`${variable} must name the ${name} package directory.`);
  return Object.entries(pkg.exports).map(([subpath, entry]) => {
    const specifier = `${name}${subpath === '.' ? '' : subpath.slice(1)}`;
    return {
      find: new RegExp(`^${specifier.replaceAll('.', '\\.')}(?=\\?|$)`),
      replacement: resolve(directory, entry.svelte ?? entry.import ?? ''),
    };
  });
});

const webLlm = hostedWebLlm();

export default defineConfig({
  plugins: [
    webLlm.client,
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter({ fallback: '404.html' }),
      paths: { base: process.env.BASE_PATH ?? '' },
    }),
  ],
  worker: { plugins: webLlm.worker },
  resolve: {
    // ONNX Runtime's own switch for "the WebAssembly is served elsewhere".
    // transformers.js always points it at jsDelivr, so the copies the default
    // build emits (26.9 MB, once for the page and once for the worker) are
    // never requested (#5707).
    conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions],
    alias: localAliases,
    dedupe: ['svelte', '@happyvertical/smrt-ui'],
  },
  server: {
    fs: {
      allow: [
        searchForWorkspaceRoot(process.cwd()),
        realpathSync('node_modules'),
        ...localPackages.flatMap(({ variable }) =>
          process.env[variable]
            ? [resolve(process.env[variable], '../..')]
            : [],
        ),
      ],
    },
    watch: { ignored: ['**/build/**'] },
  },
});
