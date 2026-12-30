/**
 * init command tests.
 *
 * Drives initCommands.init.handler against real temp project directories,
 * asserting on the scaffolded files. Console output is silenced; process.exit
 * is stubbed so error paths can be asserted without tearing down the worker.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGeneratedCollectionAccess } from '@happyvertical/smrt-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requireCommandHandler } from '../../__tests__/command-handler.js';
import { initCommands, MCP_SERVER_VERSION } from '../init.js';
import { scaffoldAgentDocs } from '../scaffold-agent-docs.js';

let tempDir: string;
let originalCwd: string;
let logSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

function writePackageJson(content: Record<string, unknown> | string): void {
  writeFileSync(
    join(tempDir, 'package.json'),
    typeof content === 'string' ? content : JSON.stringify(content),
    'utf-8',
  );
}

const init = requireCommandHandler(initCommands.init);
const INSTALLED_CLI_VERSION = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf-8'),
).version as string;

describe('init command', () => {
  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'smrt-init-'));
    originalCwd = process.cwd();
    process.chdir(tempDir);
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(tempDir, { recursive: true, force: true });
    logSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('scaffolds SMRT files for a SvelteKit project', async () => {
    writePackageJson({
      name: 'demo',
      devDependencies: { '@sveltejs/kit': '^3.4.1' },
    });

    await init([], { database: 'sqlite' });

    expect(existsSync(join(tempDir, 'smrt.config.ts'))).toBe(true);
    expect(existsSync(join(tempDir, 'src/lib/server/smrt.ts'))).toBe(true);
    expect(existsSync(join(tempDir, 'src/lib/objects/index.ts'))).toBe(true);
    expect(existsSync(join(tempDir, 'src/lib/objects/Example.ts'))).toBe(true);
    expect(existsSync(join(tempDir, '.env.example'))).toBe(true);
    expect(existsSync(join(tempDir, '.gitignore'))).toBe(true);
    // SQLite default creates a data directory.
    expect(existsSync(join(tempDir, 'data'))).toBe(true);

    const config = readFileSync(join(tempDir, 'smrt.config.ts'), 'utf-8');
    expect(config).toContain("type: 'sqlite'");
    expect(config).toContain('./data/app.db');

    const packageJson = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf-8'),
    );
    expect(packageJson.dependencies).toMatchObject({
      '@happyvertical/smrt-core': `^${INSTALLED_CLI_VERSION}`,
      '@happyvertical/smrt-config': `^${INSTALLED_CLI_VERSION}`,
      '@modelcontextprotocol/server': MCP_SERVER_VERSION,
    });
    expect(packageJson.devDependencies).toMatchObject({
      '@happyvertical/smrt-cli': `^${INSTALLED_CLI_VERSION}`,
    });
  });

  it('keeps MCP_SERVER_VERSION aligned with template-sveltekit template/package.json', async () => {
    const templatePackageJson = JSON.parse(
      readFileSync(
        new URL(
          '../../../../template-sveltekit/template/package.json',
          import.meta.url,
        ),
        'utf-8',
      ),
    ) as { dependencies?: Record<string, string> };

    expect(MCP_SERVER_VERSION).toBe(
      templatePackageJson.dependencies?.['@modelcontextprotocol/server'],
    );

    writePackageJson({
      name: 'demo',
      devDependencies: { '@sveltejs/kit': '^3.4.1' },
    });

    await init([], { database: 'sqlite', skipExample: true });

    const packageJson = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf-8'),
    );
    expect(packageJson.dependencies['@modelcontextprotocol/server']).toBe(
      templatePackageJson.dependencies?.['@modelcontextprotocol/server'],
    );
  });

  it('prints complete manual Kit 3 setup for a project without native imports', async () => {
    writePackageJson({
      name: 'bare-kit3',
      devDependencies: { '@sveltejs/kit': '^3.4.1' },
    });

    await init([], { database: 'sqlite' });

    const printed = logSpy.mock.calls.map((call) => call[0]).join('\n');
    for (const instruction of [
      '@sveltejs/kit ^3.4.1',
      'Node >=26.0.0',
      'Svelte >=5.57.1',
      'TypeScript 6',
      'Vite >=8.0.12',
      '@sveltejs/vite-plugin-svelte 7',
      '"#lib/*": "./src/lib/*"',
      '"extends": "$app/tsconfig"',
      'Merge these entries',
      'preserve existing imports',
      'compiler options',
      '#lib/server/smrt.js',
      'https://github.com/happyvertical/smrt/blob/main/docs/content/sveltekit-3-migration.md',
    ]) {
      expect(printed, instruction).toContain(instruction);
    }
    const metadata = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf8'),
    );
    expect(metadata.imports).toBeUndefined();
    expect(existsSync(join(tempDir, 'tsconfig.json'))).toBe(false);
  });

  it('preserves custom consumer config while explaining manual Kit 3 setup', async () => {
    const imports = {
      '#lib/server/smrt.js': './src/lib/server/smrt.ts',
      '#custom/*': './custom/*',
    };
    writePackageJson({
      name: 'custom-kit3',
      imports,
      devDependencies: { '@sveltejs/kit': '^3.4.1' },
    });
    const tsconfig =
      '{"extends":"./configs/browser.json","compilerOptions":{"strict":false},"include":["custom/**/*.ts"]}\n';
    const vite =
      "export default { resolve: { alias: { '#lib': './src/lib' } } };\n";
    writeFileSync(join(tempDir, 'tsconfig.json'), tsconfig);
    writeFileSync(join(tempDir, 'vite.config.ts'), vite);

    await init([], { database: 'sqlite' });

    const metadata = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf8'),
    );
    expect(metadata.imports).toEqual(imports);
    expect(metadata.devDependencies['@sveltejs/kit']).toBe('^3.4.1');
    expect(readFileSync(join(tempDir, 'tsconfig.json'), 'utf8')).toBe(tsconfig);
    expect(readFileSync(join(tempDir, 'vite.config.ts'), 'utf8')).toBe(vite);
  });

  it('prints an upgrade requirement for the intentional Kit 2 compatibility-warning fixture', async () => {
    writePackageJson({
      name: 'kit2-compatibility-warning',
      devDependencies: { '@sveltejs/kit': '^2.70.3' },
    });

    await init([], { database: 'sqlite' });

    const printed = logSpy.mock.calls.map((call) => call[0]).join('\n');
    expect(printed).toContain(
      'SvelteKit 2 applications must upgrade to SvelteKit 3',
    );
    expect(printed).toContain('@sveltejs/kit ^3.4.1');
    expect(printed).toContain(
      'https://github.com/happyvertical/smrt/blob/main/docs/content/sveltekit-3-migration.md',
    );
    const metadata = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf8'),
    );
    expect(metadata.devDependencies['@sveltejs/kit']).toBe('^2.70.3');
  });

  it('uses the postgres database type and url when requested', async () => {
    writePackageJson({
      name: 'demo',
      dependencies: { '@sveltejs/kit': '^3.4.1' },
    });

    await init([], { database: 'postgres' });

    const config = readFileSync(join(tempDir, 'smrt.config.ts'), 'utf-8');
    expect(config).toContain("type: 'postgres'");
    expect(config).toContain('postgres://localhost/app');
    // Postgres does not create the SQLite data directory.
    expect(existsSync(join(tempDir, 'data'))).toBe(false);
  });

  it('skips the example object when skipExample is set', async () => {
    writePackageJson({
      name: 'demo',
      devDependencies: { '@sveltejs/kit': '^3.4.1' },
    });

    await init([], { database: 'sqlite', skipExample: true });

    expect(existsSync(join(tempDir, 'src/lib/objects/Example.ts'))).toBe(false);
    expect(existsSync(join(tempDir, 'src/lib/objects/index.ts'))).toBe(true);
  });

  it('warns but continues for a non-SvelteKit project', async () => {
    writePackageJson({ name: 'plain' });

    await init([], { database: 'sqlite' });

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('does not appear to be a SvelteKit project'),
    );
    expect(existsSync(join(tempDir, 'smrt.config.ts'))).toBe(true);
  });

  it('appends SMRT patterns to an existing gitignore', async () => {
    writePackageJson({
      name: 'demo',
      devDependencies: { '@sveltejs/kit': '^3.4.1' },
    });
    writeFileSync(join(tempDir, '.gitignore'), 'node_modules\n', 'utf-8');

    await init([], { database: 'sqlite' });

    const gitignore = readFileSync(join(tempDir, '.gitignore'), 'utf-8');
    expect(gitignore).toContain('node_modules');
    expect(gitignore).toContain('SMRT auto-generated');
  });

  it('does not duplicate gitignore patterns on re-run', async () => {
    writePackageJson({
      name: 'demo',
      devDependencies: { '@sveltejs/kit': '^3.4.1' },
    });
    writeFileSync(
      join(tempDir, '.gitignore'),
      'node_modules\n# SMRT auto-generated\n',
      'utf-8',
    );

    await init([], { database: 'sqlite' });

    const gitignore = readFileSync(join(tempDir, '.gitignore'), 'utf-8');
    const matches = gitignore.match(/SMRT auto-generated/g) || [];
    expect(matches).toHaveLength(1);
  });

  it('skips existing files unless force is passed', async () => {
    writePackageJson({
      name: 'demo',
      devDependencies: { '@sveltejs/kit': '^3.4.1' },
    });
    writeFileSync(join(tempDir, 'smrt.config.ts'), 'EXISTING', 'utf-8');

    await init([], { database: 'sqlite' });
    expect(readFileSync(join(tempDir, 'smrt.config.ts'), 'utf-8')).toBe(
      'EXISTING',
    );

    await init([], { database: 'sqlite', force: true });
    expect(readFileSync(join(tempDir, 'smrt.config.ts'), 'utf-8')).not.toBe(
      'EXISTING',
    );
  });

  it('exits when no package.json is present', async () => {
    // Throw from the exit stub so the handler aborts (mirroring real exit)
    // instead of falling through to the subsequent file reads.
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('process.exit called');
    }) as any);

    await expect(init([], { database: 'sqlite' })).rejects.toThrow(
      'process.exit called',
    );

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('No package.json found'),
    );
    exitSpy.mockRestore();
  });

  it('exits when package.json is invalid JSON', async () => {
    writePackageJson('{ not valid json');
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('process.exit called');
    }) as any);

    await expect(init([], { database: 'sqlite' })).rejects.toThrow(
      'process.exit called',
    );

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse package.json'),
    );
    exitSpy.mockRestore();
  });

  it('preserves existing package versions when promoting runtime dependencies', async () => {
    writePackageJson({
      name: 'demo',
      devDependencies: {
        '@sveltejs/kit': '^3.4.1',
        '@happyvertical/smrt-core': '^1.0.0',
        '@happyvertical/smrt-cli': '^1.0.0',
      },
      dependencies: {
        '@happyvertical/smrt-config': '^1.0.0',
        '@modelcontextprotocol/server': '^3.0.0',
      },
    });

    await init([], { database: 'sqlite' });

    const packageJson = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf-8'),
    );
    expect(packageJson.dependencies).toMatchObject({
      '@happyvertical/smrt-core': '^1.0.0',
      '@happyvertical/smrt-config': '^1.0.0',
      '@modelcontextprotocol/server': '^3.0.0',
    });
    expect(packageJson.devDependencies).toMatchObject({
      '@happyvertical/smrt-cli': '^1.0.0',
    });
    expect(
      packageJson.devDependencies['@happyvertical/smrt-core'],
    ).toBeUndefined();

    const printed = logSpy.mock.calls.map((c) => c[0]).join('\n');
    expect(printed).toContain('Added SMRT dependencies');
  });

  it('removes runtime dependencies duplicated in devDependencies', async () => {
    writePackageJson({
      name: 'demo',
      dependencies: {
        '@happyvertical/smrt-core': '^1.0.0',
        '@happyvertical/smrt-config': '^1.0.0',
        '@modelcontextprotocol/server': '^3.0.0',
      },
      devDependencies: {
        '@sveltejs/kit': '^3.4.1',
        '@happyvertical/smrt-core': '^1.0.0',
        '@happyvertical/smrt-config': '^1.0.0',
        '@modelcontextprotocol/server': '^3.0.0',
        '@happyvertical/smrt-cli': '^1.0.0',
      },
    });

    await init([], { database: 'sqlite' });

    const packageJson = JSON.parse(
      readFileSync(join(tempDir, 'package.json'), 'utf-8'),
    );
    expect(packageJson.dependencies).toMatchObject({
      '@happyvertical/smrt-core': '^1.0.0',
      '@happyvertical/smrt-config': '^1.0.0',
      '@modelcontextprotocol/server': '^3.0.0',
    });
    expect(packageJson.devDependencies).toEqual({
      '@sveltejs/kit': '^3.4.1',
      '@happyvertical/smrt-cli': '^1.0.0',
    });
    const printed = logSpy.mock.calls.map((c) => c[0]).join('\n');
    expect(printed).not.toContain('Added SMRT dependencies');
  });

  it('does not rewrite package.json when every dependency is already declared', async () => {
    const packageJson = {
      name: 'demo',
      dependencies: {
        '@happyvertical/smrt-core': '^1.0.0',
        '@happyvertical/smrt-config': '^1.0.0',
        '@modelcontextprotocol/server': '^3.0.0',
      },
      devDependencies: {
        '@sveltejs/kit': '^3.4.1',
        '@happyvertical/smrt-cli': '^1.0.0',
      },
    };
    writePackageJson(packageJson);
    const before = readFileSync(join(tempDir, 'package.json'), 'utf-8');

    await init([], { database: 'sqlite' });

    expect(readFileSync(join(tempDir, 'package.json'), 'utf-8')).toBe(before);
    const printed = logSpy.mock.calls.map((c) => c[0]).join('\n');
    expect(printed).not.toContain('Added SMRT dependencies');
  });

  it('refreshes agent docs at the project after writing (#4878)', async () => {
    writePackageJson({ name: 'demo', dependencies: { '@sveltejs/kit': '^3' } });
    const refresh = vi
      .spyOn(scaffoldAgentDocs, 'refresh')
      .mockResolvedValue({ status: 'written', root: tempDir, warnings: [] });
    await init([], { database: 'sqlite' });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0][0]).toMatchObject({
      cwd: realpathSync(tempDir),
      mode: 'write',
    });
    expect(existsSync(join(tempDir, 'smrt.config.ts'))).toBe(true);
  });

  it('a throwing refresh does not fail init', async () => {
    writePackageJson({ name: 'demo', dependencies: { '@sveltejs/kit': '^3' } });
    vi.spyOn(scaffoldAgentDocs, 'refresh').mockRejectedValue(new Error('boom'));
    const exit = vi.spyOn(process, 'exit');
    await init([], { database: 'sqlite' });
    expect(exit).not.toHaveBeenCalled();
    expect(errorSpy.mock.calls.flat().join('\n')).toContain(
      'agent docs refresh failed: boom',
    );
  });
});

