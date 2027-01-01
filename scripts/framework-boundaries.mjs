// ADR 0007. Like the ledger, this runs from a clean checkout without a build.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { blankNonCode, SKIP_DIRS, TEST_FILE } from './smrt-model-scan.mjs';

// Freeze existing debt alongside the per-file checks. Lower this ceiling
// when retiring exceptions. A new exception is never an admission path.
const MAX_LEGACY_REFERENCES = 19;

const products =
  /^@(?:(?:tricia|ergot|arthur|hearth)\/|happyvertical\/(?:tricia|ergot|arthur|hearth)(?:[-/]|$))/;
const builder = /^@happyvertical\/smrt-app-shell(?:\/|$)/;
const editor = /^@happyvertical\/smrt-(?:app-models|core\/(?:app-models|cookbook\/tools))(?:\/|$)/;
// These six packages own public platform integration. No new umbrella hosts
// or technology-specific shells. Keep shared protocol libraries independent.
const platforms = new Set([
  'smrt-web',
  'smrt-android',
  'smrt-ios',
  'smrt-windows',
  'smrt-macos',
  'smrt-linux',
]);
const internalConsumers = new Map([
  ['smrt-mobile', new Set(['smrt-android', 'smrt-ios'])],
  ['smrt-desktop', new Set(['smrt-windows', 'smrt-macos', 'smrt-linux'])],
]);
const retiring = new Set([
  'smrt-android-host',
  'smrt-ios-cloud-session',
  'smrt-capacitor-app',
  'smrt-capacitor-session',
]);
// These are configuration presets inside one shell, never public hosts.
// An offline transport, cache or other data-only library is not a host.
const presetShell =
  /^smrt-(?:hosted|offline(?:-capable)?|standalone|local-and-cloud|paired)-(?:host|shell|sub-?shell)(?:-|$)/;
const alternativeShell =
  /^smrt-(?:(?:capacitor|tauri|electron|react-native)(?:-|$)|(?:web|android|ios|windows|macos|linux|mobile|desktop)-(?:host|shell|wrapper|runtime)(?:-|$))/;

const domains =
  /^@happyvertical\/smrt-(?:commerce|inventory|products|sales|education|manufacturing|bookings|expenses|human-resources|timesheets|budgets|subscriptions|marketing|ads|affiliates|ledgers)(?:[-/]|$)/;
const cookbook =
  /^(?:virtual:smrt-cookbook|@happyvertical\/smrt-(?:svelte\/cookbook|core\/cookbook|cookbook|template-sveltekit\/host))(?:[-/]|$)|(?:^|\/)smrt\.cookbook\.json$/;

function happyVerticalName(specifier) {
  return specifier?.match(/^@happyvertical\/([^/]+)/)?.[1];
}

function* enclosingManifests(dir, manifests) {
  for (; dir !== '.'; dir = posix.dirname(dir)) {
    const manifest = manifests.get(dir);
    // A manifest that only sets module type does not declare a package owner.
    if (manifest?.name) yield [dir, manifest];
  }
}

function scope(file, manifests) {
  const owners = [...enclosingManifests(posix.dirname(file), manifests)];
  const owner = happyVerticalName(owners[0]?.[1].name);
  let shell = false;
  let platform = false;
  let starter = false;
  for (const [dir, manifest] of owners) {
    const name = happyVerticalName(manifest.name);
    const relative = posix.relative(dir, file);
    shell ||= platforms.has(name) || internalConsumers.has(name);
    platform ||=
      name === 'smrt-app-runtime' ||
      retiring.has(name) ||
      (name === 'smrt-svelte' &&
        /^src\/components\/(?:app|workspace)\//.test(relative));
    starter ||=
      name?.startsWith('smrt-template-') === true &&
      /^(?:(?:cookbook-)?template\/|host\/|package\.json$)/.test(relative);
  }
  return {
    dir: owners[0]?.[0],
    owner,
    shell,
    platform: shell || platform,
    starter,
  };
}

function forbidden({ owner, shell, platform, starter }, specifier) {
  if (specifier.startsWith('platform:')) return true;
  if (specifier === 'cookbookExposure:true') return true;
  if (shell && specifier.startsWith('@capacitor/')) return true;
  const dependency = happyVerticalName(specifier);
  if (dependency !== owner) {
    if (retiring.has(dependency)) return true;
    const allowed = internalConsumers.get(dependency);
    if (allowed && !allowed.has(owner)) return true;
  }
  if (products.test(specifier) || editor.test(specifier)) return true;
  if (builder.test(specifier)) return true;
  if ((starter || platform) && cookbook.test(specifier)) return true;
  return platform && domains.test(specifier);
}

function* files(root, dir = '') {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name.startsWith('.') ||
        SKIP_DIRS.has(entry.name) ||
        ['build', 'coverage', 'testing', 'target'].includes(entry.name)
      )
        continue;
      yield* files(root, path);
    } else if (
      entry.isFile() &&
      (entry.name === 'package.json' ||
        (/\.(?:[cm]?[jt]sx?|svelte)$/.test(path) && !TEST_FILE.test(path)))
    ) {
      yield path;
    }
  }
}

