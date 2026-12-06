import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const port = Number(process.env.SMRT_WORKBENCH_TEST_PORT || 5571);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();

export default defineConfig({
  testDir: '.',
  testMatch: 'workbench.spec.ts',
  workers: 1,
  outputDir: process.env.CI_TEST_TMPDIR
    ? `${process.env.CI_TEST_TMPDIR}/workbench-round69`
    : './test-results',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  webServer: {
    command: `./node_modules/.bin/vite --config e2e/round69/vite.config.ts --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    url: `http://127.0.0.1:${port}/e2e/round69/`,
    reuseExistingServer: false,
  },
});
