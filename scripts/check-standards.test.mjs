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
