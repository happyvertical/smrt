/**
 * `runBuild(plan, seams)`: `smrt desktop build` (smrt#4965).
 *
 * Stages, in order, each reported to `seams.onStage`:
 *
 *  1. `inputs`       the product configuration (`smrt-desktop.json`), the
 *                    runtime bundle (report, digest list, fragment), the
 *                    wrapper version against the package version, the Tauri
 *                    CLI version, the output directory.
 *  2. `materialize`  the packaged wrapper is copied into a scratch directory
 *                    beside the output. The installed package is never
 *                    written to.
 *  3. `stage_bundle` the digest-verified bundle files go to `binaries/` and
 *                    `resources/` (what `tauri.bundle.json` points at).
 *  4. `configure`    the product icons are copied in and one config overlay is
 *                    written from the product identity, the icons, the bundle
 *                    fragment and the product's updater configuration. Nothing here
 *                    defaults or generates an owner input.
 *  5. `tauri_build`  `tauri build --no-sign --target <triple> --config ...
 *                    -- --locked`: UNSIGNED. Signing is not part of this
 *                    command (see the README: the signed release path stays
 *                    in desktop-release.yml).
 *  6. `smoke`        optional: debug build of the wrapper plus
 *                    `launch-smoke.mjs` against the bundle (host target only).
 *  7. `collect`      the installer is moved to the output directory.
 *
 * Every external effect is a seam (`BuildSeams`): the filesystem, child
 * processes and the host description, so the pipeline runs offline in tests
 * with fakes and a test never starts tauri or cargo. A failure removes the
 * scratch directory and leaves the output path untouched (it is only written
 * in `collect`). Secrets: the child environment is an allowlist; no signing
 * variable and no token ever reaches tauri or cargo.
 */

import { createHash } from 'node:crypto';
import { join, posix, resolve } from 'node:path';
import { parseProductConfig } from '../bundler/product-config.js';
import {
  BUNDLE_FILES_FILENAME,
  BUNDLE_REPORT_FILENAME,
  type BundleReportV1,
  PACKAGE_EXECUTABLES,
  parseBundleReport,
} from '../bundler/report.js';
import {
  hostTargetTriple,
  isSupportedTarget,
  type TargetTriple,
} from '../bundler/targets.js';
import { parseStrictJson } from '../internal/strict-json.js';
import {
  MISSING_UPDATER_KEY_PLACEHOLDER,
  PRODUCT_ICON_DIR,
  SCRATCH_OVERLAY,
  TAURI_CLI_VERSION,
  WRAPPER_DIRS,
  WRAPPER_FILES,
  WRAPPER_SCRIPTS,
} from './constants.js';
import { BUILD_STAGES, BuildError, type BuildStage } from './errors.js';
import type { TargetInstallers } from './installer-target.js';

// ---------------------------------------------------------------------------
// Seams
// ---------------------------------------------------------------------------

export type EntryKind = 'file' | 'dir' | 'missing' | 'other';

/** The filesystem the build uses. `kind` is `lstat`-based: a symlink is `other`. */
export interface BuildFs {
  kind(path: string): Promise<EntryKind>;
  /** A regular file's bytes; refuses larger than `maxBytes`. */
  readFile(path: string, maxBytes: number): Promise<Uint8Array>;
  /** Entry names of a directory, sorted. */
  readdir(path: string): Promise<string[]>;
  mkdirp(path: string): Promise<void>;
  /** Creates a new file; never overwrites. */
  writeFile(path: string, data: Uint8Array, mode: number): Promise<void>;
  /** A fresh private directory `<parent>/<prefix><random>`. */
  mkdtemp(parent: string, prefix: string): Promise<string>;
  rename(from: string, to: string): Promise<void>;
  /** Removes a directory tree this run created (never follows symlinks). */
  removeTree(path: string): Promise<void>;
}

