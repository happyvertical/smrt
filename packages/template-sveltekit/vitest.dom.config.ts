import {fileURLToPath} from 'node:url';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {defineConfig} from 'vitest/config';
const here=(file:string)=>fileURLToPath(new URL(file,import.meta.url));
export default defineConfig({
 plugins:[svelte({configFile:false})],
 resolve:{conditions:['browser'],alias:{'@happyvertical/smrt-template-sveltekit/host/client':here('./host/client.ts'),'@happyvertical/smrt-template-sveltekit/host/i18n':here('./host/i18n.ts'),'@happyvertical/smrt-template-sveltekit/host/settings':here('./host/settings.ts'),'@happyvertical/smrt-template-sveltekit/host/sveltekit-client':here('./host/sveltekit-client.ts'),'@happyvertical/smrt-svelte/workspace':here('../smrt-svelte/src/components/workspace/index.ts'),'@happyvertical/smrt-playground/svelte':here('../smrt-playground/src/svelte/index.ts'),'@happyvertical/smrt-svelte/app':here('../smrt-svelte/src/components/app/index.ts'),'$app/forms':here('./__tests__/i18n/title-kit-stubs.ts'),'$app/navigation':here('./__tests__/i18n/title-kit-stubs.ts'),'$app/state':here('./__tests__/i18n/title-kit-stubs.ts'),'@happyvertical/smrt-virt-web':here('./__tests__/i18n/title-kit-stubs.ts'),'#lib/i18n/locale-tool.js':here('./__tests__/i18n/title-kit-stubs.ts'),'#lib/sign-out.js':here('./__tests__/i18n/title-kit-stubs.ts'),'#lib/ApplicationShell.svelte':here('./cookbook-template/src/lib/ApplicationShell.svelte'),'#lib/components/FieldProblem.svelte':here('./cookbook-template/src/lib/components/FieldProblem.svelte'),'#lib/components/QaOverlay.svelte':here('./cookbook-template/src/lib/components/QaOverlay.svelte'),'#lib/local-dictation.js':here('./cookbook-template/src/lib/local-dictation.ts'),'#lib':here('./template/src/lib')}},
 test:{environment:'jsdom',fileParallelism:false,include:['__tests__/i18n/*.dom.test.ts'],
  globalSetup:['../vitest/src/test-home.global-setup.ts','./__tests__/setup/svelte-kit-stub.ts','./__tests__/setup/app-shell-kit-sync.ts'],
  setupFiles:['@happyvertical/smrt-ui/test-support/setup'],testTimeout:30000,
 },
});
