import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  testMatch: 'localization.spec.ts',
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:47854',
    viewport: { width: 320, height: 800 },
  },
  webServer: {
    command:
      'pnpm exec vite --config e2e/vite.config.ts --host 127.0.0.1 --port 47854 --strictPort',
    cwd: new URL('..', import.meta.url).pathname,
    url: 'http://127.0.0.1:47854/localization.html',
    reuseExistingServer: false,
  },
});
