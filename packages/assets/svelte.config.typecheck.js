import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Compiler-only configuration: never load runtime Vite plugins for source checks.
export default {
  preprocess: vitePreprocess({ style: { configFile: false } }),
  compilerOptions: { runes: true },
};
