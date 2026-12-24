import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * Both release workflows sign the macOS app themselves. The microphone
 * entitlement belongs to the app and to nothing it carries.
 */
const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const preflight = join(packageDir, 'wrapper/scripts/release-preflight.mjs');
const MAIN = 'smrt-desktop-wrapper';
const NESTED = [
  'MacOS/fixture-node',
  'Resources/helpers/speech-helper',
  'Resources/llama/libllama.dylib',
];
const WRITE = 'Write the app entitlements (macOS)';
const SIGN = 'Sign and notarize (macOS)';
const VERIFY = 'Verify the macOS signature and notarization tickets';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

describe.each([
  'desktop-consumer-build.yml',
  'desktop-release.yml',
])('macOS signing in %s', (file) => {
  const text = readFileSync(
    join(packageDir, '../../.github/workflows', file),
    'utf8',
  );
  const steps = text.split(/^(?= {6}- name: )/m).slice(1);
  const step = (name: string) => {
    const found = steps.filter((body) => body.includes(`- name: ${name}\n`));
    expect(found, name).toHaveLength(1);
    return found[0] as string;
  };
  const script = (name: string) =>
    (step(name).split(/^ {8}run: \|\n/m)[1] ?? '')
      .split('\n')
      .filter((line) => line === '' || line.startsWith(' '.repeat(10)))
      .map((line) => line.slice(10))
      .join('\n');

  it('writes the entitlements before the first secret and checks them after the last', () => {
    const at = (name: string) => steps.indexOf(step(name));
    expect(at(WRITE)).toBeLessThan(
      at('Import the signing certificate (macOS)'),
    );
    expect(at(SIGN)).toBeLessThan(at(VERIFY));
    expect(at(VERIFY)).toBeLessThan(
      steps.findIndex((body) => body.includes('- name: Upload the leg\n')),
    );
    for (const name of [WRITE, VERIFY]) {
      expect(step(name)).not.toContain('secrets.');
      expect(step(name)).toContain("if: runner.os == 'macOS'");
    }
    expect(script(VERIFY)).toContain('--signed-macos-app "$app"');
  });

  it.skipIf(process.platform !== 'darwin')(
    'gives the microphone to the app and to nothing inside it',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'macos-signing-'));
      dirs.push(temp);
      const app = join(temp, 'unsigned', 'Fixture App.app');
      const contents = join(app, 'Contents');
      for (const path of [`MacOS/${MAIN}`, ...NESTED]) {
        mkdirSync(dirname(join(contents, path)), { recursive: true });
        copyFileSync('/usr/bin/true', join(contents, path));
      }
      writeFileSync(
        join(contents, 'Info.plist'),
        `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>${MAIN}</string><key>CFBundleIdentifier</key><string>test.fixture</string><key>NSMicrophoneUsageDescription</key><string>To listen.</string></dict></plist>`,
      );
      // The step's own commands, signed ad hoc: no identity, keychain or
      // timestamp server.
      const bin = join(temp, 'bin');
      mkdirSync(bin);
      const log = join(temp, 'signed.log');
      writeFileSync(
        join(bin, 'codesign'),
        `#!/bin/bash
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --timestamp) ;;
    --keychain) shift ;;
    --sign) shift; args+=(--sign -); signing=1 ;;
    *) args+=("$1"); last="$1" ;;
  esac
  shift
done
if [ -n "\${signing:-}" ]; then echo "$last" >> "${log}"; fi
exec /usr/bin/codesign "\${args[@]}"
`,
        { mode: 0o755 },
      );
      const run = (commands: string) =>
        spawnSync('bash', ['-c', commands], {
          encoding: 'utf8',
          env: {
            PATH: `${bin}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH}`,
            RUNNER_TEMP: temp,
            UNSIGNED_DIR: join(temp, 'unsigned'),
            PRODUCT_NAME: 'Fixture App',
            // biome-ignore lint/style/useNamingConvention: the workflow's variable.
            NODE_SIDECAR: 'fixture-node',
            TARGET: 'aarch64-apple-darwin',
            APPLE_SIGNING_IDENTITY: 'fixture',
            DESKTOP_PKG: packageDir,
            WRAPPER_DIR: join(packageDir, 'wrapper'),
          },
        });
      const written = run(script(WRITE));
      expect(written.status, written.stderr).toBe(0);
      const [commands, rest] = script(SIGN).split(/^(?=zip=)/m);
      expect(rest).toBeTruthy();
      const signed = run(commands as string);
      expect(signed.status, signed.stderr).toBe(0);

      const checked = spawnSync(
        process.execPath,
        [preflight, '--signed-macos-app', app],
        { encoding: 'utf8' },
      );
      expect(checked.status, checked.stderr).toBe(0);
      const entitlements = (path: string) =>
        execFileSync(
          '/usr/bin/codesign',
          ['-d', '--entitlements', '-', '--xml', path],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
        );
      const microphone = 'com.apple.security.device.audio-input';
      expect(entitlements(app)).toContain(microphone);
      for (const path of NESTED)
        expect(entitlements(join(contents, path)), path).not.toContain(
          microphone,
        );
      // Only Node runs just-in-time code.
      const jit = 'com.apple.security.cs.allow-jit';
      expect(entitlements(join(contents, 'MacOS/fixture-node'))).toContain(jit);
      for (const path of [
        app,
        ...NESTED.slice(1).map((p) => join(contents, p)),
      ])
        expect(entitlements(path), path).not.toContain(jit);
      // Inside out: everything the app carries, then the app.
      const order = readFileSync(log, 'utf8').trim().split('\n');
      expect(order.at(-1)).toBe(app);
      expect(order.slice(0, -1).sort()).toEqual(
        NESTED.map((path) => join(contents, path)).sort(),
      );
      // Without the entitlements file nothing is signed.
      rmSync(join(temp, 'desktop-entitlements.plist'));
      writeFileSync(log, '');
      expect(run(commands as string).status).not.toBe(0);
      expect(readFileSync(log, 'utf8')).toBe('');
    },
  );
});
