import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installTestHome } from '../../../vitest/src/test-home.ts';
import test from 'node:test';
import http from 'node:http';
import {
  appLocalDataDir,
  appLogDir,
  assertDesktopPage,
  assertWorkerMode,
  probeShellWorker,
  reportsWorkerMode,
  SHELL_PROBE_SOURCE,
  verifyWorkerMode,
  CARGO_LOCK,
  containsLaunchSecretShape,
  desktopPageEvidence,
  get,
  isSetupRedirect,
  STAGE_RUN_DIR,
  parseReadyOrigin,
  parseWindowLine,
  processesUnder,
  redact,
  smokeFailureMessages,
  smokeRuntimeDirectory,
  stagePlan,
  stopSmokeWrapper,
  tokenFromSetupLocation,
  wrapperIdentifier,
  withSmokeCleanup,
} from './launch-smoke.mjs';

// Derived from the actual 933576 /setup HTTP capture (not a failed-CI HTML
// artifact): rendered main excerpt and the exact inert catalog key/value.
const desktop933 = '<main class="smrt-app-shell__page" data-owner-setup="desktop"><div class="smrt-app-shell__card"><h1>Quit and reopen the app</h1> <p class="smrt-app-shell__muted">The desktop app signs you in on its own. If you see this page, quit the app and open it again.</p></div></main>';
const serializedCatalog933 = '<script type="application/json">{"ui.date_input.parsing_dependency":"Natural-language date parsing requires the optional dependency \\"chrono-node\\". Install it with: pnpm add chrono-node"}</script>';

// Derived from the retained normal-built SDK /setup capture: these form
// controls and desktop p match six byte-equal 2055 native source inputs.
// This is not HTML retained from CI or a fresh 2055 bundle/targraph epoch.
const localeForm2055 = '<form action="/language" method="POST"><select name="locale"><option value="en">English</option><option value="es">español</option></select><button type="submit">Change language</button></form>';
const genericDesktop2055 = '<p data-owner-setup="desktop">Reopen the desktop app to sign in with a fresh link.</p>';

test('the actual-generic-derived language form is benign without weakening the desktop contract', () => {
  const html = localeForm2055 + genericDesktop2055 + serializedCatalog933;
  assert.equal(/<form\b/i.test(html), true); // 2055's blanket form oracle rejected it.
  assert.deepEqual(assertDesktopPage(html, { setup: true }), {
    ownerControls: false,
    terminalCommand: false,
    desktopGuidance: true,
    desktopBranch: true,
  });
  assert.doesNotThrow(() => assertDesktopPage(html));
  assert.doesNotThrow(() => assertDesktopPage(localeForm2055.replace('method="POST"', "method='post'") + desktop933, { setup: true }));
});

test('only the exact locale route and POST form are benign', () => {
  for (const form of [
    localeForm2055.replace('/language', '/setup'),
    localeForm2055.replace('/language', 'https://evil.example/language'),
    localeForm2055.replace('/language', '//evil.example/language'),
    localeForm2055.replace('/language', '/language?owner=1'),
    localeForm2055.replace('action="/language"', ''),
    localeForm2055.replace('method="POST"', 'method="GET"'),
    localeForm2055.replace('method="POST"', ''),
    localeForm2055 + localeForm2055,
    localeForm2055.replace('</form>', ''),
    localeForm2055.replace('</form>', '<form></form></form>'),
  ]) assert.throws(() => assertDesktopPage(form + genericDesktop2055, { setup: true }), /desktop page/, form);
});

test('locale form missing, duplicate, extra or unknown controls remain forbidden', () => {
  for (const form of [
    localeForm2055.replace(/<select[\s\S]*?<\/select>/, ''),
    localeForm2055.replace(/<button[\s\S]*?<\/button>/, ''),
    localeForm2055.replace('</form>', '<select name="locale"></select></form>'),
    localeForm2055.replace('</form>', '<button type="submit">Again</button></form>'),
    localeForm2055.replace('</form>', '<input name="extra" type="hidden"></form>'),
    localeForm2055.replace('</form>', '<textarea name="extra"></textarea></form>'),
    localeForm2055.replace('</form>', '<fieldset></fieldset></form>'),
    localeForm2055.replace('</form>', '<object></object></form>'),
    localeForm2055.replace('name="locale"', 'name="unknown"'),
    localeForm2055.replace('name="locale"', 'name="locale" multiple'),
    localeForm2055.replace('type="submit"', 'type="button"'),
    localeForm2055.replace('type="submit"', 'type="submit" name="unknown"'),
  ]) assert.throws(() => assertDesktopPage(form + genericDesktop2055, { setup: true }), /desktop page/, form);
});

test('language-shaped forms never excuse sensitive owner controls or submission overrides', () => {
  for (const field of ['email', 'token', 'password', 'tenantName']) {
    const control = `<input name="${field}">`;
    assert.throws(() => assertDesktopPage(localeForm2055.replace('</form>', `${control}</form>`) + genericDesktop2055, { setup: true }), /desktop page/);
    assert.throws(() => assertDesktopPage(localeForm2055 + control + genericDesktop2055, { setup: true }), /desktop page/);
  }
  for (const override of ['form="other"', 'formaction="/setup"', 'formmethod="GET"', 'formenctype="multipart/form-data"', 'formtarget="_blank"', 'formnovalidate']) {
    assert.throws(() => assertDesktopPage(localeForm2055.replace('type="submit"', `type="submit" ${override}`) + genericDesktop2055, { setup: true }), /desktop page/, override);
  }
  for (const override of ['target="_blank"', 'enctype="multipart/form-data"', 'novalidate', 'onsubmit="return false"']) {
    assert.throws(() => assertDesktopPage(localeForm2055.replace('method="POST"', `method="POST" ${override}`) + genericDesktop2055, { setup: true }), /desktop page/, override);
  }
  assert.throws(() => assertDesktopPage(localeForm2055 + '<input type=email name=unrelated>' + genericDesktop2055, { setup: true }), /desktop page/);
  assert.throws(() => assertDesktopPage(localeForm2055 + '<input name=unrelated form=locale-form>' + genericDesktop2055, { setup: true }), /desktop page/);
});

