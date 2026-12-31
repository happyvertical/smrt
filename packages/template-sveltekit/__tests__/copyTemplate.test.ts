import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// @ts-expect-error — index.js has no type declarations
import { copyTemplate, getTemplatePath } from '../index.js';

describe('copyTemplate', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'smrt-template-test-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('copies the canonical template files to the destination', () => {
    copyTemplate(tempDir, { name: 'my-app', overwrite: true });

    expect(existsSync(join(tempDir, 'package.json'))).toBe(true);
    expect(existsSync(join(tempDir, 'vitest.config.ts'))).toBe(true);
    expect(existsSync(join(tempDir, 'biome.json'))).toBe(true);
    expect(existsSync(join(tempDir, 'pnpm-workspace.yaml'))).toBe(true);
    expect(existsSync(join(tempDir, 'src', 'hooks.server.ts'))).toBe(true);
    expect(existsSync(join(tempDir, 'src', 'lib', 'modules', 'README.md'))).toBe(
      true,
    );
    expect(
      existsSync(
        join(tempDir, 'src', 'lib', 'objects', '__tests__', 'objects.test.ts'),
      ),
    ).toBe(true);
    expect(existsSync(join(tempDir, 'src', 'lib', 'server', 'smrt.ts'))).toBe(
      true,
    );
    expect(existsSync(join(tempDir, 'src', 'app.d.ts'))).toBe(true);
    // The home page is a static empty state; there is no example object.
    expect(
      existsSync(join(tempDir, 'src', 'routes', '+page.server.ts')),
    ).toBe(false);
    expect(existsSync(join(tempDir, 'src', 'routes', '+page.svelte'))).toBe(
      true,
    );
    expect(existsSync(join(tempDir, 'AGENTS.md'))).toBe(true);
    expect(existsSync(join(tempDir, 'INSTALL_PROMPT.md'))).toBe(true);
    expect(existsSync(join(tempDir, '.gitignore'))).toBe(true);
    expect(existsSync(join(tempDir, 'gitignore.template'))).toBe(false);
    expect(readFileSync(join(tempDir, '.gitignore'), 'utf8')).toContain('.env');
    expect(readFileSync(join(tempDir, '.gitignore'), 'utf8')).toBe(
      readFileSync(join(getTemplatePath(), '.gitignore'), 'utf8'),
    );
    // Lifecycle operations come from `smrt app` (#3371); nothing is copied.
    expect(existsSync(join(tempDir, 'scripts'))).toBe(false);
    expect(
      existsSync(
        join(
          tempDir,
          'src',
          'routes',
          'api',
          '_runtime',
          'health',
          '+server.ts',
        ),
      ),
    ).toBe(true);
    expect(existsSync(join(tempDir, 'Dockerfile'))).toBe(true);
    expect(existsSync(join(tempDir, '.dockerignore'))).toBe(true);
    expect(existsSync(join(tempDir, 'compose.yaml'))).toBe(true);
    expect(readFileSync(join(tempDir, 'CLAUDE.md'), 'utf-8').trim()).toBe(
      '@AGENTS.md',
    );
  });

  it('does not ignore the routes an app authors under _runtime', () => {
    copyTemplate(tempDir, { name: 'my-app' });

    const ignored = readFileSync(join(tempDir, '.gitignore'), 'utf8');
    for (const route of ['health', 'diagnostics', 'owner-link']) {
      expect(ignored).toContain(
        `!src/routes/api/_runtime/${route}/+server.ts\n`,
      );
    }
  });

  it('preserves existing ignore files unless overwrite is requested', () => {
    writeFileSync(join(tempDir, '.gitignore'), 'user-git-ignore\n');
    writeFileSync(join(tempDir, '.npmignore'), 'user-npm-ignore\n');

    copyTemplate(tempDir, { name: 'my-app' });

    expect(readFileSync(join(tempDir, '.gitignore'), 'utf8')).toBe(
      'user-git-ignore\n',
    );
    expect(readFileSync(join(tempDir, '.npmignore'), 'utf8')).toBe(
      'user-npm-ignore\n',
    );
    expect(existsSync(join(tempDir, 'gitignore.template'))).toBe(false);
  });

  it('preserves an existing broken gitignore symlink without overwrite', () => {
    const gitignore = join(tempDir, '.gitignore');
    symlinkSync('missing-user-ignore', gitignore);

    copyTemplate(tempDir, { name: 'my-app' });

    expect(readlinkSync(gitignore)).toBe('missing-user-ignore');
    expect(existsSync(join(tempDir, 'gitignore.template'))).toBe(false);
  });

  it('ships one canonical profile and the complete operational surface', () => {
    copyTemplate(tempDir, { name: 'my-app', overwrite: true });

    const config = readFileSync(join(tempDir, 'smrt.config.ts'), 'utf8');
    const pkg = JSON.parse(readFileSync(join(tempDir, 'package.json'), 'utf8'));
    expect(config).toContain('runtime:');
    expect(config).toContain("process.env.SMRT_RUNTIME_PROFILE || 'local'");
    for (const operation of [
      'install',
      'setup',
      'recover',
      'start',
      'doctor',
      'open',
      'stop',
      'backup',
      'export',
      'import',
    ]) {
      expect(pkg.scripts).toHaveProperty(`app:${operation}`);
    }
    // `smrt app build` validates ./mcp-apps when present, then builds.
    expect(pkg.scripts.build).toBe('smrt app build');
  });

  it.each(['.svelte-kit', 'node_modules'])('does not copy generated %s from the template', (directory) => {
    // `.svelte-kit/` is regenerated by `svelte-kit sync` per project. If a
    // stale copy is laying around in our template directory (e.g. from
    // test fixtures), `copyTemplate()` must filter it out so consumers
    // don't get an out-of-date stub.
    const sveltekitDir = join(getTemplatePath(), directory);
    const createdHere = !existsSync(sveltekitDir);
    if (createdHere) {
      mkdirSync(sveltekitDir, { recursive: true });
      writeFileSync(join(sveltekitDir, 'tsconfig.json'), '{}');
    }
    try {
      copyTemplate(tempDir, { name: 'my-app', overwrite: true });
      expect(existsSync(join(tempDir, directory))).toBe(false);
    } finally {
      if (createdHere) {
        rmSync(sveltekitDir, { recursive: true, force: true });
      }
    }
  });

  it('does not copy internal test fixtures if they appear under the template', () => {
    const fixturesDir = join(getTemplatePath(), '__tests__');
    const createdHere = !existsSync(fixturesDir);
    if (createdHere) {
      mkdirSync(fixturesDir, { recursive: true });
      writeFileSync(join(fixturesDir, 'fixture.test.ts'), 'throw new Error()');
    }
    try {
      copyTemplate(tempDir, { name: 'my-app', overwrite: true });
      expect(existsSync(join(tempDir, '__tests__'))).toBe(false);
    } finally {
      if (createdHere) {
        rmSync(fixturesDir, { recursive: true, force: true });
      }
    }
  });

  it('substitutes the project name into package.json', () => {
    copyTemplate(tempDir, { name: 'my-app', overwrite: true });

    const pkg = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf-8'),
    );
    expect(pkg.name).toBe('@smrt-app/my-app');
    expect(pkg.packageManager).toBe('pnpm@11.25.0');
    expect(pkg.engines).toEqual({ node: '>=26.0.0', pnpm: '11.25.0' });
  });

  it('preserves an explicitly scoped package identity', () => {
    copyTemplate(tempDir, { name: '@example/my-app', overwrite: true });

    const pkg = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf-8'),
    );
    expect(pkg.name).toBe('@example/my-app');
  });

  it('normalizes an invalid explicitly scoped package identity', () => {
    copyTemplate(tempDir, { name: '@Example/My App', overwrite: true });

    const pkg = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf-8'),
    );
    expect(pkg.name).toBe('@example/my-app');
  });

  it('falls back to the app scope when an explicit scope has no package segment', () => {
    copyTemplate(tempDir, { name: '@Example', overwrite: true });

    const pkg = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf-8'),
    );
    expect(pkg.name).toBe('@smrt-app/example');
  });

  it('falls back to a valid package identity when the name has no slug characters', () => {
    copyTemplate(tempDir, { name: '???', overwrite: true });

    const pkg = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf-8'),
    );
    expect(pkg.name).toBe('@smrt-app/app');
  });

  it('passes starter biome check, biome format, and vitest run in a copied project', () => {
    const isolatedDir = mkdtempSync(
      join(realpathSync(tmpdir()), 'smrt-template-quality-'),
    );
    try {
      copyTemplate(isolatedDir, { name: 'my-app', overwrite: true });

      const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
      const repoRoot = join(packageRoot, '..', '..');
      const pkgNodeModules = join(packageRoot, 'node_modules');
      const destNodeModules = join(isolatedDir, 'node_modules');
      const destScopeDir = join(destNodeModules, '@happyvertical');
      mkdirSync(destScopeDir, { recursive: true });

      for (const entry of readdirSync(pkgNodeModules)) {
        if (entry.startsWith('.') || entry === '@happyvertical') continue;
        symlinkSync(join(pkgNodeModules, entry), join(destNodeModules, entry));
      }
      const pkgScopeDir = join(pkgNodeModules, '@happyvertical');
      if (existsSync(pkgScopeDir)) {
        for (const entry of readdirSync(pkgScopeDir)) {
          symlinkSync(join(pkgScopeDir, entry), join(destScopeDir, entry));
        }
      }
      if (!existsSync(join(destScopeDir, 'smrt-vitest'))) {
        symlinkSync(
          join(repoRoot, 'packages', 'vitest'),
          join(destScopeDir, 'smrt-vitest'),
        );
      }
      if (!existsSync(join(destScopeDir, 'smrt-core'))) {
        symlinkSync(
          join(repoRoot, 'packages', 'core'),
          join(destScopeDir, 'smrt-core'),
        );
      }

      const biomeBin = join(repoRoot, 'node_modules', '.bin', 'biome');
      const vitestBin = join(pkgNodeModules, '.bin', 'vitest');

      execFileSync(biomeBin, ['check', '.'], {
        cwd: isolatedDir,
        encoding: 'utf8',
      });
      execFileSync(biomeBin, ['format', '.'], {
        cwd: isolatedDir,
        encoding: 'utf8',
      });
      const vitestOutput = execFileSync(vitestBin, ['run'], {
        cwd: isolatedDir,
        encoding: 'utf8',
      });
      expect(vitestOutput).toContain('objects.test.ts');
      expect(vitestOutput).toContain('1 passed');
    } finally {
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  }, 60_000);

  it('passes biome check, biome format, and vitest run in a merged cookbook-template scaffold', () => {
    const isolatedDir = mkdtempSync(
      join(realpathSync(tmpdir()), 'smrt-cookbook-quality-'),
    );
    try {
      copyTemplate(isolatedDir, { name: 'my-cookbook-app', overwrite: true });

      const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
      const repoRoot = join(packageRoot, '..', '..');

      // Mirror `smrt:bundle-cookbook-template` in packages/cli/vite.config.ts:
      // overlay cookbook-template onto the canonical template and drop the
      // base template's src/lib/objects barrel.
      cpSync(join(packageRoot, 'cookbook-template'), isolatedDir, {
        recursive: true,
        force: true,
      });
      rmSync(join(isolatedDir, 'src', 'lib', 'objects'), {
        recursive: true,
        force: true,
      });

      const pkgNodeModules = join(packageRoot, 'node_modules');
      const destNodeModules = join(isolatedDir, 'node_modules');
      const destScopeDir = join(destNodeModules, '@happyvertical');
      mkdirSync(destScopeDir, { recursive: true });

      for (const entry of readdirSync(pkgNodeModules)) {
        if (entry.startsWith('.') || entry === '@happyvertical') continue;
        symlinkSync(join(pkgNodeModules, entry), join(destNodeModules, entry));
      }
      const pkgScopeDir = join(pkgNodeModules, '@happyvertical');
      if (existsSync(pkgScopeDir)) {
        for (const entry of readdirSync(pkgScopeDir)) {
          symlinkSync(join(pkgScopeDir, entry), join(destScopeDir, entry));
        }
      }
      if (!existsSync(join(destScopeDir, 'smrt-vitest'))) {
        symlinkSync(
          join(repoRoot, 'packages', 'vitest'),
          join(destScopeDir, 'smrt-vitest'),
        );
      }
      if (!existsSync(join(destScopeDir, 'smrt-core'))) {
        symlinkSync(
          join(repoRoot, 'packages', 'core'),
          join(destScopeDir, 'smrt-core'),
        );
      }

      const biomeBin = join(repoRoot, 'node_modules', '.bin', 'biome');
      const vitestBin = join(pkgNodeModules, '.bin', 'vitest');

      execFileSync(biomeBin, ['check', '.'], {
        cwd: isolatedDir,
        encoding: 'utf8',
      });
      execFileSync(biomeBin, ['format', '.'], {
        cwd: isolatedDir,
        encoding: 'utf8',
      });
      const vitestOutput = execFileSync(vitestBin, ['run'], {
        cwd: isolatedDir,
        encoding: 'utf8',
      });
      expect(vitestOutput).toContain('waiting.test.ts');
      expect(vitestOutput).toContain('2 passed');
    } finally {
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  }, 60_000);
});
