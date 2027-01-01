#!/usr/bin/env node
// Run after building connection-ticket, desktop, and all three desktop targets.
// Pair with src/local-llama/runtime.test.ts for the fake server's start/stop proof.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packages = resolve(import.meta.dirname, '../..');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'packed-inference-')));
const targets = { darwin: 'macos', linux: 'linux', win32: 'windows' };
const name = (platform) => `@happyvertical/smrt-${platform}`;
const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));

function pack(platform) {
  const output = execFileSync(
    'npm',
    [
      'pack',
      '--offline',
      '--ignore-scripts',
      '--json',
      '--pack-destination',
      scratch,
    ],
    { cwd: join(packages, `smrt-${platform}`), encoding: 'utf8' },
  );
  const [archive] = JSON.parse(output);
  assert.equal(archive.name, name(platform));
  return join(scratch, archive.filename);
}

// Use the isolated layout of a strict installer. Only install the dependencies
// declared for this graph. No registry, workspace links, or source aliases.
function install(parent, platform, archive) {
  const dest = join(parent, 'node_modules', name(platform));
  mkdirSync(dest, { recursive: true });
  execFileSync('tar', ['-xf', archive, '--strip-components=1', '-C', dest]);
  const manifest = JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8'));
  assert.equal(manifest.name, name(platform));
  return { dest, manifest };
}

function compile(kind, types) {
  const project = join(scratch, `tsconfig.${kind}.json`);
  writeFileSync(
    project,
    JSON.stringify({
      compilerOptions: {
        module: 'NodeNext',
        target: 'ES2024',
        strict: true,
        types,
        typeRoots: [join(packages, 'smrt-desktop/node_modules/@types')],
      },
      include: [`*/${kind}.mts`],
    }),
  );
  execFileSync(process.execPath, [tsc, '-p', project], { stdio: 'inherit' });
}

try {
  const desktop = pack('desktop');
  const ticket = pack('connection-ticket');
  for (const target of Object.values(targets)) {
    const app = join(scratch, target);
    const shell = install(app, target, pack(target));
    assert.ok(shell.manifest.dependencies[name('desktop')]);
    const shared = install(shell.dest, 'desktop', desktop);
    assert.ok(shared.manifest.dependencies[name('connection-ticket')]);
    install(shared.dest, 'connection-ticket', ticket);
    for (const kind of ['browser', 'consumer']) {
      let fixture = readFileSync(
        join(import.meta.dirname, 'testing', `${kind}.mts`),
        'utf8',
      );
      if (target === 'macos' && kind === 'consumer') {
        fixture += `
          const mac = await import('@happyvertical/smrt-macos/managed-inference');
          assert.equal(mac.registerPackagedDesktopManagedLocalModel(options), null);
          assert.equal(typeof mac.mountManagedLocalModelRoutes, 'function');
          assert.ok(mac.LLAMA_DARWIN_ARM64_RELEASE.executable);
        `;
      }
      writeFileSync(
        join(app, `${kind}.mts`),
        fixture.replaceAll(name('linux'), name(target)),
      );
    }
  }

  compile('browser', []); // No Node globals or ambient Node types.
  compile('consumer', ['node']);
  for (const [platform, target] of Object.entries(targets)) {
    const app = join(scratch, target);
    const run = (phase) =>
      execFileSync(
        process.execPath,
        [
          '--permission',
          `--allow-fs-read=${scratch}`,
          `--allow-fs-write=${app}`,
          'consumer.mjs',
          phase,
        ],
        { cwd: app, stdio: 'inherit', env: {} },
      );
    if (platform === process.platform) {
      run('install');
      run('restart'); // A fresh process has no in-memory state to rely on.
    } else {
      run('foreign');
    }
  }
  const online = process.argv.includes('--check-node-online');
  if (online || process.argv.includes('--check-node')) {
    // The standalone builder selects a target at build time. Bring all three
    // installed packages together only after the single-target proofs.
    mkdirSync(join(scratch, 'node_modules/@happyvertical'), {
      recursive: true,
    });
    for (const target of Object.values(targets)) {
      const path = join('node_modules', name(target));
      renameSync(join(scratch, target, path), join(scratch, path));
    }
    const example = 'standalone-node.mjs';
    copyFileSync(
      join(import.meta.dirname, '../examples', example),
      join(scratch, example),
    );
    // Opt in to real downloads into an empty cache, then compare offline hits.
    const cache = online ? join(scratch, 'node-cache') : '--check-only';
    execFileSync(process.execPath, [example, cache], {
      cwd: scratch,
      stdio: 'inherit',
    });
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