function* manifestReferences(dir, pkg, manifests) {
  // Removing an old package also removes its admission. Check nested manifests
  // too, since the workspace can include members below the package root.
  const name = happyVerticalName(pkg.name);
  if (retiring.has(name) || alternativeShell.test(name) || presetShell.test(name)) {
    yield 'platform:' + name;
  }
  if (products.test(pkg.name) || editor.test(pkg.name) || builder.test(pkg.name)) yield pkg.name;
  for (const key of Object.keys(pkg.exports ?? {})) {
    if (!key.startsWith('./')) continue;
    const specifier = pkg.name + key.slice(1);
    if (editor.test(specifier)) yield specifier;
  }
  for (const deps of [
    pkg.dependencies,
    pkg.optionalDependencies,
    pkg.peerDependencies,
    pkg.devDependencies,
  ]) {
    for (const [name, version] of Object.entries(deps ?? {})) {
      yield name;
      const alias =
        /^(?:npm|workspace):((?:@[^/]+\/)?[\w.-]+)(?:@|$)/.exec(version);
      const relative = /^workspace:(\.\.?\/.+)$/.exec(version);
      const target = relative
        ? manifests.get(posix.join(dir, relative[1]).replace(/\/$/, ''))?.name
        : alias?.[1];
      if (target && target !== name) yield target;
    }
  }
}

function* sourceReferences(file, text, context, manifests) {
  // Include literal runtime lookups as well as import/export.
  // Ignore prose in comments, including backtick-quoted examples.
  let code;
  for (const match of text.matchAll(
    /(['"\x60])((?:@|virtual:|\.\.\/|\.\/|smrt\.cookbook)[\w./:-]+)\1/g,
  )) {
    let spec = match[2];
    if (spec.startsWith('.')) {
      const target = posix.join(posix.dirname(file), spec).replace(/\/$/, '');
      const [dir, manifest] =
        enclosingManifests(target, manifests).next().value ?? [];
      if (manifest?.name && dir !== context.dir) {
        const subpath = posix
          .relative(dir, target)
          .replace(/^src\//, '')
          .replace(/\.[cm]?[jt]sx?$/, '');
        spec = subpath ? manifest.name + '/' + subpath : manifest.name;
      }
    }
    if (!forbidden(context, spec)) continue;
    code ??= blankNonCode(text);
    if (code[match.index] === match[1]) yield spec;
  }

  if (
    (context.starter || context.platform) &&
    text.includes('cookbookExposure')
  ) {
    code ??= blankNonCode(text);
    // Quoted keys are blanked; check their original spelling at the same offset.
    for (const match of code.matchAll(
      /[{,]\s*(cookbookExposure|(['"])\s*\2)\s*:\s*true(?:\s+as\s+const)?(?=\s*[,}])/dg,
    )) {
      const [start, end] = match.indices[1];
      if (/^(['"]?)cookbookExposure\1$/.test(text.slice(start, end))) {
        yield 'cookbookExposure:true';
      }
    }
  }
}

function boundaryCounts(root) {
  const counts = new Map();
  const packages = join(root, 'packages');
  const paths = [...files(packages)];
  const manifests = new Map();
  for (const file of paths) {
    if (posix.basename(file) === 'package.json') {
      manifests.set(
        posix.dirname(file),
        JSON.parse(readFileSync(join(packages, file), 'utf8')),
      );
    }
  }
  for (const file of paths) {
    const context = scope(file, manifests);
    const dir = posix.dirname(file);
    const references =
      posix.basename(file) === 'package.json'
        ? manifestReferences(dir, manifests.get(dir), manifests)
        : sourceReferences(
            file,
            readFileSync(join(packages, file), 'utf8'),
            context,
            manifests,
          );
    for (const spec of references) {
      if (!forbidden(context, spec)) continue;
      const key = file + ' → ' + spec;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return Object.fromEntries([...counts].sort());
}

export function checkFrameworkBoundaries(root) {
  const path = join(root, 'scripts/framework-boundaries.json');
  const legacy = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  const actual = boundaryCounts(root);
  const problems = [];
  if (
    Object.values(legacy).reduce((sum, count) => sum + count, 0) >
    MAX_LEGACY_REFERENCES
  ) {
    problems.push('The frozen ADR 0007 exception count cannot grow.');
  }
  for (const [key, count] of Object.entries(legacy)) {
    if (!Number.isSafeInteger(count) || count < 1)
      problems.push('Invalid exception count for ' + key);
  }
  for (const key of new Set([...Object.keys(actual), ...Object.keys(legacy)])) {
    const count = actual[key] ?? 0;
    const allowed = legacy[key] ?? 0;
    if (count > allowed)
      problems.push(
        `${key} (${count} references, allowed ${allowed}). Check framework ownership and the six platform packages in ADR 0007. Do not extend legacy hosts.`,
      );
    if (count < allowed)
      problems.push(
        `${key} dropped to ${count}. Reduce or remove the old exception in scripts/framework-boundaries.json.`,
      );
  }
  return problems;
}
