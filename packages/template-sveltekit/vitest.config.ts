import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  oxc: {
    decorator: {
      legacy: true,
      emitDecoratorMetadata: true,
    },
  },
  resolve: {
    alias: {
      '@happyvertical/smrt-template-sveltekit/host/settings': resolve(__dirname, 'host/settings.ts'),
      // Template sources import via SvelteKit's `$lib` alias; resolve it to
      // the template's lib directory so tests can import route modules.
      $lib: resolve(__dirname, 'template/src/lib'),
      // `@sveltejs/kit` is a dependency of scaffolded consumer projects, not
      // of this package. Route modules import runtime helpers (`fail`) from
      // it, so tests resolve it to a minimal behavioral stub.
      '@sveltejs/kit': resolve(__dirname, '__tests__/setup/sveltejs-kit-stub.ts'),
      '@happyvertical/smrt-virt-web': resolve(
        __dirname,
        '__tests__/setup/smrt-virt-web-stub.ts',
      ),
    },
  },
  test: {
    // One test file at a time: keeps concurrent agent worktrees within memory (TESTING_STANDARD.md, standards.md).
    fileParallelism: false,
    globals: true,
    environment: 'node',
    // Tests live in `__tests__/` (outside `template/`) so they aren't
    // copied into consumer projects by `copyTemplate()`. They import the
    // template source directly to verify behavior.
    include: ['__tests__/**/*.test.ts'],
    exclude: ['__tests__/i18n/*.dom.test.ts'],
    // The template's tsconfig extends `./.svelte-kit/tsconfig.json`, which
    // only exists after a consumer runs `svelte-kit sync`. This setup
    // writes a minimal stub before tests run and removes it after.
    globalSetup: ['../vitest/src/test-home.global-setup.ts', './__tests__/setup/svelte-kit-stub.ts'],
    // CI runners are slow and the server-load test walks the real
    // collection bootstrap path (registry + sqlite) before failing over.
    // The hook timeout covers its beforeAll, which imports smrt-core.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
