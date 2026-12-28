import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const review = 'src/i18n/__tests__/business-review.spec.ts';
const round17 = 'src/i18n/__tests__/round17.dom.ts';
const routes = {
  analytics: [round17],
  commerce: [review],
  expenses: [review],
  inventory: [review, 'src/i18n/__tests__/round12.spec.ts'],
  marketing: [review],
  messages: ['src/svelte/__tests__/round34.dom.ts'],
  sales: ['src/i18n/__tests__/ssr.test.ts'],
  social: [round17],
  subscriptions: [review],
  support: ['tests/localization/case-localization.dom.ts'],
};

// Timesheets selects its localization file in the default config.
// List only the standalone configs here so the control-plane test can run
// without building packages or running the default configs' manifest hooks.
for (const [name, expected] of Object.entries(routes)) {
  test(`${name}: package test routes its standalone localization files once`, (t) => {
    const root = new URL(`../packages/${name}/`, import.meta.url);
    const { scripts } = JSON.parse(
      readFileSync(new URL('package.json', root), 'utf8'),
    );
    const config =
      name === 'sales'
        ? 'vitest.localization-ssr.config.ts'
        : 'vitest.localization.config.ts';
    const command = `vitest run --config ${config}`;
    assert.equal(
      scripts.test.split(/\s*&&\s*/).filter((part) => part === command).length,
      1,
      `package test must invoke ${command} once`,
    );

    const temporary = mkdtempSync(join(tmpdir(), 'smrt-localization-discovery-'));
    t.after(() => rmSync(temporary, { recursive: true, force: true }));
    const result = join(temporary, 'files.json');
    const vitest = fileURLToPath(new URL('node_modules/vitest/vitest.mjs', root));
    execFileSync(
      process.execPath,
      [vitest, 'list', '--filesOnly', '--json', result, '--config', config],
      { cwd: root, timeout: 15_000 },
    );
    const files = JSON.parse(readFileSync(result, 'utf8')).map(({ file }) =>
      normalize(file),
    );
    for (const file of expected) {
      const absolute = fileURLToPath(new URL(file, root));
      assert.equal(files.filter((entry) => entry === absolute).length, 1, file);
    }
  });
}