export interface ChildRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface BuildSeams {
  readonly fs: BuildFs;
  /** Runs a child with inherited output; resolves its exit code. */
  run(request: ChildRequest): Promise<number>;
  /** Runs a child and returns its trimmed stdout (for `tauri --version`). */
  capture(request: ChildRequest): Promise<{ code: number; stdout: string }>;
  /** Absolute path of the packaged `wrapper/` directory. */
  readonly wrapperRoot: string;
  /** Absolute path of the Node binary that runs the smoke script. */
  readonly nodePath: string;
  readonly platform: NodeJS.Platform;
  /** The host environment; only the allowlist reaches a child. */
  readonly env: Readonly<Record<string, string | undefined>>;
  onStage?(stage: BuildStage): void;
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export interface BuildOptionsInput {
  /** Application directory with `smrt-desktop.json`. */
  readonly appDir: string;
  /** Output of `smrt desktop bundle` for the same target. */
  readonly bundleDir: string;
  /** Directory the installer is written to (new or empty). */
  readonly outDir: string;
  /** Rust triple (default: this machine). */
  readonly target?: string;
  /** Run the launch smoke against the bundle (host target only). */
  readonly smoke?: boolean;
  /**
   * Windows release split (smrt#5954). `record` leaves every binary Tauri
   * would sign untouched and copies it to `signRelayDir`; `apply` replaces each
   * with the signed counterpart from `signRelayDir`. Neither signs or reads a
   * credential. Windows targets only; incompatible with `smoke`.
   */
  readonly signRelay?: 'record' | 'apply';
  readonly signRelayDir?: string;
}

export interface BuildPlan {
  readonly appDir: string;
  readonly bundleDir: string;
  readonly outDir: string;
  readonly target: TargetTriple;
  readonly smoke: boolean;
  readonly signRelay?: {
    readonly mode: 'record' | 'apply';
    readonly dir: string;
  };
}

export function createBuildPlan(
  input: BuildOptionsInput,
  host: { platform: NodeJS.Platform; arch: string; cwd: string },
  targets: TargetInstallers,
): BuildPlan {
  for (const [field, value] of [
    ['app', input.appDir],
    ['bundle', input.bundleDir],
    ['out', input.outDir],
  ] as const) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new BuildError('invalid_option', { field });
    }
  }
  const hostTriple = hostTargetTriple(host.platform, host.arch);
  const target = input.target ?? hostTriple;
  if (target === undefined || !isSupportedTarget(target)) {
    throw new BuildError('unsupported_target', { field: 'target' });
  }
  const installer = targets[target];
  if (installer === undefined) {
    throw new BuildError('unsupported_target', { field: 'target' });
  }
  const smoke = input.smoke === true;
  if (smoke && target !== hostTriple) {
    throw new BuildError('smoke_needs_host_target', { field: 'smoke' });
  }
  let signRelay: BuildPlan['signRelay'];
  if (input.signRelay !== undefined || input.signRelayDir !== undefined) {
    if (
      (input.signRelay !== 'record' && input.signRelay !== 'apply') ||
      typeof input.signRelayDir !== 'string' ||
      input.signRelayDir.length === 0
    ) {
      throw new BuildError('invalid_option', { field: 'signRelay' });
    }
    if (!installer.signRelay || smoke) {
      throw new BuildError('invalid_option', { field: 'signRelay' });
    }
    signRelay = {
      mode: input.signRelay,
      dir: resolve(host.cwd, input.signRelayDir),
    };
  }
  return {
    // Absolute: the child processes run in a scratch directory, so a relative
    // path would resolve against the wrong place.
    appDir: resolve(host.cwd, input.appDir),
    bundleDir: resolve(host.cwd, input.bundleDir),
    outDir: resolve(host.cwd, input.outDir),
    target,
    smoke,
    ...(signRelay === undefined ? {} : { signRelay }),
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MAX_SMALL = 8 * 1024 * 1024;
const MAX_FILE = 1024 * 1024 * 1024;
const SHA256_LINE = /^([0-9a-f]{64}) {2}(.+)$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8').decode(bytes);
const encode = (text: string) => new TextEncoder().encode(text);

/** Environment names a child may see: build tools and a display, no secrets. */
export const TOOLCHAIN_ENV_ALLOWLIST: readonly string[] = Object.freeze([
  'APPDATA',
  'CARGO_HOME',
  'CI',
  'ComSpec',
  'DEVELOPER_DIR',
  'DISPLAY',
  'HOME',
  'LOCALAPPDATA',
  'MACOSX_DEPLOYMENT_TARGET',
  'PATH',
  'PATHEXT',
  'PKG_CONFIG_PATH',
  // The launch smoke runs the wrapper and its Node sidecar with this
  // environment. The sidecar's Windows custody check starts Windows PowerShell,
  // which on a GitHub Windows runner needs the image's prepared module
  // analysis cache: without it every cmdlet module load took 20 to 40 s and
  // overran the inspector's limit (smrt#6114, smrt#4955). A cache file path,
  // never a secret.
  'PSModuleAnalysisCachePath',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'RUSTUP_HOME',
  'RUSTUP_TOOLCHAIN',
  'SDKROOT',
  'SystemDrive',
  'SystemRoot',
  'TEMP',
  'TMP',
  'TMPDIR',
  'USERPROFILE',
  'WAYLAND_DISPLAY',
  // xvfb-run exports its temporary auth file here; the smoke replaces HOME,
  // so without it the wrapper cannot authenticate to the display.
  'XAUTHORITY',
  'WINDIR',
  'XDG_RUNTIME_DIR',
  'windir',
]);

/** The child environment: allowlisted names only, plus fixed cargo settings. */
export function buildToolchainEnv(
  base: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of TOOLCHAIN_ENV_ALLOWLIST) {
    const value = base[name];
    if (typeof value === 'string' && value.length > 0) out[name] = value;
  }
  out.CARGO_TERM_COLOR = 'never';
  out.CARGO_INCREMENTAL = '0';
  return out;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The `[package]` version of a Cargo.toml (first `version =` in that table). */
export function cargoPackageVersion(toml: string): string | undefined {
  const lines = toml.split('\n');
  let inPackage = false;
  for (const line of lines) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) {
      inPackage = header[1] === 'package';
      continue;
    }
    if (inPackage) {
      const match = /^\s*version\s*=\s*"([^"]+)"\s*(?:#.*)?$/.exec(line);
      if (match) return match[1];
    }
  }
  return undefined;
}

