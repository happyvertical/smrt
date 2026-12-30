import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  NODE_PINS_PACKAGE_PATH,
  TAURI_CLI_VERSION,
  WRAPPER_SIGNING_TOOLS,
  WRAPPER_TOOLS,
  WRAPPER_WINDOWS_TOOLS,
} from './constants.js';

/**
 * Structure of the reusable consumer workflow (smrt#4965). Text based on
 * purpose: no YAML dependency, and the checks are about where a secret may
 * appear, which is a property of the file's layout.
 */
const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const repoRoot = resolve(packageDir, '..', '..');
const text = readFileSync(
  join(repoRoot, '.github/workflows/desktop-consumer-build.yml'),
  'utf8',
);
const preflightSource = readFileSync(
  join(packageDir, 'wrapper/scripts/release-preflight.mjs'),
  'utf8',
);
const windowsSource = readFileSync(
  join(packageDir, 'wrapper/scripts/release-windows.mjs'),
  'utf8',
);

interface Step {
  name: string;
  body: string;
}
interface Job {
  id: string;
  body: string;
  steps: Step[];
}

const jobsText = text.slice(text.indexOf('\njobs:\n') + '\njobs:\n'.length);
const jobs: Job[] = jobsText
  .split(/^(?= {2}[a-z][a-z-]*:\n)/m)
  .filter((chunk) => /^ {2}[a-z][a-z-]*:\n/.test(chunk))
  .map((chunk) => {
    const id = /^ {2}([a-z][a-z-]*):/.exec(chunk)?.[1] ?? '';
    const parts = chunk.split(/^(?= {6}- name: )/m);
    const steps = parts.slice(1).map((part) => ({
      name: /- name: (.*)/.exec(part)?.[1] ?? '',
      body: part,
    }));
    return { id, body: chunk, steps };
  });
