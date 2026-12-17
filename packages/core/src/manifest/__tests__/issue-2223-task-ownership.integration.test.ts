/**
 * Regression coverage for Issue #2223.
 *
 * Test manifests are generated only for core's test runtime. They must not
 * enter the production build graph, where Turbo would hash an artifact that
 * `generate:test` owns and restores.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { getCoreEntries } from '../../../vite.config.js';

const packageDir = resolve(import.meta.dirname, '../../..');
const workspaceDir = resolve(packageDir, '../..');
const liveGeneratedPaths = [
  resolve(packageDir, 'src/manifest/test-manifest.json'),
  resolve(packageDir, 'src/manifest/test-manifest-stub.ts'),
  resolve(packageDir, '.smrt/manifest.json'),
  resolve(packageDir, 'dist'),
];

function runPnpm(args: string[]) {
  return runCommand('pnpm', args, workspaceDir);
}

function runCommand(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, {
    cwd,
    // The fixture symlinks the live node_modules; pnpm 11's pre-run install
    // would relink live workspace deps into the deleted fixture.
    env: { ...process.env, pnpm_config_verify_deps_before_run: 'false' },
    encoding: 'utf8',
    timeout: 120_000,
  });

  if (result.error) throw result.error;
  expect(result.status, result.stdout + result.stderr).toBe(0);
  return result.stdout;
}

type TurboTask = {
  dependencies: string[];
  hash: string;
  taskId: string;
};

function getCoreTask(
  cwd: string,
  taskName: 'build' | 'generate:test',
): TurboTask {
  const output = runCommand(
    resolve(workspaceDir, 'node_modules/.bin/turbo'),
    ['run', taskName, '--filter=@happyvertical/smrt-core', '--dry=json'],
    cwd,
  );
  const jsonStart = output.indexOf('\n{');
  const task = JSON.parse(
    output.slice(jsonStart === -1 ? 0 : jsonStart + 1),
  ).tasks.find(
    (candidate: TurboTask) =>
      candidate.taskId === `@happyvertical/smrt-core#${taskName}`,
  ) as TurboTask | undefined;

  if (!task)
    throw new Error(`Core ${taskName} task was missing from the Turbo graph`);
  return task;
}

function getCoreBuildTask(cwd: string): TurboTask {
  return getCoreTask(cwd, 'build');
}

function generateProductionFixture(fixtureDir: string): void {
  // A supplied historical script runs only in the disposable fixture, so the
  // same assertions can demonstrate the pre-fix behavior without editing the
  // live generator or any of its artifacts.
  const baseline = process.env.SMRT_TEST_GENERATOR_BASELINE;
  if (baseline)
    cpSync(baseline, resolve(fixtureDir, 'scripts/generate-manifest.js'));
  runPnpm(['--dir', fixtureDir, 'run', 'generate']);
}

function snapshotPath(path: string): string {
  if (!existsSync(path)) return 'missing';

  const entries: string[] = [];
  const visit = (current: string) => {
    const stat = lstatSync(current);
    const name = relative(path, current) || '.';
    if (stat.isDirectory()) {
      entries.push(`dir:${name}`);
      for (const entry of readdirSync(current).sort())
        visit(join(current, entry));
      return;
    }

    entries.push(
      `file:${name}:${createHash('sha256').update(readFileSync(current)).digest('hex')}`,
    );
  };
  visit(path);
  return entries.join('\n');
}

function snapshotLiveGeneratedArtifacts(): string[] {
  return liveGeneratedPaths.map(snapshotPath);
}

function withIsolatedCoreFixture<T>(run: (fixtureDir: string) => T): T {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'smrt-2223-core-build-'));
  const fixtureDir = join(fixtureRoot, 'packages', 'core');

  try {
    cpSync(packageDir, fixtureDir, {
      recursive: true,
      filter: (source) =>
        ![
          resolve(packageDir, 'node_modules'),
          resolve(packageDir, 'dist'),
          resolve(packageDir, '.smrt'),
          resolve(packageDir, 'src/manifest/test-manifest.json'),
          resolve(packageDir, 'src/manifest/test-manifest-stub.ts'),
        ].includes(source),
    });
    symlinkSync(
      resolve(packageDir, 'node_modules'),
      join(fixtureDir, 'node_modules'),
    );
    cpSync(
      resolve(workspaceDir, 'package.json'),
      join(fixtureRoot, 'package.json'),
    );
    cpSync(
      resolve(workspaceDir, 'turbo.json'),
      join(fixtureRoot, 'turbo.json'),
    );
    cpSync(
      resolve(workspaceDir, 'pnpm-workspace.yaml'),
      join(fixtureRoot, 'pnpm-workspace.yaml'),
    );
    cpSync(
      resolve(workspaceDir, 'tsconfig.json'),
      join(fixtureRoot, 'tsconfig.json'),
    );
    cpSync(
      resolve(workspaceDir, 'tsconfig.package-build.json'),
      join(fixtureRoot, 'tsconfig.package-build.json'),
    );
    cpSync(
      resolve(workspaceDir, 'vite.config.base.ts'),
      join(fixtureRoot, 'vite.config.base.ts'),
    );
    mkdirSync(join(fixtureRoot, 'scripts'), { recursive: true });
    cpSync(
      resolve(workspaceDir, 'scripts/declarations.ts'),
      join(fixtureRoot, 'scripts/declarations.ts'),
    );
    cpSync(
      resolve(workspaceDir, 'scripts/declarations-emitter.ts'),
      join(fixtureRoot, 'scripts/declarations-emitter.ts'),
    );
    cpSync(
      resolve(workspaceDir, 'scripts/ascii-js.mjs'),
      join(fixtureRoot, 'scripts/ascii-js.mjs'),
    );
    symlinkSync(
      resolve(workspaceDir, 'node_modules'),
      join(fixtureRoot, 'node_modules'),
    );
    for (const dependency of ['config', 'scanner', 'types']) {
      const source = resolve(workspaceDir, 'packages', dependency);
      const destination = join(fixtureRoot, 'packages', dependency);
      cpSync(source, destination, {
        recursive: true,
        filter: (path) => path !== join(source, 'node_modules'),
      });
      symlinkSync(
        join(source, 'node_modules'),
        join(destination, 'node_modules'),
      );
    }
    // These downstream packages are real prerequisites of core integration
    // tests, but this fixture exercises only core's artifact ownership.
    // Keep lightweight task providers here; app-tools tests use real builds.
    for (const dependency of ['approvals', 'smrt-web']) {
      const { name, version } = JSON.parse(
        readFileSync(
          resolve(workspaceDir, 'packages', dependency, 'package.json'),
          'utf8',
        ),
      );
      const destination = join(fixtureRoot, 'packages', dependency);
      mkdirSync(destination, { recursive: true });
      writeFileSync(
        join(destination, 'package.json'),
        JSON.stringify({ name, version, scripts: { build: 'node -e ""' } }),
      );
    }

    return run(fixtureDir);
  } finally {
    rmSync(fixtureRoot, { force: true, recursive: true });
  }
}

describe('Issue #2223 - test manifest task ownership', () => {
  it('keeps the generated test stub out of production Vite entries', () => {
    expect(getCoreEntries()).not.toHaveProperty('manifest/test-manifest-stub');
  });

  it('keeps core build independent of generated test manifests', () => {
    const packageJson = JSON.parse(
      readFileSync(resolve(packageDir, 'package.json'), 'utf8'),
    );
    const turbo = JSON.parse(
      readFileSync(resolve(workspaceDir, 'turbo.json'), 'utf8'),
    );

    expect(packageJson.scripts.build).not.toContain('generate-test-manifest');
    expect(turbo.tasks['generate:test'].outputs).toEqual(
      expect.arrayContaining([
        'src/manifest/test-manifest.json',
        'src/manifest/test-manifest-stub.ts',
      ]),
    );
    // A cache hit must never restore test output over the production pair.
    expect(
      (turbo.tasks['generate:test'].outputs as string[]).filter((output) =>
        output.startsWith('.smrt/'),
      ),
    ).toEqual([]);
    expect(turbo.tasks.build.inputs).toEqual(
      expect.arrayContaining([
        '!src/manifest/test-manifest.json',
        '!src/manifest/test-manifest-stub.ts',
      ]),
    );
    expect(turbo.tasks.build.outputs).not.toEqual(
      expect.arrayContaining([
        '.smrt/manifest.json',
        '.smrt/smrt-knowledge.json',
      ]),
    );
  });

  it('keeps a cold build hash and production output independent of test artifacts', () => {
    const liveBefore = snapshotLiveGeneratedArtifacts();

    withIsolatedCoreFixture((fixtureDir) => {
      const fixtureWorkspace = resolve(fixtureDir, '../..');
      const coldBuild = getCoreBuildTask(fixtureWorkspace);
      expect(coldBuild.dependencies).toContain(
        '@happyvertical/smrt-core#generate',
      );
      runPnpm(['--dir', fixtureDir, 'run', 'generate:test']);
      expect(getCoreBuildTask(fixtureWorkspace).hash).toBe(coldBuild.hash);

      appendFileSync(
        resolve(fixtureDir, 'scripts/generate-manifest.js'),
        '\n// fixture-only generate-task hash input\n',
      );
      expect(getCoreBuildTask(fixtureWorkspace).hash).not.toBe(coldBuild.hash);

      runPnpm(['--dir', fixtureDir, 'run', 'build']);
      expect(
        readFileSync(resolve(fixtureDir, 'dist/index.js')).byteLength,
      ).toBeGreaterThan(0);
      expect(
        existsSync(resolve(fixtureDir, 'dist/manifest/test-manifest-stub.js')),
      ).toBe(false);
      expect(
        existsSync(
          resolve(fixtureDir, 'dist/manifest/test-manifest-stub.d.ts'),
        ),
      ).toBe(false);
      expect(
        existsSync(
          resolve(fixtureDir, 'dist/manifest/test-manifest-stub.d.ts.map'),
        ),
      ).toBe(false);
    });

    expect(snapshotLiveGeneratedArtifacts()).toEqual(liveBefore);
  }, 180_000);

  it('keeps generate:test out of the production manifest and knowledge pair (#2760)', () => {
    withIsolatedCoreFixture((fixtureDir) => {
      const fixtureWorkspace = resolve(fixtureDir, '../..');
      const turbo = resolve(workspaceDir, 'node_modules/.bin/turbo');
      expect(
        getCoreTask(fixtureWorkspace, 'generate:test').dependencies,
      ).toEqual(
        expect.arrayContaining([
          '@happyvertical/smrt-approvals#build',
          '@happyvertical/smrt-web#build',
        ]),
      );
      // The canonical `.smrt` pair is the production one `generate` writes.
      // Produce it here rather than assuming an earlier build left it: the
      // fixture copy excludes `.smrt/`, and `generate:test` depends only on
      // upstream builds (and may replay from the Turbo cache without running).
      generateProductionFixture(fixtureDir);
      const smrtDir = resolve(fixtureDir, '.smrt');
      const productionBefore = snapshotPath(smrtDir);
      runCommand(
        turbo,
        ['run', 'generate:test', '--filter=@happyvertical/smrt-core'],
        fixtureWorkspace,
      );
      const testManifest = JSON.parse(
        readFileSync(
          resolve(fixtureDir, 'src/manifest/test-manifest.json'),
          'utf8',
        ),
      );
      expect(testManifest.artifactPurpose).toBe('test');
      // The test-inclusive scan owns only its own artifact and leaves the
      // production pair byte-identical, so no production reader sees core's
      // inline test fixtures.
      expect(snapshotPath(smrtDir)).toEqual(productionBefore);
      const isTestFile = (entry: { filePath?: string }) =>
        /\.(test|spec)\.tsx?$/.test(entry.filePath ?? '');
      const local = JSON.parse(
        readFileSync(resolve(smrtDir, 'manifest.json'), 'utf8'),
      );
      expect(local.artifactPurpose).toBeUndefined();
      expect(
        Object.values(
          local.objects as Record<string, { filePath?: string }>,
        ).filter(isTestFile),
      ).toEqual([]);
      expect(
        Object.values(
          testManifest.objects as Record<string, { filePath?: string }>,
        ).some(isTestFile),
      ).toBe(true);
    });
  }, 300_000);

  it('does not restore a nonproducer package manifest over test knowledge', () => {
    withIsolatedCoreFixture((fixtureDir) => {
      const workspace = resolve(fixtureDir, '../..');
      const turboPath = resolve(workspace, 'turbo.json');
      const packagePath = resolve(fixtureDir, 'package.json');
      const smrtDir = resolve(fixtureDir, '.smrt');
      const manifestPath = resolve(smrtDir, 'manifest.json');
      const knowledgePath = resolve(smrtDir, 'smrt-knowledge.json');
      const turbo = JSON.parse(readFileSync(turboPath, 'utf8'));
      const packageJson = JSON.parse(readFileSync(packagePath, 'utf8'));
      turbo.tasks.build.dependsOn = [];
      turbo.tasks.build.inputs = ['package.json'];
      packageJson.scripts.build = 'node -e ""';
      writeFileSync(turboPath, JSON.stringify(turbo));
      writeFileSync(packagePath, JSON.stringify(packageJson));
      mkdirSync(smrtDir, { recursive: true });
      writeFileSync(manifestPath, JSON.stringify({ version: 'old' }));
      runCommand(
        resolve(workspaceDir, 'node_modules/.bin/turbo'),
        ['run', 'build', '--filter=@happyvertical/smrt-core'],
        workspace,
      );
      writeFileSync(manifestPath, JSON.stringify({ version: 'test-current' }));
      writeFileSync(
        knowledgePath,
        JSON.stringify({ sourceHashes: { manifest: 'current' } }),
      );
      runCommand(
        resolve(workspaceDir, 'node_modules/.bin/turbo'),
        ['run', 'build', '--filter=@happyvertical/smrt-core'],
        workspace,
      );
      expect(JSON.parse(readFileSync(manifestPath, 'utf8')).version).toBe(
        'test-current',
      );
      expect(
        JSON.parse(readFileSync(knowledgePath, 'utf8')).sourceHashes.manifest,
      ).toBe('current');
    });
  }, 180_000);

  it('removes stale local knowledge when production config disables it', () => {
    withIsolatedCoreFixture((fixtureDir) => {
      const localKnowledge = resolve(fixtureDir, '.smrt/smrt-knowledge.json');
      mkdirSync(resolve(fixtureDir, '.smrt'), { recursive: true });
      writeFileSync(localKnowledge, '{"stale":true}');
      writeFileSync(
        resolve(fixtureDir, 'smrt.config.json'),
        JSON.stringify({ knowledge: { enabled: false } }),
      );
      generateProductionFixture(fixtureDir);
      expect(existsSync(localKnowledge)).toBe(false);
    });
  }, 180_000);

  it('uses the package knowledge override for the local production pair', () => {
    withIsolatedCoreFixture((fixtureDir) => {
      const packageName = JSON.parse(
        readFileSync(resolve(fixtureDir, 'package.json'), 'utf8'),
      ).name;
      writeFileSync(
        resolve(fixtureDir, 'smrt.config.json'),
        JSON.stringify({
          knowledge: { includeDocs: true, tags: ['top-level'] },
          packages: {
            [packageName]: {
              knowledge: { includeDocs: false, tags: ['package-override'] },
            },
          },
        }),
      );
      generateProductionFixture(fixtureDir);
      const knowledge = JSON.parse(
        readFileSync(resolve(fixtureDir, '.smrt/smrt-knowledge.json'), 'utf8'),
      );
      expect(knowledge.tags).toEqual(['package-override']);
      expect(knowledge.agentDoc).toBeUndefined();
      // Published core knowledge retains its documented build defaults;
      // local configuration must not rewrite that separate package artifact.
      const published = JSON.parse(
        readFileSync(
          resolve(fixtureDir, 'src/manifest/smrt-knowledge.json'),
          'utf8',
        ),
      );
      expect(published.agentDoc).toContain('# @happyvertical/smrt-core');
    });
  }, 180_000);

  it('cleans up an isolated fixture when an assertion fails', () => {
    let fixtureDir = '';

    expect(() =>
      withIsolatedCoreFixture((fixture) => {
        fixtureDir = fixture;
        expect(existsSync(fixture)).toBe(false);
      }),
    ).toThrow();

    expect(existsSync(fixtureDir)).toBe(false);
  });
});
