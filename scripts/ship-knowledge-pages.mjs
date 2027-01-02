#!/usr/bin/env node
/**
 * Copies the committed OKF knowledge pages into each package's publish output
 * (#4689) so a consumer's `smrt docs:agents` can export them without the
 * monorepo checkout, and ships release catalog + capability metadata into
 * `@happyvertical/smrt-dev-mcp` (#6630), the CLI’s pinned dependency.
 *
 *   docs/knowledge/components/<unscoped-name>.md -> packages/<dir>/dist/smrt-knowledge.okf.md
 *   docs/knowledge/intents/*.md                 -> packages/smrt-dev-mcp/dist/knowledge/intents/
 *   public package metadata and built artifacts -> packages/smrt-dev-mcp/dist/knowledge/catalog.json
 *   UI slots, verified service exports, CLI cmds -> packages/smrt-dev-mcp/dist/knowledge/capabilities.json
 *
 * Contract constants mirror `packages/smrt-dev-mcp/src/knowledge/okf-bundle.ts`.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SHIPPED_COMPONENT_PAGE = 'smrt-knowledge.okf.md';
export const SHIPPED_INTENTS_DIR = join('knowledge', 'intents');
export const SHIPPED_CATALOG = join('knowledge', 'catalog.json');
export const SHIPPED_CAPABILITIES = join('knowledge', 'capabilities.json');

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function isSmrtPublicPackageName(name) {
  return (
    typeof name === 'string' &&
    /^@happyvertical\/(?:smrt(?:-|$)|smrter$)/.test(name)
  );
}

const SERVICE_NAME_EXACT_RE =
  /^(?:[A-Z][A-Za-z0-9]*(?:Service|Dispatcher|Resolver|Runner|Driver|Store|Builder|Limiter|Coordinator|Adapter|Gate|Engine)|(?:create|register|resolve|open|mount|define|with|smrt|build|check|validate|run|serve|enable)[A-Z][A-Za-z0-9]*(?:Plugin|Service|Runner|Driver|Jobs|Store|Runtime|Bus|Client|Prompt|Approval|Policy|Window|Host|Routes|Handler|Handlers|Tools|Turn)?)$/;

function resolveRelativeModuleFile(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const baseDir = dirname(fromFile);
  const stripped = specifier.replace(/\.(d\.mts|d\.cts|d\.ts|mjs|cjs|js|ts)$/, '');
  const candidates = [
    resolve(baseDir, specifier),
    resolve(baseDir, `${stripped}.ts`),
    resolve(baseDir, `${stripped}.d.ts`),
    resolve(baseDir, stripped, 'index.ts'),
    resolve(baseDir, stripped, 'index.d.ts'),
    resolve(baseDir, `${stripped}.js`),
  ];
  return (
    candidates.find(
      (file) => existsSync(file) && /\.(d\.ts|ts|mts|js|mjs)$/.test(file),
    ) ?? null
  );
}

function collectRuntimeValueExports(entryFile, visited = new Set()) {
  const realEntry = resolve(entryFile);
  if (visited.has(realEntry) || visited.size > 64 || !existsSync(realEntry)) {
    return new Set();
  }
  visited.add(realEntry);
  let content = '';
  try {
    content = readFileSync(realEntry, 'utf8');
  } catch {
    return new Set();
  }

  const typeOnlyDecls = new Set();
  for (const m of content.matchAll(
    /(?:^|\n)\s*(?:export\s+)?(?:declare\s+)?(?:type|interface)\s+([A-Za-z_$][\w$]*)\b/g,
  )) {
    typeOnlyDecls.add(m[1]);
  }
  for (const m of content.matchAll(
    /(?:^|\n)\s*import\s+type\s*\{([^}]+)\}/g,
  )) {
    for (const rawSpec of m[1].split(',')) {
      const trimmed = rawSpec.replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+as\s+/).map((p) => p.trim());
      const localName = parts[1] ?? parts[0];
      if (/^[A-Za-z_$][\w$]*$/.test(localName)) typeOnlyDecls.add(localName);
    }
  }
  for (const m of content.matchAll(/(?:^|\n)\s*import\s*\{([^}]+)\}/g)) {
    for (const rawSpec of m[1].split(',')) {
      const trimmed = rawSpec.replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (!/^type\s+/.test(trimmed)) continue;
      const rest = trimmed.replace(/^type\s+/, '').trim();
      const parts = rest.split(/\s+as\s+/).map((p) => p.trim());
      const localName = parts[1] ?? parts[0];
      if (/^[A-Za-z_$][\w$]*$/.test(localName)) typeOnlyDecls.add(localName);
    }
  }

  const directValueDecls = new Set();
  const valueNames = new Set();
  for (const m of content.matchAll(
    /(?:^|\n)\s*(?:export\s+)?(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:class|function|const|let|var|enum)\s+([A-Za-z_$][\w$]*)\b/g,
  )) {
    directValueDecls.add(m[1]);
  }
  for (const m of content.matchAll(
    /(?:^|\n)\s*export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:class|function|const|let|var|enum)\s+([A-Za-z_$][\w$]*)\b/g,
  )) {
    valueNames.add(m[1]);
  }

  for (const m of content.matchAll(
    /(?:^|\n)\s*export\s*\{([^}]+)\}(?:\s*from\s*['"]([^'"]+)['"])?/g,
  )) {
    const specList = m[1];
    const fromSpec = m[2];
    const targetValues = fromSpec
      ? (() => {
          const targetFile = resolveRelativeModuleFile(realEntry, fromSpec);
          return targetFile
            ? collectRuntimeValueExports(targetFile, new Set(visited))
            : null;
        })()
      : null;

    for (const rawSpec of specList.split(',')) {
      const trimmed = rawSpec.replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (!trimmed || /^type\s+/.test(trimmed)) continue;
      const parts = trimmed.split(/\s+as\s+/).map((p) => p.trim());
      const localName = parts[0];
      const exportedName = parts[1] ?? parts[0];
      if (!/^[A-Za-z_$][\w$]*$/.test(exportedName)) continue;
      if (fromSpec) {
        if (targetValues && !targetValues.has(localName)) continue;
      } else if (
        typeOnlyDecls.has(localName) &&
        !directValueDecls.has(localName)
      ) {
        continue;
      }
      valueNames.add(exportedName);
    }
  }

  for (const m of content.matchAll(
    /(?:^|\n)\s*export\s*\*\s*from\s*['"]([^'"]+)['"]/g,
  )) {
    const targetFile = resolveRelativeModuleFile(realEntry, m[1]);
    if (targetFile) {
      for (const sym of collectRuntimeValueExports(targetFile, visited)) {
        valueNames.add(sym);
      }
    }
  }

  return valueNames;
}

function resolveExportDeclarationTarget(pkgDir, target) {
  let targetStr = '';
  if (typeof target === 'string') {
    targetStr = target;
  } else if (Array.isArray(target)) {
    for (const item of target) {
      const found = resolveExportDeclarationTarget(pkgDir, item);
      if (found) return found;
    }
    return null;
  } else if (target && typeof target === 'object') {
    for (const key of ['import', 'default', 'node', 'browser', 'types']) {
      if (target[key]) {
        const found = resolveExportDeclarationTarget(pkgDir, target[key]);
        if (found) return found;
      }
    }
    return null;
  }
  if (!targetStr || targetStr.includes('*')) return null;
  const rel = targetStr.replace(/^\.\//, '');
  const stripped = rel
    .replace(/^dist\/lib\//, '')
    .replace(/^dist\//, '')
    .replace(/\.(d\.mts|d\.cts|d\.ts|mjs|cjs|js)$/, '');

  // Prefer authored `src/` TypeScript first (preserves `export type` vs value
  // exports and relative `export *` edges), falling back to `dist/*.d.ts`.
  const candidates = [
    join(pkgDir, 'src', `${stripped}.ts`),
    join(pkgDir, 'src', stripped, 'index.ts'),
    join(pkgDir, `${stripped}.ts`),
    join(pkgDir, 'dist', `${stripped}.d.ts`),
    join(pkgDir, 'dist', 'lib', `${stripped}.d.ts`),
    join(pkgDir, rel),
  ];
  return (
    candidates.find(
      (file) => existsSync(file) && /\.(d\.ts|ts|mts|js|mjs)$/.test(file),
    ) ?? null
  );
}

function extractVerifiedPackageServices(
  pkgDir,
  pkgName,
  version,
  exportsMap,
  excludedSymbols,
) {
  const services = [];
  const seen = new Set();
  const rawExports =
    exportsMap && typeof exportsMap === 'object' && !Array.isArray(exportsMap)
      ? exportsMap
      : { '.': './dist/index.d.ts' };
  const keys = Object.keys(rawExports);
  const subpaths =
    keys.length > 0 && keys.every((k) => !k.startsWith('.'))
      ? [['.', rawExports]]
      : Object.entries(rawExports).filter(([k]) => k.startsWith('.'));

  for (const [subpath, target] of subpaths) {
    if (
      subpath === './manifest' ||
      subpath === './manifest.json' ||
      subpath === './smrt-knowledge.json' ||
      subpath === './package.json' ||
      subpath.startsWith('./template/') ||
      subpath.startsWith('./cookbook-template/') ||
      subpath.startsWith('./i18n') ||
      subpath.endsWith('.css') ||
      subpath.endsWith('.json')
    ) {
      continue;
    }
    const declFile = resolveExportDeclarationTarget(pkgDir, target);
    if (!declFile) continue;
    const importPath =
      subpath === '.' ? pkgName : `${pkgName}/${subpath.slice(2)}`;
    for (const symbol of collectRuntimeValueExports(declFile)) {
      if (
        !SERVICE_NAME_EXACT_RE.test(symbol) ||
        symbol.endsWith('Collection') ||
        symbol.endsWith('Error') ||
        symbol.endsWith('Options') ||
        symbol.endsWith('Props') ||
        excludedSymbols.has(symbol)
      ) {
        continue;
      }
      const id = `${importPath}#${symbol}`;
      if (seen.has(id)) continue;
      seen.add(id);
      services.push({
        id,
        symbol,
        packageName: pkgName,
        version,
        subpath,
        importPath,
        entrypoint: `${importPath} (${symbol})`,
        summary: `Exported capability ${symbol} from ${importPath}.`,
      });
    }
  }
  return services;
}

const QUOTED_STRING_PATTERN =
  "(?:'((?:[^'\\\\]|\\\\.)*)'|\"((?:[^\"\\\\]|\\\\.)*)\"|`((?:[^`\\\\$]|\\\\.|\\$(?!\\{))*)`)";

function unescapeLiteral(a, b, c) {
  const raw = a ?? b ?? c ?? '';
  return raw
    .replace(/\\(['"`\\])/g, '$1')
    .replace(/\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractRegisteredCliCommands(rootDir) {
  const cliSrcDir = join(rootDir, 'packages', 'cli', 'src');
  if (!existsSync(cliSrcDir)) return [];
  const commandsDir = join(cliSrcDir, 'commands');
  const files = [
    join(cliSrcDir, 'cli-generator.ts'),
    join(cliSrcDir, 'app', 'cli.ts'),
    ...(existsSync(commandsDir)
      ? readdirSync(commandsDir)
          .filter(
            (f) =>
              f.endsWith('.ts') &&
              !f.endsWith('.test.ts') &&
              !f.endsWith('.spec.ts'),
          )
          .sort()
          .map((f) => join(commandsDir, f))
      : []),
  ].filter((f) => existsSync(f));

  const nameThenDesc = new RegExp(
    `name\\s*:\\s*['"]([a-z][a-z0-9:_-]*(?:\\s+[a-z0-9:_-]+)*)['"]\\s*,\\s*(?:aliases\\s*:\\s*\\[([^\\]]*)\\]\\s*,\\s*)?description\\s*:\\s*${QUOTED_STRING_PATTERN}(?:\\s*,\\s*aliases\\s*:\\s*\\[([^\\]]*)\\])?`,
    'gms',
  );

  const seen = new Map();
  for (const file of files) {
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const m of text.matchAll(nameThenDesc)) {
      const cmdName = m[1].trim();
      if (cmdName === 'smrt' || cmdName.length < 2) continue;
      const summary = unescapeLiteral(m[3], m[4], m[5]);
      if (!summary) continue;
      const aliasSource = `${m[2] ?? ''} ${m[6] ?? ''}`;
      const aliases = [
        ...aliasSource.matchAll(/['"]([a-z][a-z0-9:_-]*(?:\s+[a-z0-9:_-]+)*)['"]/g),
      ].map((a) => a[1]);
      if (!seen.has(cmdName)) {
        seen.set(cmdName, {
          command: `smrt ${cmdName}`,
          name: cmdName,
          aliases: [...new Set(aliases)],
          summary,
        });
      }
    }
  }

  // Extract `smrt app <subcommand>` operations from `APP_COMMANDS` in `app/cli.ts`.
  const appCliPath = join(cliSrcDir, 'app', 'cli.ts');
  if (existsSync(appCliPath)) {
    const appText = readFileSync(appCliPath, 'utf8');
    const appBlock = /APP_COMMANDS[\s\S]*?Object\.freeze\(\{([\s\S]*?)\}\);/.exec(
      appText,
    )?.[1];
    if (appBlock) {
      const appEntryPattern = new RegExp(
        `(?:['"]([^'"]+)['"]|([a-z][a-z0-9-]*))\\s*:\\s*${QUOTED_STRING_PATTERN}`,
        'gms',
      );
      for (const m of appBlock.matchAll(appEntryPattern)) {
        const rawSpec = (m[1] ?? m[2] ?? '').trim();
        const subName = rawSpec.split(/\s+/)[0];
        const summary = unescapeLiteral(m[3], m[4], m[5]);
        if (!subName || !summary) continue;
        const cmdKey = `app ${subName}`;
        if (!seen.has(cmdKey)) {
          seen.set(cmdKey, {
            command: `smrt app ${rawSpec}`,
            name: cmdKey,
            aliases: [],
            summary,
          });
        }
      }
    }
  }

  // Ensure `onboard` (whose description uses an interpolated URL constant) is present.
  if (!seen.has('onboard') && existsSync(join(commandsDir, 'onboard.ts'))) {
    seen.set('onboard', {
      command: 'smrt onboard',
      name: 'onboard',
      aliases: [],
      summary:
        'Short versioned orientation and project discovery summary for coding agents.',
    });
  }

  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Project the public package inventory and generated knowledge (`catalog.json`),
 * keeping categories strictly schema-v1 compatible with `onboard-catalog.ts`
 * (`package`, `component`, `recipe`, `surface`), plus `capabilities.json`
 * carrying verified UI slots, exported services, and registered CLI commands.
 */
