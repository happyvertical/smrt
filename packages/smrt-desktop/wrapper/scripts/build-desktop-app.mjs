#!/usr/bin/env node
// Builds a desktop example app from this checkout and bundles it with
// `smrt desktop bundle`. Two apps are known (APPS below):
//
//   generic  examples/generic-app: the repository's own SvelteKit template.
//   tricia   examples/tricia: the app shell (packages/app-shell), the
//            desktop MVP product.
//
// Why a registry. The bundler installs production dependencies from the app's
// own pnpm-lock.yaml and refuses anything that is not a registry package
// (link:, file:, tarballs), so a bundle can only contain packages a registry
// serves. The workspace packages of this commit are not on a public registry,
// so this script serves them from a throwaway local one (Verdaccio on a
// loopback port, plain http is accepted by the bundler for loopback only):
// it packs the workspace packages the template needs, publishes them there,
// instantiates the repository's own SvelteKit template, resolves and builds
// the app against that registry, and bundles it. Nothing is published
// anywhere else, no credential is read, and everything lives under --out.
//
//   node build-desktop-app.mjs --out <dir outside the checkout> \
//     [--app generic|cookbook|tricia] \
//     [--targets aarch64-apple-darwin,x86_64-unknown-linux-gnu] [--measure] \
//     [--port <n>] [--bridge <file>] [--model-bank-smoke]
//
// Prerequisite: the workspace is installed and the app's packages are built
// (generic: `pnpm turbo run build --filter=@happyvertical/smrt-template-sveltekit...`;
// tricia: `--filter=@happyvertical/smrt-app-shell...` plus the cli and app-cli).
// POSIX hosts only (the CI job runs on Linux; the targets are cross-bundled).

import { stageBundle } from './release-preflight.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import {
  cpSync,
  existsSync,
  mkdirSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..', '..');

/**
 * The apps this script can build. `source` says where the application tree
 * comes from: the SvelteKit template, or a copy of the app shell. `example` is
 * the directory under examples/ with `smrt-desktop.json` (and an optional
 * `overlay/`).
 */
export const APPS = Object.freeze({
  generic: Object.freeze({
    example: 'generic-app',
    source: 'template',
    packageName: 'generic-smrt-app',
  }),
  cookbook: Object.freeze({
    example: 'generic-app',
    source: 'template',
    cookbook: 'desktop-smoke.cookbook.json',
    packageName: '@smrt-app/desktop-smoke',
  }),
  tricia: Object.freeze({
    example: 'tricia',
    source: 'app-shell',
    packageName: '@happyvertical/tricia-app',
  }),
});

/** Exact Verdaccio release (older than two weeks), installed with no scripts. */
export const VERDACCIO_VERSION = '6.2.4';
const SCOPE_PREFIX = '@happyvertical/smrt-';

/** Read every `packages/*` manifest: name -> { dir, json }. */
export function readWorkspacePackages(root) {
  const packages = new Map();
  for (const entry of readdirSync(join(root, 'packages'))) {
    const dir = join(root, 'packages', entry);
    const manifest = join(dir, 'package.json');
    if (!existsSync(manifest)) continue;
    const json = JSON.parse(readFileSync(manifest, 'utf8'));
    if (typeof json.name === 'string') packages.set(json.name, { dir, json });
  }
  return packages;
}

/**
 * The workspace packages an app needs: the roots (its own dependencies and
 * dev dependencies that are workspace packages) and everything they reach
 * through `dependencies`, `peerDependencies` and `optionalDependencies`
 * (never `devDependencies`). Sorted, so the order is deterministic.
 */
export function workspaceClosure(packages, appManifest) {
  const wanted = new Set();
  const stack = Object.keys({
    ...appManifest.dependencies,
    ...appManifest.devDependencies,
  }).filter((name) => packages.has(name));
  while (stack.length > 0) {
    const name = stack.pop();
    if (wanted.has(name)) continue;
    wanted.add(name);
    const { json } = packages.get(name);
    for (const field of [
      'dependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      for (const dependency of Object.keys(json[field] ?? {})) {
        if (packages.has(dependency) && !wanted.has(dependency)) {
          stack.push(dependency);
        }
      }
    }
  }
  return [...wanted].sort();
}

