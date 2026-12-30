import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { smrt } from '@happyvertical/smrt-core/vite';
import { defineConfig } from 'vite';

// `smrt()` applies the legacy-decorator transform, consumes the manifests and
// hosted REST routes declared in `smrt.config.ts` (`consumer.packages` and
// `consumer.routes`), and generates this app's object registration, types, and
// API routes.
export default defineConfig({
  plugins: [
    sveltekit({ adapter: adapter(), preprocess: vitePreprocess() }),
    smrt(),
  ],
});
