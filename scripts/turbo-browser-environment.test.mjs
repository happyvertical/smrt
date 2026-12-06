import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../', import.meta.url));
const turbo = join(repository, 'node_modules/turbo/bin/turbo');
const configuration = JSON.parse(readFileSync(join(repository, 'turbo.json'), 'utf8'));

function observeBrowserEnvironment(configured) {
  const root = mkdtempSync(join(tmpdir(), 'smrt-turbo-browser-env-'));
  const owner = join(root, 'packages/browser-environment');
  try {
    mkdirSync(owner, { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({
      name: 'browser-environment-fixture', private: true, packageManager: 'pnpm@11.25.0',
    }));
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    // Exercise the real root test environment contract through actual Turbo,
    // without invoking unrelated builds or the Bakery application itself.
    writeFileSync(join(root, 'turbo.json'), JSON.stringify({
      globalEnv: configuration.globalEnv,
      globalPassThroughEnv: configuration.globalPassThroughEnv,
      tasks: { test: {
        env: configuration.tasks.test.env,
        passThroughEnv: configuration.tasks.test.passThroughEnv,
        cache: false,
      } },
    }));
    writeFileSync(join(owner, 'package.json'), JSON.stringify({
      name: '@smrt-fixture/browser-environment', private: true,
      scripts: { test: 'node environment-probe.mjs' },
    }));
    writeFileSync(join(owner, 'environment-probe.mjs'), `
      import { writeFileSync } from 'node:fs';
      writeFileSync('observed.json', JSON.stringify({
        executable: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? null,
        cache: process.env.PLAYWRIGHT_BROWSERS_PATH ?? null,
        unrelated: process.env.SMRT_BROWSER_ENV_SECRET_SENTINEL ?? null,
        node: process.version,
      }));
    `);
    const env = { ...process.env, SMRT_BROWSER_ENV_SECRET_SENTINEL: 'must-remain-filtered' };
    delete env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    delete env.PLAYWRIGHT_BROWSERS_PATH;
    Object.assign(env, configured);
    const result = spawnSync(process.execPath, [
      turbo, 'run', 'test', '--env-mode=strict',
      '--filter=@smrt-fixture/browser-environment',
    ], { cwd: root, env, encoding: 'utf8', timeout: 30_000 });
    assert.equal(result.status, 0, result.error?.message ?? `${result.stdout}\n${result.stderr}`);
    return JSON.parse(readFileSync(join(owner, 'observed.json'), 'utf8'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('root Turbo test forwards both supported browser inputs while filtering unrelated secrets', () => {
  // These are inert input sentinels. No browser or alternate toolchain is launched.
  const configured = {
    PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: '/configured/browser/chromium',
    PLAYWRIGHT_BROWSERS_PATH: '/configured/playwright-cache',
  };
  assert.deepEqual(observeBrowserEnvironment(configured), {
    executable: configured.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    cache: configured.PLAYWRIGHT_BROWSERS_PATH,
    unrelated: null,
    node: process.version,
  });
});

test('unset browser inputs stay absent so the existing managed-browser default remains available', () => {
  assert.deepEqual(observeBrowserEnvironment({}), {
    executable: null, cache: null, unrelated: null, node: process.version,
  });
});
