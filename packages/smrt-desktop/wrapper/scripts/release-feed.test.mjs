// Run with: node --test scripts/release-feed.test.mjs
// Signatures and installers below are throwaway strings built in this file.

import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { makeKey, signBytes } from './minisign-fixture.mjs';
import { assembleFeed, guardPublication, main, stageLeg } from './release-feed.mjs';

const ALL = [
  'aarch64-apple-darwin',
  'x86_64-apple-darwin',
  'x86_64-pc-windows-gnu',
  'x86_64-unknown-linux-gnu',
];
// A throwaway key pair generated for this run: the "committed" public key and
// the key the fake signing step signs with.
const KEY = makeKey();
const OTHER_KEY = makeKey();
const TAR_COMMENT = 'timestamp:1\tfile:Acme Notes.app.tar.gz\tversion:1.2.3';
const WIN_COMMENT = 'timestamp:1\tfile:Acme Notes_1.2.3_x64-setup.exe\tversion:1.2.3';
const SIG = signBytes(KEY, 'tar', { trustedComment: TAR_COMMENT });
const WIN_SIG = signBytes(KEY, 'exe', { trustedComment: WIN_COMMENT });
const OVERLAY = { productName: 'Acme Notes', version: '1.2.3' };

const dirs = [];
const tmp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

