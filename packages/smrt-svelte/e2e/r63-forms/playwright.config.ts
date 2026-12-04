import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const port = Number(process.env.SMRT_FORMS_TEST_PORT || 5599);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();

export default defineConfig({
  testDir: '.',
  testMatch: 'date-form.spec.ts',
  workers: 1,
  outputDir: process.env.CI_TEST_TMPDIR
    ? `${process.env.CI_TEST_TMPDIR}/r63-date-form`
    : './test-results',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  webServer: {
    command: `./node_modules/.bin/vite --config e2e/vite.config.ts --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    url: `http://127.0.0.1:${port}/r63-forms/`,
    reuseExistingServer: false,
  },
});
