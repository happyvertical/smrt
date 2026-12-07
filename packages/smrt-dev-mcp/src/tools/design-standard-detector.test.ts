// Unit and CLI integration tests for Application Design Standard static review
// rules in `@happyvertical/smrt-dev-mcp` (happyvertical/smrt#6000).

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stripJsCommentsPreservingLines } from './design-standard-detector.js';
import { renderReviewSummary, runReviewCli } from './review-cli.js';
import { reviewSmrtProject } from './review-smrt-project.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function createTempConsumer(
  files: Record<string, string>,
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'smrt-design-review-'));
  tempDirs.push(dir);
  const defaults: Record<string, string> = {
    'package.json': JSON.stringify(
      {
        name: '@fixture/design-app',
        version: '0.1.0',
        private: true,
        dependencies: {
          '@happyvertical/smrt-core': '^0.77.0',
          '@happyvertical/smrt-svelte': '^0.77.0',
          '@sveltejs/kit': '^3.4.1',
        },
      },
      null,
      2,
    ),
    ...files,
  };
  for (const [relPath, content] of Object.entries(defaults)) {
    const absPath = join(dir, relPath);
    await mkdir(dirname(absPath), { recursive: true });
    await writeFile(absPath, content, 'utf-8');
  }
  return dir;
}

