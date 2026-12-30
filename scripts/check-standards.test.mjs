import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

function writeFixture(root, file, data = '') {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

function runStandards(t, suites, script, { extraWorkspace, preload } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'smrt-standards-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  for (const scriptFile of ['check-standards.mjs', 'workspaces.mjs']) {
    copyFileSync(
      new URL(scriptFile, import.meta.url),
      join(root, 'scripts', scriptFile),
    );
  }
  writeFixture(root, '.changeset/config.json', '{}');
  writeFixture(root, 'package.json', '{}');
  writeFixture(
    root,
    'pnpm-workspace.yaml',
    'packages:\n  - packages/*\n  - packages/example/host\n  - extra/host\n',
  );
  if (extraWorkspace) {
    writeFixture(
      root,
      `${extraWorkspace}/package.json`,
      JSON.stringify({ name: '@example/host', private: true }),
    );
    writeFixture(root, `${extraWorkspace}/src/owned.postgres.test.ts`);
  }
  const manifest = {
    name: '@example/example',
    private: true,
    type: 'module',
    author: 'HappyVertical',
    repository: {
      type: 'git',
      url: 'https://github.com/happyvertical/smrt.git',
      directory: 'packages/example',
    },
    files: ['dist', 'AGENTS.md', 'CLAUDE.md'],
    scripts: { typecheck: 'tsc', 'test:postgres': script },
  };
  writeFixture(root, 'packages/example/package.json', JSON.stringify(manifest));
  writeFixture(root, 'packages/example/AGENTS.md', '# Example\n');
  writeFixture(root, 'packages/example/CLAUDE.md', '@AGENTS.md\n');
  writeFixture(root, 'packages/example/vitest.config.ts', 'smrtVitestPlugin()');
  for (const file of suites) {
    writeFixture(root, `packages/example/${file}`);
  }
  const args = ['scripts/check-standards.mjs'];
  if (preload) {
    writeFixture(root, 'preload.mjs', preload);
    args.unshift('--import', './preload.mjs');
  }
  return spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
  });
}

test('standards rejects both PostgreSQL test filename conventions without registration', (t) => {
  const result = runStandards(t, [
    'src/unit/one-postgres.test.ts',
    'src/unit/two.postgres.test.ts',
  ]);
  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  assert.match(result.stderr, /scripts\.test:postgres must be set to register/);
  assert.match(result.stderr, /src\/unit\/one-postgres\.test\.ts/);
  assert.match(result.stderr, /src\/unit\/two\.postgres\.test\.ts/);
});

test('standards rejects a whitespace-only PostgreSQL test script', (t) => {
  const result = runStandards(t, ['src/one.postgres.test.ts'], '  ');
  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  assert.match(result.stderr, /scripts\.test:postgres must be set/);
});

test('standards accepts PostgreSQL test files with a registered script', (t) => {
  const result = runStandards(
    t,
    ['src/one-postgres.test.ts', 'src/two.postgres.test.ts'],
    'vitest run src/one-postgres.test.ts src/two.postgres.test.ts',
  );
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
});

test('standards ignores ordinary tests and generated PostgreSQL test copies', (t) => {
  const result = runStandards(t, [
    'src/postgres-permissions.test.ts',
    'src/integration.postgres.spec.ts',
    'src/integration.postgres.optional.test.ts',
    'dist/integration.postgres.test.ts',
    'node_modules/dep/integration.postgres.test.ts',
  ]);
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
});

test('standards requires registration from the workspace that owns the suite', (t) => {
  const result = runStandards(
    t,
    [],
    'vitest run src',
    { extraWorkspace: 'packages/example/host' },
  );
  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  assert.match(
    result.stderr,
    /packages\/example\/host\/\n    - scripts\.test:postgres must be set to register: src\/owned\.postgres\.test\.ts/,
  );
});

test('standards checks workspaces outside packages/', (t) => {
  const result = runStandards(t, [], undefined, { extraWorkspace: 'extra/host' });
  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  assert.match(result.stderr, /extra\/host\/\n    - scripts\.test:postgres must be set/);
});

test('standards finds PostgreSQL tests in dot directories', (t) => {
  const result = runStandards(t, ['src/.integration/locks.postgres.test.ts']);
  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  assert.match(result.stderr, /src\/\.integration\/locks\.postgres\.test\.ts/);
});

