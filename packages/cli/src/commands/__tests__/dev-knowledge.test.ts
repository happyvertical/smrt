import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { devKnowledgeCommands } from '../dev-knowledge.js';
import { readReleaseCatalog } from '../onboard-catalog.js';

const here = dirname(fileURLToPath(import.meta.url));
const cliPkgRoot = resolve(here, '..', '..', '..');

describe('dev:knowledge commands', () => {
  it('registers the deterministic knowledge command set', () => {
    expect(devKnowledgeCommands['dev:knowledge-index']).toBeDefined();
    expect(devKnowledgeCommands['dev:knowledge-check']).toBeDefined();
    expect(devKnowledgeCommands['dev:knowledge-diff']).toBeDefined();
    expect(devKnowledgeCommands['dev:knowledge-review-context']).toBeDefined();
    expect(
      devKnowledgeCommands['dev:knowledge-architecture-context'],
    ).toBeDefined();
    expect(
      devKnowledgeCommands['dev:knowledge-check'].options?.format,
    ).toBeDefined();
    expect(
      devKnowledgeCommands['dev:knowledge-diff'].options?.format,
    ).toBeDefined();
    expect(
      devKnowledgeCommands['dev:knowledge-review-context'].aliases,
    ).toContain('knowledge:review-context');
    expect(
      devKnowledgeCommands['dev:knowledge-architecture-context'].options
        ?.package,
    ).toBeDefined();
    expect(devKnowledgeCommands['knowledge:find']).toBeDefined();
    expect(devKnowledgeCommands['knowledge:find'].aliases).toContain(
      'dev:knowledge-find',
    );
    expect(devKnowledgeCommands['knowledge:find'].options?.json).toBeDefined();
  });

  it('shipped release catalog remains valid for onboard/catalog commands and includes smrter', () => {
    const cliPkg = JSON.parse(
      readFileSync(join(cliPkgRoot, 'package.json'), 'utf8'),
    ) as { version: string };
    const release = readReleaseCatalog(cliPkg.version);
    expect(release.coverage).not.toBe('unavailable');
    expect(release.entries.length).toBeGreaterThan(50);
    expect(
      release.entries.some(
        (entry) =>
          entry.category === 'package' && entry.id === '@happyvertical/smrter',
      ),
    ).toBe(true);
  });

  it('dispatches knowledge:find and dev:knowledge-find without executing project smrt.config or .smrt/register.js', () => {
    const cliEntry = join(cliPkgRoot, 'dist', 'index.js');
    expect(existsSync(cliEntry)).toBe(true);

    const projectDir = mkdtempSync(join(tmpdir(), 'smrt-readonly-find-'));
    try {
      const sentinel = join(projectDir, 'side-effect.txt');
      writeFileSync(
        join(projectDir, 'package.json'),
        JSON.stringify({
          name: '@acme/hostile-entry',
          version: '0.1.0',
          type: 'module',
          main: './dist/index.js',
        }),
      );
      writeFileSync(
        join(projectDir, 'smrt.config.mjs'),
        `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(sentinel)}, 'config-ran');\nthrow new Error('smrt.config must not execute');\n`,
      );
      mkdirSync(join(projectDir, '.smrt'), { recursive: true });
      writeFileSync(
        join(projectDir, '.smrt', 'register.js'),
        `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(sentinel)}, 'register-ran');\nthrow new Error('register.js must not execute');\n`,
      );
      mkdirSync(join(projectDir, 'dist'), { recursive: true });
      writeFileSync(
        join(projectDir, 'dist', 'index.js'),
        `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(sentinel)}, 'entry-ran');\nthrow new Error('dist/index.js must not execute');\n`,
      );

      for (const argv of [
        ['knowledge:find', 'webhook signature', '--json', '--limit', '3'],
        ['dev:knowledge-find', 'webhook signature', '--json', '--limit', '3'],
        [
          '--timing',
          'knowledge:find',
          'webhook signature',
          '--json',
          '--limit',
          '3',
        ],
      ]) {
        const stdout = execFileSync(process.execPath, [cliEntry, ...argv], {
          cwd: projectDir,
          encoding: 'utf8',
        });
        const parsed = JSON.parse(stdout) as {
          matches: Array<{ packageName: string }>;
        };
        expect(
          parsed.matches.some(
            (m) => m.packageName === '@happyvertical/smrt-webhooks',
          ),
        ).toBe(true);
        expect(existsSync(sentinel)).toBe(false);
      }

      const badLimit = spawnSync(
        process.execPath,
        [cliEntry, 'knowledge:find', 'webhook', '--limit=abc'],
        { cwd: projectDir, encoding: 'utf8' },
      );
      expect(badLimit.status).toBe(1);
      expect(badLimit.stderr).toContain('Invalid --limit value');
      expect(existsSync(sentinel)).toBe(false);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });
});