test('a legitimate language form never substitutes for guidance or hides rendered commands', () => {
  assert.throws(() => assertDesktopPage(localeForm2055, { setup: true }), /desktop page/);
  assert.throws(() => assertDesktopPage(localeForm2055 + '<script>"Reopen the desktop app"</script>', { setup: true }), /desktop page/);
  assert.throws(() => assertDesktopPage(localeForm2055 + genericDesktop2055 + '<code>pnpm app:setup</code>', { setup: true }), /desktop page/);
});

test('the actual933-derived desktop page passes despite inert serialized catalog commands', () => {
  const html = desktop933 + serializedCatalog933;
  // The old full-response predicate really rejects this otherwise-correct page.
  assert.equal(/pnpm /.test(html) || /name="email"/.test(html), true);
  assert.deepEqual(assertDesktopPage(html, { setup: true }), {
    ownerControls: false,
    terminalCommand: false,
    desktopGuidance: true,
    desktopBranch: true,
  });
  assert.doesNotThrow(() => assertDesktopPage(html)); // signed-out home check
});

test('only inert script/style/comment contents are excluded from desktop checks', () => {
  const inert = '<!-- <form><input name="email">pnpm app:setup -->'
    + '<SCRIPT type="application/json">{"x":"<!-- pnpm app:setup <input name=token>"}</SCRIPT>'
    + '<style>/* pnpm app:setup <form> */</style>';
  assert.doesNotThrow(() => assertDesktopPage(desktop933 + inert, { setup: true }));
  assert.throws(() => assertDesktopPage(inert, { setup: true }), /desktop page/);
  assert.throws(() => assertDesktopPage(inert + '<form></form>'), /desktop page/);
  assert.equal(desktopPageEvidence('<script>"data-owner-setup=desktop"</script>').desktopBranch, false);
});

test('desktop checks reject actual owner forms and controls regardless of attribute quoting', () => {
  for (const control of [
    '<form></form>',
    '<form data-note=">">Owner</form>',
    '<input name="email">',
    "<INPUT NAME='TOKEN' TYPE=hidden>",
    '<input name=email>',
    '<input name="&#101;mail">',
    '<textarea name=token></textarea>',
    '<select name=email></select>',
    '<input name=email name=unrelated>',
  ]) {
    assert.throws(() => assertDesktopPage(desktop933 + control, { setup: true }), /desktop page/, control);
    assert.throws(() => assertDesktopPage(desktop933 + control), /desktop page/, control);
  }
});

test('desktop checks reject rendered terminal instructions including entities and inline fragments', () => {
  for (const command of [
    '<code>pnpm app:setup</code>',
    '<p>pnpm&#32;app:setup</p>',
    '<p>pn<span>pm</span>&nbsp;app:setup</p>',
    '<p>pnpm</p><p>app:setup</p>',
    '<code>smrt app open</code>',
    '<p>npm install</p>',
    '<p>npx smrt app setup</p>',
    '<p>pnpm app:setup<!-- not hidden --></p>',
    '<script>{"x":"<!--"}</script><p>pnpm app:setup</p>',
    '<style>/* </style><p>pnpm app:setup</p>',
  ]) {
    assert.throws(() => assertDesktopPage(desktop933 + command, { setup: true }), /desktop page/, command);
    assert.throws(() => assertDesktopPage(desktop933 + command), /desktop page/, command);
  }
});

test('a product named like the command is not a terminal instruction', () => {
  const branded = '<strong>Generic SMRT App</strong> <h1>Set up your local application</h1>' + desktop933;
  assert.equal(assertDesktopPage(branded, { setup: true }).terminalCommand, false);
  const lowercaseBranded = '<strong>smrt app</strong> <h1>Set up your local application</h1>' + desktop933;
  assert.equal(assertDesktopPage(lowercaseBranded, { setup: true }).terminalCommand, false);
  assert.throws(() => assertDesktopPage(branded + '<code>smrt app open</code>', { setup: true }), /desktop page/);
  assert.throws(() => assertDesktopPage(lowercaseBranded + '<code>smrt app open</code>', { setup: true }), /desktop page/);
});

test('desktop setup needs real reopen guidance inside its actual desktop branch', () => {
  for (const wrong of [
    '',
    '<p>Reopen the desktop app.</p>',
    '<main data-owner-setup=desktop>Something else</main>',
    '<main data-owner-setup=desktop></main><p>Reopen the desktop app.</p>',
    '<main data-owner-setup=desktop><!-- Reopen the desktop app. --></main>',
    '<main data-owner-setup=desktop><script>"Reopen the desktop app."</script></main>',
    '<div title="Reopen the desktop app." data-owner-setup=desktop></div>',
    '<main data-owner-setup=other>Reopen the desktop app.</main>',
    '<title data-owner-setup=desktop>Reopen the desktop app.</title>',
  ]) assert.throws(() => assertDesktopPage(wrong, { setup: true }), /desktop page/, wrong);
  // Generic setup's OwnerSetupForm uses this p rather than AppShell's main.
  assert.doesNotThrow(() => assertDesktopPage("<p data-owner-setup='desktop'>Reopen the desktop app to sign in with a fresh link.</p>", { setup: true }));
  assert.doesNotThrow(() => assertDesktopPage('<main><h1>My app</h1></main>'));
});

for (const [kind, html] of [
  ['hidden branch', '<main hidden data-owner-setup=desktop>Reopen the desktop app.</main>'],
  ['hidden descendant', '<main data-owner-setup=desktop><p hidden>Reopen the desktop app.</p></main>'],
  ['hidden ancestor', '<section hidden><main data-owner-setup=desktop>Reopen the desktop app.</main></section>'],
  ['boolean hidden value', '<main data-owner-setup=desktop hidden="false">Reopen the desktop app.</main>'],
  ['template descendant', '<main data-owner-setup=desktop><template>Reopen the desktop app.</template></main>'],
  ['template ancestor', '<template><main data-owner-setup=desktop>Reopen the desktop app.</main></template>'],
]) {
  test(`inert ${kind} cannot satisfy rendered desktop reopen guidance`, () => {
    assert.equal(desktopPageEvidence(html).desktopGuidance, false);
    assert.throws(() => assertDesktopPage(html, { setup: true }), /desktop page/);
  });
}

test('visible reopen guidance remains valid beside hidden and template decoys', () => {
  assert.doesNotThrow(() => assertDesktopPage('<main data-owner-setup=desktop><span hidden>ignore this</span>Reopen <template>ignore this</template>the desktop app.</main>', { setup: true }));
});