/**
 * Verdaccio configuration: the workspace `@happyvertical/smrt-*` packages are
 * served only from local storage (never proxied, so a published release can
 * not shadow this commit) and everything else proxies npmjs.
 */
export function registryConfig(storageDir) {
  return [
    `storage: ${JSON.stringify(join(storageDir, 'storage'))}`,
    'auth:',
    '  htpasswd:',
    `    file: ${JSON.stringify(join(storageDir, 'htpasswd'))}`,
    '    max_users: 10',
    'uplinks:',
    '  npmjs:',
    '    url: https://registry.npmjs.org/',
    'packages:',
    `  '${SCOPE_PREFIX}*':`,
    '    access: $all',
    '    publish: $authenticated',
    "  '@happyvertical/smrter':",
    '    access: $all',
    '    publish: $authenticated',
    "  '**':",
    '    access: $all',
    '    proxy: npmjs',
    // A publish carries the tarball base64-encoded in its JSON body; the
    // default limit (10mb) refuses a package of about 7.5 MB, which the app
    // shell has passed. The registry is loopback-only and lives for this run.
    'max_body_size: 100mb',
    'log: { type: stdout, format: pretty, level: warn }',
    '',
  ].join('\n');
}

/** Publish time recorded for the local packages (long past every age policy). */
export const BACKDATED_PUBLISH_TIME = '2020-01-01T00:00:00.000Z';

/**
 * A packument with every publish time set to `iso`. pnpm 11 refuses (or adds
 * to `minimumReleaseAgeExclude`, a key the bundler refuses) a version younger
 * than its release-age policy, and these packages were published seconds ago
 * to a registry that exists for this run only. Only the stored metadata of the
 * throwaway registry is changed, never a policy.
 */
export function backdatePackument(packument, iso = BACKDATED_PUBLISH_TIME) {
  const time = {};
  for (const key of Object.keys(packument.time ?? {})) time[key] = iso;
  return { ...packument, time };
}

/**
 * The app's `.npmrc`: the default registry and the `@happyvertical` scope both
 * point at the loopback registry (a scope line in a user or organisation
 * `.npmrc` would otherwise win over the default and fetch the released
 * packages instead of this commit's).
 */
export function appNpmrc(registryUrl) {
  return `registry=${registryUrl}\n@happyvertical:registry=${registryUrl}\n`;
}

/** True when `child` is `parent` or inside it (both already real paths). */
export function isInside(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep));
}

/**
 * The `catalog:` block of a pnpm-workspace.yaml as name -> range. Only the
 * flat `name: range` form the repository uses (optionally quoted).
 */
