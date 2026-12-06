import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { createServer } from 'vite';

test('SectionBar, SectionPage, and headerless compact AppShell render via SSR without DOM', async () => {
  const server = await createServer({
    configFile: 'e2e/vite.config.ts',
    cacheDir: resolve('node_modules/.vite/section-bar-ssr'),
    server: { middlewareMode: true },
  });
  try {
    const { default: SectionBarHarness } = await server.ssrLoadModule(
      resolve('src/components/app/__tests__/section-bar-harness.svelte'),
    );
    const { default: HeaderlessHarness } = await server.ssrLoadModule(
      resolve(
        'src/components/app/__tests__/app-shell-headerless-harness.svelte',
      ),
    );
    const { render } = await server.ssrLoadModule('svelte/server');

    const sectionResult = await render(SectionBarHarness, {
      props: { currentHref: '/app/projects/1/work' },
    });
    assert.match(sectionResult.body, /data-smrt-component="SectionBar"/);
    assert.match(sectionResult.body, /data-smrt-component="SectionPage"/);
    assert.match(sectionResult.body, /aria-current="page"/);
    assert.match(sectionResult.body, /Operating/);

    const shellResult = await render(HeaderlessHarness, {
      props: {
        header: false,
        accountMenu: { compact: true, theme: true },
        dockToggles: [
          { tool: 'assistant', label: 'Assistant', slot: 'leftSidebar.footer' },
        ],
        layoutEditing: { slot: 'leftSidebar.footer' },
        edgeToggles: { left: true },
      },
    });
    assert.equal(
      shellResult.body.includes('id="smrt-admin-shell-top-panel"'),
      false,
    );
    assert.equal(
      shellResult.body.includes('id="smrt-admin-shell-header"'),
      false,
    );
    assert.match(shellResult.body, /smrt-admin-shell__slot--compact-row/);
    assert.match(shellResult.body, /data-compact/);
  } finally {
    await server.close();
  }
});
