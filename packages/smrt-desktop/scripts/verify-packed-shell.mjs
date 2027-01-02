// Build desktop, its three peers and smrt-web first. Load their actual tarballs
// without a registry. Link only declared supporting dependencies from pnpm.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const packages = resolve(import.meta.dirname, '../..');
const scratch = mkdtempSync(join(realpathSync(tmpdir()), 'desktop-shell-'));
const names = ['desktop', 'linux', 'macos', 'windows', 'web'];
const packageName = (name) => `@happyvertical/smrt-${name}`;

try {
  for (const name of names) {
    const cwd = join(packages, `smrt-${name}`);
    const [tarball] = JSON.parse(
      execFileSync(
        'npm',
        [
          'pack',
          '--offline',
          '--ignore-scripts',
          '--json',
          '--pack-destination',
          scratch,
        ],
        { cwd, encoding: 'utf8' },
      ),
    );
    assert.equal(tarball.name, packageName(name));
    const dest = join(scratch, 'node_modules', tarball.name);
    mkdirSync(dest, { recursive: true });
    execFileSync('tar', [
      '-xf',
      join(scratch, tarball.filename),
      '--strip-components=1',
      '-C',
      dest,
    ]);
    const manifest = JSON.parse(
      readFileSync(join(dest, 'package.json'), 'utf8'),
    );
    for (const dep of Object.keys(manifest.dependencies)) {
      if (names.map(packageName).includes(dep)) continue;
      // The desktop host and this synthetic product both use app-runtime.
      const link = join(
        dep === packageName('app-runtime') ? scratch : dest,
        'node_modules',
        dep,
      );
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(
        realpathSync(join(cwd, 'node_modules', dep)),
        link,
        'junction',
      );
    }
  }
  copyFileSync(
    join(import.meta.dirname, 'testing/shell.mjs'),
    join(scratch, 'shell.mjs'),
  );
  execFileSync(process.execPath, ['shell.mjs'], {
    cwd: scratch,
    env: { ...process.env, SMRT_DESKTOP_KEYCHAIN: '0' },
    stdio: 'inherit',
  });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
