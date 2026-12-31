import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  auditAgentsDocs,
  CHAIN_MAX,
  DEFAULT_ROOT,
  MODULE_DOC_MAX,
} from './check-agents-chain.mjs';

const CHECK = join(
  dirname(fileURLToPath(import.meta.url)),
  'check-agents-chain.mjs',
);

function withTempRepo(files, fn) {
  const root = mkdtempSync(join(tmpdir(), 'agents-chain-'));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const full = join(root, relPath);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function runCli(root) {
  try {
    const stdout = execFileSync(process.execPath, [CHECK, '--root', root], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, output: stdout };
  } catch (error) {
    return {
      code: error.status ?? 1,
      output: `${error.stdout ?? ''}${error.stderr ?? ''}`,
    };
  }
}

test('repository instruction chains and agents/*.md module docs pass audit', () => {
  const result = auditAgentsDocs(DEFAULT_ROOT);
  assert.deepEqual(result.overChain, []);
  assert.deepEqual(result.orphanedDocs, []);
  assert.deepEqual(result.oversizedModuleDocs, []);
  assert.ok(result.rows.length > 50);
  assert.ok(result.moduleDocCount > 50);
});

test('passes when root and package agents/*.md docs are reachable directly or via peer links', () =>
  withTempRepo(
    {
      'AGENTS.md': '# Root\nSee [validation](agents/validation.md).\n',
      'agents/validation.md': '# Validation\n',
      'packages/alpha/AGENTS.md':
        '# Alpha\nSee [agents/index.md](agents/index.md).\n',
      'packages/alpha/agents/index.md':
        '# Alpha modules\nDetails in [sub.md](sub.md).\n',
      'packages/alpha/agents/sub.md': '# Subcontract\n',
      // `packages/agents` is an actual workspace package, not a root module-doc folder.
      'packages/agents/AGENTS.md':
        '# smrt-agents\nSee [agents/schedules.md](agents/schedules.md).\n',
      'packages/agents/README.md': '# README\n',
      'packages/agents/agents/schedules.md': '# Schedules\n',
    },
    (root) => {
      const res = runCli(root);
      assert.equal(res.code, 0, res.output);
      assert.match(res.output, /4 agents\/\*\.md module docs linked/);
    },
  ));

test('fails when an agents/*.md module doc is unlinked or trapped in an unreachable island', () =>
  withTempRepo(
    {
      'AGENTS.md': '# Root\n',
      'packages/alpha/AGENTS.md':
        '# Alpha\nLinked: [agents/linked.md](agents/linked.md)\n',
      'packages/alpha/agents/linked.md': '# Linked\n',
      'packages/alpha/agents/orphan.md': '# Orphan\n',
      'packages/alpha/agents/island-a.md': 'See [island-b.md](island-b.md).\n',
      'packages/alpha/agents/island-b.md': 'See [island-a.md](island-a.md).\n',
    },
    (root) => {
      const res = runCli(root);
      assert.equal(res.code, 1);
      assert.match(res.output, /packages\/alpha\/agents\/orphan\.md/);
      assert.match(res.output, /packages\/alpha\/agents\/island-a\.md/);
      assert.match(res.output, /packages\/alpha\/agents\/island-b\.md/);
    },
  ));

test('fails when an AGENTS.md chain exceeds 32 KiB', () =>
  withTempRepo(
    {
      'AGENTS.md': `# Root\n${'a'.repeat(20_000)}\n`,
      'packages/alpha/AGENTS.md': `# Alpha\n${'b'.repeat(CHAIN_MAX - 19_000)}\n`,
    },
    (root) => {
      const res = runCli(root);
      assert.equal(res.code, 1);
      assert.match(res.output, /instruction chain exceeds 32768 bytes/);
      assert.match(res.output, /packages\/alpha\/AGENTS\.md/);
    },
  ));

test('fails when a module doc exceeds 64 KiB or grows past a legacy cap', () =>
  withTempRepo(
    {
      'AGENTS.md': '# Root\n',
      'packages/alpha/AGENTS.md':
        '# Alpha\nSee [agents/bloated.md](agents/bloated.md) and [agents/legacy.md](agents/legacy.md).\n',
      'packages/alpha/agents/bloated.md': `# Bloated\n${'x'.repeat(MODULE_DOC_MAX + 10)}\n`,
      'packages/alpha/agents/legacy.md': `# Legacy\n${'y'.repeat(80_000)}\n`,
    },
    (root) => {
      const audit = auditAgentsDocs(root, {
        legacyModuleDocCaps: {
          'packages/alpha/agents/legacy.md': 70_000,
        },
      });
      assert.equal(audit.oversizedModuleDocs.length, 2);
      assert.equal(
        audit.oversizedModuleDocs.find(
          (d) => d.file === 'packages/alpha/agents/bloated.md',
        )?.isLegacyCap,
        false,
      );
      assert.equal(
        audit.oversizedModuleDocs.find(
          (d) => d.file === 'packages/alpha/agents/legacy.md',
        )?.isLegacyCap,
        true,
      );
    },
  ));