export function parseCatalog(yamlText) {
  const catalog = new Map();
  let inside = false;
  for (const line of yamlText.split('\n')) {
    if (/^catalog:\s*$/.test(line)) {
      inside = true;
      continue;
    }
    if (!inside) continue;
    if (/^\S/.test(line)) break;
    const match = /^\s+(?:'([^']+)'|"([^"]+)"|([^\s:'"]+)):\s*(.+?)\s*$/.exec(line);
    if (match) {
      catalog.set(match[1] ?? match[2] ?? match[3], match[4].replace(/^['"]|['"]$/g, ''));
    }
  }
  return catalog;
}

/** Dev dependencies the built app does not need (they only run its tests). */
const SHELL_DROPPED_DEV = new Set(['@happyvertical/smrt-vitest', 'vitest']);

/**
 * The `package.json` of the Tricia application tree, derived from the app
 * shell's: `workspace:*` and `catalog:` become the ranges `pnpm pack` would
 * publish (the local registry serves exactly the workspace versions), the test
 * tooling is dropped, and the shell package itself is added as a dependency.
 * The shell's build marks `@happyvertical/smrt-app-shell` external and
 * resolves its engine worker from that package at run time, so the bundle
 * must contain it as a registry package, exactly as any consumer app would.
 */
export function shellAppManifest(
  shell,
  packages,
  catalog,
  { packageName, packageManager, shellPackages = [] },
) {
  const resolveRange = (name, range) => {
    if (range === 'catalog:' || range === 'catalog:default') {
      const resolved = catalog.get(name);
      if (!resolved) throw new Error(`${name} has no catalog entry`);
      return resolved;
    }
    if (range.startsWith('workspace:')) {
      const workspace = packages.get(name);
      if (!workspace) throw new Error(`${name} is not a workspace package`);
      return `^${workspace.json.version}`;
    }
    return range;
  };
  const resolveAll = (map, drop = new Set()) =>
    Object.fromEntries(
      Object.entries(map ?? {})
        .filter(([name]) => !drop.has(name))
        .map(([name, range]) => [name, resolveRange(name, range)]),
    );
  const dependencies = resolveAll(shell.json.dependencies);
  dependencies[shell.json.name] = `^${shell.json.version}`;
  // The SMRT packages the product offers (`shellPackages` in its
  // smrt-desktop.json) are the product's own dependencies: the shell names
  // none, and the bundler packs only what is installed.
  for (const name of shellPackages) {
    dependencies[name] = resolveRange(name, 'workspace:*');
  }
  return {
    name: packageName,
    version: shell.json.version,
    private: true,
    type: 'module',
    packageManager,
    engines: shell.json.engines,
    // Native #lib paths resolve from the copied app's package boundary.
    imports: shell.json.imports,
    scripts: {
      build: 'svelte-kit sync && vite build',
      start: 'node build',
    },
    dependencies: Object.fromEntries(
      Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b)),
    ),
    devDependencies: resolveAll(shell.json.devDependencies, SHELL_DROPPED_DEV),
  };
}

/**
 * Whether a path (relative to the app shell, POSIX separators) belongs in the
 * Tricia application tree: its source, config and static files, without its
 * tests, its package-only tooling or anything generated (the smrt() Vite plugin
 * regenerates the generated routes and types in the copy).
 */
export function shellFileWanted(rel) {
  if (/\.test\.(?:ts|mjs|js)$/.test(rel)) return false;
  const generated = [
    'src/lib/server/smrt-register.ts',
    'src/lib/types/smrt-generated/',
    'src/types/smrt-generated/',
    'src/routes/api/apps/',
    'src/routes/api/approvals/',
    'src/routes/api/_changes/',
    'src/routes/api/_events/',
    'src/routes/api/_resources/',
  ];
  if (generated.some((prefix) => rel === prefix || rel.startsWith(prefix))) return false;
  return (
    rel === 'smrt.config.ts' ||
    rel === 'svelte.config.js' ||
    rel === 'tsconfig.json' ||
    rel === 'vite.config.ts' ||
    rel === 'tools/manifest-guard.ts' ||
    rel === 'tools/kit-config.ts' ||
    // Written into build/ by the Kit adapter step (#5546).
    rel === 'tools/start-entry.js' ||
    rel === 'tools/embed-entry.js' ||
    rel === 'tools/operator-entry.js' ||
    rel === 'tools/migrate-entry.js' ||
    rel.startsWith('src/') ||
    rel.startsWith('static/')
  );
}

/** Every wanted file under the app shell, relative, sorted. */
export function listShellFiles(shellDir) {
  const found = [];
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel);
      else if (entry.isFile() && shellFileWanted(rel)) found.push(rel);
    }
  };
  for (const top of ['src', 'static', 'tools']) {
    if (existsSync(join(shellDir, top))) walk(join(shellDir, top), top);
  }
  for (const file of ['smrt.config.ts', 'svelte.config.js', 'tsconfig.json', 'vite.config.ts']) {
    if (existsSync(join(shellDir, file))) found.push(file);
  }
  return found.sort();
}