describe('Application Design Standard review rules (#6000)', () => {
  describe('stripJsCommentsPreservingLines', () => {
    it('preserves glob patterns inside quotes while stripping comments and keeping line numbers', () => {
      const input = [
        '// comment on line 1',
        "const a = '**/.smrt/**'; /* inline comment */",
        "const b = '**/.smrt/**';",
      ].join('\n');
      const stripped = stripJsCommentsPreservingLines(input);
      expect(stripped.split('\n')).toHaveLength(3);
      expect(stripped).toContain("const a = '**/.smrt/**';");
      expect(stripped).toContain("const b = '**/.smrt/**';");
      expect(stripped).not.toContain('comment');
    });
  });

  describe('design/kitchen-sink-route', () => {
    it('flags +page.svelte files exceeding 400 lines', async () => {
      const lines = Array.from(
        { length: 405 },
        (_, index) => `<p>Row ${index + 1}</p>`,
      ).join('\n');
      const dir = await createTempConsumer({
        'src/routes/projects/+page.svelte': `${lines}\n`,
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const finding = parsed.findings.find(
        (item: { code: string }) => item.code === 'design/kitchen-sink-route',
      );

      expect(finding).toBeDefined();
      expect(finding.area).toBe('design-standard');
      expect(finding.file).toBe('src/routes/projects/+page.svelte:1');
      expect(finding.evidence[0]).toMatchObject({
        filePath: 'src/routes/projects/+page.svelte',
        line: 1,
      });
      expect(finding.evidence[0].detail).toContain('405 lines');
    });

    it('flags +page.svelte files with >3 distinct POST form action blocks', async () => {
      const dir = await createTempConsumer({
        'src/routes/settings/+page.svelte': [
          '<script lang="ts">',
          '  // <form method="POST" action="?/ignoredInScript">',
          '</script>',
          '<!-- <form method="POST" action="?/ignoredInComment"> -->',
          '<form method="POST" action="?/createRepo"><button>1</button></form>',
          '<form method="post" action="?/createSite"><button>2</button></form>',
          '<Form method="POST" action="?/updateAccess"><button>3</button></Form>',
          '<form method="POST" action="?/rotateSecret"><button>4</button></form>',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const finding = parsed.findings.find(
        (item: { code: string }) => item.code === 'design/kitchen-sink-route',
      );

      expect(finding).toBeDefined();
      expect(finding.file).toBe('src/routes/settings/+page.svelte:5');
      expect(finding.evidence).toHaveLength(4);
      expect(
        finding.evidence.map((entry: { line: number }) => entry.line),
      ).toEqual([5, 6, 7, 8]);
    });

    it('allows single-job +page.svelte files at <=400 lines and <=3 distinct POST actions', async () => {
      const lines = [
        ...Array.from({ length: 397 }, (_, idx) => `<p>Line ${idx + 1}</p>`),
        '<form method="POST" action="?/save"><button>Save</button></form>',
        '<form method="POST" action="?/archive"><button>Archive</button></form>',
        '<form method="POST" action="?/archive"><button>Mobile Archive</button></form>',
      ].join('\n');
      const dir = await createTempConsumer({
        'src/routes/focused/+page.svelte': `${lines}\n`,
        'src/lib/components/BigWidget.svelte': Array.from(
          { length: 450 },
          () => '<div>non-route component</div>',
        ).join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const codes = parsed.findings.map((item: { code: string }) => item.code);

      expect(codes).not.toContain('design/kitchen-sink-route');
    });
  });

  describe('design/container-media-override', () => {
    it('flags <style> blocks placing @media (max-width:) after @container rules', async () => {
      const dir = await createTempConsumer({
        'src/lib/components/ObjectCards.svelte': [
          '<div class="cards"><div class="card">Repo</div></div>',
          '<style>',
          '  .cards { container-type: inline-size; display: grid; }',
          '  @container (min-width: 34rem) {',
          '    .card { grid-template-columns: 1fr auto; }',
          '  }',
          '  @media (max-width: 48rem) {',
          '    .card { grid-template-columns: 1fr; }',
          '  }',
          '</style>',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const finding = parsed.findings.find(
        (item: { code: string }) =>
          item.code === 'design/container-media-override',
      );

      expect(finding).toBeDefined();
      expect(finding.area).toBe('design-standard');
      expect(finding.file).toBe('src/lib/components/ObjectCards.svelte:7');
      expect(finding.evidence[0]).toMatchObject({
        filePath: 'src/lib/components/ObjectCards.svelte',
        line: 7,
      });
      expect(finding.evidence[0].detail).toContain('line 4');
    });

    it('ignores @container-only components, @media without @container, and commented-out @media rules', async () => {
      const dir = await createTempConsumer({
        'src/lib/components/CleanContainer.svelte': [
          '<div class="grid"></div>',
          '<style>',
          '  .grid { container-type: inline-size; }',
          '  @container (min-width: 34rem) { .grid { gap: 1rem; } }',
          '  /* @media (max-width: 48rem) { .grid { gap: 0.5rem; } } */',
          '  @media (prefers-reduced-motion: reduce) { .grid { transition: none; } }',
          '</style>',
        ].join('\n'),
        'src/lib/components/PagePadding.svelte': [
          '<div class="shell"></div>',
          '<style>',
          '  @media (max-width: 48rem) { .shell { padding: 1rem; } }',
          '</style>',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const codes = parsed.findings.map((item: { code: string }) => item.code);

      expect(codes).not.toContain('design/container-media-override');
    });
  });

  describe('design/smrt-vite-watch-loop', () => {
    it('flags vite.config.ts using smrtPlugin without **/.smrt/** watch ignore when runtime is unguarded', async () => {
      const dir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          '});',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const finding = parsed.findings.find(
        (item: { code: string }) => item.code === 'design/smrt-vite-watch-loop',
      );

      expect(finding).toBeDefined();
      expect(finding.area).toBe('design-standard');
      expect(finding.file).toBe('vite.config.ts:5');
    });

    it('passes when vite.config.ts explicitly ignores **/.smrt/** in server.watch.ignored', async () => {
      const dir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          "  server: { watch: { ignored: ['**/.smrt/**'] } },",
          '});',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const codes = parsed.findings.map((item: { code: string }) => item.code);

      expect(codes).not.toContain('design/smrt-vite-watch-loop');
    });

    it('passes when installed @happyvertical/smrt-core already carries the automatic **/.smrt/** guard', async () => {
      const dir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          '});',
        ].join('\n'),
        'node_modules/@happyvertical/smrt-core/dist/vite-plugin.js':
          "export const SMRT_VITE_WATCH_IGNORE = '**/.smrt/**';\n",
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const codes = parsed.findings.map((item: { code: string }) => item.code);

      expect(codes).not.toContain('design/smrt-vite-watch-loop');
    });
  });

  describe('smrt-dev-mcp review CLI summary integration', () => {
    it('renders design-standard findings in --format summary and respects --fail-on-findings', async () => {
      const dir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({ plugins: [sveltekit(), smrtPlugin()] });',
        ].join('\n'),
      });

      const raw = await reviewSmrtProject({ directory: dir });
      const summary = renderReviewSummary(JSON.parse(raw));
      expect(summary).toContain('### Application design standard');
      expect(summary).toContain('`design/smrt-vite-watch-loop`');
      expect(summary).toContain('`vite.config.ts:4`');

      const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
      try {
        const advisoryExit = await runReviewCli([
          '--directory',
          dir,
          '--format',
          'summary',
        ]);
        expect(advisoryExit).toBe(0);

        const strictExit = await runReviewCli([
          '--directory',
          dir,
          '--format',
          'summary',
          '--fail-on-findings',
        ]);
        expect(strictExit).toBe(1);
      } finally {
        stdout.mockRestore();
      }
    });
  });
});
