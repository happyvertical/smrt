import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { cookbookHostVite } from '@happyvertical/smrt-template-sveltekit/host/generate';
import { defineConfig, type UserConfig } from 'vite';
export default defineConfig(
  async (): Promise<UserConfig> => ({
    plugins: [
      ...(await sveltekit({ adapter: adapter(), preprocess: vitePreprocess() })),
      ...(await cookbookHostVite()),
    ],
    server: {
      watch: {
        ignored: ['**/.smrt/**'],
      },
    },
  }),
);