test('standards tolerates a directory removed during traversal', (t) => {
  const result = runStandards(t, ['src/transient/ordinary.test.ts'], undefined, {
    preload: `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import { basename } from 'node:path';

      const readDirectory = fs.readdirSync;
      fs.readdirSync = (path, options) => {
        if (basename(path) === 'transient') fs.rmSync(path, { recursive: true });
        return readDirectory(path, options);
      };
      syncBuiltinESMExports();
    `,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
});

test('standards requires publishable manifest packages to export ./smrt-knowledge.json', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'smrt-standards-knowledge-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  for (const scriptFile of ['check-standards.mjs', 'workspaces.mjs']) {
    copyFileSync(
      new URL(scriptFile, import.meta.url),
      join(root, 'scripts', scriptFile),
    );
  }
  writeFixture(
    root,
    '.changeset/config.json',
    JSON.stringify({ fixed: [['@happyvertical/smrt-example']] }),
  );
  writeFixture(root, 'package.json', '{}');
  writeFixture(root, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  const baseManifest = {
    name: '@happyvertical/smrt-example',
    version: '0.81.0',
    type: 'module',
    author: 'HappyVertical',
    repository: {
      type: 'git',
      url: 'https://github.com/happyvertical/smrt.git',
      directory: 'packages/example',
    },
    files: ['dist', 'AGENTS.md', 'CLAUDE.md'],
    exports: {
      '.': { types: './dist/index.d.ts', import: './dist/index.js' },
      './manifest.json': './dist/manifest.json',
    },
    scripts: { typecheck: 'tsc' },
  };
  writeFixture(
    root,
    'packages/example/package.json',
    JSON.stringify(baseManifest),
  );
  writeFixture(root, 'packages/example/AGENTS.md', '# Example\n');
  writeFixture(root, 'packages/example/CLAUDE.md', '@AGENTS.md\n');
  writeFixture(root, 'packages/example/vitest.config.ts', 'smrtVitestPlugin()');

  const missing = spawnSync(process.execPath, ['scripts/check-standards.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /without "\.\/smrt-knowledge\.json"/);

  writeFixture(
    root,
    'packages/example/package.json',
    JSON.stringify({
      ...baseManifest,
      exports: {
        ...baseManifest.exports,
        './smrt-knowledge.json': './dist/smrt-knowledge.json',
      },
    }),
  );
  const ok = spawnSync(process.execPath, ['scripts/check-standards.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);
});

test('standards rejects private packages listed in .changeset/config.json fixed release group', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'smrt-standards-private-fixed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  for (const scriptFile of ['check-standards.mjs', 'workspaces.mjs']) {
    copyFileSync(
      new URL(scriptFile, import.meta.url),
      join(root, 'scripts', scriptFile),
    );
  }
  writeFixture(
    root,
    '.changeset/config.json',
    JSON.stringify({ fixed: [['@happyvertical/smrt-private-stub']] }),
  );
  writeFixture(root, 'package.json', '{}');
  writeFixture(root, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  writeFixture(
    root,
    'packages/private-stub/package.json',
    JSON.stringify({
      name: '@happyvertical/smrt-private-stub',
      private: true,
      type: 'module',
      author: 'HappyVertical',
      repository: {
        type: 'git',
        url: 'https://github.com/happyvertical/smrt.git',
        directory: 'packages/private-stub',
      },
      files: ['dist', 'AGENTS.md', 'CLAUDE.md'],
      scripts: { typecheck: 'tsc' },
    }),
  );
  writeFixture(root, 'packages/private-stub/AGENTS.md', '# Stub\n');
  writeFixture(root, 'packages/private-stub/CLAUDE.md', '@AGENTS.md\n');
  writeFixture(
    root,
    'packages/private-stub/vitest.config.ts',
    'smrtVitestPlugin()',
  );

  const failed = spawnSync(process.execPath, ['scripts/check-standards.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(failed.status, 1);
  assert.match(
    failed.stderr,
    /private package must not be listed in \.changeset\/config\.json fixed release group/,
  );
});

test('standards rejects single-app branded source modules outside frozen legacy shims', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'smrt-standards-branding-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  for (const scriptFile of ['check-standards.mjs', 'workspaces.mjs']) {
    copyFileSync(
      new URL(scriptFile, import.meta.url),
      join(root, 'scripts', scriptFile),
    );
  }
  writeFixture(root, '.changeset/config.json', '{}');
  writeFixture(root, 'package.json', '{}');
  writeFixture(root, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  writeFixture(
    root,
    'packages/example/package.json',
    JSON.stringify({
      name: '@example/example',
      private: true,
      type: 'module',
      author: 'HappyVertical',
      repository: {
        type: 'git',
        url: 'https://github.com/happyvertical/smrt.git',
        directory: 'packages/example',
      },
      files: ['dist', 'AGENTS.md', 'CLAUDE.md'],
      scripts: { typecheck: 'tsc' },
    }),
  );
  writeFixture(root, 'packages/example/AGENTS.md', '# Example\n');
  writeFixture(root, 'packages/example/CLAUDE.md', '@AGENTS.md\n');
  writeFixture(root, 'packages/example/vitest.config.ts', 'smrtVitestPlugin()');
  writeFixture(root, 'packages/example/src/hearth-custom-preset.ts', 'export {};\n');

  const failed = spawnSync(process.execPath, ['scripts/check-standards.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(failed.status, 1);
  assert.match(
    failed.stderr,
    /single-app branded module "src\/hearth-custom-preset\.ts" is forbidden/,
  );

  rmSync(join(root, 'packages/example/src/hearth-custom-preset.ts'));
  writeFixture(
    root,
    'packages/example/src/easy_peasy_grade_4_profile.ts',
    'export {};\n',
  );
  const easyPeasyFailed = spawnSync(
    process.execPath,
    ['scripts/check-standards.mjs'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(easyPeasyFailed.status, 1);
  assert.match(
    easyPeasyFailed.stderr,
    /single-app branded module "src\/easy_peasy_grade_4_profile\.ts" is forbidden/,
  );
});

test('standards requires custom vitest.config.ts include globs to cover both *.test.ts and *.spec.ts', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'smrt-standards-vitest-globs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  for (const scriptFile of ['check-standards.mjs', 'workspaces.mjs']) {
    copyFileSync(
      new URL(scriptFile, import.meta.url),
      join(root, 'scripts', scriptFile),
    );
  }
  writeFixture(root, '.changeset/config.json', '{}');
  writeFixture(root, 'package.json', '{}');
  writeFixture(root, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  writeFixture(
    root,
    'packages/example/package.json',
    JSON.stringify({
      name: '@example/example',
      private: true,
      type: 'module',
      author: 'HappyVertical',
      repository: {
        type: 'git',
        url: 'https://github.com/happyvertical/smrt.git',
        directory: 'packages/example',
      },
      files: ['dist', 'AGENTS.md', 'CLAUDE.md'],
      scripts: { typecheck: 'tsc' },
    }),
  );
  writeFixture(root, 'packages/example/AGENTS.md', '# Example\n');
  writeFixture(root, 'packages/example/CLAUDE.md', '@AGENTS.md\n');
  writeFixture(
    root,
    'packages/example/vitest.config.ts',
    `export default { plugins: [smrtVitestPlugin()], test: { include: ['src/**/*.test.ts'], coverage: { include: ['src/**/*.ts'] } } };`,
  );

  const missingSpec = spawnSync(
    process.execPath,
    ['scripts/check-standards.mjs'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(missingSpec.status, 1);
  assert.match(
    missingSpec.stderr,
    /must include both \*\.test\.ts and \*\.spec\.ts TypeScript patterns/,
  );

  writeFixture(
    root,
    'packages/example/vitest.config.ts',
    `export default { plugins: [smrtVitestPlugin()], test: { include: ['src/**/*.test.ts', 'src/**/*.spec.js'], coverage: { include: ['src/**/*.ts'] } } };`,
  );
  const jsOnlySpec = spawnSync(
    process.execPath,
    ['scripts/check-standards.mjs'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(jsOnlySpec.status, 1);
  assert.match(
    jsOnlySpec.stderr,
    /must include both \*\.test\.ts and \*\.spec\.ts TypeScript patterns/,
  );

  writeFixture(
    root,
    'packages/example/vitest.config.ts',
    `export default { plugins: [smrtVitestPlugin()], test: { include: ['src/**/*.test.ts', 'src/**/*.spec.js.ts'], coverage: { include: ['src/**/*.ts'] } } };`,
  );
  const jsDotTsSpec = spawnSync(
    process.execPath,
    ['scripts/check-standards.mjs'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(jsDotTsSpec.status, 1);
  assert.match(
    jsDotTsSpec.stderr,
    /must include both \*\.test\.ts and \*\.spec\.ts TypeScript patterns/,
  );

  writeFixture(
    root,
    'packages/example/vitest.config.ts',
    `export default { plugins: [smrtVitestPlugin()], test: { include: ['src/**/*.test.ts', 'src/**/*.spec.mts'], coverage: { include: ['src/**/*.ts'] } } };`,
  );
  const mtsOnlySpec = spawnSync(
    process.execPath,
    ['scripts/check-standards.mjs'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(mtsOnlySpec.status, 1);

  writeFixture(
    root,
    'packages/example/vitest.config.ts',
    `export default { plugins: [smrtVitestPlugin()], test: { include: ['src/**/*.test.ts', 'src/**/*.spec.ts'], coverage: { include: ['src/**/*.ts'] } } };`,
  );
  const ok = spawnSync(process.execPath, ['scripts/check-standards.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);
});

test('standards enforces Biome noExplicitAny / noUnusedVariables ratchet ceilings', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'smrt-standards-biome-ratchet-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  for (const scriptFile of ['check-standards.mjs', 'workspaces.mjs']) {
    copyFileSync(
      new URL(scriptFile, import.meta.url),
      join(root, 'scripts', scriptFile),
    );
  }
  writeFixture(root, '.changeset/config.json', '{}');
  writeFixture(root, 'package.json', '{}');
  writeFixture(root, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  writeFixture(
    root,
    'packages/example/package.json',
    JSON.stringify({
      name: '@example/example',
      private: true,
      type: 'module',
      author: 'HappyVertical',
      repository: {
        type: 'git',
        url: 'https://github.com/happyvertical/smrt.git',
        directory: 'packages/example',
      },
      files: ['dist', 'AGENTS.md', 'CLAUDE.md'],
      scripts: { typecheck: 'tsc' },
    }),
  );
  writeFixture(root, 'packages/example/AGENTS.md', '# Example\n');
  writeFixture(root, 'packages/example/CLAUDE.md', '@AGENTS.md\n');
  writeFixture(root, 'packages/example/vitest.config.ts', 'smrtVitestPlugin()');

  writeFixture(
    root,
    'biome.json',
    JSON.stringify({
      overrides: [
        {
          includes: [
            'packages/*/src/**/*.ts',
            'packages/*/src/**/*.tsx',
            'packages/*/src/**/*.svelte',
          ],
          linter: {
            rules: {
              suspicious: { noExplicitAny: 'error' },
              correctness: { noUnusedVariables: 'error' },
              style: { useNamingConvention: 'error' },
            },
          },
        },
        {
          includes: ['packages/new-regression-pkg/src/**/*.ts'],
          linter: {
            rules: {
              suspicious: { noExplicitAny: 'off' },
            },
          },
        },
      ],
    }),
  );

  const expanded = spawnSync(
    process.execPath,
    ['scripts/check-standards.mjs'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(expanded.status, 1);
  assert.match(
    expanded.stderr,
    /package "new-regression-pkg" cannot be added to noExplicitAny/,
  );

  // Severity downgrade (`"warn"`) via brace-expansion blanket glob (`packages/*/src/**/*.{ts,tsx}`) must also fail.
  writeFixture(
    root,
    'biome.json',
    JSON.stringify({
      overrides: [
        {
          includes: [
            'packages/*/src/**/*.ts',
            'packages/*/src/**/*.tsx',
            'packages/*/src/**/*.svelte',
          ],
          linter: {
            rules: {
              suspicious: { noExplicitAny: 'error' },
              correctness: { noUnusedVariables: 'error' },
              style: { useNamingConvention: 'error' },
            },
          },
        },
        {
          includes: ['packages/*/src/**/*.{ts,tsx}'],
          linter: {
            rules: {
              suspicious: { noExplicitAny: 'warn' },
            },
          },
        },
      ],
    }),
  );
  const downgraded = spawnSync(
    process.execPath,
    ['scripts/check-standards.mjs'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(downgraded.status, 1);
  assert.match(
    downgraded.stderr,
    /noExplicitAny/,
  );

  writeFixture(
    root,
    'biome.json',
    JSON.stringify({
      overrides: [
        {
          includes: [
            'packages/*/src/**/*.ts',
            'packages/*/src/**/*.tsx',
            'packages/*/src/**/*.svelte',
          ],
          linter: {
            rules: {
              suspicious: { noExplicitAny: 'error' },
              correctness: { noUnusedVariables: 'error' },
              style: { useNamingConvention: 'error' },
            },
          },
        },
        {
          includes: ['packages/app-shell/src/**/*.ts'],
          linter: {
            rules: {
              suspicious: { noExplicitAny: 'off' },
            },
          },
        },
      ],
    }),
  );

  const shrunk = spawnSync(process.execPath, ['scripts/check-standards.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(shrunk.status, 0, shrunk.stderr);
});