test('hidden blocks cannot invent a guidance word boundary or interrupt visible text', () => {
  assert.throws(() => assertDesktopPage('<main data-owner-setup=desktop>Reopen<p hidden>ignored</p>app</main>', { setup: true }), /desktop page/);
  assert.doesNotThrow(() => assertDesktopPage('<main data-owner-setup=desktop>Re<span hidden>ignored</span>open the app.</main>', { setup: true }));
});

test('hidden guidance filtering never excuses forbidden owner controls or terminal commands', () => {
  for (const forbidden of ['<template><input name=password></template>', '<p hidden>pnpm app:setup</p>']) {
    assert.throws(() => assertDesktopPage(desktop933 + forbidden, { setup: true }), /desktop page/);
  }
});

for (const [kind, contents] of [
  ['closed body', '<details><summary>Help</summary>Reopen the desktop app.</details>'],
  ['closed descendant', '<details><summary>Help</summary><p>Reopen the desktop app.</p></details>'],
  ['no summary', '<details>Reopen the desktop app.</details>'],
  ['later summary', '<details><summary>Help</summary><summary>Reopen the desktop app.</summary></details>'],
  ['non-child summary', '<details><div><summary>Reopen the desktop app.</summary></div></details>'],
  ['hidden first summary', '<details><summary hidden>Help</summary><summary>Reopen the desktop app.</summary></details>'],
  ['nested closed disclosure', '<details open><summary>Help</summary><details><summary>More help</summary>Reopen the desktop app.</details></details>'],
]) {
  test(`disclosure ${kind} cannot satisfy initially rendered guidance`, () => {
    const html = `<main data-owner-setup=desktop>${contents}</main>`;
    assert.equal(desktopPageEvidence(html).desktopGuidance, false);
    assert.throws(() => assertDesktopPage(html, { setup: true }), /desktop page/);
  });
}

test('a closed disclosure ancestor hides marked desktop guidance outside its first summary', () => {
  assert.throws(() => assertDesktopPage('<details><summary>Help</summary><main data-owner-setup=desktop>Reopen the desktop app.</main></details>', { setup: true }), /desktop page/);
});

test('only the first direct summary remains visible in a closed disclosure', () => {
  for (const contents of [
    '<details><summary>Re<span>open</span> the desktop app.</summary><p>Other help</p></details>',
    '<details><p>Hidden before summary</p><summary>Reopen the desktop app.</summary></details>',
    '<details open><summary>Help</summary><p>Reopen the desktop app.</p></details>',
    '<details open="false"><summary>Help</summary>Reopen the desktop app.</details>',
    '<DETAILS><SUMMARY>Reopen the desktop app.</SUMMARY></DETAILS>',
  ]) assert.doesNotThrow(() => assertDesktopPage(`<main data-owner-setup=desktop>${contents}</main>`, { setup: true }));
  for (const wrapper of ['hidden', 'data-ignored']) {
    const html = `<main data-owner-setup=desktop><details ${wrapper}><summary hidden>Reopen the desktop app.</summary></details></main>`;
    assert.throws(() => assertDesktopPage(html, { setup: true }), /desktop page/);
  }
});

test('closed disclosure filtering never excuses owner controls or terminal commands', () => {
  for (const forbidden of ['<input name=password>', 'pnpm app:setup']) {
    assert.throws(() => assertDesktopPage(desktop933 + `<details><summary>Help</summary>${forbidden}</details>`, { setup: true }), /desktop page/);
  }
});

test('the wrapper identifier is the configured one unless a valid override is given', () => {
  const configured = 'placeholder.invalid.smrt-desktop-wrapper';
  assert.equal(wrapperIdentifier(configured, undefined), configured);
  assert.equal(
    wrapperIdentifier(configured, 'com.happyvertical.tricia.debug'),
    'com.happyvertical.tricia.debug',
  );
  for (const bad of ['', 'nodots', '../x', 'a/b.c', 'a b.c', '.a.b']) {
    assert.throws(() => wrapperIdentifier(configured, bad), /reverse-domain/, bad);
  }
});

test('the data root follows the platform conventions of Tauri app_local_data_dir', () => {
  const identifier = 'placeholder.invalid.smrt-desktop-wrapper';
  assert.equal(
    appLocalDataDir({
      platform: 'darwin',
      env: {},
      home: '/Users/u',
      identifier,
    }),
    `/Users/u/Library/Application Support/${identifier}`,
  );
  assert.equal(
    appLocalDataDir({ platform: 'linux', env: {}, home: '/home/u', identifier }),
    `/home/u/.local/share/${identifier}`,
  );
  assert.equal(
    appLocalDataDir({
      platform: 'linux',
      env: { XDG_DATA_HOME: '/data' },
      home: '/home/u',
      identifier,
    }),
    `/data/${identifier}`,
  );
  assert.throws(
    () => appLocalDataDir({ platform: 'win32', env: {}, home: 'C:\\u', identifier }),
    /LOCALAPPDATA/,
  );
});

test('the ready origin is read only from the exact loopback log line', () => {
  assert.equal(
    parseReadyOrigin('x\n[info] sidecar ready origin=http://127.0.0.1:49152 after 812ms\n'),
    'http://127.0.0.1:49152',
  );
  assert.equal(parseReadyOrigin('sidecar ready origin=http://evil.example:1 after 1ms'), null);
  assert.equal(parseReadyOrigin('sidecar ready origin=http://localhost:5 after 1ms'), null);
  assert.equal(parseReadyOrigin(''), null);
});

test('the window line names origin and route and never a token', () => {
  assert.deepEqual(
    parseWindowLine('window origin=http://127.0.0.1:5000 route=/api/_runtime/owner-link'),
    { origin: 'http://127.0.0.1:5000', route: '/api/_runtime/owner-link' },
  );
  assert.equal(parseWindowLine('window origin=http://127.0.0.1:5000 route=https://x'), null);
  assert.equal(parseWindowLine('nothing'), null);
});

test('only a /setup?token= location carries a token', () => {
  const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AB';
  assert.equal(tokenFromSetupLocation(`/setup?token=${token}`), token);
  assert.equal(tokenFromSetupLocation('/'), null);
  assert.equal(tokenFromSetupLocation(`/other?token=${token}`), null);
  assert.equal(tokenFromSetupLocation(`/setup?token=${token}&x=1`), null);
  assert.equal(tokenFromSetupLocation(`https://evil.example/setup?token=${token}`), null);
  assert.equal(tokenFromSetupLocation('/setup?token=short'), null);
  assert.equal(tokenFromSetupLocation(undefined), null);
});

