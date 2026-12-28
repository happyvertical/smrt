#!/usr/bin/env node
// Release preflight for .github/workflows/desktop-release.yml.
//
// Fails closed: the release and signing path may only start when every input
// it needs exists. Nothing is generated, defaulted or guessed here, and no
// value of a secret, key or certificate is ever read into a message: problems
// name the missing input only.
//
// Usage (each flag turns on one group of checks; at least one is required):
//   --secrets                 signing and updater secrets are in the environment
//   --config <tauri.conf>     the committed config carries a real updater key
//   --inputs <dir> <bridge>   the product inputs are safe repo-relative paths
//   --bundle <dir>            a `smrt desktop bundle` output that is complete,
//                             unmodified, has only the expected top-level
//                             entries, no file the digest list does not
//                             name, no symlink, and whose Node pin matches the
//                             COMMITTED pin record (see --node-pins)
//   --target <triple>         with --bundle: the Rust target it must be for
//   --node-pins <node-pins.ts>  with --bundle: the committed pin table of the
//                             TRUSTED checkout. The bundle's own report is only
//                             compared against it, never believed
//   --write-overlay <file>    with --bundle: write the Tauri config overlay
//                             (built from an allowlist, never copied)
//   --stage <dir>             with --bundle: copy exactly the verified files
//                             into <dir>/binaries and <dir>/resources
//   --restore-macos-helpers <unsigned-dir>  with --bundle: restore verified
//                             package helper modes before signing the .app
//   --macos-app <app>         an unsigned macOS .app says why it asks for the
//                             microphone, and asks for no other device
//   --write-entitlements <f>  with --macos-app: write the entitlements the app
//                             (not the Node sidecar) is signed with
//   --signed-macos-app <app>  a signed macOS .app may use the microphone, and
//                             nothing inside it may (needs codesign)
//
// Node built-ins only. Exit 0 = every check passed, 1 = at least one failed,
// 2 = usage error.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Names of the secrets the signing and notarization path needs. */
export const REQUIRED_SECRETS = Object.freeze([
  'APPLE_CERTIFICATE',
  'APPLE_CERTIFICATE_PASSWORD',
  'APPLE_SIGNING_IDENTITY',
  'APPLE_ID',
  'APPLE_PASSWORD',
  'APPLE_TEAM_ID',
  'TAURI_SIGNING_PRIVATE_KEY',
  'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
]);

const PLACEHOLDER = /placeholder|changeme|replace-?me|example/i;
const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const MAX_JSON_BYTES = 8 * 1024 * 1024;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isPlaceholder(value) {
  if (!isNonEmptyString(value)) return true;
  const text = value.trim();
  return PLACEHOLDER.test(text) || text.toLowerCase().endsWith('.invalid');
}

/** Secrets that are absent or empty. Reads presence only, never echoes. */
export function checkSecrets(env) {
  return REQUIRED_SECRETS.filter((name) => !isNonEmptyString(env[name])).map(
    (name) => `missing secret ${name}`,
  );
}

/**
 * The committed updater public key of a config: `plugins.updater.pubkey` of
 * the wrapper's Tauri config, or `updaterPublicKey` of a product's
 * `smrt-desktop.json` (the consumer workflow reads that one). The Tauri form
 * wins when both exist.
 */
export function updaterPubkeyOf(config) {
  return config?.plugins?.updater?.pubkey ?? config?.updaterPublicKey;
}

/**
 * The committed config must carry a real updater public key. A Tauri updater
 * key is the base64 of a two-line minisign public key file:
 * `untrusted comment: ...` then 56 base64 characters starting `RW`.
 */
export function checkUpdaterPubkey(config) {
  const key = updaterPubkeyOf(config);
  if (!isNonEmptyString(key)) {
    return ['the config has no updater public key (plugins.updater.pubkey or updaterPublicKey)'];
  }
  const bad = ['plugins.updater.pubkey is a placeholder or not a minisign key'];
  const compact = key.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    return bad;
  }
  const lines = Buffer.from(compact, 'base64')
    .toString('utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const [comment, payload] = lines;
  if (
    lines.length !== 2 ||
    !comment.startsWith('untrusted comment:') ||
    !/^RW[A-Za-z0-9+/]{54}$/.test(payload)
  ) {
    return bad;
  }
  return [];
}

