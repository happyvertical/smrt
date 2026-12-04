import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
export default defineConfig({
 testDir:'.',testMatch:'*.spec.ts',workers:1,outputDir:'/tmp/smrt-5813-media/playwright-results',
 use:{baseURL:'http://127.0.0.1:5593',viewport:{width:390,height:844}, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}}:{})},
 webServer:{cwd:fileURLToPath(new URL('../../',import.meta.url)),command:'pnpm exec vite --config e2e/localization/vite.config.ts --host 127.0.0.1 --port 5593 --strictPort',url:'http://127.0.0.1:5593/proof',reuseExistingServer:false},
});