describe('init src/lib/server/smrt.ts (#3446)', () => {
  let projectDir: string;
  let previousCwd: string;
  let silenced: ReturnType<typeof vi.spyOn>[];

  beforeEach(() => {
    // Inside the CLI package so the generated module resolves the workspace
    // `@happyvertical/smrt-core` when it is imported below.
    projectDir = mkdtempSync(
      join(fileURLToPath(new URL('../../../', import.meta.url)), '.init-'),
    );
    previousCwd = process.cwd();
    process.chdir(projectDir);
    silenced = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
    ];
    writeFileSync(
      join(projectDir, 'package.json'),
      JSON.stringify({
        name: 'demo',
        devDependencies: { '@sveltejs/kit': '^3.4.1' },
      }),
    );
  });

  afterEach(() => {
    process.chdir(previousCwd);
    rmSync(projectDir, { recursive: true, force: true });
    for (const spy of silenced) spy.mockRestore();
    vi.unstubAllEnvs();
  });

  it('exports the runtime generated routes use, not the deprecated accessors', async () => {
    await init([], { database: 'sqlite', skipExample: true });
    const path = join(projectDir, 'src/lib/server/smrt.ts');
    const source = readFileSync(path, 'utf-8');
    expect(source).toContain('export const runtime');
    expect(source).not.toMatch(/export\s+(async\s+)?function\s+getCollection/);
    expect(source).not.toMatch(/export\s+function\s+getSmrtConfig/);

    vi.stubEnv('DATABASE_URL', './data/demo.db');
    vi.stubEnv('DATABASE_TYPE', 'sqlite');
    const generated = (await import(pathToFileURL(path).href)) as Record<
      string,
      unknown
    >;
    expect(generated.getCollection).toBeUndefined();
    expect(generated.getSmrtConfig).toBeUndefined();
    // With no legacy export, generated routes resolve through `runtime`.
    const access = createGeneratedCollectionAccess(
      generated,
      'src/lib/server/smrt.ts',
    );
    expect(access.getSmrtConfig('Example')).toEqual({
      db: { url: './data/demo.db', type: 'sqlite' },
    });
  });
});