test('redact removes every occurrence of every secret', () => {
  assert.equal(
    redact('a SECRET b SECRET c other', ['SECRET', '', 'other']),
    'a [redacted] b [redacted] c [redacted]',
  );
});

test('smoke failure output uses the CLI credential and launch-link redactor', () => {
  const output = redact([
    'Error: data path exceeds the length budget',
    'Authorization: Bearer x',
    'http://127.0.0.1/setup?launch=unknown-launch-value&token=unknown-token-value',
    'https://user:password@example.invalid/path',
  ].join('\n'), []);
  assert.ok(output.includes('Error: data path exceeds the length budget'));
  assert.ok(output.includes('Bearer [redacted]'));
  for (const secret of ['unknown-launch-value', 'unknown-token-value', 'user:password']) {
    assert.ok(!output.includes(secret));
  }
});

test('a failed wrapper prints only a redacted, bounded log tail and handles split stderr credentials', {
  skip: process.platform === 'win32', // The fixture is a POSIX executable script.
}, () => {
  const root = mkdtempSync(join(tmpdir(), 'smrt-smoke-failure-'));
  const script = new URL('./launch-smoke.mjs', import.meta.url);
  const bundle = join(root, 'bundle');
  const wrapper = join(root, 'wrapper');
  try {
    mkdirSync(join(bundle, 'resources'), { recursive: true });
    mkdirSync(join(bundle, 'binaries'));
    writeFileSync(join(bundle, 'bundle-report.json'), JSON.stringify({ product: { productId: 'fixture' } }));
    writeFileSync(join(bundle, 'resources', 'sidecar-manifest.json'), JSON.stringify({
      healthRoute: '/health', ownerClaimRoute: '/claim',
    }));
    writeFileSync(join(bundle, 'binaries', 'fixture-node-test-triple'), 'unused sidecar fixture');
    writeFileSync(wrapper, `#!/usr/bin/env node
      import { mkdirSync, writeFileSync } from 'node:fs';
      import { join } from 'node:path';
      import { appLogDir } from ${JSON.stringify(script.href)};
      const log = appLogDir({ platform: process.platform, env: process.env,
        home: process.env.HOME, identifier: 'placeholder.invalid.smrt-desktop-wrapper' });
      mkdirSync(log, { recursive: true });
      writeFileSync(join(log, 'supervisor.log'), 'old-head-marker\\n' + 'ordinary diagnostic\\n'.repeat(1000)
        + 'http://127.0.0.1/setup?launch=unknown-launch-value\\nrecent-diagnostic\\n');
      process.stderr.write('Bearer split-');
      setTimeout(() => process.stderr.end('credential-suffix\\n'), 30);
      process.exitCode = 7;
    `, { mode: 0o700 });
    const result = spawnSync(process.execPath, [fileURLToPath(script),
      '--wrapper', wrapper, '--bundle', bundle, '--triple', 'test-triple', '--timeout-ms', '10000',
    ], { encoding: 'utf8', timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes('--- wrapper log tail ---'));
    assert.ok(result.stderr.includes('recent-diagnostic'));
    assert.ok(result.stderr.includes('Bearer [redacted]'));
    for (const forbidden of ['old-head-marker', 'unknown-launch-value', 'credential-suffix']) {
      assert.ok(!result.stderr.includes(forbidden), forbidden);
    }
    const tail = result.stderr.split('--- wrapper log tail ---\n')[1].split('--- wrapper stderr ---')[0];
    assert.ok(Buffer.byteLength(tail.trimEnd()) <= 8192);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the launcher keeps a failed health response ahead of stage and home cleanup failures', {
  skip: process.platform === 'win32', // The fixture is a POSIX executable script.
}, () => {
  const root = mkdtempSync(join(tmpdir(), 'smrt-smoke-cleanup-failure-'));
  const script = new URL('./launch-smoke.mjs', import.meta.url);
  const bundle = join(root, 'bundle');
  const wrapper = join(root, 'wrapper');
  const lockedCleanup = join(root, 'locked-cleanup.mjs');
  try {
    mkdirSync(join(bundle, 'resources'), { recursive: true });
    mkdirSync(join(bundle, 'binaries'));
    writeFileSync(join(bundle, 'bundle-report.json'), JSON.stringify({ product: { productId: 'fixture' } }));
    writeFileSync(join(bundle, 'resources', 'sidecar-manifest.json'), JSON.stringify({
      healthRoute: '/health', ownerClaimRoute: '/claim',
    }));
    writeFileSync(join(bundle, 'binaries', 'fixture-node-test-triple'), 'unused sidecar fixture');
    writeFileSync(lockedCleanup, `
      import fs from 'node:fs';
      import files from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      import { basename } from 'node:path';
      const cleanupError = (path) => {
        if (/^(?:smrt-launch-smoke|sh)-/.test(basename(path))) {
          throw new Error('EPERM ?token=fixture-cleanup-secret');
        }
      };
      const removeSync = fs.rmSync;
      fs.rmSync = (path, options) => {
        removeSync(path, options);
        cleanupError(path);
      };
      const remove = files.rm;
      files.rm = async (path, options) => {
        await remove(path, options);
        cleanupError(path);
      };
      syncBuiltinESMExports();
    `);
    writeFileSync(wrapper, `#!/usr/bin/env node
      import { mkdirSync, writeFileSync } from 'node:fs';
      import { createServer } from 'node:http';
      import { join } from 'node:path';
      import { appLogDir } from ${JSON.stringify(script.href)};
      const log = appLogDir({ platform: process.platform, env: process.env,
        home: process.env.HOME, identifier: 'placeholder.invalid.smrt-desktop-wrapper' });
      mkdirSync(log, { recursive: true });
      const server = createServer((request, response) => response.writeHead(503).end());
      server.listen(0, '127.0.0.1', () => {
        writeFileSync(join(log, 'supervisor.log'),
          'sidecar ready origin=http://127.0.0.1:' + server.address().port + '\\n');
      });
    `, { mode: 0o700 });
    const launch = () => {
      const result = spawnSync(process.execPath, ['--import', lockedCleanup, fileURLToPath(script),
        '--wrapper', wrapper, '--bundle', bundle, '--triple', 'test-triple', '--timeout-ms', '10000',
      ], { encoding: 'utf8', timeout: 15000 });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.doesNotMatch(result.stdout, /launch-smoke: ok/);
      assert.doesNotMatch(result.stderr, /fixture-cleanup-secret/);
      return result.stderr.split('\n').filter((line) => line.startsWith('launch-smoke:'));
    };
    const expectedCleanup = [
      'launch-smoke: cleanup (staged bundle): EPERM ?token=[redacted]',
      'launch-smoke: cleanup (isolated home): EPERM ?token=[redacted]',
    ];
    assert.deepEqual(launch(), ['launch-smoke: health answered 503', ...expectedCleanup]);

    writeFileSync(wrapper, '#!/smrt-smoke-fixture-missing/interpreter\n', { mode: 0o700 });
    const [spawnFailure, ...spawnCleanup] = launch();
    assert.match(spawnFailure, /^launch-smoke: spawn .* ENOENT$/);
    assert.deepEqual(spawnCleanup, expectedCleanup);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the first failure is redacted and reported before cleanup errors', async () => {
  const events = [];
  const primary = new Error('health request timed out ?token=example-primary');
  await assert.rejects(
    withSmokeCleanup(
      () => withSmokeCleanup(
        () => { throw primary; },
        [
          ['wrapper process', async () => {
            await Promise.resolve();
            events.push('exited');
          }],
          ['app data directory', () => {
            events.push('remove data');
            throw new Error('EPERM ?token=example-data');
          }],
          ['app log directory', () => events.push('remove logs')],
        ],
      ),
      [['isolated home', () => {
        events.push('restore home');
        throw new Error('EPERM because https://user:password@host.invalid/path');
      }]],
    ),
    (error) => {
      assert.equal(error.errors[0].errors[0], primary);
      assert.equal(error.message, primary.message);
      const [first, ...rest] = smokeFailureMessages(error);
      assert.equal(first, 'health request timed out ?token=[redacted]');
      assert.deepEqual(rest, [
        'cleanup (app data directory): EPERM ?token=[redacted]',
        'cleanup (isolated home): EPERM because https://[redacted]@host.invalid/path',
      ]);
      return true;
    },
  );
  assert.deepEqual(events, ['exited', 'remove data', 'remove logs', 'restore home']);
});

test('cleanup-only failure still rejects the smoke', async () => {
  await assert.rejects(
    withSmokeCleanup(() => 'success', [
      ['isolated home', async () => { throw new Error('EPERM'); }],
    ]),
    /^Error: cleanup \(isolated home\): EPERM$/,
  );
});

test('Windows failure teardown waits for the owned wrapper even when taskkill warns', async () => {
  for (const status of [0, 128]) {
    const child = {
      pid: 3781,
      exitCode: null,
      signalCode: null,
      kill: () => assert.fail('do not fall back to terminating only the wrapper'),
    };
    const calls = [];
    await stopSmokeWrapper(child, {
      windows: true,
      force: true,
      run(command, args, options) {
        calls.push([command, args, options]);
        queueMicrotask(() => { child.exitCode = 1; });
        return { status };
      },
    });
    assert.deepEqual(calls, [
      ['taskkill', ['/PID', '3781', '/T', '/F'], { timeout: 10_000, windowsHide: true }],
    ]);
    assert.equal(child.exitCode, 1);
    await stopSmokeWrapper(child, { windows: true, run: () => assert.fail('wrapper already exited') });
  }
});

test('failed Windows tree teardown is reported after waiting for a live wrapper', async () => {
  const timeoutError = new Error('timed out waiting for the wrapper to exit');
  const child = { pid: 3781, exitCode: null, signalCode: null };
  for (const [result, detail] of [
    [{ status: 1 }, '1'],
    [{ status: null, error: { code: 'ETIMEDOUT' } }, 'ETIMEDOUT'],
  ]) {
    await assert.rejects(stopSmokeWrapper(child, {
      windows: true,
      run: () => result,
      async wait(exited, timeout) {
        assert.equal(exited(), false);
        assert.equal(timeout, 30_000);
        throw timeoutError;
      },
    }), {
      message: `could not terminate the wrapper process tree (taskkill: ${detail})`,
      cause: timeoutError,
    });
  }
});

test('processes of the bundle are found from ps and from the Windows listing', () => {
  const ps = [
    '  100 /usr/sbin/cron',
    '  200 /tmp/stage/generic-smrt-app-node app/build/index.js',
    '  201 /tmp/stage/smrt-desktop-wrapper',
    '  300 /tmp/stage-other/node x',
  ].join('\n');
  assert.deepEqual(processesUnder(ps, '/tmp/stage/', 'ps'), [200, 201]);
  assert.deepEqual(processesUnder('', '/tmp/stage', 'ps'), []);
  const json = JSON.stringify([
    { ProcessId: 4, ExecutablePath: null, CommandLine: null },
    { ProcessId: 9, ExecutablePath: 'C:\\stage\\app-node.exe', CommandLine: null },
  ]);
  assert.deepEqual(processesUnder(json, 'C:\\stage', 'json'), [9]);
  assert.deepEqual(
    processesUnder(JSON.stringify({ ProcessId: 5, CommandLine: 'C:\\stage\\x' }), 'C:\\stage', 'json'),
    [5],
  );
});

test('the stage plan names the product scoped sidecar for the triple', () => {
  assert.deepEqual(
    stagePlan({ productId: 'generic-smrt-app', triple: 'x86_64-pc-windows-gnu', windows: true }),
    {
      sidecarFrom: 'binaries/generic-smrt-app-node-x86_64-pc-windows-gnu.exe',
      sidecarTo: 'generic-smrt-app-node.exe',
      resourcesFrom: 'resources',
    },
  );
  assert.equal(
    stagePlan({ productId: 'p', triple: 't', windows: false }).sidecarTo,
    'p-node',
  );
});

test('the stage mimics a cargo output directory, which Tauri treats as the resource root', () => {
  assert.deepEqual(STAGE_RUN_DIR, ['target', 'debug']);
  assert.equal(CARGO_LOCK, '.cargo-lock');
});

test('a 64-hex run is the shape of the launch secret', () => {
  assert.equal(containsLaunchSecretShape(`x ${'ab'.repeat(32)} y`), true);
  assert.equal(containsLaunchSecretShape('A'.repeat(64)), true);
  assert.equal(containsLaunchSecretShape('ab'.repeat(31)), false);
  assert.equal(containsLaunchSecretShape('ab'.repeat(33)), false);
  assert.equal(
    containsLaunchSecretShape(
      'window origin=http://127.0.0.1:5000 route=/api/_runtime/owner-link',
    ),
    false,
  );
});


test('macOS logs use Library Logs independently of application data', () => {
  assert.equal(appLogDir({ platform: 'darwin', env: {}, home: '/Users/u', identifier: 'com.test.app' }), '/Users/u/Library/Logs/com.test.app');
});


test('the isolated Windows profile bases exist before Tauri resolves first-run data and log paths', () => {
  const dispose = installTestHome();
  try {
    const identifier = 'com.happyvertical.smoke-test';
    const options = { platform: 'win32', env: process.env, home: process.env.HOME, identifier };
    assert.ok(existsSync(process.env.LOCALAPPDATA));
    assert.ok(existsSync(process.env.APPDATA));
    const data = appLocalDataDir(options);
    assert.equal(data, join(process.env.LOCALAPPDATA, identifier));
    assert.equal(appLogDir(options), join(data, 'logs'));
    assert.equal(existsSync(data), false, 'creating OS bases must preserve a fresh app installation');
  } finally {
    dispose();
  }
});

test('smoke-support redaction equals the CLI redactor (the copy cannot drift)', async () => {
  const cli = await import('../../../cli/src/app/errors.ts');
  const support = await import('./smoke-support.mjs');
  const corpus = [
    'Authorization: Bearer x',
    'Bearer abcdefghijklmnop and Bearer s',
    'http://127.0.0.1/setup?launch=unknown-launch-value&token=unknown-token-value',
    'https://user:password@example.invalid/path and scheme://@host',
    'plain text [redacted] already masked [redacted]ish',
    'SECRET_VALUE_12345 appears twice SECRET_VALUE_12345',
    'multi\nline\nwith ?key=abc123 and &password=p%20w',
  ];
  const env = { DEMO_TOKEN: 'SECRET_VALUE_12345', MY_URL: 'u', PATH: '/usr/bin' };
  for (const text of corpus) {
    for (const strict of [true, false]) {
      assert.equal(
        support.redactSecrets(text, env, { strict }),
        cli.redactSecrets(text, env, { strict }),
        text,
      );
    }
  }
  const long = `${'é'.repeat(50)}\n${'x'.repeat(40)}\n${'ü'.repeat(30)}`;
  for (const bytes of [10, 40, 64, 500]) {
    assert.equal(support.boundedTail(long, bytes), cli.boundedTail(long, bytes));
  }
});

test('smoke-support isolates and restores the home directory', async () => {
  const { installIsolatedHome } = await import('./smoke-support.mjs');
  const before = process.env.HOME;
  const dispose = installIsolatedHome();
  assert.notEqual(process.env.HOME, before);
  assert.ok(existsSync(process.env.HOME));
  const home = process.env.HOME;
  dispose();
  assert.equal(process.env.HOME, before);
  assert.ok(!existsSync(home));
});

test('hosted Mac smoke creates and deletes only its disposable login Keychain', async () => {
  const { installIsolatedHome } = await import('./smoke-support.mjs');
  const before = process.env.HOME;
  for (const failAt of [undefined, 'create-keychain', 'unlock-keychain', 'delete-keychain']) {
    const calls = [];
    let home;
    const exercise = () => {
      const dispose = installIsolatedHome({
        macKeychain: true,
        run(command, args, options) {
          home = process.env.HOME;
          assert.notEqual(home, before);
          assert.equal(command, '/usr/bin/security');
          assert.equal(options.stdio, 'ignore');
          assert.equal(args.at(-1), join(home, 'Library', 'Keychains', 'login.keychain-db'));
          calls.push(args[0]);
          if (args[0] === failAt) throw new Error('private failure');
        },
      });
      dispose();
      dispose();
    };
    if (failAt) assert.throws(exercise, /^Error: isolated smoke Keychain operation failed$/);
    else exercise();
    assert.deepEqual(calls, failAt === 'create-keychain'
      ? ['create-keychain']
      : ['create-keychain', 'unlock-keychain', 'delete-keychain']);
    assert.equal(process.env.HOME, before);
    assert.ok(!existsSync(home));
  }
});

test('the isolated home keeps the Windows data root within the runtime path budget (smrt#6323)', async () => {
  const { win32 } = await import('node:path');
  const { ISOLATED_HOME_PREFIX } = await import('./smoke-support.mjs');
  const { readFileSync } = await import('node:fs');
  const { identifier } = JSON.parse(
    readFileSync(new URL('../tauri.conf.json', import.meta.url), 'utf8'),
  );
  // mkdtemp appends six characters. The temp directory is the hosted
  // runner's (`C:\Users\runneradmin\AppData\Local\Temp`, 8.3 forms already
  // expanded by realpath.native). Keep 9 units of headroom for a longer sibling
  // name or user name; the isolated home is the smoke's own, not a person's.
  const temp = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp';
  const root = (name) =>
    win32.join(temp, `${ISOLATED_HOME_PREFIX}ABC123`, 'AppData', 'Local', identifier, name);
  // The runtime's rule: 240 units in all, 110 reserved for what it derives.
  const budget = 240 - 110;
  // The longest sibling a profile selector is given in practice.
  assert.ok(root('cookbook-runtime').length <= budget, `${root('cookbook-runtime').length} > ${budget}`);
  assert.ok(root('cookbook-runtime').length + 9 <= budget, 'keep headroom for a longer sibling name');
  // What failed: the former prefix put the sibling 4 units over.
  const former = win32.join(temp, 'smrt-smoke-home-ABC123', 'AppData', 'Local', identifier, 'cookbook-runtime');
  assert.ok(former.length > budget);
});

test('launch-smoke imports nothing from outside the wrapper directory', async () => {
  const { readFileSync } = await import('node:fs');
  for (const name of ['launch-smoke.mjs', 'smoke-support.mjs']) {
    const source = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    for (const specifier of specifiers) {
      assert.ok(
        specifier.startsWith('node:') || specifier === './smoke-support.mjs',
        `${name} imports ${specifier}`,
      );
    }
  }
});

test('a signed-out / may redirect to exactly /setup and nothing else (smrt#5764)', () => {
  for (const status of [302, 303, 307]) {
    assert.equal(isSetupRedirect({ status, headers: { location: '/setup' } }), true, String(status));
  }
  const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AB';
  for (const response of [
    { status: 200, headers: { location: '/setup' } },
    { status: 301, headers: { location: '/setup' } },
    { status: 303, headers: {} },
    { status: 303, headers: { location: '/' } },
    { status: 303, headers: { location: '/login' } },
    { status: 303, headers: { location: '/setup/' } },
    { status: 303, headers: { location: `/setup?token=${token}` } },
    { status: 303, headers: { location: 'https://evil.example/setup' } },
    { status: 303, headers: { location: 'http://127.0.0.1:5000/setup' } },
    { status: 404, headers: {} },
    undefined,
  ]) {
    assert.equal(isSetupRedirect(response), false, JSON.stringify(response));
  }
});

test('launch smoke follows only a complete profile choice with a runtime database', () => {
  const root = mkdtempSync(join(tmpdir(), 'smrt-profile-smoke-'));
  try {
    const legacy = join(root, 'runtime');
    const alternate = join(root, 'cookbook-runtime');
    const marker = join(root, '.runtime-profile-v1.json');
    const manifest = { env: { SMRT_APP_ID: 'product' } };
    const choice = { version: 1, appId: 'product', legacyName: 'runtime', newName: 'cookbook-runtime', profile: 'new' };
    assert.equal(smokeRuntimeDirectory(legacy, manifest), legacy);
    writeFileSync(marker, `${JSON.stringify(choice)}\n`);
    mkdirSync(alternate);
    assert.throws(() => smokeRuntimeDirectory(legacy, manifest), /profile choice or its database/);
    writeFileSync(join(alternate, 'application.sqlite'), '');
    assert.equal(smokeRuntimeDirectory(legacy, manifest), alternate);
    assert.throws(() => smokeRuntimeDirectory(legacy, { env: { SMRT_APP_ID: 'different' } }), /profile choice/);
    writeFileSync(marker, `${JSON.stringify({ ...choice, newName: '../outside' })}\n`);
    assert.throws(() => smokeRuntimeDirectory(legacy, manifest), /profile choice/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails the smoke when a worker-bundle product falls back to the source worker (smrt#6349)', () => {
  const auto = { env: { SMRT_APP_SHELL_WORKER: 'auto' } };
  const body = (workerMode) => JSON.stringify({ ok: true, workerMode });
  assert.equal(
    assertWorkerMode(auto, body({ mode: 'bundle', reason: 'verified' })),
    'worker mode=bundle reason=verified',
  );
  assert.throws(
    () => assertWorkerMode(auto, body({ mode: 'source', reason: 'digest-mismatch' })),
    /mode=source reason=digest-mismatch/,
  );
  assert.throws(() => assertWorkerMode(auto, body(undefined)), /mode=missing/);
  assert.throws(() => assertWorkerMode(auto, 'not json'), /mode=missing/);
  // Only members of the closed sets are echoed, never what the body carried,
  // even a short lowercase word.
  assert.throws(
    () => assertWorkerMode(auto, body({ mode: '/Users/x/secret', reason: 'x'.repeat(80) })),
    /mode=unrecognized reason=unrecognized/,
  );
  assert.throws(
    () => assertWorkerMode(auto, body({ mode: 'hunter', reason: 'secret' })),
    /mode=unrecognized reason=unrecognized/,
  );
  assert.equal(
    assertWorkerMode(auto, body({ mode: 'bundle', reason: 'secret' })),
    'worker mode=bundle reason=unrecognized',
  );
  for (const reason of ['verified', 'requested', 'missing', 'manifest-invalid', 'version-mismatch', 'digest-mismatch']) {
    assert.match(
      assertWorkerMode(auto, body({ mode: 'bundle', reason })),
      new RegExp(`reason=${reason}$`),
    );
  }
  // A bundle that did not opt in is not checked.
  assert.equal(assertWorkerMode({ env: {} }, body({ mode: 'source' })), undefined);
  assert.equal(assertWorkerMode({}, ''), undefined);
});

test('worker mode: a host that reports is judged on its own body; one that does not is probed (smrt#6349)', async () => {
  const auto = { env: { SMRT_APP_SHELL_WORKER: 'auto' } };
  const body = (workerMode) => JSON.stringify({ ok: true, ...(workerMode ? { workerMode } : {}) });
  const bundle = body({ mode: 'bundle', reason: 'verified' });
  const source = body({ mode: 'source', reason: 'digest-mismatch' });
  const never = () => { throw new Error('the probe must not run'); };

  assert.equal(reportsWorkerMode(bundle), true);
  assert.equal(reportsWorkerMode(body(undefined)), false);
  assert.equal(reportsWorkerMode('not json'), false);
  assert.equal(reportsWorkerMode(JSON.stringify({ workerMode: null })), false);

  // Not opted in: nothing to verify, nothing probed.
  assert.equal(await verifyWorkerMode({ manifest: {}, healthBody: body(undefined), probeShell: never }), undefined);

  // The app shell reports: judged on the report, no probe.
  assert.deepEqual(
    await verifyWorkerMode({ manifest: auto, healthBody: bundle, probeShell: never }),
    ['worker mode=bundle reason=verified'],
  );
  // A reported fallback fails closed and is never rescued by a probe.
  await assert.rejects(
    verifyWorkerMode({ manifest: auto, healthBody: source, probeShell: async () => bundle }),
    /mode=source reason=digest-mismatch/,
  );
  // A malformed report fails closed too (it is a report, not an absence).
  await assert.rejects(
    verifyWorkerMode({ manifest: auto, healthBody: body({ mode: 'hunter' }), probeShell: async () => bundle }),
    /mode=unrecognized/,
  );

  // The cookbook host never reports: the packaged shell is probed instead.
  assert.deepEqual(
    await verifyWorkerMode({ manifest: auto, healthBody: body(undefined), probeShell: async () => bundle }),
    ['worker mode=bundle reason=verified (packaged app shell probe)'],
  );
  await assert.rejects(
    verifyWorkerMode({ manifest: auto, healthBody: body(undefined), probeShell: async () => source }),
    /mode=source reason=digest-mismatch/,
  );
  await assert.rejects(
    verifyWorkerMode({ manifest: auto, healthBody: 'cookbook html', probeShell: async () => body(undefined) }),
    /mode=missing/,
  );
  // A bundle that cannot be shown to boot is not evidence.
  await assert.rejects(
    verifyWorkerMode({ manifest: auto, healthBody: body(undefined), probeShell: async () => { throw new Error('the probed app shell exited before health'); } }),
    /could not be probed \(the host does not report its worker mode\): the probed app shell exited before health/,
  );

  // --probe-shell probes a host that also reports, and both must be bundle.
  assert.deepEqual(
    await verifyWorkerMode({ manifest: auto, healthBody: bundle, probeShell: async () => bundle, forceProbe: true }),
    ['worker mode=bundle reason=verified', 'worker mode=bundle reason=verified (packaged app shell probe)'],
  );
  await assert.rejects(
    verifyWorkerMode({ manifest: auto, healthBody: bundle, probeShell: async () => source, forceProbe: true }),
    /mode=source/,
  );
});

test('the shell probe is valid ESM that serves the packaged shell handler on PORT', () => {
  assert.match(SHELL_PROBE_SOURCE, /import\('@happyvertical\/smrt-app-shell\/embed'\)/);
  assert.match(SHELL_PROBE_SOURCE, /listen\(Number\(process\.env\.PORT\), '127\.0\.0\.1'\)/);
  const file = join(mkdtempSync(join(tmpdir(), 'probe-syntax-')), 'probe.mjs');
  writeFileSync(file, SHELL_PROBE_SOURCE);
  const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
});

test('the shell probe starts the packaged shell, returns its health body and leaves nothing behind (smrt#6349)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-app-'));
  const app = join(root, 'app');
  const shell = join(app, 'node_modules', '@happyvertical', 'smrt-app-shell');
  mkdirSync(shell, { recursive: true });
  writeFileSync(join(shell, 'package.json'), JSON.stringify({
    name: '@happyvertical/smrt-app-shell', version: '0.0.0', type: 'module',
    exports: { './embed': { import: './embed.js' } },
  }));
  // A stand-in shell that echoes what the probe handed it, so the test sees
  // the environment the real shell would boot with.
  writeFileSync(join(shell, 'embed.js'), `export const handler = (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/api/_runtime/owner-link') {
      const known = url.searchParams.get('launch') === process.env.SMRT_DESKTOP_OWNER_LINK_SECRET;
      if (known) res.setHeader('set-cookie', 'session=owner; Path=/; HttpOnly');
      return res.writeHead(known ? 302 : 403, known ? { location: '/' } : {}).end();
    }
    if (url.pathname === '/setup') {
      const owner = req.headers.cookie === 'session=owner' && process.env.SMOKE_FAULT !== 'session';
      return res.writeHead(owner ? 303 : 200, owner ? { location: '/' } : {}).end('<title>Set up</title>');
    }
    if (url.pathname === '/') return res.writeHead(303, { location: '/welcome' }).end();
    if (url.pathname === '/welcome') {
      if (req.headers.cookie !== 'session=owner') return res.writeHead(403).end();
      if (process.env.SMOKE_FAULT === 'page') return res.writeHead(409).end('<title>URL_INVALID</title>');
      if (process.env.SMOKE_FAULT === 'cut') { res.writeHead(200, { 'content-length': '99' }); res.write('<title>'); return setTimeout(() => res.destroy(), 50); }
      return res.end('<title>Welcome</title>');
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, workerMode: { mode: process.env.SMRT_APP_SHELL_WORKER === 'auto' ? 'bundle' : 'source', reason: 'verified' },
      data: process.env.SMRT_DATA_DIR, home: process.env.HOME, keychain: process.env.SMRT_DESKTOP_KEYCHAIN ?? null }));
  };`);
  try {
    const manifest = { args: ['app/build/index.js'], healthRoute: '/api/_runtime/health', ownerClaimRoute: '/custom/owner', env: { SMRT_APP_SHELL_WORKER: 'auto' } };
    const body = await probeShellWorker({ manifest, command: process.execPath, workingDirectory: root, timeoutMs: 30000 });
    const seen = JSON.parse(body);
    assert.equal(seen.workerMode.mode, 'bundle');
    assert.equal(seen.keychain, null);
    assert.notEqual(seen.home, process.env.HOME);
    assert.ok(seen.data.startsWith(seen.home), 'the data directory is inside the owned scratch home');
    assert.ok(!existsSync(seen.home), 'the scratch tree is removed');
    assert.ok(!existsSync(join(app, '.smrt-shell-probe.mjs')), 'the probe file is removed');
    assert.equal(
      await verifyWorkerMode({ manifest: { env: manifest.env }, healthBody: '<html>', probeShell: () => probeShellWorker({ manifest, command: process.execPath, workingDirectory: root, timeoutMs: 30000 }) }).then((lines) => lines.length),
      1,
    );
    // Healthy, but unusable after sign-in (smrt#6484): the page fails, the
    // session is not accepted, or the page is cut off.
    for (const [fault, message] of [
      ['page', /^Error: the signed-in page \/welcome answered 409: URL_INVALID$/],
      ['session', /^Error: the owner session was not accepted \(\/setup answered 200: Set up\)$/],
      ['cut', /aborted|cut off/],
    ]) {
      await assert.rejects(
        probeShellWorker({ manifest: { ...manifest, env: { ...manifest.env, SMOKE_FAULT: fault } }, command: process.execPath, workingDirectory: root, timeoutMs: 30000 }),
        message,
      );
    }
    // A shell that cannot start fails the verification, with its reason.
    rmSync(join(shell, 'embed.js'));
    await assert.rejects(
      verifyWorkerMode({ manifest: { env: manifest.env }, healthBody: '<html>', probeShell: () => probeShellWorker({ manifest, command: process.execPath, workingDirectory: root, timeoutMs: 30000 }) }),
      /could not be probed \(the host does not report its worker mode\): the probed app shell exited before health/,
    );
    // A bundle without the shell fails closed, not green.
    rmSync(join(app, 'node_modules'), { recursive: true });
    await assert.rejects(
      probeShellWorker({ manifest, command: process.execPath, workingDirectory: root, timeoutMs: 30000 }),
      /carries no packaged app shell/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Node's server drops an idle keep-alive connection after 5 s, and a busy app
// runs that timer before it reads the request already waiting on the socket.
test('each smoke request opens its own connection', async () => {
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    sockets.add(request.socket);
    response.end('ok');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      assert.equal((await get(origin, '/')).body, 'ok');
    }
    assert.equal(sockets.size, 3);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
