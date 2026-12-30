import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDoctorPackagesCheck } from '../doctor-packages.js';
import {
  applyPackageAdd,
  applyPackageRemove,
  PackageCommandError,
  packageManagerCommands,
  planPackageAdd,
  planPackageRemove,
} from '../package-manager.js';
import {
  applySmrtConfigPatch,
  readDeclarativeSmrtConfig,
  SmrtConfigEditError,
} from '../smrt-config-editor.js';
import { assessDecoratorSupport, hasSmrtVitePreset } from '../utilities.js';

let root: string;
let appDir: string;
let fakePkgsDir: string;

function writeFakeContentPackage(baseDir: string) {
  const dir = join(baseDir, '@happyvertical', 'smrt-content');
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: '@happyvertical/smrt-content',
        version: '0.81.0',
        exports: {
          '.': './dist/index.js',
          './manifest.json': './dist/manifest.json',
          './smrt-package.json': './smrt-package.json',
          './svelte': './dist/svelte/index.js',
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(dir, 'dist', 'manifest.json'),
    JSON.stringify(
      {
        packageName: '@happyvertical/smrt-content',
        packageVersion: '0.81.0',
        moduleType: 'smrt',
        objects: {
          '@happyvertical/smrt-content:Content': {
            className: 'Content',
            qualifiedName: '@happyvertical/smrt-content:Content',
            packageName: '@happyvertical/smrt-content',
            collection: 'contents',
            schema: { tableName: 'contents' },
            fields: { title: { type: 'text' } },
            methods: { browseFacts: { isPublic: true } },
          },
          '@happyvertical/smrt-content:Article': {
            className: 'Article',
            qualifiedName: '@happyvertical/smrt-content:Article',
            packageName: '@happyvertical/smrt-content',
            collection: 'contents',
            schema: { tableName: 'contents' },
            fields: { title: { type: 'text' } },
          },
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(dir, 'smrt-package.json'),
    JSON.stringify(
      {
        descriptorVersion: 1,
        package: '@happyvertical/smrt-content',
        requires: { smrt: '>=0.55.0' },
        ui: { register: ['./svelte'] },
        pages: [
          {
            id: 'content.workspace',
            title: 'Contents',
            path: '/content',
            component: './svelte#ContentWorkspaceRoute',
            permissions: ['contents.read'],
            routes: ['@happyvertical/smrt-content:Content'],
            props: {
              apiBaseUrl: { $mount: 'routesBase' },
              navigation: { $mount: 'navigation' },
            },
            nav: { label: 'Content', order: 10 },
          },
          {
            id: 'content.facts',
            title: 'Facts',
            path: '/content/facts',
            component: './svelte#ContentFactsRoute',
            permissions: ['contents.browseFacts'],
            routes: ['@happyvertical/smrt-content:Content'],
            packages: ['@happyvertical/smrt-facts'],
          },
        ],
        assistantTools: [
          {
            tool: 'contents.read',
            reason: 'Read tenant content records.',
          },
          {
            tool: 'contents.create',
            reason: 'Draft new content records.',
          },
        ],
        presets: {
          workspace: {
            description: 'Authoring workspace',
            pages: ['content.workspace'],
            assistantTools: ['contents.read'],
          },
          editorial: {
            description: 'Workspace plus facts',
            pages: ['content.workspace', 'content.facts'],
            packages: ['@happyvertical/smrt-facts'],
            assistantTools: ['contents.read', 'contents.create'],
          },
        },
        defaultPreset: 'workspace',
      },
      null,
      2,
    ),
  );
}

function writeFakeWiringOnlyPackage(baseDir: string, slug: string) {
  const name = `@happyvertical/smrt-${slug}`;
  const dir = join(baseDir, '@happyvertical', `smrt-${slug}`);
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name,
        version: '0.81.0',
        exports: {
          '.': './dist/index.js',
          './manifest.json': './dist/manifest.json',
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(dir, 'dist', 'manifest.json'),
    JSON.stringify(
      {
        packageName: name,
        packageVersion: '0.81.0',
        moduleType: 'smrt',
        objects: {
          [`${name}:Fact`]: {
            className: 'Fact',
            qualifiedName: `${name}:Fact`,
            packageName: name,
            collection: `${slug}`,
            schema: { tableName: `${slug}` },
            fields: { statement: { type: 'text' } },
          },
        },
      },
      null,
      2,
    ),
  );
}

function writeStarterApp(dir: string) {
  mkdirSync(join(dir, 'src', 'lib', 'objects'), { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify(
      {
        name: '@acme/demo-app',
        version: '0.1.0',
        private: true,
        dependencies: {
          '@happyvertical/smrt-core': '^0.81.0',
          '@happyvertical/smrt-profiles': '^0.81.0',
        },
        devDependencies: {
          vite: '^8.1.7',
        },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(dir, 'smrt.config.ts'),
    `// App configuration\nconst profile = (process.env.SMRT_RUNTIME_PROFILE || 'local') as\n  | 'local'\n  | 'self-hosted'\n  | 'cloud';\n\nexport default {\n  runtime: {\n    profile,\n  },\n  consumer: {\n    packages: [\n      '@happyvertical/smrt-profiles',\n    ],\n  },\n};\n`,
  );
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'smrt-pkg-mgr-'));
  appDir = join(root, 'app');
  fakePkgsDir = join(root, 'packages-store');
  writeFakeContentPackage(fakePkgsDir);
  writeFakeWiringOnlyPackage(fakePkgsDir, 'facts');
  writeFakeWiringOnlyPackage(fakePkgsDir, 'profiles');
  writeStarterApp(appDir);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('smrt add / smrt remove / smrt doctor --packages (#6625)', () => {
  it('plans deterministically without mutating disk, fails closed on grants and digest mismatch, and applies idempotently', async () => {
    const configBefore = readFileSync(join(appDir, 'smrt.config.ts'), 'utf-8');
    const pkgBefore = readFileSync(join(appDir, 'package.json'), 'utf-8');

    const plan1 = await planPackageAdd('@happyvertical/smrt-content', {
      cwd: appDir,
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    const plan2 = await planPackageAdd('@happyvertical/smrt-content', {
      cwd: appDir,
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });

    expect(plan1.planDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(plan1.planDigest).toBe(plan2.planDigest);
    expect(plan1.preset).toBe('workspace');
    // Plan mode never touches disk
    expect(readFileSync(join(appDir, 'smrt.config.ts'), 'utf-8')).toBe(
      configBefore,
    );
    expect(readFileSync(join(appDir, 'package.json'), 'utf-8')).toBe(pkgBefore);
    // Suggested assistant tool is NOT auto-granted
    expect(plan1.steps).toContainEqual(
      expect.objectContaining({
        kind: 'assistant',
        action: 'suggest',
        tool: 'contents.read',
        granted: false,
      }),
    );

    // Unknown --grant fails closed
    await expect(
      planPackageAdd('@happyvertical/smrt-content', {
        cwd: appDir,
        grants: ['contents.nonexistent'],
        searchDirs: [fakePkgsDir],
        includeWorkspaceFallback: false,
      }),
    ).rejects.toThrow(PackageCommandError);

    // --expected-plan mismatch fails closed before writing
    await expect(
      applyPackageAdd('@happyvertical/smrt-content', {
        cwd: appDir,
        expectedPlan: 'sha256:0000',
        install: false,
        build: false,
        searchDirs: [fakePkgsDir],
        includeWorkspaceFallback: false,
      }),
    ).rejects.toThrow(/Plan digest mismatch/);
    expect(readFileSync(join(appDir, 'package.json'), 'utf-8')).toBe(pkgBefore);

    // Apply with explicit --grant contents.read
    const grantPlan = await planPackageAdd('@happyvertical/smrt-content', {
      cwd: appDir,
      grants: ['contents.read'],
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    const applied = await applyPackageAdd('@happyvertical/smrt-content', {
      cwd: appDir,
      grants: ['contents.read'],
      expectedPlan: grantPlan.planDigest,
      install: false,
      build: false,
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    expect(applied.applied).toBe(true);

    // Preserves untouched runtime: { profile } and header comments!
    const updatedConfigText = readFileSync(
      join(appDir, 'smrt.config.ts'),
      'utf-8',
    );
    expect(updatedConfigText).toContain('// App configuration');
    expect(updatedConfigText).toContain('runtime: {\n    profile,\n  }');
    const parsedCfg = readDeclarativeSmrtConfig(appDir);
    expect(parsedCfg.consumer).toEqual({
      packages: ['@happyvertical/smrt-profiles', '@happyvertical/smrt-content'],
      routes: ['@happyvertical/smrt-content:Content'],
      mount: {
        '@happyvertical/smrt-content': { preset: 'workspace' },
      },
    });
    expect(parsedCfg.assistant.allowedTools).toEqual(['contents.read']);

    const updatedPkg = JSON.parse(
      readFileSync(join(appDir, 'package.json'), 'utf-8'),
    );
    expect(updatedPkg.dependencies['@happyvertical/smrt-content']).toBe(
      '^0.81.0',
    );

    // Re-running plan after apply yields 0 steps (idempotent)
    const rePlan = await planPackageAdd('@happyvertical/smrt-content', {
      cwd: appDir,
      grants: ['contents.read'],
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    expect(rePlan.steps).toEqual([]);

    // Doctor --packages passes with 0 errors
    const doctorOk = runDoctorPackagesCheck(appDir, {
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    expect(doctorOk.ok).toBe(true);
    expect(doctorOk.summary.errors).toBe(0);
  });

  it('supports wiring-only packages without smrt-package.json and refuses non-literal dynamic consumer configs', async () => {
    const wiringApply = await applyPackageAdd('@happyvertical/smrt-facts', {
      cwd: appDir,
      install: false,
      build: false,
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    expect(wiringApply.plan.preset).toBeNull();
    const cfg = readDeclarativeSmrtConfig(appDir);
    expect(cfg.consumer.packages).toContain('@happyvertical/smrt-facts');
    expect(cfg.consumer.mount).toEqual({});

    // Write a non-literal spread in consumer -> editor refuses with pasteable snippet
    writeFileSync(
      join(appDir, 'smrt.config.ts'),
      `const shared = ['@happyvertical/smrt-profiles'];\nexport default {\n  consumer: {\n    packages: [...shared],\n  },\n};\n`,
    );
    expect(() =>
      applySmrtConfigPatch(appDir, {
        addConsumerPackages: ['@happyvertical/smrt-content'],
      }),
    ).toThrow(SmrtConfigEditError);
  });

  it('blocks smrt remove on active source imports or required packages, and cleanly prunes .smrt/manifest.json without data loss', async () => {
    // Install editorial preset of content (which requires smrt-facts)
    await applyPackageAdd('@happyvertical/smrt-content', {
      cwd: appDir,
      preset: 'editorial',
      grants: ['contents.read', 'contents.create'],
      install: false,
      build: false,
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });

    // Seed `.smrt/manifest.json` and `.smrt/register.js` with external objects
    mkdirSync(join(appDir, '.smrt'), { recursive: true });
    writeFileSync(
      join(appDir, '.smrt', 'manifest.json'),
      JSON.stringify(
        {
          packageName: '@acme/demo-app',
          smrtDependencies: [
            '@happyvertical/smrt-content',
            '@happyvertical/smrt-facts',
          ],
          objects: {
            '@acme/demo-app:Note': {
              className: 'Note',
              packageName: '@acme/demo-app',
              collection: 'notes',
            },
            '@happyvertical/smrt-content:Content': {
              className: 'Content',
              packageName: '@happyvertical/smrt-content',
              providerPackageName: '@happyvertical/smrt-content',
              collection: 'contents',
              schema: { tableName: 'contents' },
            },
          },
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(appDir, '.smrt', 'register.js'),
      '// generated register\n',
    );

    // Blocker 1: Removing smrt-facts while smrt-content editorial preset requires it -> exitCode 2
    const blockedByDep = planPackageRemove('@happyvertical/smrt-facts', {
      cwd: appDir,
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    expect(blockedByDep.blocked[0]?.code).toBe('required-by-consumed-package');
    expect(() =>
      applyPackageRemove('@happyvertical/smrt-facts', {
        cwd: appDir,
        install: false,
        build: false,
        searchDirs: [fakePkgsDir],
        includeWorkspaceFallback: false,
      }),
    ).toThrow(expect.objectContaining({ exitCode: 2 }));

    // Blocker 2: App source imports `@happyvertical/smrt-content` -> blocked unless --keep-dependency
    writeFileSync(
      join(appDir, 'src', 'lib', 'objects', 'NewsArticle.ts'),
      `import { Article } from '@happyvertical/smrt-content';\nexport class NewsArticle {}\n`,
    );
    const blockedByImport = planPackageRemove('@happyvertical/smrt-content', {
      cwd: appDir,
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    expect(blockedByImport.blocked[0]?.code).toBe('imported-by-source');

    // Remove the source import and execute clean removal
    rmSync(join(appDir, 'src', 'lib', 'objects', 'NewsArticle.ts'));
    const rmResult = applyPackageRemove('@happyvertical/smrt-content', {
      cwd: appDir,
      install: false,
      build: false,
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    expect(rmResult.applied).toBe(true);
    expect(rmResult.manifestPruned).toBe(true);
    expect(rmResult.plan.retainedTables).toContain('contents');

    const cfgAfter = readDeclarativeSmrtConfig(appDir);
    expect(cfgAfter.consumer.packages).not.toContain(
      '@happyvertical/smrt-content',
    );
    expect(cfgAfter.consumer.routes).toEqual([]);
    expect(cfgAfter.consumer.mount).toEqual({});
    expect(cfgAfter.assistant.allowedTools).toEqual([]);

    const manifestAfter = JSON.parse(
      readFileSync(join(appDir, '.smrt', 'manifest.json'), 'utf-8'),
    );
    expect(Object.keys(manifestAfter.objects)).toEqual(['@acme/demo-app:Note']);
    expect(manifestAfter.smrtDependencies).toEqual([
      '@happyvertical/smrt-facts',
    ]);
    expect(existsSync(join(appDir, '.smrt', 'register.js'))).toBe(false);
  });

  it('detects package drift codes in smrt doctor --packages and recognizes smrt() Vite presets', async () => {
    // 1. Preset recognition in vite.config.ts (Vite 8 without raw oxc.decorator or smrtPlugin)
    const presetViteConfig = `import { sveltekit } from '@sveltejs/kit/vite';\nimport { smrt } from '@happyvertical/smrt-core/vite';\nimport { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [sveltekit(), smrt()] });\n`;
    expect(hasSmrtVitePreset(presetViteConfig)).toEqual({
      preset: true,
      decoratorsDisabled: false,
    });
    expect(
      assessDecoratorSupport({
        viteMajor: 8,
        viteConfigContent: presetViteConfig,
        tsconfigContent: '{}',
      }).status,
    ).toBe('ok');

    // 2. Introduce multiple drift conditions in appDir and verify exact codes
    writeFileSync(
      join(appDir, 'package.json'),
      JSON.stringify(
        {
          name: '@acme/demo-app',
          dependencies: {
            '@happyvertical/smrt-core': '^0.81.0',
            '@happyvertical/smrt-profiles': '^0.80.0',
            '@happyvertical/smrt-facts': '^0.81.0',
          },
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(appDir, 'smrt.config.ts'),
      `export default {\n  consumer: {\n    packages: ['@happyvertical/smrt-profiles', '@happyvertical/smrt-content', '@happyvertical/smrt-missing'],\n    routes: [],\n    mount: {\n      '@happyvertical/smrt-content': { preset: 'workspace', exclude: ['content.bogus'] },\n    },\n  },\n  assistant: {\n    allowedTools: ['unknown.slug'],\n  },\n};\n`,
    );
    mkdirSync(join(appDir, '.smrt'), { recursive: true });
    writeFileSync(
      join(appDir, '.smrt', 'manifest.json'),
      JSON.stringify({
        packageName: '@acme/demo-app',
        objects: {
          '@happyvertical/smrt-stale:Ghost': {
            packageName: '@happyvertical/smrt-stale',
            providerPackageName: '@happyvertical/smrt-stale',
          },
        },
      }),
    );

    const report = runDoctorPackagesCheck(appDir, {
      searchDirs: [fakePkgsDir],
      includeWorkspaceFallback: false,
    });
    expect(report.ok).toBe(false);
    const codes = new Set(report.findings.map((f) => f.code));
    expect(codes).toContain('package-not-installed');
    expect(codes).toContain('manifest-stale-package');
    expect(codes).toContain('mount-unknown-page');
    expect(codes).toContain('page-missing-route');
    expect(codes).toContain('grant-unknown-tool');
    expect(codes).toContain('tools-not-granted');
    expect(codes).toContain('package-not-consumed');
    expect(codes).toContain('lockstep-version-drift');

    // Verify CLI handler `--check` exitCode 3 on pending add
    const prevExit = process.exitCode;
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const origCwd = process.cwd();
    process.chdir(appDir);
    try {
      process.exitCode = 0;
      await packageManagerCommands.add.handler?.(
        ['@happyvertical/smrt-facts'],
        { check: true, json: true },
      );
      expect(process.exitCode).toBe(3);
      expect(JSON.parse(spy.mock.calls[0][0] as string).command).toBe('add');
    } finally {
      process.chdir(origCwd);
      process.exitCode = prevExit;
    }
  });
});
