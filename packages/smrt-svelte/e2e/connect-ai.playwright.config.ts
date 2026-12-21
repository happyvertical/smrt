import { defineConfig } from '@playwright/test';

// Serves the fixture from Vite's dev server (no build) on its own port.
const port = Number(process.env.SMRT_CONNECT_AI_E2E_PORT ?? 47855);
export default defineConfig({
  testDir: '.',
  testMatch: 'connect-ai.spec.ts',
  workers: 1,
  retries: 0,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 800 },
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
  },
  webServer: {
    command: `pnpm exec vite --config e2e/vite.config.ts --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: new URL('..', import.meta.url).pathname,
    url: `http://127.0.0.1:${port}/connect-ai.html`,
    reuseExistingServer: false,
  },
});
