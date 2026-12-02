#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageDirectory = fileURLToPath(new URL('../', import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), 'smrt-chat-interface-pack-'));
const consumers = [
  'dist/svelte/components/assistant/assistant-transport.js',
  'dist/svelte/components/assistant/AssistantDock.svelte',
];
function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}
function verifyGraph(root) {
  for (const consumer of consumers) {
    const source = readFileSync(join(root, consumer), 'utf8');
    const specifier = /from\s+['"]([^'"]*interface-messages\.js)['"]/.exec(
      source,
    )?.[1];
    assert.ok(specifier, `Missing interface contract import in packed ${consumer}`);
    const target = resolve(dirname(join(root, consumer)), specifier);
    assert.equal(target, join(root, 'dist/interface-messages.js'));
    assert.ok(
      existsSync(target),
      `Missing packed companion: ${consumer} -> ${specifier}`,
    );
  }
}
try {
  run(
    'npm',
    ['pack', '--ignore-scripts', '--pack-destination', temporary],
    packageDirectory,
  );
  const archives = readdirSync(temporary).filter(name => name.endsWith('.tgz'));
  assert.equal(archives.length, 1, 'Expected one actual package archive');
  run(
    'tar',
    ['-xzf', join(temporary, archives[0]), '-C', temporary],
    packageDirectory,
  );
  const packed = join(temporary, 'package');
  verifyGraph(packed);
  assert.ok(existsSync(join(packed, 'dist/interface-messages.d.ts')));
  const contract = await import(
    pathToFileURL(join(packed, 'dist/interface-messages.js')).href
  );
  assert.equal(contract.isAssistantContentKey('chat.feedback.empty_answer'), true);
  assert.equal(contract.isAssistantContentKey('untrusted.key'), false);
  assert.equal(
    contract.ownedAssistantContentKey(
      { _smrtInterfaceMessage: 'empty-answer' },
      'assistant',
    ),
    'chat.feedback.empty_answer',
  );
  assert.equal(
    contract.ownedAssistantContentKey(
      { _smrtInterfaceMessage: 'empty-answer' },
      'user',
    ),
    undefined,
  );
  // Prove the guard detects this regression using the actual extracted package,
  // without changing producer output or substituting source aliases.
  unlinkSync(join(packed, 'dist/interface-messages.js'));
  assert.throws(() => verifyGraph(packed), /Missing packed companion/);
  console.log(
    'Packed assistant Svelte companion graph and missing-artifact regression passed',
  );
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