/** The version recorded for the wrapper crate in Cargo.lock. */
export function cargoLockWrapperVersion(
  lock: string,
  name = 'smrt-desktop-wrapper',
): string | undefined {
  const pattern = new RegExp(
    `\\[\\[package\\]\\]\\nname = "${name}"\\nversion = "([^"]+)"`,
  );
  return pattern.exec(lock)?.[1];
}

/** Files under `dir`: relative posix paths, regular files only. */
async function listFiles(
  fs: BuildFs,
  dir: string,
  stage: BuildStage,
  fail: BuildError['code'],
): Promise<string[]> {
  const out: string[] = [];
  const walk = async (absolute: string, relative: string): Promise<void> => {
    for (const name of await fs.readdir(absolute)) {
      const child = join(absolute, name);
      const rel = relative === '' ? name : `${relative}/${name}`;
      const kind = await fs.kind(child);
      if (kind === 'dir') await walk(child, rel);
      else if (kind === 'file') out.push(rel);
      else throw new BuildError(fail, { stage, subjects: [rel] });
    }
  };
  await walk(dir, '');
  return out.sort();
}

async function readJsonRecord(
  fs: BuildFs,
  path: string,
  fail: BuildError['code'],
  stage: BuildStage,
): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = decode(await fs.readFile(path, MAX_SMALL));
  } catch {
    throw new BuildError(fail, { stage });
  }
  const parsed = parseStrictJson(text);
  const record = parsed.ok ? recordOf(parsed.value) : undefined;
  if (record === undefined) throw new BuildError(fail, { stage });
  return record;
}

async function consumerWrapperConfig(
  fs: BuildFs,
  path: string,
  stage: BuildStage,
): Promise<Uint8Array> {
  const config = await readJsonRecord(fs, path, 'wrapper_missing', stage);
  const defaults = recordOf(config.plugins);
  if (config.plugins !== undefined && defaults === undefined) {
    throw new BuildError('wrapper_missing', { stage });
  }
  // Tauri merge-patches nested plugin settings. Remove template updater
  // options (including any transport overrides) before it reads the overlay.
  const plugins = { ...defaults };
  delete plugins.updater;
  return encode(JSON.stringify({ ...config, plugins }));
}

/**
 * The wrapper's macOS usage texts, naming the product: macOS shows them when
 * it asks the person for access.
 */
function productInfoPlist(plist: Uint8Array, displayName: string): Uint8Array {
  const name = displayName
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return encode(
    decode(plist).replaceAll('<string>This app ', () => `<string>${name} `),
  );
}