function shipCliCatalog(rootDir, packageDir, cliVersion) {
  const entries = [];
  const diagnostics = [];
  const uiSlots = [];
  const services = [];
  const packagesDir = join(rootDir, 'packages');

  for (const directory of readdirSync(packagesDir).sort()) {
    const dir = join(packagesDir, directory);
    if (!existsSync(join(dir, 'package.json'))) continue;
    const {
      name,
      version,
      private: isPrivate,
      description,
      exports,
    } = readJson(join(dir, 'package.json'));
    if (isPrivate || !isSmrtPublicPackageName(name) || typeof version !== 'string') {
      continue;
    }

    const meta = {
      layer: 'smrt',
      packageName: name,
      version,
      origin: 'release-catalog',
    };
    const source = `packages/${directory}`;
    const guide = existsSync(join(dir, 'AGENTS.md'))
      ? `${source}/AGENTS.md`
      : undefined;
    const headings = guide
      ? readFileSync(join(dir, 'AGENTS.md'), 'utf8').match(/^#{1,6}\s+[^\n]+/gm)
      : undefined;
    entries.push({
      ...meta,
      category: 'package',
      id: name,
      source: `${source}/package.json`,
      summary: description,
      guide,
      keywords: headings?.join(' '),
    });

    const excludedServiceSymbols = new Set();
    const path = join(dir, 'dist/smrt-knowledge.json');
    if (!existsSync(path)) {
      if (exports?.['./smrt-knowledge.json']) {
        diagnostics.push(
          `${name}@${version} did not provide its knowledge artifact.`,
        );
      }
    } else {
      const artifact = readJson(path);
      if (
        artifact.schemaVersion !== 1 ||
        artifact.packageName !== name ||
        (artifact.packageVersion && artifact.packageVersion !== version)
      ) {
        diagnostics.push(
          `${name}@${version} has a mismatched knowledge artifact.`,
        );
      } else {
        const facts = { ...meta, source: `${source}/dist/smrt-knowledge.json` };
        for (const object of artifact.objects ?? []) {
          if (typeof object.name === 'string') {
            excludedServiceSymbols.add(object.name);
          }
          if (typeof object.collection === 'string') {
            excludedServiceSymbols.add(object.collection);
          }
          entries.push({
            ...facts,
            category: 'component',
            id: object.qualifiedName ?? object.name,
            title: object.name,
            summary: object.description,
            guide,
          });
        }
        for (const recipe of artifact.recipes ?? []) {
          entries.push({
            ...facts,
            category: 'recipe',
            id: recipe.id,
            title: recipe.label,
            summary: recipe.summary,
            keywords: recipe.synonyms?.join(' '),
            next: 'smrt kitchen',
          });
        }
        for (const surface of artifact.surfaces ?? []) {
          entries.push({
            ...facts,
            category: 'surface',
            id: `${surface.kind}:${surface.name}`,
            summary: surface.description ?? surface.operation,
            exposure: 'unknown',
          });
        }
      }
    }

    if (exports?.['./ui']) {
      const uiCandidate = [
        join(dir, 'src/ui.ts'),
        join(dir, 'dist/ui.js'),
        join(dir, 'dist/ui.d.ts'),
      ].find((candidate) => existsSync(candidate));
      if (uiCandidate) {
        const uiSrc = readFileSync(uiCandidate, 'utf8');
        const slotPattern =
          /(?:['"]([a-z0-9-]+)['"]|([a-zA-Z0-9_]+))\s*:\s*\{([^{}]*?id\s*:\s*['"]([a-z0-9-]+)['"][^{}]*?)\}/gms;
        const seenSlots = new Set();
        for (const m of uiSrc.matchAll(slotPattern)) {
          const slotId = m[4];
          if (!slotId || seenSlots.has(slotId)) continue;
          seenSlots.add(slotId);
          const body = m[3];
          const label =
            /label\s*:\s*['"]([^'"]+)['"]/.exec(body)?.[1] ?? slotId;
          const slotSummary =
            /description\s*:\s*['"]([^'"]+)['"]/.exec(body)?.[1] ??
            `UI slot ${slotId} exported by ${name}/ui`;
          const slotCategory = /category\s*:\s*['"]([^'"]+)['"]/.exec(
            body,
          )?.[1];
          const propsInterface = /propsInterface\s*:\s*['"]([^'"]+)['"]/.exec(
            body,
          )?.[1];
          uiSlots.push({
            id: `${name}/ui#${slotId}`,
            slotId,
            label,
            title: `${label} (${slotId})`,
            packageName: name,
            version,
            summary: slotSummary,
            entrypoint: `${name}/ui (${slotId}${propsInterface ? `: ${propsInterface}` : ''})`,
            category: slotCategory,
            propsInterface,
          });
        }
      }
    }

    services.push(
      ...extractVerifiedPackageServices(
        dir,
        name,
        version,
        exports,
        excludedServiceSymbols,
      ),
    );
  }

  const cliCommands = extractRegisteredCliCommands(rootDir);

  const catalogTarget = join(packageDir, 'dist', SHIPPED_CATALOG);
  mkdirSync(dirname(catalogTarget), { recursive: true });
  writeFileSync(
    catalogTarget,
    `${JSON.stringify({ schemaVersion: 1, cliVersion, entries, diagnostics })}\n`,
  );

  const capabilitiesTarget = join(packageDir, 'dist', SHIPPED_CAPABILITIES);
  mkdirSync(dirname(capabilitiesTarget), { recursive: true });
  writeFileSync(
    capabilitiesTarget,
    `${JSON.stringify({ schemaVersion: 1, cliVersion, uiSlots, services, cliCommands })}\n`,
  );
}

/**
 * Ship the pages for one package directory. Returns the files written
 * (relative to the package), or [] when the package publishes no dist.
 */
export function shipPackageKnowledge(packageDir, rootDir = defaultRoot) {
  const pkg = readJson(join(packageDir, 'package.json'));
  if (pkg.private || !existsSync(join(packageDir, 'dist'))) return [];
  const unscoped = String(pkg.name).replace(/^@[^/]+\//, '');
  const source = join(
    rootDir,
    'docs',
    'knowledge',
    'components',
    `${unscoped}.md`,
  );
  const written = [];
  if (existsSync(source)) {
    copyFileSync(source, join(packageDir, 'dist', SHIPPED_COMPONENT_PAGE));
    written.push(join('dist', SHIPPED_COMPONENT_PAGE));
  } else {
    // Not an error (#5705): the post-merge workflow generates the page. Drop a
    // copy left by an earlier build so dist never ships a page for a source
    // that has none.
    rmSync(join(packageDir, 'dist', SHIPPED_COMPONENT_PAGE), { force: true });
    console.warn(
      `[knowledge:ship] ${pkg.name} has no knowledge page yet (docs/knowledge/components/${unscoped}.md); the post-merge regeneration PR adds it.`,
    );
  }

  if (pkg.name === '@happyvertical/smrt-dev-mcp') {
    const intentsSource = join(rootDir, 'docs', 'knowledge', 'intents');
    const intentsTarget = join(packageDir, 'dist', SHIPPED_INTENTS_DIR);
    // Replace, never merge: a retired intent page must not linger in dist.
    rmSync(intentsTarget, { recursive: true, force: true });
    mkdirSync(intentsTarget, { recursive: true });
    for (const name of readdirSync(intentsSource)) {
      if (!name.endsWith('.md')) continue;
      copyFileSync(join(intentsSource, name), join(intentsTarget, name));
      written.push(join('dist', SHIPPED_INTENTS_DIR, name));
    }
  }
  if (pkg.name === '@happyvertical/smrt-dev-mcp' && typeof pkg.version === 'string') {
    shipCliCatalog(rootDir, packageDir, pkg.version);
    written.push(
      join('dist', SHIPPED_CATALOG),
      join('dist', SHIPPED_CAPABILITIES),
    );
  }

  if (pkg.name === '@happyvertical/smrt-cli') {
    // A rebuild or prepack can reuse dist. Remove the obsolete copies.
    rmSync(join(packageDir, 'dist', SHIPPED_INTENTS_DIR), {
      recursive: true,
      force: true,
    });
    rmSync(join(packageDir, 'dist', SHIPPED_CATALOG), { force: true });
    rmSync(join(packageDir, 'dist', SHIPPED_CAPABILITIES), { force: true });
  }

  return written;
}

/** Ship the pages for every workspace package. */
export function shipAllKnowledge(rootDir = defaultRoot) {
  const packagesDir = join(rootDir, 'packages');
  let shipped = 0;
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(packagesDir, entry.name);
    if (!existsSync(join(dir, 'package.json'))) continue;
    if (shipPackageKnowledge(dir, rootDir).length > 0) shipped += 1;
  }
  return shipped;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    // `pnpm build --force` appends its flags to the last command; ignore them.
    const target = process.argv.slice(2).find((arg) => !arg.startsWith('-'));
    if (target) {
      const written = shipPackageKnowledge(resolve(target));
      console.log(`[knowledge:ship] ${written.length} file(s) for ${target}`);
    } else {
      console.log(
        `[knowledge:ship] shipped pages into ${shipAllKnowledge()} package(s)`,
      );
    }
  } catch (error) {
    console.error(`[knowledge:ship] ${error.message}`);
    process.exit(1);
  }
}