/** The pnpm workspace file of an app tree: only the build scripts it needs. */
export const SHELL_APP_WORKSPACE_YAML = 'allowBuilds:\n  esbuild: true\n  protobufjs: true\n';

export function parseArgs(argv) {
  const options = {
    app: 'generic',
    out: undefined,
    targets: [],
    measure: false,
    port: 0,
    bridge: undefined,
    buildDir: undefined,
    native: false,
    closeBehavior: 'hide',
    modelBankSmoke: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = () => {
      i += 1;
      if (argv[i] === undefined) throw new Error(`${flag} needs a value`);
      return argv[i];
    };
    if (flag === '--out') options.out = value();
    else if (flag === '--app') options.app = value();
    else if (flag === '--targets') options.targets = value().split(',');
    else if (flag === '--measure') options.measure = true;
    else if (flag === '--port') options.port = Number(value());
    else if (flag === '--bridge') options.bridge = value();
    else if (flag === '--build-dir') options.buildDir = value();
    else if (flag === '--native') options.native = true;
    else if (flag === '--model-bank-smoke') options.modelBankSmoke = true;
    else if (flag === '--close-behavior') options.closeBehavior = value();
    else throw new Error(`unknown argument ${flag}`);
  }
  if (!Object.hasOwn(APPS, options.app)) {
    options.app = realpathSync(options.app);
    if (!existsSync(join(options.app, 'package.json'))) {
      throw new Error('--app must name a built app directory or a known example');
    }
  }
  if (!['hide', 'quit'].includes(options.closeBehavior)) throw new Error('--close-behavior must be hide or quit');
  if (options.modelBankSmoke && options.app !== 'generic') throw new Error('--model-bank-smoke requires --app generic');
  if (!options.out) throw new Error('--out is required');
  if (options.targets.length === 0) throw new Error('--targets is required');
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) {
    throw new Error('--port must be a port number (0 picks a free one)');
  }
  return options;
}

/**
 * A free loopback port. pnpm caches registry metadata per host and port, so a
 * fresh port per run keeps a stale cache from an earlier run's registry (with
 * the same package versions but other contents) from being believed.
 */
function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.on('error', rejectPort);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

function run(command, args, { cwd, env } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0] ?? ''} failed (${result.status})`);
  }
}

async function waitForRegistry(url, child) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error('the local registry exited');
    try {
      const response = await fetch(`${url}-/ping`);
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 200));
  }
  throw new Error('the local registry did not start');
}

async function startRegistry(root, port) {
  const tools = join(root, 'tools');
  mkdirSync(tools, { recursive: true });
  run('npm', [
    'install',
    '--prefix',
    tools,
    `verdaccio@${VERDACCIO_VERSION}`,
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
  ]);
  const registryDir = join(root, 'registry');
  mkdirSync(registryDir, { recursive: true });
  writeFileSync(join(registryDir, 'config.yaml'), registryConfig(registryDir));
  const url = `http://127.0.0.1:${port}/`;
  const child = spawn(
    process.execPath,
    [
      join(tools, 'node_modules', 'verdaccio', 'bin', 'verdaccio'),
      '--config',
      join(registryDir, 'config.yaml'),
      '--listen',
      `127.0.0.1:${port}`,
    ],
    { stdio: 'inherit' },
  );
  await waitForRegistry(url, child);
  // A throwaway account on a throwaway registry; the token never leaves --out.
  const created = await fetch(`${url}-/user/org.couchdb.user:publisher`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'publisher',
      password: `pw-${Math.random().toString(36).slice(2)}-${Date.now()}`,
      email: 'publisher@example.invalid',
    }),
  });
  const { token } = await created.json();
  if (typeof token !== 'string') throw new Error('registry sign-up failed');
  const userconfig = join(registryDir, 'publish.npmrc');
  writeFileSync(userconfig, `//127.0.0.1:${port}/:_authToken=${token}\n`);
  return { url, child, userconfig };
}