async function copyFile(
  fs: BuildFs,
  from: string,
  to: string,
  mode: number,
  stage: BuildStage,
): Promise<void> {
  try {
    await fs.mkdirp(join(to, '..'));
    await fs.writeFile(to, await fs.readFile(from, MAX_FILE), mode);
  } catch (error) {
    throw error instanceof BuildError
      ? error
      : new BuildError('io_failed', { stage });
  }
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

export interface BuildResult {
  readonly outDir: string;
  readonly target: TargetTriple;
  readonly product: {
    readonly productId: string;
    readonly bundleId: string;
    readonly displayName: string;
    readonly productVersion: string;
  };
  readonly wrapperVersion: string;
  /** Installer names (single level, relative to `outDir`). */
  readonly installers: readonly string[];
  readonly signed: false;
  readonly smoke: boolean;
  readonly warnings: readonly string[];
}

// ---------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------

/**
 * After a relay pass, the relay recorded the binaries (record) or applied every
 * recorded one exactly once (apply); anything else would ship a binary that was
 * never signed. The uninstaller is checked by name because makensis carries on
 * when its signing command fails.
 */
async function verifyRelay(
  fs: BuildFs,
  relay: { readonly mode: 'record' | 'apply'; readonly dir: string },
  stage: BuildStage,
): Promise<void> {
  try {
    const record = JSON.parse(
      decode(await fs.readFile(join(relay.dir, 'record.json'), MAX_SMALL)),
    ) as { entries?: unknown };
    const entries: { kind?: unknown }[] = Array.isArray(record.entries)
      ? record.entries
      : [];
    const total = entries.length;
    if (!entries.some((entry) => entry.kind === 'uninstaller')) {
      throw new Error('no uninstaller');
    }
    if (relay.mode === 'apply') {
      const state = JSON.parse(
        decode(await fs.readFile(join(relay.dir, 'applied.json'), MAX_SMALL)),
      ) as { applied?: unknown };
      if (state.applied !== total) throw new Error('count');
    }
  } catch {
    throw new BuildError('relay_failed', { stage });
  }
}

export async function runBuild(
  plan: BuildPlan,
  seams: BuildSeams,
  targets: TargetInstallers,
): Promise<BuildResult> {
  const installer = isSupportedTarget(plan.target)
    ? targets[plan.target]
    : undefined;
  if (installer === undefined) {
    throw new BuildError('unsupported_target', { field: 'target' });
  }
  if (plan.signRelay !== undefined && (!installer.signRelay || plan.smoke)) {
    throw new BuildError('invalid_option', { field: 'signRelay' });
  }
  const { fs } = seams;
  const warnings: string[] = [];
  let current: BuildStage = 'inputs';
  const stage = (name: BuildStage) => {
    current = name;
    seams.onStage?.(name);
  };
  let scratch: string | undefined;

  try {
    // ---- inputs ----------------------------------------------------------
    stage('inputs');
    let config: ReturnType<typeof parseProductConfig>;
    try {
      config = parseProductConfig(
        decode(
          await fs.readFile(join(plan.appDir, 'smrt-desktop.json'), 65536),
        ),
      );
    } catch {
      throw new BuildError('app_invalid', { stage: current });
    }
    if (
      config.cloudOrigin !== undefined &&
      installer.cloudCompanionMinVersion === undefined
    ) {
      throw new BuildError('app_invalid', {
        stage: current,
        field: 'cloudOrigin',
      });
    }
    if (config.privateDocuments !== undefined && !installer.privateDocuments) {
      throw new BuildError('app_invalid', {
        stage: current,
        field: 'privateDocuments',
      });
    }
    if (config.icons === undefined || config.icons.length === 0) {
      throw new BuildError('identity_missing', {
        stage: current,
        field: 'icons',
      });
    }
    if (config.updaterPublicKey === undefined) {
      warnings.push(
        'smrt-desktop.json has no updaterPublicKey: the installer carries an invalid updater key placeholder and cannot be released or auto-updated',
      );
    }

    let report: BundleReportV1;
    try {
      report = parseBundleReport(
        decode(
          await fs.readFile(
            join(plan.bundleDir, BUNDLE_REPORT_FILENAME),
            MAX_SMALL,
          ),
        ),
      );
    } catch {
      throw new BuildError('bundle_invalid', { stage: current });
    }
    if (
      report.target !== plan.target ||
      report.product.productId !== config.productId ||
      report.product.bundleId !== config.bundleId ||
      report.product.displayName !== config.displayName
    ) {
      throw new BuildError('bundle_mismatch', { stage: current });
    }

    // The fragment must be exactly what the bundler writes.
    const fragment = await readJsonRecord(
      fs,
      join(plan.bundleDir, 'tauri.bundle.json'),
      'bundle_invalid',
      current,
    );
    const fragmentBundle = recordOf(fragment.bundle);
    const externalBin = fragmentBundle?.externalBin;
    const resources = recordOf(fragmentBundle?.resources);
    const sidecarName = `binaries/${config.productId}-node`;
    if (
      Object.keys(fragment).length !== 1 ||
      fragmentBundle === undefined ||
      Object.keys(fragmentBundle).length !== 2 ||
      !Array.isArray(externalBin) ||
      externalBin.length !== 1 ||
      externalBin[0] !== sidecarName ||
      resources === undefined ||
      Object.keys(resources).length !== 1 ||
      resources['resources/'] !== './'
    ) {
      throw new BuildError('bundle_invalid', { stage: current });
    }

    // Every listed digest matches and nothing else is on disk.
    let listText: string;
    try {
      listText = decode(
        await fs.readFile(
          join(plan.bundleDir, BUNDLE_FILES_FILENAME),
          MAX_SMALL,
        ),
      );
    } catch {
      throw new BuildError('bundle_invalid', { stage: current });
    }
    const listed = new Map<string, string>();
    for (const line of listText.split('\n')) {
      if (line === '') continue;
      const match = SHA256_LINE.exec(line);
      const path = match?.[2];
      if (
        match === null ||
        path === undefined ||
        !/^(?:binaries|resources)\//.test(path) ||
        path
          .split('/')
          .some((part) => part === '' || part === '.' || part === '..') ||
        listed.has(path)
      ) {
        throw new BuildError('bundle_invalid', { stage: current });
      }
      listed.set(path, match[1] as string);
    }
    if (listed.size === 0) {
      throw new BuildError('bundle_invalid', { stage: current });
    }
    const onDisk: string[] = [];
    for (const top of ['binaries', 'resources']) {
      for (const rel of await listFiles(
        fs,
        join(plan.bundleDir, top),
        current,
        'bundle_mismatch',
      )) {
        onDisk.push(`${top}/${rel}`);
      }
    }
    const extra = onDisk.filter((path) => !listed.has(path));
    const missing = [...listed.keys()].filter((path) => !onDisk.includes(path));
    if (extra.length > 0 || missing.length > 0) {
      throw new BuildError('bundle_mismatch', {
        stage: current,
        subjects: [...extra, ...missing],
      });
    }
    const bundleBytes = new Map<string, Uint8Array>();
    for (const [path, digest] of listed) {
      const bytes = await fs.readFile(
        join(plan.bundleDir, ...path.split('/')),
        MAX_FILE,
      );
      if (sha256(bytes) !== digest) {
        throw new BuildError('bundle_mismatch', {
          stage: current,
          subjects: [path],
        });
      }
      bundleBytes.set(path, bytes);
    }
    // This list was hashed with the other resources. A helper must also
    // match its own verified entry, never a path supplied only by the list.
    const executables = new Set<string>();
    const helperList = bundleBytes.get(`resources/${PACKAGE_EXECUTABLES}`);
    if (helperList) {
      if (helperList.length > MAX_SMALL || plan.target.includes('windows')) {
        throw new BuildError('bundle_invalid', { stage: current });
      }
      for (const line of decode(helperList).split('\n')) {
        if (!line) continue;
        const match = SHA256_LINE.exec(line);
        const path = match?.[2];
        if (
          !match ||
          !path?.startsWith('resources/app/node_modules/') ||
          path.includes('\\') ||
          listed.get(path) !== match[1] ||
          executables.has(path)
        ) {
          throw new BuildError('bundle_invalid', { stage: current });
        }
        executables.add(path);
      }
    }
    if (
      !listed.has(
        `${sidecarName}-${plan.target}${plan.target.includes('windows') ? '.exe' : ''}`,
      )
    ) {
      throw new BuildError('bundle_mismatch', { stage: current });
    }

    // Wrapper and package versions cannot drift.
    const packageJson = await readJsonRecord(
      fs,
      join(seams.wrapperRoot, '..', 'package.json'),
      'wrapper_missing',
      current,
    );
    const packageVersion = packageJson.version;
    if (typeof packageVersion !== 'string' || !SEMVER.test(packageVersion)) {
      throw new BuildError('wrapper_missing', { stage: current });
    }
    const wrapperBytes = new Map<string, Uint8Array>();
    try {
      for (const file of WRAPPER_FILES) {
        const path = join(seams.wrapperRoot, file);
        wrapperBytes.set(
          file,
          file === 'tauri.conf.json'
            ? await consumerWrapperConfig(fs, path, current)
            : await fs.readFile(path, MAX_FILE),
        );
      }
      for (const file of WRAPPER_SCRIPTS) {
        wrapperBytes.set(
          file,
          await fs.readFile(join(seams.wrapperRoot, file), MAX_FILE),
        );
      }
      for (const dir of WRAPPER_DIRS) {
        const files = await listFiles(
          fs,
          join(seams.wrapperRoot, dir),
          current,
          'wrapper_missing',
        );
        if (files.length === 0)
          throw new BuildError('wrapper_missing', { stage: current });
        for (const rel of files) {
          const path = `${dir}/${rel}`;
          wrapperBytes.set(
            path,
            await fs.readFile(join(seams.wrapperRoot, path), MAX_FILE),
          );
        }
      }
    } catch (error) {
      throw error instanceof BuildError
        ? error
        : new BuildError('wrapper_missing', { stage: current });
    }
    const cargoVersion = cargoPackageVersion(
      decode(wrapperBytes.get('Cargo.toml') as Uint8Array),
    );
    const lockVersion = cargoLockWrapperVersion(
      decode(wrapperBytes.get('Cargo.lock') as Uint8Array),
    );
    if (cargoVersion !== packageVersion || lockVersion !== packageVersion) {
      throw new BuildError('wrapper_version_drift', { stage: current });
    }

    // The pinned Tauri CLI.
    const childEnv = buildToolchainEnv(seams.env);
    let tauriVersion: string;
    try {
      const probe = await seams.capture({
        command: 'tauri',
        args: ['--version'],
        cwd: plan.appDir,
        env: childEnv,
      });
      tauriVersion = probe.code === 0 ? probe.stdout.trim() : '';
    } catch {
      tauriVersion = '';
    }
    if (
      !tauriVersion.endsWith(` ${TAURI_CLI_VERSION}`) &&
      tauriVersion !== TAURI_CLI_VERSION
    ) {
      throw new BuildError('tauri_version_mismatch', { stage: current });
    }

    // The output directory is new or empty.
    const outKind = await fs.kind(plan.outDir);
    if (outKind === 'other' || outKind === 'file') {
      throw new BuildError('output_exists', { stage: current });
    }
    if (outKind === 'dir' && (await fs.readdir(plan.outDir)).length > 0) {
      throw new BuildError('output_exists', { stage: current });
    }

    // The relay directory: new or empty to record, a recorded set to apply.
    if (plan.signRelay !== undefined) {
      const relayKind = await fs.kind(plan.signRelay.dir);
      if (plan.signRelay.mode === 'record') {
        if (
          relayKind === 'file' ||
          relayKind === 'other' ||
          (relayKind === 'dir' &&
            (await fs.readdir(plan.signRelay.dir)).length > 0)
        ) {
          throw new BuildError('output_exists', {
            stage: current,
            field: 'signRelayDir',
          });
        }
      } else if (
        (await fs.kind(join(plan.signRelay.dir, 'record.json'))) !== 'file'
      ) {
        throw new BuildError('invalid_option', {
          stage: current,
          field: 'signRelayDir',
        });
      }
    }

    // ---- materialize -----------------------------------------------------
    stage('materialize');
    const parent = join(plan.outDir, '..');
    try {
      await fs.mkdirp(parent);
      scratch = await fs.mkdtemp(parent, '.smrt-desktop-build-');
    } catch {
      throw new BuildError('io_failed', { stage: current });
    }
    for (const [path, bytes] of wrapperBytes) {
      const to = join(scratch, ...path.split('/'));
      try {
        await fs.mkdirp(join(to, '..'));
        await fs.writeFile(
          to,
          path === 'src/macos/Info.plist'
            ? productInfoPlist(bytes, report.product.displayName)
            : bytes,
          0o644,
        );
      } catch {
        throw new BuildError('io_failed', { stage: current });
      }
    }

    // ---- stage_bundle ----------------------------------------------------
    stage('stage_bundle');
    for (const [path, bytes] of bundleBytes) {
      const to = join(scratch, ...path.split('/'));
      try {
        await fs.mkdirp(join(to, '..'));
        await fs.writeFile(
          to,
          bytes,
          path.startsWith('binaries/') || executables.has(path) ? 0o755 : 0o644,
        );
      } catch {
        throw new BuildError('io_failed', { stage: current });
      }
    }

    // ---- configure -------------------------------------------------------
    stage('configure');
    const appleFoundationModels = config.appleFoundationModels
      ? installer.appleFoundationModels
      : undefined;
    if (appleFoundationModels !== undefined) {
      const output = `${appleFoundationModels.binary}-${plan.target}`;
      const nativeOutput = join(scratch, output);
      if ((await fs.kind(nativeOutput)) !== 'missing') {
        throw new BuildError('bundle_invalid', { stage: current });
      }
      try {
        const code = await seams.run({
          command: appleFoundationModels.command,
          args: [...appleFoundationModels.args, '-o', output],
          cwd: scratch,
          env: childEnv,
        });
        if (code !== 0 || (await fs.kind(nativeOutput)) !== 'file') {
          throw new Error('Swift bridge build failed');
        }
      } catch {
        throw new BuildError('apple_bridge_build_failed', { stage: current });
      }
    }
    const iconNames: string[] = [];
    for (const icon of config.icons) {
      const name = posix.basename(icon);
      if (iconNames.includes(name)) {
        throw new BuildError('icons_invalid', {
          stage: current,
          field: 'icons',
        });
      }
      const from = join(plan.appDir, ...icon.split('/'));
      if ((await fs.kind(from)) !== 'file') {
        throw new BuildError('icons_invalid', {
          stage: current,
          field: 'icons',
        });
      }
      iconNames.push(name);
      await copyFile(
        fs,
        from,
        join(scratch, ...PRODUCT_ICON_DIR.split('/'), name),
        0o644,
        current,
      );
    }
    const endpoint =
      installer.updaterRequiresOptIn && !config.linuxUpdater
        ? undefined
        : config.updaterEndpoint;
    const wrapperConfig = {
      ...(config.theme === undefined
        ? {}
        : { windowMaterial: config.theme.windowMaterial }),
      ...(appleFoundationModels === undefined
        ? {}
        : { appleFoundationModels: true }),
      ...(config.cloudOrigin === undefined
        ? {}
        : { cloudOrigin: config.cloudOrigin }),
      ...(config.privateDocuments === undefined
        ? {}
        : { privateDocuments: config.privateDocuments }),
    };
    const overlay = {
      productName: report.product.displayName,
      identifier: report.product.bundleId,
      version: report.product.productVersion,
      bundle: {
        icon: iconNames.map((name) => `${PRODUCT_ICON_DIR}/${name}`),
        externalBin: [
          sidecarName,
          ...(appleFoundationModels === undefined
            ? []
            : [appleFoundationModels.binary]),
        ],
        resources: {
          'resources/': './',
          ...installer.resources,
        },
        createUpdaterArtifacts: false,
        // Tauri calls this for every Windows binary it would sign; the relay
        // only records or substitutes them (see wrapper/scripts/sign-relay.mjs).
        ...(plan.signRelay === undefined
          ? {}
          : {
              windows: {
                signCommand: {
                  cmd: seams.nodePath,
                  args: [
                    join(scratch, 'scripts', 'sign-relay.mjs'),
                    plan.signRelay.mode,
                    plan.signRelay.dir,
                    '%1',
                  ],
                },
              },
            }),
        ...(config.cloudOrigin === undefined
          ? {}
          : {
              macOS: {
                minimumSystemVersion: installer.cloudCompanionMinVersion,
              },
            }),
      },
      plugins: {
        ...(Object.keys(wrapperConfig).length === 0
          ? {}
          : { 'smrt-desktop': wrapperConfig }),
        updater: {
          pubkey: config.updaterPublicKey ?? MISSING_UPDATER_KEY_PLACEHOLDER,
          endpoints: endpoint === undefined ? [] : [endpoint],
        },
      },
    };
    try {
      await fs.writeFile(
        join(scratch, SCRATCH_OVERLAY),
        encode(`${JSON.stringify(overlay, null, 2)}\n`),
        0o644,
      );
    } catch {
      throw new BuildError('io_failed', { stage: current });
    }

    // Tauri signs only the executables it builds or generates, never the
    // native addons and DLLs shipped as resources. Relay those first, in the
    // same (sorted) order in both passes, so the installer signer sees them.
    if (plan.signRelay !== undefined) {
      const resourcePes = [...bundleBytes.keys()]
        .filter(
          (path) =>
            path.startsWith('resources/') && /\.(?:node|dll|exe)$/i.test(path),
        )
        .sort();
      for (const path of resourcePes) {
        const relayCode = await seams.run({
          command: seams.nodePath,
          args: [
            join(scratch, 'scripts', 'sign-relay.mjs'),
            plan.signRelay.mode,
            plan.signRelay.dir,
            join(scratch, ...path.split('/')),
          ],
          cwd: scratch,
          env: childEnv,
        });
        if (relayCode !== 0)
          throw new BuildError('relay_failed', { stage: current });
      }
    }

    // ---- tauri_build -----------------------------------------------------
    stage('tauri_build');
    const buildCode = await seams.run({
      command: 'tauri',
      args: [
        'build',
        // With the relay Tauri must call its signCommand; the relay signs
        // nothing, so the output stays unsigned either way.
        ...(plan.signRelay === undefined ? ['--no-sign'] : []),
        '--target',
        plan.target,
        '--config',
        SCRATCH_OVERLAY,
        '--bundles',
        installer.bundles,
        '--',
        '--locked',
      ],
      cwd: scratch,
      // Tauri leaves a sidecar that is already signed (Node's) alone, but can
      // check that only on Windows. Elsewhere tell it, so the relay does not
      // replace the publisher's signature.
      env:
        plan.signRelay === undefined || seams.platform === 'win32'
          ? childEnv
          : { ...childEnv, TAURI_SKIP_SIDECAR_SIGNATURE_CHECK: 'true' },
    });
    if (buildCode !== 0)
      throw new BuildError('tauri_failed', { stage: current });

    if (plan.signRelay !== undefined) {
      await verifyRelay(fs, plan.signRelay, current);
    }

    // ---- smoke -----------------------------------------------------------
    if (plan.smoke) {
      stage('smoke');
      const cloudSmoke =
        config.cloudOrigin === undefined
          ? undefined
          : {
              // Keep the process and named browser store away from the
              // installed product and any concurrent smoke run.
              identifier: `com.happyvertical.smoke.${posix.basename(scratch).slice(1)}`,
              origin: config.cloudOrigin,
            };
      const cargoCode = await seams.run({
        command: 'cargo',
        args: ['build', '--locked'],
        cwd: scratch,
        env:
          cloudSmoke === undefined
            ? childEnv
            : {
                ...childEnv,
                TAURI_CONFIG: JSON.stringify({
                  identifier: cloudSmoke.identifier,
                  plugins: { 'smrt-desktop': wrapperConfig },
                }),
              },
      });
      if (cargoCode !== 0)
        throw new BuildError('smoke_failed', { stage: current });
      const binary = `smrt-desktop-wrapper${seams.platform === 'win32' ? '.exe' : ''}`;
      const smokeCode = await seams.run({
        command: seams.nodePath,
        args: [
          'scripts/launch-smoke.mjs',
          '--wrapper',
          join(scratch, 'target', 'debug', binary),
          '--bundle',
          plan.bundleDir,
          '--triple',
          plan.target,
          ...(cloudSmoke === undefined
            ? []
            : [
                '--identifier',
                cloudSmoke.identifier,
                '--cloud-origin',
                cloudSmoke.origin,
              ]),
        ],
        cwd: scratch,
        // The smoke changes HOME. Its disposable login Keychain must be
        // created there, never in the runner's normal home or a signing job.
        env:
          seams.platform === 'darwin' &&
          seams.env.GITHUB_ACTIONS === 'true' &&
          seams.env.RUNNER_ENVIRONMENT === 'github-hosted'
            ? { ...childEnv, SMRT_SMOKE_MACOS_KEYCHAIN: '1' }
            : childEnv,
      });
      if (smokeCode !== 0)
        throw new BuildError('smoke_failed', { stage: current });
    }

    // ---- collect ---------------------------------------------------------
    stage('collect');
    const bundleRoot = join(
      scratch,
      'target',
      plan.target,
      'release',
      'bundle',
      installer.directory,
    );
    let produced: string[];
    try {
      produced = (await fs.readdir(bundleRoot)).filter((name) =>
        installer.match.test(name),
      );
    } catch {
      produced = [];
    }
    if (produced.length === 0)
      throw new BuildError('no_installer', { stage: current });
    try {
      await fs.mkdirp(plan.outDir);
      for (const name of produced) {
        await fs.rename(join(bundleRoot, name), join(plan.outDir, name));
      }
    } catch {
      throw new BuildError('io_failed', { stage: current });
    }
    return {
      outDir: plan.outDir,
      target: plan.target,
      product: {
        productId: report.product.productId,
        bundleId: report.product.bundleId,
        displayName: report.product.displayName,
        productVersion: report.product.productVersion,
      },
      wrapperVersion: packageVersion,
      installers: produced,
      signed: false,
      smoke: plan.smoke,
      warnings,
    };
  } catch (error) {
    throw BuildError.from(error, current);
  } finally {
    if (scratch !== undefined) {
      try {
        await fs.removeTree(scratch);
      } catch {
        // Cleanup is best effort; the scratch directory name is not secret.
      }
    }
  }
}

export { BUILD_STAGES };
