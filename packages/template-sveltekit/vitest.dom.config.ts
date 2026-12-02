import {svelte} from '@sveltejs/vite-plugin-svelte';
import {defineConfig} from 'vitest/config';
export default defineConfig({
 plugins:[svelte({configFile:false})],
 resolve:{conditions:['browser']},
 test:{environment:'jsdom',fileParallelism:false,include:['__tests__/i18n/*.dom.test.ts'],
  globalSetup:['../vitest/src/test-home.global-setup.ts','./__tests__/setup/svelte-kit-stub.ts'],
  setupFiles:['@happyvertical/smrt-ui/test-support/setup'],testTimeout:30000,
 },
});