const job = (id: string): Job => {
  const found = jobs.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no job ${id}`);
  return found;
};

const SECRETS = [
  'APPLE_CERTIFICATE',
  'APPLE_CERTIFICATE_PASSWORD',
  'APPLE_SIGNING_IDENTITY',
  'APPLE_ID',
  'APPLE_PASSWORD',
  'APPLE_TEAM_ID',
  'TAURI_SIGNING_PRIVATE_KEY',
  'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
];
const WINDOWS_SECRETS = [
  'AZURE_TENANT_ID',
  'AZURE_CLIENT_ID',
  'AZURE_SUBSCRIPTION_ID',
  'AZURE_SIGNING_ENDPOINT',
  'AZURE_SIGNING_ACCOUNT',
  'AZURE_SIGNING_CERT_PROFILE',
];
const WINDOWS_JOBS = ['sign-windows-binaries', 'sign-windows'];
const secretNames = (body: string) =>
  [...body.matchAll(/\$\{\{\s*secrets\.([A-Z_]+)\s*\}\}/g)].map((m) => m[1]);
const nonComment = (body: string) =>
  body
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');

const plan = (env: Record<string, string>) => {
  const script = /node --input-type=module -e '\n([\s\S]*?)\n {10}'/.exec(
    job('plan').body,
  )?.[1];
  if (!script) throw new Error('no inline plan script');
  const dir = mkdtempSync(join(tmpdir(), 'plan-'));
  const out = join(dir, 'out');
  try {
    writeFileSync(out, '');
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', script],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          APP_DIR: '.',
          TARGETS: 'aarch64-apple-darwin',
          BRIDGE_PATH:
            'node_modules/@happyvertical/smrt-app-cli/dist/bin/smrt-mcp-bridge.mjs',
          DESKTOP_VERSION: '',
          RELEASE: 'false',
          USE_MANUAL_RELEASE_ENVIRONMENT: 'false',
          GITHUB_OUTPUT: out,
          ...env,
        },
      },
    );
    const outputs = new URLSearchParams(
      readFileSync(out, 'utf8').trimEnd().replaceAll('\n', '&'),
    );
    return { status: result.status, stderr: result.stderr, outputs };
  } finally {
    rmSync(dir, { recursive: true });
  }
};

describe('consumer app build selection', () => {
  it('defaults to SMRT build and opts in to one fixed caller script before bundling', () => {
    expect(text).toMatch(
      /^ {6}use_package_build_script:\n {8}description: >-\n(?: {10}[^\n]+\n)+ {8}type: boolean\n {8}default: false$/m,
    );
    const build = job('build');
    const standard = build.steps.find((step) => step.name === 'Build the app');
    const script = build.steps.find(
      (step) => step.name === "Build the app with the caller's package script",
    );
    expect(standard?.body).toContain(
      `if: \${{ !inputs.use_package_build_script }}`,
    );
    expect(standard?.body).toContain(
      'run: pnpm --dir "$APP_DIR" exec smrt app build',
    );
    expect(script?.body).toContain('if: inputs.use_package_build_script');
    expect(script?.body).toContain(`APP_DIR: \${{ inputs.app_dir }}`);
    const command = script?.body.split('        run: >-\n')[1]?.trim();
    expect(command?.replace(/\s+/g, ' ')).toBe(
      'pnpm --dir "$APP_DIR" --config.verify-deps-before-run=false --config.enable-pre-post-scripts=false run build',
    );
    expect(build.body.indexOf(script?.body ?? '')).toBeLessThan(
      build.body.indexOf('- name: Bundle the runtime'),
    );
    for (const other of jobs.filter((candidate) => candidate !== build)) {
      expect(other.body).not.toContain('use_package_build_script');
    }
  });
});

describe('the consumer workflow keeps secret custody (smrt#4965)', () => {
  it.each([
    'desktop-consumer-build',
    'desktop-release',
  ])('restores verified macOS helpers before importing the certificate in %s', (name) => {
    const workflow = readFileSync(
      join(repoRoot, '.github/workflows', name + '.yml'),
      'utf8',
    );
    const start = workflow.indexOf(
      '- name: Re-verify the bundle and read the product identity',
    );
    const end = workflow.indexOf(
      '- name: Import the signing certificate (macOS)',
      start,
    );
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const step = workflow.slice(start, end);
    expect(step).toContain('--restore-macos-helpers "$UNSIGNED_DIR"');
    expect(step).toContain('--write-overlay "$OVERLAY_FILE" "$@"');
  });

  it('rejects a legacy feed tool before handing off any signing tools', () => {
    const tools = job('tools');
    const guard = tools.steps.find(
      (step) => step.name === 'Check the packaged release feed guard',
    );
    if (!guard) throw new Error('no release feed guard step');
    const script =
      /if ! node --input-type=module -e '\n([\s\S]*?)\n {10}'/.exec(
        guard.body,
      )?.[1];
    if (!script) throw new Error('no inline feed guard capability check');
    expect(tools.body.indexOf(guard.body)).toBeLessThan(
      tools.body.indexOf('- name: Compute the release tools digest'),
    );
    expect(guard.body).toContain('pin a version that does.');
    expect(guard.body).toMatch(/exit 1\s+fi/);

    const scripts = join(packageDir, 'wrapper', 'scripts');
    const dir = mkdtempSync(join(tmpdir(), 'release-feed-compat-'));
    try {
      const legacy = join(dir, 'release-feed.mjs');
      writeFileSync(legacy, 'export function assembleFeed() {}\n');
      const check = (feed: string) =>
        spawnSync(process.execPath, ['--input-type=module', '-e', script], {
          env: { ...process.env, RELEASE_FEED_TOOL: feed },
        });
      expect(check(legacy).status).toBe(1);
      expect(check(join(scripts, 'release-feed.mjs')).status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('has the jobs plan, release-preflight, build, sign, the Windows legs and publish', () => {
    expect(jobs.map((j) => j.id)).toEqual([
      'plan',
      'tools',
      'release-preflight',
      'build',
      'smoke-windows-arm',
      'sign',
      'sign-windows-binaries',
      'repack-windows',
      'sign-windows',
      'publish',
    ]);
  });

  it('declares exactly the secrets the preflight requires', () => {
    const declared = [
      ...text.matchAll(/^ {6}([A-Z_]+):\n {8}required: false/gm),
    ]
      .map((m) => m[1])
      .sort();
    const required = [
      ...(
        /REQUIRED_SECRETS = Object\.freeze\(\[([^\]]*)\]/.exec(
          preflightSource,
        )?.[1] ?? ''
      ).matchAll(/'([A-Z_]+)'/g),
    ]
      .map((m) => m[1])
      .sort();
    expect(declared).toEqual([...SECRETS, ...WINDOWS_SECRETS].sort());
    expect(required).toEqual([...SECRETS].sort());
    // the Windows inputs are checked by their own script, by the same names
    const windowsRequired = [
      ...(
        /WINDOWS_SECRETS = Object\.freeze\(\[([^\]]*)\]/.exec(
          windowsSource,
        )?.[1] ?? ''
      ).matchAll(/'([A-Z_]+)'/g),
    ].map((m) => m[1]);
    expect(windowsRequired.sort()).toEqual([...WINDOWS_SECRETS].sort());
  });

  it('reads a secret only in the named steps of the preflight and sign jobs', () => {
    const allowed: Record<string, Record<string, string[]>> = {
      'release-preflight': {
        'Check secrets and product inputs': SECRETS,
        'Check the Windows signing secrets': WINDOWS_SECRETS,
      },
      'sign-windows-binaries': {
        'Log in to Azure (OIDC)': [
          'AZURE_CLIENT_ID',
          'AZURE_TENANT_ID',
          'AZURE_SUBSCRIPTION_ID',
        ],
        'Sign the relayed binaries': [
          'AZURE_SIGNING_ENDPOINT',
          'AZURE_SIGNING_ACCOUNT',
          'AZURE_SIGNING_CERT_PROFILE',
        ],
      },
      'sign-windows': {
        'Log in to Azure (OIDC)': [
          'AZURE_CLIENT_ID',
          'AZURE_TENANT_ID',
          'AZURE_SUBSCRIPTION_ID',
        ],
        'Sign the installer': [
          'AZURE_SIGNING_ENDPOINT',
          'AZURE_SIGNING_ACCOUNT',
          'AZURE_SIGNING_CERT_PROFILE',
        ],
        'Sign the updater payload': [
          'TAURI_SIGNING_PRIVATE_KEY',
          'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
        ],
      },
      sign: {
        'Import the signing certificate (macOS)': [
          'APPLE_CERTIFICATE',
          'APPLE_CERTIFICATE_PASSWORD',
        ],
        'Sign and notarize (macOS)': [
          'APPLE_SIGNING_IDENTITY',
          'APPLE_ID',
          'APPLE_PASSWORD',
          'APPLE_TEAM_ID',
        ],
        'Sign the updater payload': [
          'TAURI_SIGNING_PRIVATE_KEY',
          'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
        ],
      },
    };
    for (const j of jobs) {
      // job-level env, matrix, if and permissions never carry a secret
      const head = j.body.slice(
        0,
        j.steps[0] ? j.body.indexOf(j.steps[0].body) : undefined,
      );
      expect(secretNames(head), `${j.id} header`).toEqual([]);
      for (const step of j.steps) {
        const expected = allowed[j.id]?.[step.name] ?? [];
        expect(secretNames(step.body).sort(), `${j.id}: ${step.name}`).toEqual(
          [...expected].sort(),
        );
        // always in the step's own env mapping, never inline in a script
        for (const name of expected) {
          // an action's `with:` input, or a script step's own env mapping:
          // never inline in a script
          expect(step.body).toMatch(
            new RegExp(
              `^ {10}[A-Za-z_-]+: \\$\\{\\{ secrets\\.${name} \\}\\}$`,
              'm',
            ),
          );
          if (!/^ {8}uses:/m.test(step.body)) {
            expect(step.body).toContain(`${name}: \${{ secrets.${name} }}`);
          }
        }
      }
    }
    expect(secretNames(text.slice(0, text.indexOf('\njobs:\n')))).toEqual([]);
  });

  it('never installs, builds or runs caller code in the sign job', () => {
    const sign = job('sign');
    const code = nonComment(sign.body);
    for (const forbidden of [
      /\bcargo\b/,
      /\brustup\b/,
      /\bsmrt\b\s+(app|desktop)/,
      /tauri\s+build/,
      /pnpm[^\n]*\bbuild\b/,
      /actions\/cache/,
    ]) {
      expect(code).not.toMatch(forbidden);
    }
    // nothing is installed or downloaded after the first secret step
    const first = sign.steps.findIndex((s) => secretNames(s.body).length > 0);
    expect(first).toBeGreaterThan(0);
    for (const step of sign.steps.slice(first)) {
      expect(nonComment(step.body), step.name).not.toMatch(
        /\b(npm|pnpm)\s+(ci|install|i)\b|actions\/setup-|download-artifact/,
      );
    }
    // the cleanup is the last step and always runs
    const last = sign.steps[sign.steps.length - 1];
    expect(last?.body).toMatch(/if: always\(\)/);
    expect(last?.body).toContain('security delete-keychain');
  });

  it('keeps the unsigned build and the plan free of secrets, environments and writes', () => {
    for (const id of ['plan', 'build']) {
      const body = nonComment(job(id).body);
      expect(body, id).not.toMatch(/\benvironment:/);
      expect(body, id).not.toMatch(/contents:\s*write/);
      expect(body, id).not.toContain('secrets.');
    }
    expect(job('build').body).not.toMatch(/\bGH_TOKEN\b|github\.token/);
  });

  it('isolates native launch in a disposable hosted Mac Keychain', () => {
    const installer = job('build').steps.find(
      (step) =>
        step.name === 'Build the unsigned installer and run the launch smoke',
    )?.body;
    expect(installer).toContain(
      "runner.os == 'macOS' && runner.environment == 'github-hosted'",
    );
    expect(installer).toContain('[ "$SMOKE" = "true" ]; then');
    expect(installer).toContain('mktemp -d "$RUNNER_TEMP/smoke.XXXXXXXX"');
    expect(installer).toMatch(
      /security create-keychain[^\n]+\n +trap 'security delete-keychain "\$smoke_keychain"' EXIT/,
    );
    expect(installer).toContain(
      'security unlock-keychain -p "$smoke_password" "$smoke_keychain"',
    );
    expect(installer).toContain(
      'security list-keychains -d user -s "$smoke_keychain"',
    );
    expect(installer).toContain(
      'security default-keychain -d user -s "$smoke_keychain"',
    );
    expect(installer).not.toContain('SMRT_DESKTOP_KEYCHAIN');
  });

  it('pins an SDK with Foundation Models in only the opt-in Apple silicon installer step', () => {
    const installer = job('build').steps.find(
      (step) =>
        step.name === 'Build the unsigned installer and run the launch smoke',
    )?.body;
    expect(installer).toContain('if [ "$TARGET" = "aarch64-apple-darwin" ] &&');
    expect(installer).toContain('config.appleFoundationModels === true');
    expect(installer).toContain(
      '-- "$APP_DIR/smrt-desktop.json"; then\n            export DEVELOPER_DIR=/Applications/Xcode_26.2.app/Contents/Developer',
    );
    expect(text.match(/DEVELOPER_DIR=/g)).toHaveLength(1);
  });

  it('writes contents only in the publish job, which holds no secret', () => {
    for (const j of jobs) {
      const writes = /contents:\s*write/.test(nonComment(j.body));
      expect(writes, j.id).toBe(j.id === 'publish');
    }
    expect(secretNames(job('publish').body)).toEqual([]);
    expect(job('publish').body).toMatch(
      /needs: \[plan, tools, sign, sign-windows\]/,
    );
  });

  it('defaults to desktop-release and only opts into the fixed manual environment', () => {
    expect(text).toMatch(
      /^ {6}use_manual_release_environment:\n {8}description: >-\n(?: {10}[^\n]+\n)+ {8}type: boolean\n {8}default: false$/m,
    );
    expect(job('plan').body).toContain(
      'USE_MANUAL_RELEASE_ENVIRONMENT: ${{ inputs.use_manual_release_environment }}',
    );
    expect(job('plan').body).toContain(
      'release_environment: ${{ steps.plan.outputs.release_environment }}',
    );
    for (const [input, expected] of [
      ['false', 'desktop-release'],
      ['true', 'desktop-release-manual'],
    ] as const) {
      const result = plan({
        RELEASE: 'true',
        USE_MANUAL_RELEASE_ENVIRONMENT: input,
      });
      expect(result.status).toBe(0);
      expect(result.outputs.get('release_environment')).toBe(expected);
    }
    const invalid = plan({ USE_MANUAL_RELEASE_ENVIRONMENT: 'production' });
    expect(invalid.status).toBe(1);
    expect(invalid.outputs.has('release_environment')).toBe(false);
  });

  it('uses the planned environment for every protected job on releases only', () => {
    for (const id of [
      'release-preflight',
      'sign',
      ...WINDOWS_JOBS,
      'publish',
    ]) {
      expect(job(id).body, id).toContain(
        '    environment: ${{ needs.plan.outputs.release_environment }}',
      );
      expect(job(id).body, id).toMatch(/inputs\.release/);
    }
    // the Windows legs are a Windows release only
    for (const id of [...WINDOWS_JOBS, 'repack-windows']) {
      expect(job(id).body, id).toContain(
        "if: inputs.release && needs.plan.outputs.windows == 'true'",
      );
    }
    // nothing builds before the preflight passed, and a failed one stops it
    const build = job('build').body;
    expect(build).toContain('needs: [plan, release-preflight]');
    expect(build).toContain("needs.release-preflight.result == 'success'");
    expect(build).toContain("needs.release-preflight.result == 'skipped'");
    expect(job('sign').body).toContain(
      'needs: [plan, tools, release-preflight, build]',
    );
    expect(text).not.toMatch(/continue-on-error/);
  });

  it('is fail-closed: no unsigned-release switch and the pins are required', () => {
    expect(text).not.toMatch(/unsigned_release|skip_sign|allow_unsigned/i);
    expect(job('build').body).toContain('--require-verified-pins');
    expect(job('release-preflight').body).toContain('--secrets');
  });

  it('resolves every release script from the installed package', () => {
    const code = nonComment(text);
    expect(code).not.toMatch(/packages\/smrt-desktop|WRAPPER_DIR|\.github\//);
    for (const id of [
      'release-preflight',
      'sign',
      ...WINDOWS_JOBS,
      'publish',
    ]) {
      const body = job(id).body;
      expect(body, id).toContain('Download the release tools');
      expect(body, id).toContain(
        'artifact-ids: ${{ needs.tools.outputs.artifact_id }}',
      );
      for (const script of body.matchAll(
        /node "\$[A-Z_]+\/wrapper\/scripts\/([a-z-]+\.mjs)"/g,
      )) {
        expect(body).toContain(`"$DESKTOP_PKG/wrapper/scripts/${script[1]}"`);
      }
    }
    expect(code).not.toMatch(/node "[^$"][^"]*\.mjs"/);
  });

  it('archives the unsigned installer without a Windows drive letter in the tar arguments', () => {
    const step = job('build').steps.find(
      (candidate) => candidate.name === 'Archive the unsigned installer',
    );
    expect(step?.body).toContain('working-directory: ${{ runner.temp }}');
    expect(step?.body).toContain('run: tar -C installer -cf installer.tar .');
  });

  it('hops the bundle and the unsigned output as directories, never archives', () => {
    const build = job('build');
    const hops = build.steps.filter((s) =>
      /name: desktop-(bundle|unsigned)-/.test(s.body),
    );
    expect(hops).toHaveLength(2);
    for (const step of hops) {
      expect(step.body).toContain('if: inputs.release');
      expect(step.body).not.toMatch(/\.tar\b/);
    }
    const sign = job('sign').body;
    expect(sign).toContain('name: desktop-bundle-${{ matrix.target }}');
    expect(sign).toContain('name: desktop-unsigned-${{ matrix.target }}');
    expect(nonComment(sign)).not.toMatch(/\btar\s+-x|unzip/);
  });

  it('installs the signing CLI from the packaged lockfile with scripts off', () => {
    const step = job('sign').steps.find(
      (s) => s.name === 'Install the locked Tauri CLI',
    );
    expect(step?.body).toContain('npm ci --ignore-scripts');
    expect(step?.body).toContain('signing-tools/package-lock.json');
    expect(secretNames(step?.body ?? '')).toEqual([]);
  });

  it('locks the packaged signing CLI to the pinned Tauri CLI version', () => {
    const dir = join(packageDir, 'wrapper/signing-tools');
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const lock = JSON.parse(
      readFileSync(join(dir, 'package-lock.json'), 'utf8'),
    );
    expect(pkg.dependencies).toEqual({ '@tauri-apps/cli': TAURI_CLI_VERSION });
    expect(lock.packages['node_modules/@tauri-apps/cli'].version).toBe(
      TAURI_CLI_VERSION,
    );
  });

  it('installs nothing of the caller in any job that has an environment', () => {
    const withEnvironment = jobs.filter((j) =>
      /^ {4}environment:/m.test(j.body),
    );
    expect(withEnvironment.map((j) => j.id)).toEqual([
      'release-preflight',
      'sign',
      ...WINDOWS_JOBS,
      'publish',
    ]);
    for (const j of withEnvironment) {
      const code = nonComment(j.body);
      // no pnpm, no pnpmfile, no caller lockfile install: the packaged tools
      // arrive as an artifact from the no-environment `tools` job
      expect(code, j.id).not.toMatch(/\bpnpm\b/);
      expect(code, j.id).not.toMatch(/\bnpm\s+(install|i|exec|run|x)\b|npx\b/);
      expect(code, j.id).not.toContain('pnpm-lock');
      // the one npm call is the locked, script-less signing CLI install
      for (const call of code.matchAll(/\bnpm\s+ci\b[^\n]*/g)) {
        expect(['sign', 'sign-windows']).toContain(j.id);
        expect(call[0]).toContain('--ignore-scripts');
        expect(code).toContain(
          '(cd "$SIGNING_TOOLS" && npm ci --ignore-scripts',
        );
      }
    }
    // the caller's install happens only in the environment-free tools job
    const tools = job('tools');
    expect(tools.body).not.toMatch(/\benvironment:/);
    expect(tools.body).not.toContain('secrets.');
    expect(tools.body).toMatch(/permissions:\n {6}contents: read\n/);
    expect(tools.body).toContain('install --frozen-lockfile --ignore-scripts');
  });

  it('hands over exactly the packaged tools the legs run', () => {
    const body = job('tools').body;
    for (const file of [
      ...WRAPPER_TOOLS,
      ...WRAPPER_WINDOWS_TOOLS,
      'scripts/sign-relay.mjs',
      ...WRAPPER_SIGNING_TOOLS,
    ]) {
      expect(body, file).toContain(file.split('/').pop() as string);
    }
    // Windows tools are collected only for a Windows release
    expect(
      job('tools').steps.find(
        (s) => s.name === 'Collect the Windows release tools',
      )?.body,
    ).toContain("if: needs.plan.outputs.windows == 'true'");
    expect(body).toContain(NODE_PINS_PACKAGE_PATH);
    expect(WRAPPER_TOOLS).toContain('scripts/release-environment.mjs');
    // every script an environment job runs is one of the handed-over files
    for (const id of [
      'release-preflight',
      'sign',
      ...WINDOWS_JOBS,
      'publish',
    ]) {
      for (const m of job(id).body.matchAll(
        /\$DESKTOP_PKG\/wrapper\/scripts\/([a-z-]+\.mjs)/g,
      )) {
        expect([...WRAPPER_TOOLS, ...WRAPPER_WINDOWS_TOOLS], m[1]).toContain(
          `scripts/${m[1]}`,
        );
      }
    }
  });

  it('checks the environment protection in the preflight with actions: read', () => {
    const preflight = job('release-preflight');
    expect(preflight.body).toMatch(
      /permissions:\n {6}contents: read\n {6}actions: read\n/,
    );
    const step = preflight.steps.find(
      (s) => s.name === 'Verify the environment is protected',
    );
    expect(step?.body).toContain('release-environment.mjs');
    expect(step?.body).toContain(
      'RELEASE_ENVIRONMENT: ${{ needs.plan.outputs.release_environment }}',
    );
    expect(step?.body).toContain('--environment "$RELEASE_ENVIRONMENT"');
    expect(step?.body).toContain('--branch "$BRANCH"');
    expect(step?.body).toContain('default_branch');
    expect(secretNames(step?.body ?? '')).toEqual([]);
    // it runs before the secrets step
    const names = preflight.steps.map((s) => s.name);
    expect(names.indexOf('Verify the environment is protected')).toBeLessThan(
      names.indexOf('Check secrets and product inputs'),
    );
  });

  it('serializes publishing without cancelling a publish in flight', () => {
    const body = job('publish').body;
    expect(body).toMatch(/concurrency:\n {6}group: desktop-release-publish-/);
    expect(body).toMatch(/cancel-in-progress: false/);
    expect(text).not.toMatch(/cancel-in-progress: true/);
  });

  it('publishes the planner-normalized targets', () => {
    expect(job('plan').body).toContain(
      'targets: ${{ steps.plan.outputs.targets }}',
    );
    expect(job('plan').body).toContain('"targets=" + targets.join(",")');
    const publish = job('publish').body;
    expect(publish).toContain('TARGETS: ${{ needs.plan.outputs.targets }}');
    expect(publish).not.toContain('inputs.targets');
  });

  it('refuses a missing bridge_path and takes a scoped node_modules path', () => {
    expect(plan({}).status).toBe(0);
    expect(plan({ BRIDGE_PATH: '' }).status).toBe(1);
    for (const BRIDGE_PATH of ['../x.mjs', '/x.mjs', 'a b.mjs', '$(id).mjs']) {
      expect(plan({ BRIDGE_PATH }).status, BRIDGE_PATH).toBe(1);
    }
  });

  it('plans native Windows x64 smoke alongside macOS and Linux for unsigned builds', () => {
    const targets =
      'aarch64-apple-darwin,x86_64-unknown-linux-gnu,x86_64-pc-windows-gnu';
    const result = plan({ TARGETS: targets });
    expect(result.status, result.stderr).toBe(0);
    expect(result.outputs.get('targets')).toBe(targets);
    expect(JSON.parse(result.outputs.get('matrix') ?? '')).toEqual({
      include: [
        { target: 'aarch64-apple-darwin', runner: 'macos-15', smoke: true },
        {
          target: 'x86_64-unknown-linux-gnu',
          runner: 'ubuntu-latest',
          smoke: true,
        },
        {
          target: 'x86_64-pc-windows-gnu',
          runner: 'windows-latest',
          smoke: true,
        },
      ],
    });
    expect(result.outputs.get('sign_matrix')).toBe('{"include":[]}');
    const arm = plan({
      TARGETS: 'aarch64-unknown-linux-gnu',
    });
    expect(arm.status, arm.stderr).toBe(0);
    expect(JSON.parse(arm.outputs.get('matrix') ?? '')).toEqual({
      include: [
        {
          target: 'aarch64-unknown-linux-gnu',
          runner: 'ubuntu-24.04-arm',
          smoke: true,
        },
      ],
    });
    expect(plan({ TARGETS: 'unsupported' }).status).toBe(1);
    expect(
      plan({ TARGETS: 'x86_64-pc-windows-gnu,x86_64-pc-windows-gnu' }).status,
    ).toBe(1);
    for (const TARGETS of [
      'x86_64-pc-windows-msvc',
      'aarch64-pc-windows-msvc',
      'aarch64-pc-windows-gnu',
    ]) {
      const refused = plan({ TARGETS });
      expect(refused.status, TARGETS).toBe(1);
      expect(refused.stderr).toContain(
        'only x86_64-pc-windows-gnu and aarch64-pc-windows-gnullvm',
      );
    }
  });

  it('builds Windows ARM64 on Linux and launches it in its own job', () => {
    const TARGETS = 'aarch64-pc-windows-gnullvm';
    const unsigned = plan({ TARGETS });
    expect(unsigned.status, unsigned.stderr).toBe(0);
    expect(JSON.parse(unsigned.outputs.get('matrix') ?? '')).toEqual({
      include: [{ target: TARGETS, runner: 'ubuntu-latest', smoke: false }],
    });
    expect(unsigned.outputs.get('windows_arm64_smoke')).toBe('true');
    expect(
      plan({ TARGETS: 'x86_64-pc-windows-gnu' }).outputs.get(
        'windows_arm64_smoke',
      ),
    ).toBe('false');
    const release = plan({
      TARGETS: `aarch64-apple-darwin,x86_64-pc-windows-gnu,${TARGETS}`,
      RELEASE: 'true',
    });
    expect(release.status, release.stderr).toBe(0);
    expect(release.outputs.get('windows_arm64_smoke')).toBe('false');
    expect(JSON.parse(release.outputs.get('windows_matrix') ?? '')).toEqual({
      include: [
        { target: 'x86_64-pc-windows-gnu', runner: 'windows-latest' },
        { target: TARGETS, runner: 'ubuntu-latest' },
      ],
    });

    // Both jobs that compile it get the same pinned toolchain.
    const toolchain = (id: string) =>
      job(id).steps.find((step) => step.name === 'Set up LLVM MinGW and NSIS')
        ?.body;
    expect(toolchain('build')).toContain('sha256sum --check');
    expect(toolchain('repack-windows')).toBe(toolchain('build'));
    // The smoke gets everything as one artifact and builds nothing.
    const smoke = job('smoke-windows-arm').body.replace(/^ *#.*$/gm, '');
    expect(smoke).toContain('runs-on: windows-11-arm');
    expect(smoke).toContain('--installed');
    expect(smoke).toContain("'/S'");
    expect(smoke).not.toMatch(/checkout|cargo|rustup|pnpm|secrets\./);
  });

  it('plans a Windows release only alongside a macOS or Linux target', () => {
    const windowsOnly = plan({
      TARGETS: 'x86_64-pc-windows-gnu',
      RELEASE: 'true',
    });
    expect(windowsOnly.status).toBe(1);
    expect(windowsOnly.stderr).toContain(
      'A Windows release needs a macOS or Linux target alongside it',
    );
    expect([...windowsOnly.outputs]).toEqual([]);
    const mixed = plan({
      TARGETS: 'aarch64-apple-darwin,x86_64-pc-windows-gnu',
      RELEASE: 'true',
    });
    expect(mixed.status, mixed.stderr).toBe(0);
    expect(mixed.outputs.get('windows')).toBe('true');
    // the Windows leg has its own jobs; the generic signing matrix omits it
    expect(JSON.parse(mixed.outputs.get('sign_matrix') ?? '')).toEqual({
      include: [{ target: 'aarch64-apple-darwin', runner: 'macos-15' }],
    });
    expect(mixed.outputs.get('targets')).toBe(
      'aarch64-apple-darwin,x86_64-pc-windows-gnu',
    );
    // unsigned builds and Windows-free releases never plan a Windows leg
    expect(
      plan({ TARGETS: 'x86_64-pc-windows-gnu' }).outputs.get('windows'),
    ).toBe('false');
    expect(
      plan({ TARGETS: 'aarch64-apple-darwin', RELEASE: 'true' }).outputs.get(
        'windows',
      ),
    ).toBe('false');
  });

  it('isolates the Windows release target and repacks it on its own runner', () => {
    const result = plan({
      TARGETS: 'aarch64-unknown-linux-gnu,x86_64-pc-windows-gnu',
      RELEASE: 'true',
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.outputs.get('windows_matrix') ?? '')).toEqual({
      include: [{ target: 'x86_64-pc-windows-gnu', runner: 'windows-latest' }],
    });
    expect(JSON.parse(result.outputs.get('sign_matrix') ?? '')).toEqual({
      include: [
        {
          target: 'aarch64-unknown-linux-gnu',
          runner: 'ubuntu-24.04-arm',
          installer_dir: 'deb',
        },
      ],
    });
    for (const id of [
      'sign-windows-binaries',
      'repack-windows',
      'sign-windows',
    ]) {
      expect(job(id).body).toContain(
        'fromJSON(needs.plan.outputs.windows_matrix)',
      );
    }
    const suffix = '-${{ matrix.target }}';
    expect(job('build').body).toContain('desktop-pe-record' + suffix);
    expect(job('sign-windows-binaries').body).toContain(
      'desktop-pe-record' + suffix,
    );
    expect(job('sign-windows-binaries').body).toContain(
      'desktop-pe-signed' + suffix,
    );
    expect(job('repack-windows').body).toContain('desktop-pe-signed' + suffix);
    expect(job('repack-windows').body).toContain('desktop-repacked' + suffix);
    expect(job('sign-windows').body).toContain('desktop-repacked' + suffix);
  });

  it('limits the hardened runtime JIT entitlement to the verified macOS Node sidecar', () => {
    const sign = job('sign').body;
    expect(sign).toContain('o.bundle.externalBin[0].split("/").pop()');
    expect(sign).toContain('node="$app/Contents/MacOS/$NODE_SIDECAR"');
    expect(sign).toContain('test -f "$node"');
    expect(sign).toContain('<key>com.apple.security.cs.allow-jit</key>');
    expect(sign).toContain('if [ "$file" = "$node" ]; then');
    expect(sign).toContain('sign "$file" --entitlements "$node_entitlements"');
    expect(sign).toContain('elif file -b "$file" | grep -q \'Mach-O\'; then');
  });

  it('keeps the macOS and Linux signing matrix for release requests', () => {
    const result = plan({
      TARGETS:
        'aarch64-apple-darwin,x86_64-apple-darwin,x86_64-unknown-linux-gnu',
      RELEASE: 'true',
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.outputs.get('sign_matrix') ?? '')).toEqual({
      include: [
        { target: 'aarch64-apple-darwin', runner: 'macos-15' },
        { target: 'x86_64-apple-darwin', runner: 'macos-15' },
        {
          target: 'x86_64-unknown-linux-gnu',
          runner: 'ubuntu-latest',
          installer_dir: 'deb',
        },
      ],
    });
  });

  it('refuses an app without its own lockfile before installing', () => {
    for (const id of ['tools', 'build']) {
      const names = job(id).steps.map((step) => step.name);
      const guard = names.indexOf("Require the app's own lockfile");
      expect(guard, id).toBeGreaterThanOrEqual(0);
      expect(guard, id).toBeLessThan(
        names.findIndex(
          (name) =>
            name.startsWith('Install the ') &&
            !name.includes('system dependencies') &&
            !name.includes('pnpm and'),
        ),
      );
    }
  });

  it('signs and publishes only after every job they need succeeded', () => {
    // A status function (always, failure, !cancelled) in either condition
    // would let the leg run after a refused preflight.
    expect(job('sign').body.match(/^ {4}if: .*$/m)?.[0]).toBe(
      '    if: inputs.release',
    );
    // publish needs a status function only for the skippable Windows leg, and
    // names every result it accepts: a refused preflight skips `sign`, which
    // is not 'success'
    const publishIf = /^ {4}if: >-\n((?: {6}.*\n)+)/m.exec(
      job('publish').body,
    )?.[1];
    expect(publishIf).toContain("needs.tools.result == 'success'");
    expect(publishIf).toContain("needs.sign.result == 'success'");
    expect(publishIf).toContain("needs.sign-windows.result == 'success'");
    expect(publishIf).toContain('inputs.release');
    expect(publishIf).not.toMatch(/always\(\)|failure\(\)/);
  });

  it('says the bridge is required for a release', () => {
    const description =
      /bridge_path:\n {8}description: >-\n((?: {10}.*\n)+)/.exec(text)?.[1];
    expect(description).toMatch(/REQUIRED when release is true/);
    expect(description).not.toMatch(/Empty omits it\./);
  });

  it('verifies the downloaded release tools before any use of them', () => {
    expect(job('tools').body).toContain(
      'digest: ${{ steps.manifest.outputs.digest }}',
    );
    for (const id of [
      'release-preflight',
      'sign',
      ...WINDOWS_JOBS,
      'publish',
    ]) {
      const j = job(id);
      expect(j.body, id).toContain('needs: [');
      expect(j.body, id).toMatch(/needs: \[[^\]]*\btools\b/);
      const names = j.steps.map((step) => step.name);
      const download = names.indexOf('Download the release tools');
      // the verifier is the very next step: nothing runs between them
      expect(names[download + 1], id).toBe('Verify the release tools');
      const verify = j.steps[download + 1];
      expect(verify?.body, id).toContain(
        'EXPECTED_DIGEST: ${{ needs.tools.outputs.digest }}',
      );
      // inline, never a script out of the artifact; fails closed
      expect(nonComment(verify?.body ?? ''), id).not.toContain('DESKTOP_PKG');
      expect(verify?.body, id).toContain('process.exit(1)');
      expect(verify?.body, id).toContain('lstatSync');
      expect(verify?.body, id).toContain('.sort()');
      // no earlier step touches the tools, and DESKTOP_PKG is set after it
      for (const step of j.steps.slice(0, download + 2)) {
        expect(nonComment(step.body), `${id}: ${step.name}`).not.toMatch(
          /\$DESKTOP_PKG|\bDESKTOP_PKG=/,
        );
      }
      expect(names.indexOf('Point at the release tools')).toBe(download + 2);
    }
    // the manifest computation is the same code on both sides
    const digestCode = (body: string) =>
      /const files = \[\];[\s\S]*?const digest = [^\n]*\n/.exec(body)?.[0];
    const reference = digestCode(job('tools').body);
    expect(reference).toBeTruthy();
    for (const id of [
      'release-preflight',
      'sign',
      ...WINDOWS_JOBS,
      'publish',
    ]) {
      expect(digestCode(job(id).body), id).toBe(reference);
    }
  });

  describe('the inline release tools verifier', () => {
    const inlineScript = (step: Step | undefined) =>
      /node --input-type=module -e '\n([\s\S]*?)\n {10}' "\$RUNNER_TEMP\/release-tools"/.exec(
        step?.body ?? '',
      )?.[1] ?? '';
    const verifyStep = job('sign').steps.find(
      (step) => step.name === 'Verify the release tools',
    );
    const verifier = inlineScript(verifyStep);
    const producer = inlineScript(
      job('tools').steps.find(
        (step) => step.name === 'Compute the release tools digest',
      ),
    );
    const expectedDigest = (files: Record<string, string>) =>
      createHash('sha256')
        .update(
          JSON.stringify(
            Object.keys(files)
              .sort()
              .map((file) => [
                createHash('sha256')
                  .update(files[file] as string)
                  .digest('hex'),
                file,
              ]),
          ),
        )
        .digest('hex');
    const tree = (files: Record<string, string>) => {
      const dir = mkdtempSync(join(tmpdir(), 'tools-'));
      for (const [file, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), content);
      }
      return dir;
    };
    const verify = (dir: string, digest: string | undefined) =>
      spawnSync(
        process.execPath,
        ['--input-type=module', '-e', verifier, dir],
        {
          encoding: 'utf8',
          env: { ...process.env, EXPECTED_DIGEST: digest ?? '' },
        },
      ).status;
    const files = {
      'wrapper/scripts/release-feed.mjs': 'a',
      'wrapper/signing-tools/package.json': 'b',
      'src/bundler/node-pins.ts': 'c',
    };

    it('extracts and has no skip or continue-on-error', () => {
      expect(verifier).toContain('createHash');
      expect(verifyStep?.body).not.toMatch(/^ {8}if:/m);
      expect(verifyStep?.body).not.toContain('continue-on-error');
      for (const id of [
        'release-preflight',
        'sign',
        ...WINDOWS_JOBS,
        'publish',
      ]) {
        const j = job(id);
        const download = j.steps.find(
          (step) => step.name === 'Download the release tools',
        );
        const step = j.steps.find(
          (candidate) => candidate.name === 'Verify the release tools',
        );
        expect(download?.body, id).toContain(
          'path: ${{ runner.temp }}/release-tools',
        );
        expect(step?.body, id).toContain('"$RUNNER_TEMP/release-tools"');
        expect(step?.body, id).not.toMatch(/^ {8}if:|continue-on-error/m);
        expect(download?.body, id).toContain('digest-mismatch: error');
      }
    });

    it('agrees with the digest the tools job computes', () => {
      const dir = tree(files);
      const out = join(dir, '..', `out-${Date.now()}`);
      writeFileSync(out, '');
      const run = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', producer, dir],
        { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out } },
      );
      expect(run.status).toBe(0);
      expect(readFileSync(out, 'utf8').trim()).toBe(
        `digest=${expectedDigest(files)}`,
      );
      rmSync(out);
    });

    it('accepts the exact tree', () => {
      expect(verify(tree(files), expectedDigest(files))).toBe(0);
    });

    it('refuses a changed byte, an extra file and a missing file', () => {
      const digest = expectedDigest(files);
      expect(
        verify(tree({ ...files, 'src/bundler/node-pins.ts': 'x' }), digest),
      ).toBe(1);
      expect(verify(tree({ ...files, 'extra.mjs': 'a' }), digest)).toBe(1);
      const { 'src/bundler/node-pins.ts': _gone, ...fewer } = files;
      expect(verify(tree(fewer), digest)).toBe(1);
    });

    it('refuses a symlink and an empty directory', () => {
      const digest = expectedDigest(files);
      const linked = tree(files);
      symlinkSync('/etc/hosts', join(linked, 'link'));
      expect(verify(linked, digest)).toBe(1);
      expect(verify(mkdtempSync(join(tmpdir(), 'empty-')), digest)).toBe(1);
    });

    it('refuses a malformed or missing expected digest', () => {
      const dir = tree(files);
      for (const digest of [
        undefined,
        '',
        'abc',
        expectedDigest(files).toUpperCase(),
        `${expectedDigest(files)}\n`,
      ]) {
        expect(verify(dir, digest), String(digest)).toBe(1);
      }
    });
  });

  it('runs on hosted runners only, with no runner variable', () => {
    expect(text).not.toMatch(
      /DESKTOP_MACOS_SIGNING_RUNNER|self-hosted|\bvars\./,
    );
    expect(job('sign').body).toContain('runs-on: ${{ matrix.runner }}');
    expect(job('sign').body).not.toContain('fromJSON(matrix.runner)');
    for (const m of text.matchAll(/runner: "([^"]+)"/g)) {
      expect([
        'macos-15',
        'macos-15-intel',
        'ubuntu-latest',
        'ubuntu-24.04-arm',
        'windows-latest',
        'windows-11-arm',
      ]).toContain(m[1]);
    }
  });
});

describe('the Windows signing legs (smrt#5954)', () => {
  it('pins the Azure actions by full commit SHA and runs no cache or secret fallback', () => {
    for (const id of WINDOWS_JOBS) {
      for (const use of job(id).body.matchAll(
        /uses: (Azure\/[^\s]+|azure\/[^\s]+)/g,
      )) {
        expect(use[1], id).toMatch(/@[0-9a-f]{40}$/);
      }
    }
    expect(text).not.toMatch(/AZURE_CLIENT_SECRET|azure-client-secret/);
    for (const id of WINDOWS_JOBS) {
      const signSteps = job(id).steps.filter((s) =>
        s.body.includes('artifact-signing-action'),
      );
      expect(signSteps.length, id).toBeGreaterThan(0);
      for (const step of signSteps) {
        expect(step.body).toContain('cache-dependencies: false');
        expect(step.body).toContain('exclude-environment-credential: true');
        expect(step.body).toContain(
          'timestamp-rfc3161: http://timestamp.acs.microsoft.com',
        );
      }
    }
  });

  it('grants id-token only to the two environment jobs that sign', () => {
    for (const j of jobs) {
      const grants = /id-token:\s*write/.test(nonComment(j.body));
      expect(grants, j.id).toBe(WINDOWS_JOBS.includes(j.id));
    }
    // the caller must grant it too, and the header says so
    expect(text).toContain('id-token: write');
  });

  it('runs no cargo, no smrt and no install of the caller in the signing jobs', () => {
    for (const id of WINDOWS_JOBS) {
      const code = nonComment(job(id).body);
      for (const forbidden of [
        /\bcargo\b/,
        /\brustup\b/,
        /\bsmrt\b\s+(app|desktop)/,
        /tauri\s+build/,
        /pnpm/,
        /actions\/cache/,
      ]) {
        expect(code, id).not.toMatch(forbidden);
      }
      const last = job(id).steps[job(id).steps.length - 1];
      expect(last?.body, id).toMatch(/if: always\(\)/);
      expect(last?.body, id).toContain('az logout');
    }
  });

  it('keeps the repack and the recording build free of the identity', () => {
    for (const id of ['build', 'repack-windows']) {
      const body = nonComment(job(id).body);
      expect(body, id).not.toMatch(/\benvironment:|id-token|secrets\./);
    }
    const repack = job('repack-windows').body;
    expect(repack).toContain('needs: [plan, build, sign-windows-binaries]');
    expect(repack).toContain('--sign-relay apply');
    expect(job('build').body).toContain('--sign-relay record');
  });

  it('signs the binaries, then repackages, then signs the installer and the updater payload', () => {
    const names = (id: string) => job(id).steps.map((s) => s.name);
    const order = (id: string, ...steps: string[]) => {
      const at = steps.map((name) => names(id).indexOf(name));
      expect(
        at.every((i) => i >= 0),
        `${id}: ${steps.join(' < ')}`,
      ).toBe(true);
      expect([...at].sort((x, y) => x - y)).toEqual(at);
    };
    order(
      'sign-windows-binaries',
      'Verify the recorded binaries',
      'Log in to Azure (OIDC)',
      'Sign the relayed binaries',
      'Verify the signed binaries',
      'Upload the signed binaries',
    );
    order(
      'sign-windows',
      'Log in to Azure (OIDC)',
      'Sign the installer',
      'Verify the installer and every shipped executable',
      'Sign the updater payload',
      'Stage the leg output',
      'Upload the leg',
    );
    expect(job('sign-windows').body).toContain(
      'needs: [plan, tools, release-preflight, repack-windows]',
    );
    expect(job('sign-windows-binaries').body).toContain(
      'needs: [plan, tools, release-preflight, build]',
    );
    // a signature must be Valid and timestamped, with one signer
    const verify = job('sign-windows').steps.find((s) =>
      s.name.startsWith('Verify the installer'),
    );
    expect(verify?.body).toContain("-ne 'Valid'");
    expect(verify?.body).toContain('TimeStamperCertificate');
    expect(verify?.body).toContain('Get-AuthenticodeSignature');
  });

  it('refuses a Windows release whose signing inputs are missing, before anything builds', () => {
    const step = job('release-preflight').steps.find(
      (s) => s.name === 'Check the Windows signing secrets',
    );
    expect(step?.body).toContain("if: needs.plan.outputs.windows == 'true'");
    expect(step?.body).toContain('release-windows.mjs" check-secrets');
    const names = job('release-preflight').steps.map((s) => s.name);
    expect(names).toContain('Check the Windows signing secrets');
    expect(job('build').body).toContain('needs: [plan, release-preflight]');
  });
});
