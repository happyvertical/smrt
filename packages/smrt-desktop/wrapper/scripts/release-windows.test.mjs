// Run with: node --test scripts/release-windows.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';

import {
  WINDOWS_SECRETS,
  checkRecord,
  main,
  missingSecrets,
} from './release-windows.mjs';
import { apply, record } from './sign-relay.mjs';

const dirs = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'win-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const pe = (tail) => Buffer.concat([Buffer.from('MZ'), Buffer.alloc(80), Buffer.from(tail)]);

describe('Windows secrets', () => {
  it('names every missing input and prints no value', () => {
    const env = Object.fromEntries(WINDOWS_SECRETS.map((n) => [n, 'v']));
    assert.deepEqual(missingSecrets(env), []);
    assert.deepEqual(missingSecrets({ ...env, AZURE_CLIENT_ID: ' ' }), ['AZURE_CLIENT_ID']);
    assert.equal(main(['check-secrets'], env), 0);
    assert.equal(main(['check-secrets'], {}), 1);
  });
});

describe('the sign relay', () => {
  it('records, then applies signed bytes by name, in any order', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    const a = join(work, 'app.exe');
    const b = join(work, 'setup.exe');
    writeFileSync(a, pe('a'));
    writeFileSync(b, pe('b'));
    record(relay, a);
    record(relay, b);
    assert.equal(checkRecord(relay), 2);
    writeFileSync(join(relay, 'files', '000-app.exe'), pe('A-signed'));
    writeFileSync(join(relay, 'files', '001-setup.exe'), pe('B-signed'));
    assert.equal(checkRecord(relay, { signed: true }), 2);
    assert.throws(() => checkRecord(relay), /changed after/);
    // The second build makes its own files, so the bytes differ.
    mkdirSync(join(work, 'second'));
    const x = join(work, 'second', 'app.exe');
    const y = join(work, 'second', 'setup.exe');
    writeFileSync(x, pe('new-a'));
    writeFileSync(y, pe('new-b'));
    apply(relay, y);
    apply(relay, x);
    assert.equal(readFileSync(x).toString().endsWith('A-signed'), true);
    assert.equal(readFileSync(y).toString().endsWith('B-signed'), true);
    assert.throws(() => apply(relay, x), /matches no recorded file/);
  });

  it('finds a resource by content when the order changes between builds', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    const first = join(work, 'a.dll');
    const second = join(work, 'b.dll');
    writeFileSync(first, pe('a'));
    writeFileSync(second, pe('b'));
    // Each resource is relayed before Tauri builds, then by Tauri itself.
    for (const file of [first, second, first, second]) record(relay, file);
    ['a1', 'b1', 'a2', 'b2'].forEach((tail, index) => {
      const name = `00${index}-${tail[0]}.dll`;
      writeFileSync(join(relay, 'files', name), pe(`${tail}-signed`));
    });
    for (const file of [first, second, second, first]) apply(relay, file);
    assert.ok(readFileSync(first).toString().endsWith('a2-signed'));
    assert.ok(readFileSync(second).toString().endsWith('b2-signed'));
    assert.equal(JSON.parse(readFileSync(join(relay, 'applied.json'))).applied, 4);
  });

  it('refuses to guess between two recorded files of one name', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    const file = join(work, 'a.dll');
    for (const tail of ['one', 'two']) {
      writeFileSync(file, pe(tail));
      record(relay, file);
    }
    writeFileSync(file, pe('three'));
    assert.throws(() => apply(relay, file), /more than one recorded file/);
  });

  it('leaves the finished installer alone in both modes', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    const app = join(work, 'app.exe');
    const setup = join(work, 'Demo_1.0.0_x64-setup.exe');
    writeFileSync(app, pe('a'));
    writeFileSync(setup, pe('repacked'));
    record(relay, app);
    record(relay, setup);
    assert.equal(checkRecord(relay), 1);
    writeFileSync(join(relay, 'files', '000-app.exe'), pe('signed'));
    apply(relay, join(work, 'app.exe'));
    const before = readFileSync(setup);
    apply(relay, setup);
    assert.deepEqual(readFileSync(setup), before);
    assert.equal(JSON.parse(readFileSync(join(relay, 'applied.json'))).applied, 1);
  });

  it('relays the NSIS uninstaller temp file as a signable exe', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    const app = join(work, 'app.exe');
    const tmpUninstaller = join(work, 'nsh1A2B.tmp');
    writeFileSync(app, pe('a'));
    writeFileSync(tmpUninstaller, pe('u'));
    record(relay, app);
    record(relay, tmpUninstaller);
    assert.equal(checkRecord(relay), 2);
    assert.deepEqual(readdirSync(join(relay, 'files')).sort(), [
      '000-app.exe',
      '001-nsh1A2B.exe',
    ]);
    writeFileSync(join(relay, 'files', '000-app.exe'), pe('A-signed'));
    writeFileSync(join(relay, 'files', '001-nsh1A2B.exe'), pe('U-signed'));
    assert.equal(checkRecord(relay, { signed: true }), 2);
    mkdirSync(join(work, 'second'));
    const app2 = join(work, 'second', 'app.exe');
    const tmp2 = join(work, 'nsh9.tmp');
    writeFileSync(app2, pe('x'));
    writeFileSync(tmp2, pe('y'));
    apply(relay, app2);
    apply(relay, tmp2);
    assert.equal(readFileSync(tmp2).toString().endsWith('U-signed'), true);
  });

  it('relays a native addon as a signable dll and applies it back', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    const addon = join(work, 'index.node');
    writeFileSync(addon, pe('n'));
    record(relay, addon);
    assert.deepEqual(readdirSync(join(relay, 'files')), ['000-index.dll']);
    writeFileSync(join(relay, 'files', '000-index.dll'), pe('N-signed'));
    apply(relay, addon);
    assert.equal(readFileSync(addon).toString().endsWith('N-signed'), true);
    const dll = join(work, 'x.dll');
    writeFileSync(dll, pe('d'));
    assert.throws(() => apply(relay, dll), /matches no recorded file/);
  });

  it('relays the uninstaller that makensis on Linux names without extension', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    const recorded = join(work, 'makensisZrC77p');
    writeFileSync(recorded, pe('u'));
    record(relay, recorded);
    assert.equal(checkRecord(relay), 1);
    assert.deepEqual(readdirSync(join(relay, 'files')), ['000-makensisZrC77p.exe']);
    writeFileSync(join(relay, 'files', '000-makensisZrC77p.exe'), pe('U-signed'));
    const rebuilt = join(work, 'makensisQq1x2y');
    writeFileSync(rebuilt, pe('u2'));
    apply(relay, rebuilt);
    assert.ok(readFileSync(rebuilt).toString().endsWith('U-signed'));
    writeFileSync(join(work, 'LICENSE'), 'text'.repeat(40));
    assert.throws(() => record(relay, join(work, 'LICENSE')), /not a PE/);
  });

  it('refuses a .tmp that is not a PE or does not match the record', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    writeFileSync(join(work, 'bad.tmp'), 'text'.repeat(40));
    assert.throws(() => record(relay, join(work, 'bad.tmp')), /not a PE/);
    writeFileSync(join(work, 'a.exe'), pe('a'));
    record(relay, join(work, 'a.exe'));
    writeFileSync(join(work, 'ok.tmp'), pe('u'));
    assert.throws(() => apply(relay, join(work, 'ok.tmp')), /matches no recorded file/);
  });

  it('refuses another file kind and a changed kind on apply', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    writeFileSync(join(work, 'a.txt'), 'x');
    assert.throws(() => record(relay, join(work, 'a.txt')), /refusing/);
    writeFileSync(join(work, 'a.exe'), pe('a'));
    record(relay, join(work, 'a.exe'));
    writeFileSync(join(work, 'b.dll'), pe('b'));
    assert.throws(() => apply(relay, join(work, 'b.dll')), /matches no recorded file/);
  });

  it('refuses a record with a non-PE, an extra or a missing file', () => {
    const work = tmp();
    const relay = join(work, 'relay');
    writeFileSync(join(work, 'a.exe'), 'not a pe at all'.repeat(10));
    record(relay, join(work, 'a.exe'));
    assert.throws(() => checkRecord(relay), /not a PE/);
    writeFileSync(join(relay, 'files', 'extra.exe'), pe('x'));
    assert.throws(() => checkRecord(relay), /exactly the recorded set/);
  });
});