function publishWorkspace(packages, names, registry, root) {
  const packs = join(root, 'packs');
  mkdirSync(packs, { recursive: true });
  for (const name of names) {
    const { dir, json } = packages.get(name);
    if (json.private === true) {
      throw new Error(`${name} is private and cannot be published`);
    }
    console.error(`pack and publish ${name}`);
    const before = new Set(readdirSync(packs));
    run('pnpm', ['pack', '--pack-destination', packs], { cwd: dir });
    const tarball = readdirSync(packs).find((file) => !before.has(file));
    if (!tarball) throw new Error(`pnpm pack produced nothing for ${name}`);
    run('npm', [
      'publish',
      join(packs, tarball),
      '--registry',
      registry.url,
      // A scope mapping in an ambient .npmrc (the repository's own) wins over
      // --registry for scoped packages, so name the scope explicitly, and run
      // outside the checkout so no project .npmrc is read at all.
      `--@happyvertical:registry=${registry.url}`,
      '--userconfig',
      registry.userconfig,
      '--access',
      'public',
    ], { cwd: packs });
  }
}

function backdateLocalRegistry(root, names) {
  for (const name of names) {
    const file = join(root, 'registry', 'storage', ...name.split('/'), 'package.json');
    const packument = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify(backdatePackument(packument)));
  }
}

