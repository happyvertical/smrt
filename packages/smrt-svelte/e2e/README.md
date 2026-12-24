Run `pnpm --filter @happyvertical/smrt-svelte test:e2e`; managed Chromium is the default.
Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium` to use installed Chromium.

Playwright first builds the fixtures with the installed Vite/Svelte toolchain,
then serves the compiled assets with Vite preview on `127.0.0.1:47851`. A failed
build or occupied port fails startup. The fixture build writes to ignored
`e2e/dist/`, separate from the package's published `dist/` output.

The build includes every HTML entry in the `input` list of `e2e/vite.config.ts`:
the shell (`index.html`), the legacy dock, the MCP binding and bridge pages with
their iframe children, and one page per focused fixture (notifications,
`FileUpload`, activity ticker, phone heading, forced colors, styleless shell). A new fixture page must be added to the `input` list in
`e2e/vite.config.ts`, or preview serves nothing for it. Bundled assets avoid hundreds of development-module
requests during repeated browser navigations. All maintained browser assertions
run against these compiled fixtures without retries.

`connect-ai.html` renders the onboarding "Connect your AI" step as the app shell
lays it out, or the Settings section, over a fake client for
`connect-ai.spec.ts`: every choice is above the fold at 1280x800, no screen
overflows at 375px in light or dark, and browser Back and reload work.
For a quick run without the build, use
`pnpm exec playwright test -c e2e/connect-ai.playwright.config.ts`; set
`CONNECT_AI_SHOTS=<existing dir>` to also write review screenshots.