/**
 * The hardened runtime blocks the microphone without this entitlement. Written
 * from here, never taken from the unsigned build, like the config overlay.
 */
export const MACOS_ENTITLEMENTS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.device.audio-input</key>
  <true/>
</dict>
</plist>
`;

/**
 * macOS ends an app that opens the microphone without a usage text. Any other
 * usage text means the build asks for something the wrapper never does.
 */
export function checkMacosUsage(infoPlist) {
  const usage = [
    ...infoPlist.matchAll(
      /<key>(\w+UsageDescription)<\/key>\s*<string>([^<]*)<\/string>/g,
    ),
  ];
  const problems = [];
  if (
    !usage.some(
      ([, key, text]) =>
        key === 'NSMicrophoneUsageDescription' && text.trim() !== '',
    )
  ) {
    problems.push('the app does not say why it uses the microphone');
  }
  if (usage.some(([, key]) => key !== 'NSMicrophoneUsageDescription')) {
    problems.push('the app asks for a device other than the microphone');
  }
  return problems;
}

const MACH_O = new Set([
  'feedface',
  'feedfacf',
  'cefaedfe',
  'cffaedfe',
  'cafebabe',
  'cafebabf',
]);

function isMachO(path) {
  const file = openSync(path, 'r');
  try {
    const magic = Buffer.alloc(4);
    readSync(file, magic, 0, 4, 0);
    return MACH_O.has(magic.toString('hex'));
  } finally {
    closeSync(file);
  }
}

/** The entitlements a file is signed with, or undefined when it is not signed. */
function signedEntitlements(path) {
  const { status, stdout } = spawnSync(
    'codesign',
    ['-d', '--entitlements', '-', '--xml', path],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  return status === 0 ? stdout : undefined;
}

/**
 * The microphone belongs to the app's own executable. A signed app without the
 * entitlement cannot record, and nothing the app carries (the Node sidecar, the
 * Swift helpers, the llama files) may.
 */
export function checkSignedMacosApp(app) {
  const contents = join(app, 'Contents');
  const main = /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(
    readFileSync(join(contents, 'Info.plist'), 'utf8'),
  )?.[1];
  if (!main || main.includes('/')) {
    return ['the macOS app does not name its executable'];
  }
  if (main.endsWith('-node')) return ['the macOS app starts the Node sidecar'];
  const executable = join(contents, 'MacOS', main);
  const problems = [];
  let found = false;
  for (const entry of readdirSync(contents, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(entry.parentPath, entry.name);
    if (!entry.isFile() || !isMachO(path)) continue;
    const name = path.slice(contents.length + 1);
    const entitlements = signedEntitlements(path);
    if (entitlements === undefined) {
      problems.push(`${name} is not signed`);
      continue;
    }
    const microphone =
      /<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/.test(
        entitlements,
      );
    if (path === executable) {
      found = true;
      if (!microphone) {
        problems.push('the app is signed without the microphone entitlement');
      }
    } else if (microphone) {
      problems.push(`${name} is signed with the microphone entitlement`);
    }
  }
  if (!found && problems.length === 0) {
    problems.push('the macOS app has no executable');
  }
  return problems;
}

function safeRelativePath(value) {
  if (!isNonEmptyString(value)) return false;
  if (value.includes('\\') || value.includes('\0') || value.startsWith('/')) {
    return false;
  }
  if (/^[A-Za-z]:/.test(value)) return false;
  return posix
    .normalize(value)
    .split('/')
    .every((segment) => segment !== '..');
}

/** The product inputs of a dispatch must be safe repo-relative paths. */
export function checkProductInputs(productDir, bridge) {
  const problems = [];
  if (!isNonEmptyString(productDir)) {
    problems.push('input product_dir is empty');
  } else if (!safeRelativePath(productDir)) {
    problems.push('input product_dir is not a safe repo-relative path');
  }
  if (!isNonEmptyString(bridge)) {
    problems.push('input bridge_path is empty');
  } else if (!safeRelativePath(bridge)) {
    problems.push('input bridge_path is not a safe repo-relative path');
  }
  return problems;
}

function readJson(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > MAX_JSON_BYTES) {
    throw new Error('not a regular file of a sane size');
  }
  return JSON.parse(readFileSync(path, 'utf8'));
}

function sha256File(path) {
  const stat = lstatSync(path);
  if (!stat.isFile()) throw new Error('not a regular file');
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NODE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const SHA256 = /^[0-9a-f]{64}$/;
const FINGERPRINT = /^[0-9A-F]{40}$/;
// A display name becomes the product name, and with it installer and .app
// file names: no control characters and no path or shell-significant ones.
const DISPLAY_NAME = /^[^\p{Cc}\p{Zl}\p{Zp}/\\:*?"<>|]{1,128}$/u;
const MAX_TREE_ENTRIES = 100_000;

/**
 * How nodejs.org distributes Node per target, mirroring `TARGETS` in
 * `packages/smrt-desktop/src/bundler/targets.ts`: the file name as it appears
 * in the pin table, and the suffix of the Tauri sidecar file.
 */
const NODE_DIST = Object.freeze({
  'aarch64-apple-darwin': { dir: 'darwin-arm64', exe: false },
  'x86_64-apple-darwin': { dir: 'darwin-x64', exe: false },
  'x86_64-unknown-linux-gnu': { dir: 'linux-x64', exe: false },
  'aarch64-unknown-linux-gnu': { dir: 'linux-arm64', exe: false },
  'x86_64-pc-windows-gnu': { dir: 'win-x64', exe: true },
  'aarch64-pc-windows-gnullvm': { dir: 'win-arm64', exe: true },
});

/**
 * The dist file name the committed pin table uses for this target and Node
 * version, and the sidecar suffix. Own-property lookup only.
 */
function nodeDistFor(target, version) {
  if (!Object.hasOwn(NODE_DIST, target)) return undefined;
  const { dir, exe } = NODE_DIST[target];
  return {
    distFile: exe ? `${dir}/node.exe` : `node-v${version}-${dir}.tar.gz`,
    exeSuffix: exe ? '.exe' : '',
    // A bare node.exe is pinned itself, so for it the pin IS the binary digest.
    pinnedIsBinary: exe,
  };
}

/** Convert the generated TypeScript object literal to JSON and parse it. */
function parseGeneratedLiteral(block, name) {
  const match = new RegExp(
    `^const ${name}: [A-Za-z]+ = (\\{[\\s\\S]*?\\n\\});$`,
    'm',
  ).exec(block);
  if (!match) throw new Error(`${name} is not in the generated block`);
  const json = match[1]
    .replace(/^(\s*)([A-Za-z_][A-Za-z0-9_]*):/gm, '$1"$2":')
    .replace(/'([^'"\\\n]*)'/g, '"$1"')
    .replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(json);
}

/**
 * Read the committed Node pin table and its provenance out of
 * `packages/smrt-desktop/src/bundler/node-pins.ts` WITHOUT executing it. The
 * file is taken from the trusted checkout; the generated block is plain data
 * (`scripts/update-node-pins.mjs` writes it), so a small strict parser is
 * enough and anything unexpected throws.
 */
export function parseNodePins(source) {
  const block =
    /\/\/ BEGIN GENERATED PINS[^\n]*\n([\s\S]*?)\n\/\/ END GENERATED PINS/.exec(
      source,
    );
  if (!block) throw new Error('no generated pin block');
  const pins = parseGeneratedLiteral(block[1], 'NODE_PINS_DATA');
  const provenance = parseGeneratedLiteral(
    block[1],
    'NODE_PIN_PROVENANCE_DATA',
  );
  for (const [version, files] of Object.entries(pins)) {
    if (
      !NODE_VERSION.test(version) ||
      files === null ||
      typeof files !== 'object'
    ) {
      throw new Error('malformed pin table');
    }
    for (const digest of Object.values(files)) {
      if (!SHA256.test(digest)) throw new Error('malformed pin table');
    }
  }
  return { pins, provenance };
}

/** True when the COMMITTED record says the release's pins are gpg-verified. */
function committedGpgVerified(trust, version) {
  const record = Object.hasOwn(trust.provenance ?? {}, version)
    ? trust.provenance[version]
    : undefined;
  return (
    record?.verification === 'gpg-verified' &&
    Array.isArray(record.signerFingerprints) &&
    record.signerFingerprints.length > 0 &&
    record.signerFingerprints.every((fp) => FINGERPRINT.test(fp)) &&
    SHA256.test(record.shasumsSha256)
  );
}

/** True for a display name that is safe to become a product/file name. */
export function isSafeDisplayName(value) {
  return (
    typeof value === 'string' &&
    !isPlaceholder(value) &&
    DISPLAY_NAME.test(value) &&
    value === value.trim() &&
    !value.startsWith('.')
  );
}

/** True for a Semantic Version 2.0.0 string of sane length. */
export function isSemver(value) {
  return typeof value === 'string' && value.length <= 128 && SEMVER.test(value);
}

function hasExactKeys(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

/**
 * Every regular file under `<bundleDir>/<root>` as a `/` relative path, found
 * with lstat so a symlink is never followed. Anything that is not a regular
 * file or a directory (symlink, fifo, socket, device) is a problem; names of
 * offending entries are never echoed.
 */
function walkTree(bundleDir, root, problems) {
  const found = [];
  let entries = 0;
  const visit = (relative) => {
    const dir = join(bundleDir, ...relative.split('/'));
    for (const name of readdirSync(dir)) {
      if (++entries > MAX_TREE_ENTRIES) {
        throw new Error('too many entries');
      }
      const path = `${relative}/${name}`;
      const stat = lstatSync(join(dir, name));
      if (stat.isDirectory()) visit(path);
      else if (stat.isFile()) found.push(path);
      else problems.add(`${root}/ holds a symlink or other non-regular file`);
    }
  };
  const top = lstatSync(join(bundleDir, root));
  if (!top.isDirectory()) throw new Error('not a directory');
  visit(root);
  return found;
}

const ROOT_DIRECTORIES = Object.freeze(['binaries', 'resources']);
const ROOT_FILES = Object.freeze([
  'tauri.bundle.json',
  'bundle-report.json',
  'bundle-files.sha256',
]);

/**
 * The bundle ROOT, listed with lstat so nothing is followed. The root may
 * hold exactly `binaries/` and `resources/` (real directories) and the three
 * metadata files (regular files); a symlink, any other kind of entry or an
 * extra name is a problem. Names of offending entries are never echoed.
 * (The two directories themselves are walked by `walkTree`.)
 */
function checkBundleRoot(bundleDir) {
  const problems = [];
  try {
    if (!lstatSync(bundleDir).isDirectory()) {
      return ['the bundle root is not a real directory'];
    }
    const names = readdirSync(bundleDir);
    if (names.length > MAX_TREE_ENTRIES) throw new Error('too many entries');
    for (const name of names) {
      const stat = lstatSync(join(bundleDir, name));
      if (stat.isSymbolicLink()) {
        problems.push('the bundle root holds a symlink');
      } else if (ROOT_DIRECTORIES.includes(name)) {
        if (!stat.isDirectory()) {
          problems.push('binaries/ or resources/ is not a real directory');
        }
      } else if (ROOT_FILES.includes(name)) {
        if (!stat.isFile()) {
          problems.push('a bundle metadata file is not a regular file');
        }
      } else {
        problems.push('the bundle root holds an unexpected entry');
      }
    }
  } catch {
    return ['the bundle root is missing or cannot be listed'];
  }
  return [...new Set(problems)];
}

/**
 * Verify a `smrt desktop bundle` output and return the Tauri config overlay
 * built from it. `files` is injectable for tests. `trust` carries the pin
 * record of the TRUSTED checkout (`parseNodePins`); without it nothing is
 * accepted.
 *
 * The bundle is the output of a job that runs product dependency code, so
 * nothing in it is believed: the Tauri fragment must match a closed schema and
 * is rebuilt from an allowlist, every file on disk must be listed with its
 * digest (and every listed file must exist), and the Node pin is compared
 * with the committed record rather than with the report's own claim.
 *
 * Returns `{ problems, overlay, verified }`; the last two are set only
 * without problems. `verified` lists each file’s path and SHA-256. Only a
 * verified package helper additionally carries `executable: true`.
 */
export function checkBundle(bundleDir, target, files = {}, trust = {}) {
  const loadJson = files.readJson ?? readJson;
  const hashFile = files.sha256File ?? sha256File;
  const readText = files.readText ?? ((p) => readFileSync(p, 'utf8'));
  const problems = [];
  const fail = (message) => {
    problems.push(message);
  };

  if (!Object.hasOwn(NODE_DIST, target)) {
    fail('the expected target is not a supported Rust triple');
  }

  // Before anything in the bundle is read: its root holds exactly the
  // expected entries and no symlink.
  const rootProblems = checkBundleRoot(bundleDir);
  if (rootProblems.length > 0) {
    return { problems: [...problems, ...rootProblems] };
  }

  let report;
  let tauriBundle;
  let list;
  try {
    report = loadJson(join(bundleDir, 'bundle-report.json'));
    tauriBundle = loadJson(join(bundleDir, 'tauri.bundle.json'));
    list = readText(join(bundleDir, 'bundle-files.sha256'));
  } catch {
    return {
      problems: [
        ...problems,
        'the bundle is incomplete or unreadable (bundle-report.json, tauri.bundle.json and bundle-files.sha256 are required)',
      ],
    };
  }

  if (report?.target !== target) {
    fail('the bundle was built for a different target');
  }

  const product = report?.product ?? {};
  const { productId, bundleId, displayName } = product;
  const version = product.productVersion;
  if (!SLUG.test(productId ?? '') || productId.length > 64) {
    fail('the product id is missing or not a slug');
  }
  if (
    isPlaceholder(bundleId) ||
    typeof bundleId !== 'string' ||
    !BUNDLE_ID.test(bundleId)
  ) {
    fail('the product bundle id is missing, invalid or a placeholder');
  }
  if (!isSafeDisplayName(displayName)) {
    fail('the product display name is missing, unsafe or a placeholder');
  }
  if (!isSemver(version)) {
    fail('the product version is missing or not a semantic version');
  }

  // tauri.bundle.json is closed: exactly the one sidecar and the resources
  // directory the bundler writes. Any other key (signCommand, an NSIS
  // template, extra files, entitlements, ...) would reach the secret-holding
  // build, so it is refused rather than filtered.
  const sidecarName = `binaries/${productId}-node`;
  const external = tauriBundle?.bundle?.externalBin;
  if (
    !hasExactKeys(tauriBundle, ['bundle']) ||
    !hasExactKeys(tauriBundle.bundle, ['externalBin', 'resources']) ||
    !hasExactKeys(tauriBundle.bundle.resources, ['resources/']) ||
    tauriBundle.bundle.resources['resources/'] !== './' ||
    !Array.isArray(external) ||
    external.length !== 1 ||
    external[0] !== sidecarName
  ) {
    fail(
      'tauri.bundle.json is not exactly the expected externalBin and resources and nothing else',
    );
  }

  // Digest list: well formed, no duplicates, every digest right.
  const listed = new Map();
  for (const line of list.split('\n')) {
    if (line === '') continue;
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (
      !match ||
      !safeRelativePath(match[2]) ||
      !/^(binaries|resources)\//.test(match[2]) ||
      listed.has(match[2])
    ) {
      fail('bundle-files.sha256 has a malformed, duplicate or unsafe line');
      break;
    }
    let digest;
    try {
      digest = hashFile(join(bundleDir, ...match[2].split('/')));
    } catch {
      fail('a file listed in bundle-files.sha256 is missing or not regular');
      break;
    }
    if (digest !== match[1]) {
      fail('a file differs from its digest in bundle-files.sha256');
      break;
    }
    listed.set(match[2], match[1]);
  }
  if (listed.size === 0) fail('bundle-files.sha256 lists no files');

  // The converse: nothing on disk that the list does not name. A file added
  // after the fact, or a symlink Tauri would follow into the signed bundle,
  // is refused. The bundle root itself is never copied beyond listed files.
  const tree = new Set();
  const treeProblems = new Set();
  try {
    for (const root of ['binaries', 'resources']) {
      for (const path of walkTree(bundleDir, root, treeProblems))
        tree.add(path);
    }
  } catch {
    fail('binaries/ or resources/ is missing or cannot be listed');
  }
  for (const message of treeProblems) fail(message);
  if (
    tree.size > 0 &&
    ([...tree].some((path) => !listed.has(path)) ||
      [...listed.keys()].some((path) => !tree.has(path)))
  ) {
    fail('the files on disk are not exactly the files in bundle-files.sha256');
  }

  // The Node sidecar: compared with the COMMITTED pin record, not the report.
  const node = report?.node;
  const nodeVersion = node?.version;
  const dist =
    typeof nodeVersion === 'string' && NODE_VERSION.test(nodeVersion)
      ? nodeDistFor(target, nodeVersion)
      : undefined;
  const sidecarFile = dist
    ? `${sidecarName}-${target}${dist.exeSuffix}`
    : undefined;
  if (!trust.nodePins) {
    fail('no committed Node pin record was supplied to compare against');
  } else if (!dist) {
    fail('the bundle names no usable Node version for this target');
  } else {
    const committed = Object.hasOwn(trust.nodePins.pins ?? {}, nodeVersion)
      ? trust.nodePins.pins[nodeVersion]
      : undefined;
    const pinned =
      committed && Object.hasOwn(committed, dist.distFile)
        ? committed[dist.distFile]
        : undefined;
    if (!pinned) {
      fail('the Node version or file is not in the committed pin table');
    } else {
      if (node.distFile !== dist.distFile || node.archiveSha256 !== pinned) {
        fail('the bundle Node archive digest is not the committed pin');
      }
      if (!committedGpgVerified(trust.nodePins, nodeVersion)) {
        fail(
          'the committed pin record for this Node version is not gpg-verified',
        );
      }
      const sidecarDigest = listed.get(sidecarFile);
      if (sidecarDigest === undefined) {
        fail('the sidecar binary for the target is not in bundle-files.sha256');
      } else if (node.binarySha256 !== sidecarDigest) {
        fail('the sidecar digest is not the digest the report records');
      } else if (dist.pinnedIsBinary && sidecarDigest !== pinned) {
        fail('the sidecar is not the pinned node.exe');
      }
    }
  }
  // The report's own claim stays a necessary (not sufficient) condition.
  const reported = node?.pin;
  if (
    reported?.verification !== 'gpg-verified' ||
    !Array.isArray(reported.signerFingerprints) ||
    reported.signerFingerprints.length === 0
  ) {
    fail(
      'the bundle was not built from a gpg-verified Node pin (run the bundler with --require-verified-pins)',
    );
  }

  if (problems.length > 0) return { problems };
  // The helper list is itself a verified resource. Never trust the mode
  // bits of a downloaded artifact or a path supplied only by this list.
  const helpers = new Set();
  const manifest = 'resources/package-executables.sha256';
  if (listed.has(manifest)) {
    try {
      const file = join(bundleDir, manifest);
      if (target.includes('windows') || lstatSync(file).size > MAX_JSON_BYTES)
        throw new Error();
      const bytes = readFileSync(file);
      if (
        createHash('sha256').update(bytes).digest('hex') !==
        listed.get(manifest)
      )
        throw new Error();
      for (const line of bytes.toString('utf8').split('\n')) {
        if (!line) continue;
        const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
        if (
          !match ||
          !match[2].startsWith('resources/app/node_modules/') ||
          listed.get(match[2]) !== match[1] ||
          helpers.has(match[2])
        )
          throw new Error();
        helpers.add(match[2]);
      }
    } catch {
      return { problems: ['the package executable list is invalid'] };
    }
  }
  return {
    problems,
    verified: [...listed].map(([path, sha256]) => ({
      path,
      sha256,
      ...(helpers.has(path) ? { executable: true } : {}),
    })),
    overlay: {
      productName: displayName,
      identifier: bundleId,
      version,
      bundle: {
        externalBin: [sidecarName],
        resources: { 'resources/': './' },
        // The compile job has no signing key, and `tauri build` refuses to
        // run with updater artifacts requested and no key. The updater
        // archives are made and signed afterwards by `tauri signer sign` in
        // the signing job, which is the only place the key exists.
        createUpdaterArtifacts: false,
      },
    },
  };
}

/**
 * Copy exactly the verified files into `<destDir>/binaries` and
 * `<destDir>/resources`. Each file is read once, hashed again and written with
 * `wx` (never over an existing path or through a symlink), so nothing that was
 * not verified, and nothing that changed since, reaches the build.
 *
 * A workflow artifact does not carry the executable bit, so every file under
 * `binaries/` (the Node sidecar) and every verified package helper is staged
 * 0755. Other files are staged 0644.
 */
export function stageBundle(bundleDir, verified, destDir) {
  for (const { path, sha256, executable } of verified) {
    const from = join(bundleDir, ...path.split('/'));
    const stat = lstatSync(from);
    if (!stat.isFile()) throw new Error('not a regular file');
    const bytes = readFileSync(from);
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
      throw new Error('a file changed while being staged');
    }
    const to = join(destDir, ...path.split('/'));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, bytes, {
      flag: 'wx',
      mode: path.startsWith('binaries/') || executable ? 0o755 : 0o644,
    });
  }
}

// The second artifact hop also loses modes. Check the copy that will be
// signed, not just its counterpart in the bundle. Never execute a helper.
function restoreMacosHelpers(unsignedDir, productName, verified) {
  const root = realpathSync(unsignedDir);
  const resources = join(root, productName + '.app', 'Contents', 'Resources');
  for (const { path, sha256, executable } of verified) {
    if (!executable) continue;
    const file = join(resources, path.slice('resources/'.length));
    if (realpathSync(file) !== file) throw new Error();
    const fd = openSync(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = fstatSync(fd);
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        createHash('sha256').update(readFileSync(fd)).digest('hex') !== sha256
      ) {
        throw new Error();
      }
      fchmodSync(fd, 0o755);
    } finally {
      closeSync(fd);
    }
  }
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      return next;
    };
    switch (arg) {
      case '--secrets':
        options.secrets = true;
        break;
      case '--config':
        options.config = value();
        break;
      case '--inputs':
        options.productDir = value();
        options.bridge = value();
        break;
      case '--bundle':
        options.bundle = value();
        break;
      case '--target':
        options.target = value();
        break;
      case '--write-overlay':
        options.writeOverlay = value();
        break;
      case '--node-pins':
        options.nodePins = value();
        break;
      case '--stage':
        options.stage = value();
        break;
      case '--restore-macos-helpers':
        options.restoreMacosHelpers = value();
        break;
      case '--macos-app':
        options.macosApp = value();
        break;
      case '--signed-macos-app':
        options.signedMacosApp = value();
        break;
      case '--write-entitlements':
        options.writeEntitlements = value();
        break;
      default:
        throw new Error(`unknown option ${arg}`);
    }
  }
  return options;
}

/** Run the selected checks. Returns the process exit code. */
export function main(argv, env, io = {}) {
  const out = io.stderr ?? ((text) => process.stderr.write(text));
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    out(`release preflight: usage error: ${error.message}\n`);
    return 2;
  }
  if (
    !(
      options.secrets ||
      options.config ||
      options.productDir !== undefined ||
      options.bundle ||
      options.macosApp ||
      options.signedMacosApp
    )
  ) {
    out('release preflight: usage error: no check selected\n');
    return 2;
  }
  if (options.bundle && (!options.target || !options.nodePins)) {
    out(
      'release preflight: usage error: --bundle needs --target and --node-pins\n',
    );
    return 2;
  }
  if ((options.writeOverlay || options.stage) && !options.bundle) {
    out(
      'release preflight: usage error: --write-overlay and --stage need --bundle\n',
    );
    return 2;
  }
  if (
    options.restoreMacosHelpers !== undefined &&
    (!options.bundle ||
      !options.target.endsWith('-apple-darwin') ||
      !options.restoreMacosHelpers)
  ) {
    out(
      'release preflight: usage error: --restore-macos-helpers needs a macOS bundle and unsigned directory\n',
    );
    return 2;
  }
  if (options.writeEntitlements && !options.macosApp) {
    out(
      'release preflight: usage error: --write-entitlements needs --macos-app\n',
    );
    return 2;
  }

  const problems = [];
  if (options.secrets) problems.push(...checkSecrets(env));
  if (options.config) {
    try {
      problems.push(...checkUpdaterPubkey(readJson(options.config)));
    } catch {
      problems.push('the Tauri config is unreadable or not JSON');
    }
  }
  if (options.productDir !== undefined) {
    problems.push(...checkProductInputs(options.productDir, options.bridge));
  }
  let overlay;
  let verified;
  if (options.bundle) {
    let nodePins;
    try {
      nodePins = parseNodePins(readFileSync(options.nodePins, 'utf8'));
    } catch {
      problems.push('the committed Node pin table is unreadable');
    }
    const result = checkBundle(
      options.bundle,
      options.target,
      {},
      { nodePins },
    );
    problems.push(...result.problems);
    overlay = result.overlay;
    verified = result.verified;
  }
  if (options.macosApp) {
    try {
      problems.push(
        ...checkMacosUsage(
          readFileSync(join(options.macosApp, 'Contents', 'Info.plist'), 'utf8'),
        ),
      );
    } catch {
      problems.push('the macOS app has no readable Info.plist');
    }
  }
  if (options.signedMacosApp) {
    try {
      problems.push(...checkSignedMacosApp(options.signedMacosApp));
    } catch {
      problems.push('the signed macOS app cannot be read');
    }
  }

  if (problems.length > 0) {
    out('release preflight FAILED: the signed release path was not started.\n');
    for (const problem of problems) out(`  - ${problem}\n`);
    out(
      'See "Release pipeline" in packages/smrt-desktop/wrapper/README.md for the owner inputs this needs.\n',
    );
    return 1;
  }
  if (options.restoreMacosHelpers) {
    try {
      restoreMacosHelpers(
        options.restoreMacosHelpers,
        overlay.productName,
        verified,
      );
    } catch {
      out(
        'release preflight FAILED: an unsigned macOS package executable could not be verified.\n',
      );
      return 1;
    }
  }
  if (options.writeOverlay) {
    writeFileSync(
      options.writeOverlay,
      `${JSON.stringify(overlay, null, 2)}\n`,
    );
  }
  if (options.writeEntitlements) {
    writeFileSync(options.writeEntitlements, MACOS_ENTITLEMENTS);
  }
  if (options.stage) {
    try {
      stageBundle(options.bundle, verified, options.stage);
    } catch {
      out(
        'release preflight FAILED: the verified files could not be staged.\n',
      );
      return 1;
    }
  }
  out('release preflight passed.\n');
  return 0;
}

/** Compares real paths: pnpm calls this file through a symlink (smrt#6422). */
function isEntryPoint() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // no script argument, or not a file
  }
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2), process.env);
}
