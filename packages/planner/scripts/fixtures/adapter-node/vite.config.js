import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, normalizePath } from 'vite';

export default defineConfig({
  plugins: [
    // Give the host a distinct asset namespace so Planner can be served at /.
    sveltekit({ adapter: adapter(), appDir: '_host' }),
    {
      name: 'verify-planner-ssr-inlining',
      generateBundle(_options, bundle) {
        if (this.environment.name !== 'ssr') return;
        const bundled = Object.values(bundle).some(
          (output) =>
            output.type === 'chunk' &&
            Object.keys(output.modules).some((id) =>
              normalizePath(id).endsWith(
                '/@happyvertical/smrt-planner/dist/core/app.js',
              ),
            ),
        );
        if (!bundled) this.error('Vite did not inline the Planner app helper');
      },
    },
  ],
  ssr: { noExternal: ['@happyvertical/smrt-planner'] },
});