const put = (root, path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

/** A fake `target/<triple>/release/bundle` for one target. */
function fakeBundle(target, key = KEY, overlay = OVERLAY) {
  const dir = tmp('bundle-');
  if (target.includes('apple')) {
    put(dir, 'dmg/Acme Notes_1.2.3_aarch64.dmg', 'dmg');
    put(dir, 'macos/Acme Notes.app.tar.gz', 'tar');
    put(dir, 'macos/Acme Notes.app.tar.gz.sig', `${signBytes(key, 'tar', { trustedComment: TAR_COMMENT })}\n`);
  } else if (target.includes('windows')) {
    const arch = target.startsWith('aarch64-') ? 'arm64' : 'x64';
    const name = `Acme Notes_1.2.3_${arch}-setup.exe`;
    put(dir, `nsis/${name}`, 'exe');
    put(dir, `nsis/${name}.sig`, signBytes(key, 'exe', { trustedComment: `timestamp:1\tfile:${name}\tversion:1.2.3` }));
  } else {
    const arch = target.startsWith('aarch64-') ? 'arm64' : 'amd64';
    const name = `${overlay.productName}_${overlay.version}_${arch}.deb`;
    put(dir, `deb/${name}`, 'deb');
    put(dir, `deb/${name}.sig`, signBytes(key, 'deb', { trustedComment: `timestamp:1\tfile:${name}\tversion:${overlay.version}` }));
  }
  return dir;
}

function stagedLegs(targets = ALL, overlay = OVERLAY, key = KEY) {
  const legs = tmp('legs-');
  for (const target of targets) {
    stageLeg({
      target,
      bundleDir: fakeBundle(target, key),
      overlay,
      pubkey: KEY.pubkey,
      outDir: join(legs, `desktop-release-${target}`),
    });
  }
  return legs;
}

const feed = (legs, extra = {}) =>
  assembleFeed({
    legsDir: legs,
    targets: ALL,
    repo: 'happyvertical/smrt',
    tag: 'desktop-latest',
    outDir: tmp('out-'),
    date: '2026-11-09T00:00:00.000Z',
    pubkey: KEY.pubkey,
    ...extra,
  });

describe('stageLeg', () => {
  it('stages the installer, updater archive and signature under safe names', () => {
    const out = tmp('leg-');
    const leg = stageLeg({
      target: 'aarch64-apple-darwin',
      bundleDir: fakeBundle('aarch64-apple-darwin'),
      overlay: OVERLAY,
      pubkey: KEY.pubkey,
      outDir: out,
    });
    assert.deepEqual(leg.assets.sort(), [
      'Acme-Notes_1.2.3_aarch64-apple-darwin.app.tar.gz',
      'Acme-Notes_1.2.3_aarch64-apple-darwin.app.tar.gz.sig',
      'Acme-Notes_1.2.3_aarch64-apple-darwin.dmg',
    ]);
    assert.equal(leg.updater.signature, SIG);
    assert.ok(existsSync(join(out, 'leg.json')));
  });

  it('stages a Windows or Linux installer once with the updater signature', () => {
    const win = stageLeg({
      target: 'x86_64-pc-windows-gnu',
      bundleDir: fakeBundle('x86_64-pc-windows-gnu'),
      overlay: OVERLAY,
      pubkey: KEY.pubkey,
      outDir: tmp('leg-'),
    });
    assert.equal(win.assets.length, 2);
    const linux = stageLeg({
      target: 'x86_64-unknown-linux-gnu',
      bundleDir: fakeBundle('x86_64-unknown-linux-gnu'),
      overlay: OVERLAY,
      pubkey: KEY.pubkey,
      outDir: tmp('leg-'),
    });
    assert.equal(linux.assets.length, 2);
    assert.equal(linux.updater.asset, linux.assets[0]);
  });

  it('refuses a missing signature, a duplicate artifact and a symlink', () => {
    const noSig = fakeBundle('x86_64-pc-windows-gnu');
    rmSync(join(noSig, 'nsis/Acme Notes_1.2.3_x64-setup.exe.sig'));
    assert.throws(() =>
      stageLeg({
        target: 'x86_64-pc-windows-gnu',
        bundleDir: noSig,
        overlay: OVERLAY,
        pubkey: KEY.pubkey,
        outDir: tmp('l-'),
      }),
    );

    const twice = fakeBundle('aarch64-apple-darwin');
    put(twice, 'dmg/Other.dmg', 'x');
    assert.throws(() =>
      stageLeg({
        target: 'aarch64-apple-darwin',
        bundleDir: twice,
        overlay: OVERLAY,
        pubkey: KEY.pubkey,
        outDir: tmp('l-'),
      }),
    );

    const link = fakeBundle('x86_64-unknown-linux-gnu');
    rmSync(join(link, 'deb/Acme Notes_1.2.3_amd64.deb'));
    symlinkSync('/etc/hosts', join(link, 'deb/x.deb'));
    assert.throws(() =>
      stageLeg({
        target: 'x86_64-unknown-linux-gnu',
        bundleDir: link,
        overlay: OVERLAY,
        pubkey: KEY.pubkey,
        outDir: tmp('l-'),
      }),
    );
  });

  it('refuses an unsafe signature, product name or version', () => {
    const bad = fakeBundle('x86_64-pc-windows-gnu');
    put(bad, 'nsis/Acme Notes_1.2.3_x64-setup.exe.sig', 'not base64 !!\n');
    assert.throws(() =>
      stageLeg({
        target: 'x86_64-pc-windows-gnu',
        bundleDir: bad,
        overlay: OVERLAY,
        pubkey: KEY.pubkey,
        outDir: tmp('l-'),
      }),
    );
    for (const overlay of [
      { productName: '../x', version: '1.0.0' },
      { productName: 'A', version: '1' },
    ]) {
      assert.throws(() =>
        stageLeg({
          target: 'aarch64-apple-darwin',
          bundleDir: fakeBundle('aarch64-apple-darwin'),
          overlay,
          pubkey: KEY.pubkey,
          outDir: tmp('l-'),
        }),
      );
    }
  });
});

describe('updater signatures against the committed public key', () => {
  const stage = (target, key, extra = {}) =>
    stageLeg({
      target,
      bundleDir: fakeBundle(target, key),
      overlay: OVERLAY,
      pubkey: KEY.pubkey,
      outDir: tmp('leg-'),
      ...extra,
    });

  it('refuses to stage a leg signed with a key that is not the committed pair', () => {
    assert.throws(
      () => stage('aarch64-apple-darwin', OTHER_KEY),
      /different key id/,
    );
    assert.throws(
      () => stage('x86_64-pc-windows-gnu', OTHER_KEY),
      /different key id/,
    );
  });

  it('refuses a same-key-id signature made with another private key', () => {
    const impostor = makeKey(KEY.keyId);
    assert.throws(
      () => stage('x86_64-pc-windows-gnu', impostor),
      /does not match/,
    );
  });

  it('refuses a signature over other bytes than the archive', () => {
    const bundle = fakeBundle('x86_64-pc-windows-gnu');
    put(bundle, 'nsis/Acme Notes_1.2.3_x64-setup.exe', 'tampered');
    assert.throws(
      () =>
        stageLeg({
          target: 'x86_64-pc-windows-gnu',
          bundleDir: bundle,
          overlay: OVERLAY,
          pubkey: KEY.pubkey,
          outDir: tmp('leg-'),
        }),
      /does not match/,
    );
  });

  it('refuses a missing or placeholder public key', () => {
    for (const pubkey of [undefined, '', 'PLACEHOLDER-NOT-A-KEY']) {
      assert.throws(() => stage('aarch64-apple-darwin', KEY, { pubkey }));
    }
  });

  it('refuses to assemble a feed from a leg signed by another key', () => {
    const legs = stagedLegs();
    // Replace the Windows leg with one signed by a different key pair; it was
    // staged without the pubkey check, as a compromised leg would be.
    const dir = join(legs, 'desktop-release-x86_64-pc-windows-gnu');
    const other = fakeBundle('x86_64-pc-windows-gnu', OTHER_KEY);
    rmSync(dir, { recursive: true });
    stageLeg({
      target: 'x86_64-pc-windows-gnu',
      bundleDir: other,
      overlay: OVERLAY,
      pubkey: OTHER_KEY.pubkey,
      outDir: dir,
    });
    const outDir = tmp('out-');
    assert.throws(() => feed(legs, { outDir }), /windows.*different key id/);
    assert.equal(existsSync(join(outDir, 'latest.json')), false);
    assert.equal(existsSync(join(outDir, 'assets')), false);
  });

  it('refuses a tampered archive after staging', () => {
    const legs = stagedLegs();
    put(
      legs,
      'desktop-release-aarch64-apple-darwin/Acme-Notes_1.2.3_aarch64-apple-darwin.app.tar.gz',
      'tampered',
    );
    assert.throws(() => feed(legs), /aarch64-apple-darwin updater signature/);
  });

  it('refuses a feed signature that differs from the uploaded .sig asset', () => {
    const legs = stagedLegs();
    put(
      legs,
      'desktop-release-aarch64-apple-darwin/Acme-Notes_1.2.3_aarch64-apple-darwin.app.tar.gz.sig',
      signBytes(KEY, 'tar', { trustedComment: 'timestamp:2\tfile:other.bin' }),
    );
    assert.throws(() => feed(legs), /not the signature in the descriptor/);
  });

  it('refuses a feed signature edited in the descriptor', () => {
    const legs = stagedLegs();
    const path = join(legs, 'desktop-release-x86_64-pc-windows-gnu/leg.json');
    const leg = JSON.parse(readFileSync(path, 'utf8'));
    leg.updater.signature = SIG;
    writeFileSync(path, JSON.stringify(leg));
    assert.throws(() => feed(legs), /updater signature/);
  });

  it('refuses a feed without a public key', () => {
    const legs = stagedLegs();
    assert.throws(() => feed(legs, { pubkey: undefined }), /public key/);
    assert.throws(() => feed(legs, { pubkey: 'PLACEHOLDER' }));
  });

  it('refuses legs that disagree on the product name', () => {
    const legs = stagedLegs(ALL.slice(0, 3));
    const dir = join(legs, 'desktop-release-x86_64-unknown-linux-gnu');
    stageLeg({
      target: 'x86_64-unknown-linux-gnu',
      bundleDir: fakeBundle('x86_64-unknown-linux-gnu', KEY, { ...OVERLAY, productName: 'Other Product' }),
      overlay: { ...OVERLAY, productName: 'Other Product' },
      pubkey: KEY.pubkey,
      outDir: dir,
    });
    assert.throws(() => feed(legs), /product name/);
  });
});

describe('assembleFeed', () => {
  it('writes one feed that points at every updater archive', () => {
    const outDir = tmp('out-');
    const result = feed(stagedLegs(), { outDir });
    assert.equal(result.version, '1.2.3');
    assert.deepEqual(Object.keys(result.platforms).sort(), [
      'darwin-aarch64',
      'darwin-aarch64-app',
      'darwin-x86_64',
      'darwin-x86_64-app',
      'linux-x86_64-deb',
      'windows-x86_64',
      'windows-x86_64-nsis',
    ]);
    assert.equal(
      result.platforms['darwin-aarch64'].url,
      'https://github.com/happyvertical/smrt/releases/download/desktop-latest/Acme-Notes_1.2.3_aarch64-apple-darwin.app.tar.gz',
    );
    assert.equal(result.platforms['windows-x86_64'].signature, WIN_SIG);
    assert.deepEqual(
      JSON.parse(readFileSync(join(outDir, 'latest.json'), 'utf8')),
      result,
    );
    assert.ok(
      existsSync(
        join(outDir, 'assets/Acme-Notes_1.2.3_x86_64-unknown-linux-gnu.deb'),
      ),
    );
  });

  it('publishes nothing when one leg is missing', () => {
    const legs = stagedLegs(ALL.slice(0, 3));
    const outDir = tmp('out-');
    assert.throws(() => feed(legs, { outDir }));
    assert.equal(existsSync(join(outDir, 'latest.json')), false);
  });

  it('refuses legs that disagree on the version', () => {
    const legs = stagedLegs(ALL.slice(0, 3));
    stageLeg({
      target: 'x86_64-unknown-linux-gnu',
      bundleDir: fakeBundle('x86_64-unknown-linux-gnu', KEY, { ...OVERLAY, version: '9.9.9' }),
      overlay: { ...OVERLAY, version: '9.9.9' },
      pubkey: KEY.pubkey,
      outDir: join(legs, 'desktop-release-x86_64-unknown-linux-gnu'),
    });
    assert.throws(() => feed(legs), /disagree/);
  });

  it('refuses a descriptor that was edited after staging', () => {
    const legs = stagedLegs();
    const path = join(legs, 'desktop-release-x86_64-pc-windows-gnu/leg.json');
    const leg = JSON.parse(readFileSync(path, 'utf8'));
    leg.assets.push('../../etc/passwd');
    writeFileSync(path, JSON.stringify(leg));
    assert.throws(() => feed(legs));

    const legs2 = stagedLegs();
    const path2 = join(legs2, 'desktop-release-aarch64-apple-darwin/leg.json');
    const leg2 = JSON.parse(readFileSync(path2, 'utf8'));
    delete leg2.updater;
    writeFileSync(path2, JSON.stringify(leg2));
    assert.throws(() => feed(legs2));
  });

  it('refuses an asset that is missing or a symlink', () => {
    const legs = stagedLegs();
    const dir = join(legs, 'desktop-release-x86_64-unknown-linux-gnu');
    const deb = join(dir, 'Acme-Notes_1.2.3_x86_64-unknown-linux-gnu.deb');
    rmSync(deb);
    assert.throws(() => feed(legs));
    symlinkSync('/etc/hosts', deb);
    assert.throws(() => feed(legs));
  });

  it('refuses an unsafe repo, tag, target list or duplicate asset', () => {
    const legs = stagedLegs();
    assert.throws(() => feed(legs, { repo: 'a/b c' }));
    assert.throws(() => feed(legs, { tag: '../x' }));
    assert.throws(() => feed(legs, { targets: [] }));
    assert.throws(() => feed(legs, { targets: ['x', ...ALL] }));
    assert.throws(() => feed(legs, { targets: [ALL[0], ALL[0]] }));
  });
});

describe('main', () => {
  const config = (pubkey) => {
    const dir = tmp('conf-');
    const path = join(dir, 'tauri.conf.json');
    writeFileSync(path, JSON.stringify({ plugins: { updater: { pubkey } } }));
    return path;
  };
  const run = (argv) => {
    let text = '';
    const code = main(argv, { stderr: (t) => (text += t) });
    return { code, text };
  };

  it('is a usage error for an unknown command or missing options', () => {
    assert.equal(run([]).code, 2);
    assert.equal(run(['leg', '--target']).code, 2);
    assert.equal(run(['feed', '--legs', 'x']).code, 2);
  });

  it('needs --pubkey-config and refuses a config that is not the signing pair', () => {
    const legs = stagedLegs();
    const base = [
      'feed',
      '--legs',
      legs,
      '--targets',
      ALL.join(','),
      '--repo',
      'happyvertical/smrt',
      '--tag',
      'desktop-latest',
    ];
    const none = run([...base, '--out', tmp('out-')]);
    assert.equal(none.code, 2); // a usage error: the key is not optional
    assert.match(none.text, /usage error/);
    assert.equal(existsSync(join(tmp('x-'), 'latest.json')), false);
    const wrong = run([
      ...base,
      '--pubkey-config',
      config(OTHER_KEY.pubkey),
      '--out',
      tmp('out-'),
    ]);
    assert.equal(wrong.code, 1);
    assert.match(wrong.text, /different key id/);
    const placeholder = run([
      ...base,
      '--pubkey-config',
      config('PLACEHOLDER-NOT-A-KEY'),
      '--out',
      tmp('out-'),
    ]);
    assert.equal(placeholder.code, 1);
    const outDir = tmp('out-');
    const ok = run([
      ...base,
      '--pubkey-config',
      config(KEY.pubkey),
      '--out',
      outDir,
    ]);
    assert.equal(ok.code, 0);
    assert.ok(existsSync(join(outDir, 'latest.json')));
  });

  it('takes the committed key from a product smrt-desktop.json', () => {
    const product = join(tmp('product-'), 'smrt-desktop.json');
    writeFileSync(product, JSON.stringify({ updaterPublicKey: KEY.pubkey }));
    const outDir = tmp('out-');
    const ok = run([
      'feed',
      '--legs',
      stagedLegs(),
      '--targets',
      ALL.join(','),
      '--repo',
      'acme/notes',
      '--tag',
      'desktop-latest',
      '--pubkey-config',
      product,
      '--out',
      outDir,
    ]);
    assert.equal(ok.code, 0);
    assert.ok(existsSync(join(outDir, 'latest.json')));
  });

  it('stages a leg through the CLI only with the committed key pair', () => {
    const overlay = join(tmp('overlay-'), 'overlay.json');
    writeFileSync(overlay, JSON.stringify(OVERLAY));
    const args = (key) => [
      'leg',
      '--target',
      'x86_64-pc-windows-gnu',
      '--bundle-dir',
      fakeBundle('x86_64-pc-windows-gnu', key),
      '--overlay',
      overlay,
      '--pubkey-config',
      config(KEY.pubkey),
      '--out',
      tmp('leg-'),
    ];
    assert.equal(run(args(KEY)).code, 0);
    const bad = run(args(OTHER_KEY));
    assert.equal(bad.code, 1);
    assert.match(bad.text, /different key id/);
  });

  it('exits 1 and writes no feed when a leg is missing', () => {
    const outDir = tmp('out-');
    const { code, text } = run([
      'feed',
      '--legs',
      tmp('empty-'),
      '--targets',
      ALL.join(','),
      '--repo',
      'happyvertical/smrt',
      '--tag',
      'desktop-latest',
      '--pubkey-config',
      config(KEY.pubkey),
      '--out',
      outDir,
    ]);
    assert.equal(code, 1);
    assert.match(text, /FAILED/);
    assert.equal(existsSync(join(outDir, 'latest.json')), false);
  });
});

describe('guardPublication', () => {
  function candidate(version) {
    const dir = tmp('candidate-');
    put(dir, 'latest.json', JSON.stringify({ version, platforms: {} }));
    return join(dir, 'latest.json');
  }
  function lookup(version, { status = '200', download = 0, body } = {}) {
    return (args) => {
      if (args[0] === 'api') return {
        stdout: `HTTP/2.0 ${status} status\r\n\r\n`,
        status: status === '200' ? 0 : 1,
      };
      assert.deepEqual(args, ['release', 'download', 'desktop-latest', '--repo', 'owner/product', '--pattern', 'latest.json', '--output', '-']);
      return { status: download, stdout: body ?? JSON.stringify({ version, platforms: {} }) };
    };
  }
  const guard = (next, gh) => guardPublication({ candidate: candidate(next), repo: 'owner/product', tag: 'desktop-latest' }, gh);

  it('permits a confirmed first release and strictly greater versions', () => {
    assert.doesNotThrow(() => guard('1.0.0', lookup('', { status: '404' })));
    for (const [next, live] of [
      ['1.10.0', '1.9.999'], ['2.0.0', '1.99.99'],
      ['1.0.0', '1.0.0-rc.5'], ['1.0.0-rc.10', '1.0.0-rc.9'],
      ['1.0.0-beta', '1.0.0-123'], ['1.0.0-rc.1', '1.0.0-rc'],
    ]) assert.doesNotThrow(() => guard(next, lookup(live)));
  });

  it('refuses equal, stale, build-metadata-only and malformed versions', () => {
    for (const [next, live] of [
      ['1.0.0', '1.0.0'], ['1.9.0', '1.10.0'], ['1.0.0+next', '1.0.0+old'],
      ['1.0.0-rc.1', '1.0.0'], ['1.0.0-rc.9', '1.0.0-rc.10'],
      ['1.0.0-rc.01', '1.0.0-rc.0'], ['2.0.0', 'nonsense'],
    ]) assert.throws(() => guard(next, lookup(live)));
  });

  it('fails closed if the release or live feed cannot be read and parsed', () => {
    for (const gh of [
      lookup('1.0.0', { status: '403' }), lookup('1.0.0', { status: '500' }),
      lookup('1.0.0', { download: 1 }), lookup('1.0.0', { body: '{' }),
      lookup('1.0.0', { body: '{"version":"1.0.0"}' }),
      lookup('1.0.0', { body: JSON.stringify({
        version: '1.0.0',
        platforms: { 'windows-x86_64': { signature: WIN_SIG, url: 'http://example.com/installer.exe' } },
      }) }),
      () => ({ error: new Error('offline') }),
    ]) assert.throws(() => guard('2.0.0', gh));
  });
});

describe('signed release metadata', () => {
  it('refuses a Linux installer with a missing, wrong target or tampered signature', () => {
    for (const target of ['x86_64-unknown-linux-gnu', 'aarch64-unknown-linux-gnu']) {
      const arch = target.startsWith('aarch64-') ? 'arm64' : 'amd64';
      const foreign = arch === 'arm64' ? 'amd64' : 'arm64';
      const bundleDir = fakeBundle(target);
      const name = `deb/Acme Notes_1.2.3_${arch}.deb`;
      const stage = () => stageLeg({ target, bundleDir, overlay: OVERLAY, pubkey: KEY.pubkey, outDir: tmp('leg-') });
      rmSync(join(bundleDir, name + '.sig'));
      assert.throws(stage);
      put(bundleDir, name + '.sig', signBytes(KEY, 'deb', { trustedComment: `timestamp:1\tfile:Acme Notes_1.2.3_${foreign}.deb\tversion:1.2.3` }));
      assert.throws(stage, /native installer target/);
      put(bundleDir, name + '.sig', signBytes(KEY, 'modified', { trustedComment: `timestamp:1\tfile:Acme Notes_1.2.3_${arch}.deb\tversion:1.2.3` }));
      assert.throws(stage, /does not match/);
    }
  });

  it('refuses valid signatures without the correct signed version or Windows target', () => {
    for (const [target, arch, foreign] of [
      ['x86_64-pc-windows-gnu', 'x64', 'arm64'],
      ['aarch64-pc-windows-gnullvm', 'arm64', 'x64'],
    ]) {
      for (const comment of [
        `timestamp:1\tfile:Acme Notes_1.2.3_${arch}-setup.exe`,
        `timestamp:1\tfile:Acme Notes_1.2.3_${arch}-setup.exe\tversion:1.2.2`,
        `timestamp:1\tfile:Acme Notes_1.2.3_${foreign}-setup.exe\tversion:1.2.3`,
        `timestamp:1\tfile:Other Product_1.2.3_${arch}-setup.exe\tversion:1.2.3`,
      ]) {
        const bundle = fakeBundle(target);
        put(bundle, `nsis/Acme Notes_1.2.3_${arch}-setup.exe.sig`, signBytes(KEY, 'exe', { trustedComment: comment }));
        assert.throws(() => stageLeg({ target, bundleDir: bundle, overlay: OVERLAY, pubkey: KEY.pubkey, outDir: tmp('leg-') }), /updater signature/);
      }
    }
  });

  it('assembles Windows on both CPUs and Linux arm64 with a Debian-specific feed entry', () => {
    const targets = ['x86_64-pc-windows-gnu', 'aarch64-pc-windows-gnullvm', 'aarch64-unknown-linux-gnu'];
    const assembled = feed(stagedLegs(targets), { targets });
    assert.deepEqual(Object.keys(assembled.platforms), [
      'windows-x86_64', 'windows-x86_64-nsis', 'windows-aarch64', 'windows-aarch64-nsis', 'linux-aarch64-deb',
    ]);
  });
});