/** The app's package.json, from which the workspace closure is computed. */
function appRootManifest(app, packages) {
  if (app.source === 'template') {
    return JSON.parse(
      readFileSync(
        join(repoRoot, 'packages', 'template-sveltekit', 'template', 'package.json'),
        'utf8',
      ),
    );
  }
  const shell = packages.get('@happyvertical/smrt-app-shell');
  if (!shell) throw new Error('packages/app-shell is missing');
  const catalog = parseCatalog(readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8'));
  const { packageManager } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  const config = JSON.parse(
    readFileSync(
      join(repoRoot, 'packages', 'smrt-desktop', 'examples', app.example, 'smrt-desktop.json'),
      'utf8',
    ),
  );
  return shellAppManifest(shell, packages, catalog, {
    packageName: app.packageName,
    packageManager,
    shellPackages: config.shellPackages ?? [],
  });
}

function stageModelBankSmoke(app, version) {
  const file = 'model-bank-smoke.mjs';
  cpSync(join(here, file), join(app, file));
  const packagePath = join(app, 'package.json');
  const manifest = JSON.parse(readFileSync(packagePath, 'utf8'));
  manifest.dependencies['@happyvertical/smrt-desktop'] = version;
  writeFileSync(packagePath, `${JSON.stringify(manifest, null, 2)}\n`);
  const configPath = join(app, 'smrt-desktop.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  config.runtimeFiles = [...(config.runtimeFiles ?? []), file];
  config.sidecar.args = [`app/${file}`];
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
}

async function instantiateApp(app, root, registryUrl, manifest) {
  const dir = join(root, 'app');
  const example = join(repoRoot, 'packages', 'smrt-desktop', 'examples', app.example);
  if (app.source === 'template' && !app.cookbook) {
    const templateIndex = join(repoRoot, 'packages', 'template-sveltekit', 'index.js');
    const { copyTemplate } = await import(pathToFileURL(templateIndex).href);
    copyTemplate(dir, { name: app.packageName });
  } else if (app.source === 'app-shell') {
    const shellDir = join(repoRoot, 'packages', 'app-shell');
    for (const rel of listShellFiles(shellDir)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      cpSync(join(shellDir, rel), join(dir, rel));
    }
    writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(join(dir, 'pnpm-workspace.yaml'), SHELL_APP_WORKSPACE_YAML);
  }
  if (existsSync(join(example, 'overlay'))) {
    cpSync(join(example, 'overlay'), dir, { recursive: true });
  }
  cpSync(join(example, 'smrt-desktop.json'), join(dir, 'smrt-desktop.json'));
  // copyTemplate points the scope at the organisation registry; this app
  // resolves everything through the local one.
  writeFileSync(join(dir, '.npmrc'), appNpmrc(registryUrl));
  return dir;
}

/**
 * Production-only input for an already built adapter-node app. Workspace links
 * become the exact versions served by this run's registry. No source, dev
 * tooling, ambient pnpm hooks, scripts or credentials enter the staging app.
 */
export function builtAppManifest(manifest, packages) {
  const resolved = (dependencies) => Object.fromEntries(
    Object.entries(dependencies ?? {}).map(([name, range]) => {
      const workspace = packages.get(name);
      if (workspace) return [name, workspace.json.version];
      if (/^(?:link:|file:|workspace:|catalog:)/.test(range)) {
        throw new Error(`non-registry dependency ${name} is not in this workspace`);
      }
      return [name, range];
    }),
  );
  return {
    name: manifest.name,
    version: manifest.version,
    private: true,
    type: 'module',
    packageManager: manifest.packageManager,
    dependencies: resolved(manifest.dependencies),
    optionalDependencies: resolved(manifest.optionalDependencies),
  };
}

/** Stage only compiled output and public packaging inputs, never app source. */
export function stageBuiltApp(app, buildDir, root, registryUrl, manifest) {
  const dir = join(root, 'app');
  if (existsSync(dir)) throw new Error('staging app already exists; use a new --out');
  const build = realpathSync(buildDir ?? join(app, 'build'));
  if (!lstatSync(join(build, 'index.js')).isFile()) {
    throw new Error('build the adapter-node app with smrt app build first');
  }
  // cp must not turn a symlink to source or a secret outside the build into
  // a regular packaged file. The bundler performs its own stricter copy too.
  const check = (path) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('built app must contain no symlinks');
      if (entry.isDirectory()) check(join(path, entry.name));
      else if (!entry.isFile()) throw new Error('built app must contain only regular files');
    }
  };
  check(build);
  mkdirSync(dir, { recursive: true });
  cpSync(build, join(dir, 'build'), { recursive: true });
  const config = JSON.parse(readFileSync(join(app, 'smrt-desktop.json'), 'utf8'));
  for (const file of config.runtimeFiles ?? []) {
    if (typeof file !== 'string' || !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+$/.test(file) || file.split('/').some((part) => part === '.' || part === '..') || ['package.json', 'build', 'node_modules'].includes(file.split('/')[0])) {
      throw new Error('invalid runtime file');
    }
    const source = join(app, file);
    if (!lstatSync(source).isFile() || !isInside(realpathSync(app), realpathSync(source))) throw new Error('runtime file must be a regular app file');
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    cpSync(source, join(dir, file));
  }
  cpSync(join(app, 'smrt-desktop.json'), join(dir, 'smrt-desktop.json'));
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), 'packages: []\n');
  writeFileSync(join(dir, '.npmrc'), appNpmrc(registryUrl));
  return dir;
}

function buildBridge(root, given) {
  if (given) return resolve(given);
  const entry = join(repoRoot, 'packages', 'app-cli', 'dist', 'bin', 'smrt-mcp-bridge.js');
  if (!existsSync(entry)) {
    throw new Error('packages/app-cli is not built (no dist/bin/smrt-mcp-bridge.js)');
  }
  const bridge = join(root, 'smrt-mcp-bridge.mjs');
  run(join(repoRoot, 'node_modules', '.bin', 'esbuild'), [
    entry,
    '--bundle',
    '--platform=node',
    '--format=esm',
    '--target=node24',
    `--outfile=${bridge}`,
    '--log-level=warning',
    // CommonJS dependencies inside an ES module bundle need require().
    '--banner:js=import { createRequire as __smrtCreateRequire } from "node:module"; const require = __smrtCreateRequire(import.meta.url);',
  ]);
  return bridge;
}

