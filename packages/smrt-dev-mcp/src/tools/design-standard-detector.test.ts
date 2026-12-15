// Unit and CLI integration tests for Application Design Standard static review
// rules in `@happyvertical/smrt-dev-mcp` (happyvertical/smrt#6000).

import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findDesignStandardViolations,
  stripJsCommentsPreservingLines,
} from './design-standard-detector.js';
import { renderReviewSummary, runReviewCli } from './review-cli.js';
import { reviewSmrtProject } from './review-smrt-project.js';

const here = dirname(fileURLToPath(import.meta.url));
const builtCoreGuardPath = resolve(
  here,
  '..',
  '..',
  '..',
  'core',
  'dist',
  'vite-plugin',
  'plugin-contract.js',
);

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

    it('preserves exact byte offsets across interpolated template literals', () => {
      const openExpr = `$${'{'}`;
      const input = [
        'const dir = ".smrt";',
        `const banner = \`watching ${openExpr}dir}/${openExpr}dir === ".smrt" ? "all" : "sub"}\`; // trailing`,
        'const callSite = smrtPlugin();',
      ].join('\n');
      const stripped = stripJsCommentsPreservingLines(input);
      expect(stripped.length).toBe(input.length);
      expect(stripped.indexOf('smrtPlugin()')).toBe(
        input.indexOf('smrtPlugin()'),
      );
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

    it('detects unquoted Svelte method=post / method=POST attributes and expressions containing >', async () => {
      const dir = await createTempConsumer({
        'src/routes/unquoted/+page.svelte': [
          '<form data-wide={count > 0} method=post action=?/one><button>1</button></form>',
          '<form method=POST action=?/two><button>2</button></form>',
          '<Form method=post action="?/three"><button>3</button></Form>',
          '<form method={' +
            "'POST'" +
            '} action={count > 1 ? "?/four" : "?/five"}><button>4</button></form>',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const finding = parsed.findings.find(
        (item: { code: string }) => item.code === 'design/kitchen-sink-route',
      );

      expect(finding).toBeDefined();
      expect(finding.evidence).toHaveLength(4);
      expect(
        finding.evidence.map((entry: { line: number }) => entry.line),
      ).toEqual([1, 2, 3, 4]);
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

    it('does not count POST form examples displayed in Svelte expressions or component attributes', async () => {
      const dir = await createTempConsumer({
        'src/routes/docs/+page.svelte': [
          '<h1>Form documentation</h1>',
          '<pre>{\'<form method="POST" action="?/exampleOne"></form>\'}</pre>',
          '<pre>{\'<form method="POST" action="?/exampleTwo"></form>\'}</pre>',
          '<pre>{\'<form method="POST" action="?/exampleThree"></form>\'}</pre>',
          '<pre>{\'<form method="POST" action="?/exampleFour"></form>\'}</pre>',
          "<CodeBlock sample=\"<form method='POST' action='?/exampleFive'></form>\" />",
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const codes = parsed.findings.map((item: { code: string }) => item.code);

      expect(codes).not.toContain('design/kitchen-sink-route');
    });

    it('detects 4 unquoted POST forms after a <script> regex literal containing unbalanced quotes', async () => {
      const dir = await createTempConsumer({
        'src/routes/editor/+page.svelte': [
          '<script lang="ts">',
          "  const singleQuote = /'/;",
          '  export let label = "Editor";',
          '</script>',
          '<form method=post action=?/create><button>{label}</button></form>',
          '<form method=post action=?/update><button>Update</button></form>',
          '<form method=post action=?/publish><button>Publish</button></form>',
          '<form method=post action=?/archive><button>Archive</button></form>',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const finding = parsed.findings.find(
        (item: { code: string }) => item.code === 'design/kitchen-sink-route',
      );

      expect(finding).toBeDefined();
      expect(
        finding.evidence.map((entry: { line: number }) => entry.line),
      ).toEqual([5, 6, 7, 8]);
    });

    it('detects POST forms and container-media overrides after inline Svelte block closers ({/if}</section>)', async () => {
      const dir = await createTempConsumer({
        'src/routes/inline-closer/+page.svelte': [
          '<script lang="ts">let show = true; let count = 1;</script>',
          '<section>{#if show}<span>{count++ / 2}</span>{/if}</section>',
          '<form method=post action=?/one><button>One</button></form>',
          '<form method=post action=?/two><button>Two</button></form>',
          '<form method=post action=?/three><button>Three</button></form>',
          '<form method=post action=?/four><button>Four</button></form>',
          '<style>',
          '  @container (min-width: 34rem) { .row { display: grid; } }',
          '  @media (max-width: 48rem) { .row { display: block; } }',
          '</style>',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const codes = parsed.findings.map((item: { code: string }) => item.code);

      expect(codes).toContain('design/kitchen-sink-route');
      expect(codes).toContain('design/container-media-override');
    });

    it('distinguishes keyword-named member properties before division ({metrics.yield / 100}) from regex literals', async () => {
      const dir = await createTempConsumer({
        'src/routes/metrics/+page.svelte': [
          '<script lang="ts">const metrics = { yield: 250, return: 80 };</script>',
          '<p><span>{metrics.yield / 100}</span><span>{metrics.return / 10}</span></p>',
          '<form method=post action=?/a><button>A</button></form>',
          '<form method=post action=?/b><button>B</button></form>',
          '<form method=post action=?/c><button>C</button></form>',
          '<form method=post action=?/d><button>D</button></form>',
          '<style>',
          '  @container (min-width: 34rem) { .metric { display: grid; } }',
          '  @media (max-width: 48rem) { .metric { display: block; } }',
          '</style>',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const codes = parsed.findings.map((item: { code: string }) => item.code);

      expect(codes).toContain('design/kitchen-sink-route');
      expect(codes).toContain('design/container-media-override');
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

    it('still flags vite.config.ts when server.watch.ignored excludes an unrelated folder and .smrt appears elsewhere in config', async () => {
      const dir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          "  server: { watch: { ignored: ['**/tmp-cache/**'] } },",
          '  define: { __MANIFEST_PATH__: JSON.stringify(".smrt/manifest.json") },',
          '});',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const finding = parsed.findings.find(
        (item: { code: string }) => item.code === 'design/smrt-vite-watch-loop',
      );

      expect(finding).toBeDefined();
      expect(finding.file).toBe('vite.config.ts:5');
    });

    it('passes when vite.config.ts explicitly ignores **/.smrt/** in server.watch.ignored (inline or const ref)', async () => {
      const inlineDir = await createTempConsumer({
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

      const inlineParsed = JSON.parse(
        await reviewSmrtProject({ directory: inlineDir }),
      );
      expect(
        inlineParsed.findings.map((item: { code: string }) => item.code),
      ).not.toContain('design/smrt-vite-watch-loop');

      const constDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          "const WATCH_IGNORES = ['**/tmp/**', '**/.smrt/**'];",
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          '  server: { watch: { ignored: WATCH_IGNORES } },',
          '});',
        ].join('\n'),
      });

      const constParsed = JSON.parse(
        await reviewSmrtProject({ directory: constDir }),
      );
      expect(
        constParsed.findings.map((item: { code: string }) => item.code),
      ).not.toContain('design/smrt-vite-watch-loop');
    });

    it('passes when installed @happyvertical/smrt-core ships the real packed dist/vite-plugin/plugin-contract.js guard', async () => {
      const realBuiltGuardJs = readFileSync(builtCoreGuardPath, 'utf-8');
      expect(realBuiltGuardJs).toContain('**/.smrt/**');

      const dir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          '});',
        ].join('\n'),
        'node_modules/@happyvertical/smrt-core/dist/vite-plugin/plugin-contract.js':
          realBuiltGuardJs,
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const codes = parsed.findings.map((item: { code: string }) => item.code);

      expect(codes).not.toContain('design/smrt-vite-watch-loop');
    });

    it('flags narrow subpath exclusions (**/.smrt/cache/**) and watch: null on unrelated helper objects', async () => {
      const narrowSubpathDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'const unrelatedHelper = { watch: null, server: { watch: null } };',
          'void unrelatedHelper;',
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          "  server: { watch: { ignored: ['**/.smrt/cache/**'] } },",
          '});',
        ].join('\n'),
      });

      const parsed = JSON.parse(
        await reviewSmrtProject({ directory: narrowSubpathDir }),
      );
      const finding = parsed.findings.find(
        (item: { code: string }) => item.code === 'design/smrt-vite-watch-loop',
      );
      expect(finding).toBeDefined();
      expect(finding.file).toBe('vite.config.ts:7');
    });

    it('does not let a guarded workspace-root smrt-core mask an older unguarded app-local smrt-core', async () => {
      const realBuiltGuardJs = readFileSync(builtCoreGuardPath, 'utf-8');
      const dir = await createTempConsumer({
        'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
        'node_modules/@happyvertical/smrt-core/dist/vite-plugin/plugin-contract.js':
          realBuiltGuardJs,
        'apps/legacy/package.json': JSON.stringify({
          name: '@fixture/legacy-app',
          private: true,
          dependencies: {
            '@happyvertical/smrt-core': '0.71.0',
            '@happyvertical/smrt-svelte': '0.71.0',
            '@sveltejs/kit': '^3.4.1',
          },
        }),
        'apps/legacy/node_modules/@happyvertical/smrt-core/dist/vite-plugin/plugin-contract.js':
          'export const LEGACY_NO_WATCH_GUARD = true;\n',
        'apps/legacy/vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({ plugins: [sveltekit(), smrtPlugin()] });',
        ].join('\n'),
        'apps/hoisted/package.json': JSON.stringify({
          name: '@fixture/hoisted-app',
          private: true,
          dependencies: {
            '@happyvertical/smrt-core': '^0.78.0',
            '@happyvertical/smrt-svelte': '^0.78.0',
            '@sveltejs/kit': '^3.4.1',
          },
        }),
        'apps/hoisted/vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({ plugins: [sveltekit(), smrtPlugin()] });',
        ].join('\n'),
      });

      const parsed = JSON.parse(await reviewSmrtProject({ directory: dir }));
      const watchFindings = parsed.findings.filter(
        (item: { code: string }) => item.code === 'design/smrt-vite-watch-loop',
      );

      expect(watchFindings).toHaveLength(1);
      expect(watchFindings[0]?.file).toBe('apps/legacy/vite.config.ts:4');

      // Reviewing each workspace member directly (`--directory apps/hoisted` vs
      // `--directory apps/legacy`) resolves the same workspace-hoisted vs local core.
      const hoistedDirect = JSON.parse(
        await reviewSmrtProject({ directory: join(dir, 'apps', 'hoisted') }),
      );
      expect(
        hoistedDirect.findings.map((item: { code: string }) => item.code),
      ).not.toContain('design/smrt-vite-watch-loop');

      const legacyDirect = JSON.parse(
        await reviewSmrtProject({ directory: join(dir, 'apps', 'legacy') }),
      );
      expect(
        legacyDirect.findings.map((item: { code: string }) => item.code),
      ).toContain('design/smrt-vite-watch-loop');
    });

    it('flags build-only watch: null branches and grouped subpath regexes (/\\.smrt\\/(?:cache|logs)/)', async () => {
      const buildOnlyBranchDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig(({ command }) => {',
          "  if (command === 'build') return { server: { watch: null }, plugins: [sveltekit(), smrtPlugin()] };",
          '  return { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const buildOnlyParsed = JSON.parse(
        await reviewSmrtProject({ directory: buildOnlyBranchDir }),
      );
      expect(
        buildOnlyParsed.findings.map((item: { code: string }) => item.code),
      ).toContain('design/smrt-vite-watch-loop');

      const groupedRegexDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          '  server: { watch: { ignored: [/\\.smrt\\/(?:cache|logs)/] } },',
          '});',
        ].join('\n'),
      });
      const groupedRegexParsed = JSON.parse(
        await reviewSmrtProject({ directory: groupedRegexDir }),
      );
      expect(
        groupedRegexParsed.findings.map((item: { code: string }) => item.code),
      ).toContain('design/smrt-vite-watch-loop');

      const wholeDirRegexDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig(({ command }) =>',
          "  command === 'serve'",
          '    ? { plugins: [sveltekit(), smrtPlugin()], server: { watch: { ignored: [/\\/\\.smrt(?:\\/|$)/] } } }',
          '    : { plugins: [sveltekit(), smrtPlugin()] }',
          ');',
        ].join('\n'),
      });
      const wholeDirRegexParsed = JSON.parse(
        await reviewSmrtProject({ directory: wholeDirRegexDir }),
      );
      expect(
        wholeDirRegexParsed.findings.map((item: { code: string }) => item.code),
      ).not.toContain('design/smrt-vite-watch-loop');
    });

    it('handles compound serve conditions, spread overwrite order in both directions, and incompatible start-anchor regexes', async () => {
      // 1. Compound condition `command === 'serve' && mode === 'test'` leaves ordinary `serve` unguarded.
      const compoundDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig(({ command, mode }) => {',
          "  if (command === 'serve' && mode === 'test') {",
          '    return { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } };',
          '  }',
          '  return { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const compoundParsed = JSON.parse(
        await reviewSmrtProject({ directory: compoundDir }),
      );
      expect(
        compoundParsed.findings.map((item: { code: string }) => item.code),
      ).toContain('design/smrt-vite-watch-loop');

      // 2a. Spread AFTER `server: { watch: null }` overwrites `server` and re-enables watching.
      const spreadOverwritesGuardDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'const overrides = { server: { port: 5173 } };',
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          '  server: { watch: null },',
          '  ...overrides,',
          '});',
        ].join('\n'),
      });
      const spreadOverwritesParsed = JSON.parse(
        await reviewSmrtProject({ directory: spreadOverwritesGuardDir }),
      );
      expect(
        spreadOverwritesParsed.findings.map(
          (item: { code: string }) => item.code,
        ),
      ).toContain('design/smrt-vite-watch-loop');

      // 2b. Spread BEFORE `server: { watch: null }` is overwritten by the explicit guard.
      const guardOverwritesSpreadDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'const overrides = { server: { port: 5173 } };',
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          '  ...overrides,',
          '  server: { watch: null },',
          '});',
        ].join('\n'),
      });
      const guardOverwritesParsed = JSON.parse(
        await reviewSmrtProject({ directory: guardOverwritesSpreadDir }),
      );
      expect(
        guardOverwritesParsed.findings.map(
          (item: { code: string }) => item.code,
        ),
      ).not.toContain('design/smrt-vite-watch-loop');

      // 3. `/^\.smrt/` fails against Vite's absolute watcher paths (`/abs/path/.smrt`), whereas `/^.*\/\.smrt(?:\/|$)/` covers it.
      const badAnchorDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          '  server: { watch: { ignored: [/^\\.smrt/] } },',
          '});',
        ].join('\n'),
      });
      const badAnchorParsed = JSON.parse(
        await reviewSmrtProject({ directory: badAnchorDir }),
      );
      expect(
        badAnchorParsed.findings.map((item: { code: string }) => item.code),
      ).toContain('design/smrt-vite-watch-loop');
    });

    it('flags unresolved watch ternary arms, unrelated or shadowed command receivers, and stateful sticky/global regexes', async () => {
      // 1. Unresolved `undefined` ternary arm inside `server.watch` leaves non-test serve runs unguarded.
      const ternaryWatchDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig(({ mode }) => ({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          "  server: { watch: mode === 'test' ? { ignored: ['**/.smrt/**'] } : undefined },",
          '}));',
        ].join('\n'),
      });
      const ternaryWatchParsed = JSON.parse(
        await reviewSmrtProject({ directory: ternaryWatchDir }),
      );
      expect(
        ternaryWatchParsed.findings.map((item: { code: string }) => item.code),
      ).toContain('design/smrt-vite-watch-loop');

      // 2a. Unrelated `profile.command === 'serve'` is NOT Vite's ConfigEnv parameter.
      const unrelatedCommandDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          "const profile = { command: 'build' };",
          'export default defineConfig(({ mode }) => {',
          '  void mode;',
          "  if (profile.command === 'serve') {",
          '    return { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } };',
          '  }',
          '  return { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const unrelatedCommandParsed = JSON.parse(
        await reviewSmrtProject({ directory: unrelatedCommandDir }),
      );
      expect(
        unrelatedCommandParsed.findings.map(
          (item: { code: string }) => item.code,
        ),
      ).toContain('design/smrt-vite-watch-loop');

      // 2b. Shadowed `const command = 'serve'` inside callback body invalidates ConfigEnv narrowing.
      const shadowedCommandDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig(({ command }) => {',
          "  const command = 'build';",
          "  if (command === 'serve') {",
          '    return { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } };',
          '  }',
          '  return { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const shadowedCommandParsed = JSON.parse(
        await reviewSmrtProject({ directory: shadowedCommandDir }),
      );
      expect(
        shadowedCommandParsed.findings.map(
          (item: { code: string }) => item.code,
        ),
      ).toContain('design/smrt-vite-watch-loop');

      // 2c. Legitimate `(env) => env.command === 'serve'` ConfigEnv object receiver is recognized.
      const envParamDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig((env) =>',
          "  env.command === 'serve'",
          '    ? { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } }',
          '    : { plugins: [sveltekit(), smrtPlugin()] }',
          ');',
        ].join('\n'),
      });
      const envParamParsed = JSON.parse(
        await reviewSmrtProject({ directory: envParamDir }),
      );
      expect(
        envParamParsed.findings.map((item: { code: string }) => item.code),
      ).not.toContain('design/smrt-vite-watch-loop');

      // 3. Stateful sticky (`/y`) and global (`/g`) regex flags fail under Vite's absolute-path matcher.
      const stickyRegexDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({',
          '  plugins: [sveltekit(), smrtPlugin()],',
          '  server: { watch: { ignored: [/\\/\\.smrt(?:\\/|$)/y] } },',
          '});',
        ].join('\n'),
      });
      const stickyParsed = JSON.parse(
        await reviewSmrtProject({ directory: stickyRegexDir }),
      );
      expect(
        stickyParsed.findings.map((item: { code: string }) => item.code),
      ).toContain('design/smrt-vite-watch-loop');
    });

    it('handles guarded block-bodied command comparisons, mutated env.command properties, deeply nested callback braces, and post-template line offsets', async () => {
      // 1. Block-bodied `if (command === 'serve') return guarded; return buildOnly;` is NOT mistaken for reassignment.
      const guardedBlockDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig(({ command }) => {',
          "  const isServe = command === 'serve';",
          '  void isServe;',
          "  if (command === 'serve') {",
          '    return { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } };',
          '  }',
          '  return { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const guardedBlockParsed = JSON.parse(
        await reviewSmrtProject({ directory: guardedBlockDir }),
      );
      expect(
        guardedBlockParsed.findings.map((item: { code: string }) => item.code),
      ).not.toContain('design/smrt-vite-watch-loop');

      // 2. Mutating `env.command = 'build'` invalidates ConfigEnv narrowing and flags the unguarded dev path.
      const openExpr = `$${'{'}`;
      const mutatedEnvPropDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig((env) => {',
          `  const label = \`${openExpr}env.mode}-${openExpr}env.command}\`;`,
          '  void label;',
          "  env.command = 'build';",
          "  return env.command === 'serve'",
          '    ? { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } }',
          '    : { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const mutatedEnvPropParsed = JSON.parse(
        await reviewSmrtProject({ directory: mutatedEnvPropDir }),
      );
      const mutatedFinding = mutatedEnvPropParsed.findings.find(
        (item: { code: string }) => item.code === 'design/smrt-vite-watch-loop',
      );
      expect(mutatedFinding).toBeDefined();
      // Line 9 is the first `smrtPlugin()` call AFTER the line-5 `${...}` template interpolation!
      expect(mutatedFinding.file).toBe('vite.config.ts:9');

      // 3. Deeply nested object braces inside a block-bodied callback are scanned iteratively without stack overflow.
      const nestedBraces = `${'{ a: '.repeat(1800)}1${' }'.repeat(1800)}`;
      const deepBraceCallbackFindings = findDesignStandardViolations(
        [
          {
            path: '/project/vite.config.ts',
            packageDir: '/project',
            content: [
              "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
              "import { defineConfig } from 'vite';",
              'export default defineConfig(({ command }) => {',
              `  const junk = ${nestedBraces};`,
              '  void junk;',
              "  if (command === 'build') return { plugins: [smrtPlugin()], server: { watch: null } };",
              '  return { plugins: [smrtPlugin()] };',
              '});',
            ].join('\n'),
          },
        ],
        '/project',
      );
      expect(deepBraceCallbackFindings).toHaveLength(1);
      expect(deepBraceCallbackFindings[0]?.file).toBe('vite.config.ts:6');

      // 4. Read-only `Object.keys(env)` inspection does NOT invalidate ConfigEnv narrowing.
      const readonlyInspectDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig((env) => {',
          '  const keys = Object.keys(env);',
          '  void keys;',
          "  return env.command === 'serve'",
          '    ? { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } }',
          '    : { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const readonlyInspectParsed = JSON.parse(
        await reviewSmrtProject({ directory: readonlyInspectDir }),
      );
      expect(
        readonlyInspectParsed.findings.map(
          (item: { code: string }) => item.code,
        ),
      ).not.toContain('design/smrt-vite-watch-loop');

      // 5. Mutating `options.command = 'build'` through an alias `const options = env` invalidates ConfigEnv narrowing.
      const aliasMutationDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig((env) => {',
          '  const options = env;',
          "  options.command = 'build';",
          "  return env.command === 'serve'",
          '    ? { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } }',
          '    : { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const aliasMutationParsed = JSON.parse(
        await reviewSmrtProject({ directory: aliasMutationDir }),
      );
      expect(
        aliasMutationParsed.findings.map((item: { code: string }) => item.code),
      ).toContain('design/smrt-vite-watch-loop');

      // 6. Passing `env` nested inside a wrapper (`adjust({ env })`) fails closed and flags the unguarded dev path.
      const wrapperEscapeDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          "import { adjust } from './helper';",
          'export default defineConfig((env) => {',
          '  adjust({ env });',
          "  return env.command === 'serve'",
          '    ? { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } }',
          '    : { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const wrapperEscapeParsed = JSON.parse(
        await reviewSmrtProject({ directory: wrapperEscapeDir }),
      );
      expect(
        wrapperEscapeParsed.findings.map((item: { code: string }) => item.code),
      ).toContain('design/smrt-vite-watch-loop');

      // 7. Derived string from boolean condition (`const label = env ? 'development' : 'build'; logLabel(label);`) is NOT treated as an alias of `env`.
      const derivedStringDir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          "import { logLabel } from './logger';",
          'export default defineConfig((env) => {',
          "  const label = env ? 'development' : 'build';",
          '  logLabel(label);',
          "  return env.command === 'serve'",
          '    ? { plugins: [sveltekit(), smrtPlugin()], server: { watch: null } }',
          '    : { plugins: [sveltekit(), smrtPlugin()] };',
          '});',
        ].join('\n'),
      });
      const derivedStringParsed = JSON.parse(
        await reviewSmrtProject({ directory: derivedStringDir }),
      );
      expect(
        derivedStringParsed.findings.map((item: { code: string }) => item.code),
      ).not.toContain('design/smrt-vite-watch-loop');

      // 8. Semicolon-free callback with 3,000 newline-separated assignments honors ASI and scales linearly.
      const semiFreeLines = [
        "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin'",
        "import { defineConfig } from 'vite'",
        'export default defineConfig(({ command }) => {',
        '  let v = 0',
        ...Array.from({ length: 3000 }, (_, idx) => `  v = ${idx}`),
        '  void v',
        "  if (command === 'build') return { plugins: [smrtPlugin()], server: { watch: null } }",
        '  return { plugins: [smrtPlugin()] }',
        '})',
      ].join('\n');
      const startedSemiFree = performance.now();
      const semiFreeFindings = findDesignStandardViolations(
        [
          {
            path: '/project/vite.config.ts',
            packageDir: '/project',
            content: semiFreeLines,
          },
        ],
        '/project',
      );
      const semiFreeElapsed = performance.now() - startedSemiFree;
      expect(semiFreeFindings).toHaveLength(1);
      expect(semiFreeElapsed).toBeLessThan(150);
    });
  });

  describe('linear scaling on large generated Svelte routes', () => {
    it('scans a 6000-line route, deeply nested Vite configs, 1500-hop alias chains, and incomplete markup in linear time', () => {
      const formLines = Array.from(
        { length: 200 },
        (_, i) =>
          `<form method=post action="?/act${i}"><button>Run ${i}</button></form>`,
      );
      const fillerLines = Array.from(
        { length: 5500 },
        (_, i) => `<div>Row ${i}</div>`,
      );
      const mediaRules = Array.from(
        { length: 200 },
        (_, i) =>
          `  @media (max-width: ${40 + (i % 20)}rem) { .c${i} { display: block; } }`,
      );
      const bigSvelte = [
        ...fillerLines,
        ...formLines,
        '<style>',
        '  @container (min-width: 34rem) { .grid { display: grid; } }',
        ...mediaRules,
        '</style>',
      ].join('\n');

      const incompleteMarkup = [
        '<script>'.repeat(2000),
        '<!-- '.repeat(2000),
        '<div title="unclosed'.repeat(2000),
      ].join('\n');

      const depth = 300;
      const nestedWatch =
        '{ watch: '.repeat(depth) +
        '{ ignored: ["**/tmp/**"] }' +
        ' }'.repeat(depth);
      const nestedViteConfig = [
        "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
        `const deep = ${nestedWatch};`,
        'void deep;',
        'export default { plugins: [smrtPlugin()], server: { watch: { ignored: ["**/dist/**"] } } };',
      ].join('\n');

      const aliasChainLines = [
        "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
        "import { defineConfig } from 'vite';",
        'const ig0 = ["**/.smrt/**"];',
        ...Array.from(
          { length: 1500 },
          (_, idx) => `const ig${idx + 1} = ig${idx};`,
        ),
        'const cfg0 = { plugins: [smrtPlugin()], server: { watch: { ignored: ig1500 } } };',
        ...Array.from(
          { length: 1500 },
          (_, idx) => `const cfg${idx + 1} = defineConfig(cfg${idx});`,
        ),
        'export default cfg1500;',
      ].join('\n');

      const started = performance.now();
      const findings = findDesignStandardViolations(
        [
          {
            path: '/project/src/routes/huge/+page.svelte',
            packageDir: '/project',
            content: bigSvelte,
          },
          {
            path: '/project/src/routes/broken/+page.svelte',
            packageDir: '/project',
            content: incompleteMarkup,
          },
          {
            path: '/project/vite.config.ts',
            packageDir: '/project',
            content: nestedViteConfig,
          },
          {
            path: '/project/apps/chained/vite.config.ts',
            packageDir: '/project/apps/chained',
            content: aliasChainLines,
          },
        ],
        '/project',
      );
      const elapsedMs = performance.now() - started;

      expect(findings.map((item) => item.code)).toEqual([
        'design/kitchen-sink-route',
        'design/container-media-override',
        'design/smrt-vite-watch-loop',
      ]);
      expect(findings[0]?.evidence).toHaveLength(201);
      expect(findings[1]?.evidence).toHaveLength(200);
      expect(elapsedMs).toBeLessThan(400);
    });

    it('evaluates diamond conditionals, repeated mergeConfig doubling, deeply nested conditions, and budget limits in O(1) abstract space', () => {
      // 1. 40-step shared diamond (`2^40` paths) + 30-step spread diamond (`2^30` configs) both collapse to 1 O(1) AbstractVal.
      const diamondConfig = [
        "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
        'const d0 = { plugins: [smrtPlugin()], server: { watch: { ignored: ["**/.smrt/**"] } } };',
        ...Array.from(
          { length: 40 },
          (_, idx) =>
            `const d${idx + 1} = flag${idx} ? { ...d${idx}, k${idx}: 1 } : { ...d${idx}, k${idx}: 2 };`,
        ),
        'export default d40;',
      ].join('\n');

      // 2. 200-step `mergeConfig(m_i, m_i)` doubling (`2^200` naive sequence length) stays O(1) per step.
      const mergeDoublingConfig = [
        "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
        "import { mergeConfig } from 'vite';",
        'const m0 = { plugins: [smrtPlugin()], server: { watch: { ignored: ["**/.smrt/**"] } } };',
        ...Array.from(
          { length: 200 },
          (_, idx) => `const m${idx + 1} = mergeConfig(m${idx}, m${idx});`,
        ),
        'export default m200;',
      ].join('\n');

      // 3. 1500-level deeply nested logical condition in `if (...)` never overflows call stack and preserves finding.
      const deepCond =
        '('.repeat(1500) +
        "command === 'serve'" +
        " && mode === 'dev')".repeat(1500);
      const deepConditionConfig = [
        "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
        "import { defineConfig } from 'vite';",
        'export default defineConfig(({ command, mode }) => {',
        `  if (${deepCond}) return { plugins: [smrtPlugin()], server: { watch: null } };`,
        '  return { plugins: [smrtPlugin()] };',
        '});',
      ].join('\n');

      // 4. Over-budget config (>25,000 steps) aborts cleanly and preserves an unknown (flagged) result.
      const overBudgetConfig = [
        "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
        'const b0 = { plugins: [smrtPlugin()], server: { watch: null } };',
        ...Array.from(
          { length: 9000 },
          (_, idx) =>
            `const b${idx + 1} = f${idx} ? { ...b${idx} } : { ...b${idx} };`,
        ),
        'export default b9000;',
      ].join('\n');

      const started = performance.now();
      const findings = findDesignStandardViolations(
        [
          {
            path: '/project/apps/diamond/vite.config.ts',
            packageDir: '/project/apps/diamond',
            content: diamondConfig,
          },
          {
            path: '/project/apps/merge-doubling/vite.config.ts',
            packageDir: '/project/apps/merge-doubling',
            content: mergeDoublingConfig,
          },
          {
            path: '/project/apps/deep-cond/vite.config.ts',
            packageDir: '/project/apps/deep-cond',
            content: deepConditionConfig,
          },
          {
            path: '/project/apps/over-budget/vite.config.ts',
            packageDir: '/project/apps/over-budget',
            content: overBudgetConfig,
          },
        ],
        '/project',
      );
      const elapsedMs = performance.now() - started;

      expect(findings.map((f) => f.file)).toEqual([
        'apps/deep-cond/vite.config.ts:4',
        'apps/over-budget/vite.config.ts:2',
      ]);
      expect(elapsedMs).toBeLessThan(300);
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

    it('renders design-standard findings in --format summary even when intent index is missing while retaining exit code 2', async () => {
      const emptyPkgRoot = await createTempConsumer({});
      const dir = await createTempConsumer({
        'vite.config.ts': [
          "import { sveltekit } from '@sveltejs/kit/vite';",
          "import { smrtPlugin } from '@happyvertical/smrt-core/vite-plugin';",
          "import { defineConfig } from 'vite';",
          'export default defineConfig({ plugins: [sveltekit(), smrtPlugin()] });',
        ].join('\n'),
      });

      let capturedSummary = '';
      const stdout = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation((chunk) => {
          capturedSummary += String(chunk);
          return true;
        });
      const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      try {
        const code = await runReviewCli(
          ['--directory', dir, '--format', 'summary'],
          { packageRoot: emptyPkgRoot },
        );
        expect(code).toBe(2);
        expect(capturedSummary).toContain(
          'Intent index not found; duplicate detection did not run.',
        );
        expect(capturedSummary).toContain('### Application design standard');
        expect(capturedSummary).toContain('`design/smrt-vite-watch-loop`');
      } finally {
        stdout.mockRestore();
        stderr.mockRestore();
      }
    });
  });
});