/** Local unsigned macOS packaging; release signing remains release-preflight's. */
export function buildNativeApp(bundle, root, target, closeBehavior = 'hide', privateDocuments, cloudOrigin, appleFoundationModels = false, theme) {
  if (process.platform !== 'darwin' || target !== `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`) {
    throw new Error('--native requires the matching macOS host target');
  }
  if (privateDocuments !== undefined && target !== 'aarch64-apple-darwin') throw new Error('privateDocuments requires Darwin arm64');
  if (cloudOrigin !== undefined && target !== 'aarch64-apple-darwin') throw new Error('cloudOrigin requires Darwin arm64');
  const report = JSON.parse(readFileSync(join(bundle, 'bundle-report.json'), 'utf8'));
  const stage = join(root, 'native', target);
  if (existsSync(stage)) throw new Error('native staging directory already exists');
  cpSync(resolve(here, '..'), stage, { recursive: true, filter: (path) => {
    const rel = relative(resolve(here, '..'), path).split(sep)[0];
    return !['target', 'binaries', 'resources'].includes(rel);
  } });
  const files = readFileSync(join(bundle, 'bundle-files.sha256'), 'utf8').trim().split('\n').map((line) => {
    const match = /^([0-9a-f]{64})  ((?:binaries|resources)\/[^\0]+)$/.exec(line);
    if (!match || match[2].split('/').includes('..')) throw new Error('invalid bundle file list');
    return { sha256: match[1], path: match[2] };
  });
  stageBundle(bundle, files, stage);
  const externalBin = [`binaries/${report.product.productId}-node`];
  const appleEnabled = appleFoundationModels === true && target === 'aarch64-apple-darwin';
  if (appleEnabled) {
    const name = 'binaries/smrt-apple-foundation-models';
    const output = `${name}-${target}`;
    if (existsSync(join(stage, output))) throw new Error('reserved Apple Foundation Models helper path');
    run('xcrun', [
      '--sdk', 'macosx', 'swiftc', '-parse-as-library', '-target', 'arm64-apple-macosx13.0',
      '-O', 'native/apple-foundation-models.swift', '-o', output,
    ], { cwd: stage });
    externalBin.push(name);
  }
  const overlay = {
    productName: report.product.displayName,
    identifier: report.product.bundleId,
    version: report.product.productVersion,
    app: { windows: JSON.parse(readFileSync(join(stage, 'tauri.conf.json'), 'utf8')).app.windows.map((window) => ({ ...window, title: report.product.displayName })) },
    bundle: { externalBin, resources: { 'resources/': './' }, createUpdaterArtifacts: false, ...(cloudOrigin === undefined ? {} : { macOS: { minimumSystemVersion: '14.0' } }) },
    plugins: { 'smrt-desktop': {
      closeBehavior,
      ...(theme === undefined ? {} : { windowMaterial: typeof theme === 'string' ? 'none' : theme.windowMaterial ?? 'none' }),
      ...(privateDocuments === undefined ? {} : { privateDocuments }),
      ...(cloudOrigin === undefined ? {} : { cloudOrigin }),
      ...(appleEnabled ? { appleFoundationModels: true } : {}),
    } },
  };
  writeFileSync(join(stage, 'tauri.local.json'), `${JSON.stringify(overlay, null, 2)}\n`);
  run('tauri', ['build', '--no-sign', '--bundles', 'app', '--config', 'tauri.local.json', '--', '--locked'], {
    cwd: stage, env: { CARGO_TARGET_DIR: join(stage, 'target') },
  });
  const app = join(stage, 'target', 'release', 'bundle', 'macos', `${report.product.displayName}.app`);
  const zip = join(root, `${report.product.productId}-${target}-unsigned.zip`);
  run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
  return { app, zip };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  mkdirSync(options.out, { recursive: true });
  const root = realpathSync(options.out);
  if (isInside(realpathSync(repoRoot), root)) {
    throw new Error('--out must be outside the repository checkout');
  }
  const appSpec = APPS[options.app];
  if (!appSpec && isInside(realpathSync(options.app), root)) {
    throw new Error('--out must be outside the app checkout');
  }
  const packages = readWorkspacePackages(repoRoot);
  // The real cookbook command generates the app, including its root route
  // and locked-version declarations. Its manifest determines the package
  // closure, so scaffold before publishing the workspace packages.
  if (appSpec?.cookbook) {
    run(process.execPath, [
      join(repoRoot, 'packages', 'cli', 'bin', 'smrt.js'),
      'cookbook', 'apply',
      join(repoRoot, 'packages', 'smrt-desktop', 'examples', appSpec.example, appSpec.cookbook),
      join(root, 'app'),
      '--no-install', '--no-registry', '--manifests', join(repoRoot, 'packages'),
    ]);
  }
  const manifest = appSpec?.cookbook
    ? JSON.parse(readFileSync(join(root, 'app', 'package.json'), 'utf8'))
    : appSpec
    ? appRootManifest(appSpec, packages)
    : builtAppManifest(JSON.parse(readFileSync(join(options.app, 'package.json'), 'utf8')), packages);
  const modelBankVersion = options.modelBankSmoke
    ? packages.get('@happyvertical/smrt-desktop').json.version
    : undefined;
  if (modelBankVersion) {
    manifest.dependencies['@happyvertical/smrt-desktop'] = modelBankVersion;
  }
  const names = workspaceClosure(packages, manifest);
  console.error(`workspace packages to serve locally: ${names.length}`);

  const registry = await startRegistry(root, options.port || (await freePort()));
  try {
    publishWorkspace(packages, names, registry, root);
    backdateLocalRegistry(root, names);
    const app = appSpec
      ? await instantiateApp(appSpec, root, registry.url, manifest)
      : stageBuiltApp(options.app, options.buildDir, root, registry.url, manifest);
    if (modelBankVersion) stageModelBankSmoke(app, modelBankVersion);
    // The first install resolves the lock against the local registry; the
    // build is adapter-node's (`smrt app build` for the template, the same
    // Vite build for the shell).
    run('pnpm', ['install', '--ignore-scripts'], { cwd: app });
    if (appSpec?.cookbook) {
      run('pnpm', ['run', 'build'], { cwd: app });
    } else if (appSpec?.source === 'template') {
      run('pnpm', ['exec', 'smrt', 'app', 'build'], { cwd: app });
    } else if (appSpec) {
      run('pnpm', ['exec', 'svelte-kit', 'sync'], { cwd: app });
      run('pnpm', ['exec', 'vite', 'build'], { cwd: app });
    }
    const bridge = buildBridge(root, options.bridge);
    const smrt = join(repoRoot, 'packages', 'cli', 'bin', 'smrt.js');
    for (const target of options.targets) {
      const out = join(root, 'bundle', target);
      mkdirSync(dirname(out), { recursive: true });
      rmSync(out, { recursive: true, force: true });
      run(process.execPath, [
        smrt,
        'desktop',
        'bundle',
        '--app',
        app,
        '--bridge',
        bridge,
        '--target',
        target,
        '--out',
        out,
        '--node-cache',
        join(root, 'node-cache'),
        ...(options.measure ? ['--measure'] : []),
      ]);
      console.error(`bundled ${target}`);
      if (options.native) {
        const { privateDocuments, cloudOrigin, appleFoundationModels, theme } = JSON.parse(readFileSync(join(app, 'smrt-desktop.json'), 'utf8'));
        buildNativeApp(out, root, target, options.closeBehavior, privateDocuments, cloudOrigin, appleFoundationModels, theme);
      }
    }
  } finally {
    const stopped = registry.child.exitCode !== null || registry.child.signalCode !== null
      ? Promise.resolve()
      : new Promise((done) => registry.child.once('exit', done));
    registry.child.kill('SIGTERM');
    await stopped;
    rmSync(join(root, 'registry'), { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`build-desktop-app: ${error.message}`);
    process.exit(1);
  });
}
