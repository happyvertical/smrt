#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parse } from 'acorn';

function fail(message) {
  throw new Error(message);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });

  if (result.error) {
    fail(`Failed to run ${command}: ${result.error.message}`);
  }

  if (result.status !== 0) {
    const stderr = result.stderr?.trim();
    fail(
      `${command} ${args.join(' ')} exited with code ${result.status}${
        stderr ? `\n${stderr}` : ''
      }`,
    );
  }

  return result.stdout;
}

function collectTypePaths(packageJson) {
  const typePaths = new Set();

  if (typeof packageJson.types === 'string') {
    typePaths.add(packageJson.types);
  }

  const visit = (value) => {
    if (!value || typeof value !== 'object') {
      return;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }

    for (const [key, child] of Object.entries(value)) {
      if (key === 'types' && typeof child === 'string') {
        typePaths.add(child);
        continue;
      }

      visit(child);
    }
  };

  visit(packageJson.exports);

  return [...typePaths].map((filePath) => filePath.replace(/^\.\//, ''));
}

function collectRuntimePaths(packageJson, resourceExports) {
  const runtimePaths = new Set();

  const addPath = (filePath) => {
    if (typeof filePath === 'string') {
      runtimePaths.add(filePath.replace(/^\.\//, ''));
    }
  };

  if (typeof packageJson.main === 'string') {
    addPath(packageJson.main);
  }

  if (typeof packageJson.module === 'string') {
    addPath(packageJson.module);
  }

  if (typeof packageJson.svelte === 'string') {
    addPath(packageJson.svelte);
  }

  const visit = (value, currentKey) => {
    if (!value || typeof value !== 'object') {
      if (typeof value === 'string' && currentKey !== 'types') {
        addPath(value);
      }
      return;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, currentKey);
      }
      return;
    }

    for (const [key, child] of Object.entries(value)) {
      if (!resourceExports.has(key)) visit(child, key);
    }
  };

  visit(packageJson.exports);

  return [...runtimePaths];
}

function escapeRegex(source) {
  return source.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
}

function archiveHasPath(archiveEntries, relativePath) {
  const archivePath = `package/${relativePath}`;

  if (!archivePath.includes('*')) {
    return archiveEntries.has(archivePath);
  }

  const pattern = new RegExp(
    `^${escapeRegex(archivePath).replaceAll('*', '[^/]+')}$`,
  );

  return [...archiveEntries].some((entry) => pattern.test(entry));
}

/** Resource declarations classify copied files, never runtime import edges. */
function collectResourceExports(packageJson, archiveEntries) {
  const declared = packageJson.smrt?.resourceExports;
  if (declared === undefined) return new Set();
  if (!Array.isArray(declared))
    fail(
      'smrt.resourceExports must be an array of literal-directory export patterns',
    );
  const resources = new Set();
  for (const subpath of declared) {
    // Require a non-root directory and one terminal wildcard. An exact,
    // unconditioned mapping prevents a declaration from hiding other branches.
    if (
      typeof subpath !== 'string' ||
      !/^\.\/(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)+\*$/.test(subpath) ||
      resources.has(subpath) ||
      packageJson.exports?.[subpath] !== subpath
    ) {
      fail(
        `Invalid smrt.resourceExports declaration: ${JSON.stringify(subpath)}; use a unique directory pattern such as "./template/*" with an identical unconditioned export target`,
      );
    }
    const prefix = `package/${subpath.slice(2, -1)}`;
    if (
      ![...archiveEntries].some(
        (entry) => entry.startsWith(prefix) && !entry.endsWith('/'),
      )
    ) {
      fail(`smrt.resourceExports ${subpath} has no packed files`);
    }
    resources.add(subpath);
  }
  return resources;
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function getPathStem(filePath) {
  return filePath.replace(
    /\.(?:d\.(?:cts|mts|ts)|[cm]?ts|[cm]?js|svelte)$/,
    '',
  );
}

function isRuntimeSourceFile(filePath) {
  return /\.(?:[cm]?js|svelte)$/.test(filePath);
}

function isTypeSourceFile(filePath) {
  return /\.d\.(?:cts|mts|ts)$/.test(filePath);
}

function resolveRuntimeCandidates(basePath) {
  const stems = new Set([basePath, getPathStem(basePath)]);
  const candidates = new Set();

  for (const stem of stems) {
    candidates.add(stem);
    candidates.add(`${stem}.js`);
    candidates.add(`${stem}.mjs`);
    candidates.add(`${stem}.cjs`);
    candidates.add(`${stem}.svelte`);
    candidates.add(join(stem, 'index.js'));
    candidates.add(join(stem, 'index.mjs'));
    candidates.add(join(stem, 'index.cjs'));
    candidates.add(join(stem, 'index.svelte'));
  }

  return [...candidates];
}

function resolveTypeCandidates(basePath) {
  const stems = new Set([basePath, getPathStem(basePath)]);
  const candidates = new Set();

  for (const stem of stems) {
    candidates.add(stem);
    candidates.add(`${stem}.d.ts`);
    candidates.add(`${stem}.d.mts`);
    candidates.add(`${stem}.d.cts`);
    candidates.add(`${stem}.ts`);
    candidates.add(`${stem}.mts`);
    candidates.add(`${stem}.cts`);
    candidates.add(`${stem}.js`);
    candidates.add(`${stem}.mjs`);
    candidates.add(`${stem}.cjs`);
    candidates.add(`${stem}.svelte`);
    candidates.add(`${stem}.svelte.d.ts`);
    candidates.add(join(stem, 'index.d.ts'));
    candidates.add(join(stem, 'index.d.mts'));
    candidates.add(join(stem, 'index.d.cts'));
    candidates.add(join(stem, 'index.ts'));
    candidates.add(join(stem, 'index.mts'));
    candidates.add(join(stem, 'index.cts'));
    candidates.add(join(stem, 'index.js'));
    candidates.add(join(stem, 'index.mjs'));
    candidates.add(join(stem, 'index.cjs'));
    candidates.add(join(stem, 'index.svelte'));
    candidates.add(join(stem, 'index.svelte.d.ts'));
  }

  return [...candidates];
}

function isWithinPackageRoot(packageRoot, targetPath) {
  const relativePath = relative(packageRoot, targetPath);
  return (
    targetPath === packageRoot ||
    (relativePath !== '..' &&
      !relativePath.startsWith(`..${sep}`) &&
      relativePath !== '')
  );
}

function findExistingPackageCandidate(
  packageRoot,
  basePath,
  candidateResolver,
  predicate = () => true,
) {
  for (const candidate of candidateResolver(basePath)) {
    if (
      isWithinPackageRoot(packageRoot, candidate) &&
      existsSync(candidate) &&
      predicate(candidate)
    ) {
      return candidate;
    }
  }

  return null;
}

function collectPackageEntryFiles(
  packageRoot,
  exportPaths,
  candidateResolver,
  predicate,
) {
  const entryFiles = [];
  const seen = new Set();

  for (const exportPath of exportPaths) {
    if (exportPath.includes('*')) {
      continue;
    }

    const resolved = findExistingPackageCandidate(
      packageRoot,
      resolve(packageRoot, exportPath),
      candidateResolver,
      predicate,
    );

    if (!resolved || seen.has(resolved)) {
      continue;
    }

    seen.add(resolved);
    entryFiles.push(resolved);
  }

  return entryFiles;
}

function collectRelativeEsmSpecifiers(source) {
  const program = parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
  });
  const specifiers = [];
  const pending = [program];

  while (pending.length > 0) {
    const current = pending.pop();

    if (!current || typeof current !== 'object') {
      continue;
    }

    switch (current.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration': {
        const specifier = current.source?.value;
        if (typeof specifier === 'string' && specifier.startsWith('.')) {
          specifiers.push(specifier);
        }
        break;
      }
      case 'ImportExpression': {
        const specifier = current.source?.value;
        if (typeof specifier === 'string' && specifier.startsWith('.')) {
          specifiers.push(specifier);
        }
        break;
      }
      default:
        break;
    }

    for (const value of Object.values(current)) {
      if (!value || typeof value !== 'object') {
        continue;
      }

      if (Array.isArray(value)) {
        for (const entry of value) {
          pending.push(entry);
        }
        continue;
      }

      pending.push(value);
    }
  }

  return specifiers;
}

function collectMissingRelativeRuntimeImports(packageRoot, runtimeEntryFiles) {
  const missing = [];
  const importPattern =
    /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(['"]([^'"]+)['"]\)/g;
  const pending = [...runtimeEntryFiles];
  const scanned = new Set();

  while (pending.length > 0) {
    const filePath = pending.pop();
    if (!filePath || scanned.has(filePath)) {
      continue;
    }

    scanned.add(filePath);
    const rawSource = readFileSync(filePath, 'utf8');
    const source = filePath.endsWith('.svelte')
      ? stripComments(rawSource)
      : rawSource;
    const specifiers = filePath.endsWith('.svelte')
      ? [...source.matchAll(importPattern)]
          .map((match) => {
            const specifier = match[1] || match[2];
            const fullMatch = match[0] ?? '';
            const isTypeOnlyImport =
              /^\s*(?:import|export)\s+type\b/.test(fullMatch) ||
              /^\s*import\s*\{\s*type\b/.test(fullMatch);

            if (typeof specifier !== 'string' || !specifier.startsWith('.')) {
              return null;
            }

            return {
              specifier,
              isTypeOnlyImport,
            };
          })
          .filter(Boolean)
      : collectRelativeEsmSpecifiers(source).map((specifier) => ({
          specifier,
          isTypeOnlyImport: false,
        }));
    const seenSpecifiers = new Set();

    for (const entry of specifiers) {
      if (!entry) {
        continue;
      }

      const key = `${entry.specifier}:${entry.isTypeOnlyImport ? 'type' : 'runtime'}`;
      if (seenSpecifiers.has(key)) {
        continue;
      }
      seenSpecifiers.add(key);

      const specifier = entry.specifier;
      // Vite asset queries (`?inline`, `?raw`, `?url`) are not part of the
      // file name; resolve the file they decorate.
      const basePath = resolve(
        dirname(filePath),
        specifier.replace(/[?#].*$/, ''),
      );
      if (!isWithinPackageRoot(packageRoot, basePath)) {
        missing.push(
          `${filePath.replace(`${packageRoot}/`, '')} -> ${specifier}`,
        );
        continue;
      }
      const candidateResolver = entry.isTypeOnlyImport
        ? resolveTypeCandidates
        : resolveRuntimeCandidates;
      const targetPath = findExistingPackageCandidate(
        packageRoot,
        basePath,
        candidateResolver,
      );

      if (!targetPath) {
        missing.push(
          `${filePath.replace(`${packageRoot}/`, '')} -> ${specifier}`,
        );
        continue;
      }

      if (!entry.isTypeOnlyImport && isRuntimeSourceFile(targetPath)) {
        pending.push(targetPath);
      }
    }
  }

  return missing;
}

/** Inspect each exported runtime closure, never infer Svelte from its package. */
function verifySvelteExportConditions(
  packageRoot,
  packageJson,
  archiveEntries,
  resourceExports,
) {
  const display = (path) => relative(packageRoot, path);
  const reachesSvelte = (entryPath) => {
    const pending = [entryPath];
    const seen = new Set();
    let marker;
    while (pending.length) {
      const filePath = pending.pop();
      if (seen.has(filePath)) continue;
      seen.add(filePath);
      if (
        !isWithinPackageRoot(packageRoot, filePath) ||
        !existsSync(filePath) ||
        !statSync(filePath).isFile()
      ) {
        fail(
          `Svelte export inspection cannot read packed target ${display(filePath)}`,
        );
      }
      if (filePath.endsWith('.svelte')) {
        marker ??= display(filePath);
        continue;
      }
      if (!/\.[cm]?js$/.test(filePath)) continue;
      let program;
      try {
        program = parse(readFileSync(filePath, 'utf8'), {
          ecmaVersion: 'latest',
          sourceType: 'module',
        });
      } catch (error) {
        fail(
          `Svelte export inspection cannot parse packed JavaScript ${display(filePath)}: ${error.message}`,
        );
      }
      // Only static runtime edges. JS has no type-only imports; .d.ts targets
      // and component script types never enter this parser.
      for (const statement of program.body) {
        if (
          ![
            'ImportDeclaration',
            'ExportNamedDeclaration',
            'ExportAllDeclaration',
          ].includes(statement.type)
        )
          continue;
        const specifier = statement.source?.value;
        if (typeof specifier !== 'string') continue;
        if (specifier === 'svelte' || specifier.startsWith('svelte/')) {
          marker ??= `${display(filePath)} -> ${specifier}`;
        }
        if (!specifier.startsWith('.')) continue;
        const target = resolve(
          dirname(filePath),
          specifier.replace(/[?#].*$/, ''),
        );
        if (!isWithinPackageRoot(packageRoot, target)) {
          fail(
            `Svelte export inspection found an escaping packed import: ${display(filePath)} -> ${specifier}`,
          );
        }
        // Require exact emitted targets for explicit extensions. Do not silently
        // substitute a neighbouring .js for a missing .mjs or component.
        const resolved = /\.[^/]+$/.test(target)
          ? target
          : findExistingPackageCandidate(
              packageRoot,
              target,
              resolveRuntimeCandidates,
            );
        if (
          !resolved ||
          !existsSync(resolved) ||
          !statSync(resolved).isFile()
        ) {
          fail(
            `Svelte export inspection missing packed import target: ${display(filePath)} -> ${specifier}`,
          );
        }
        if (isRuntimeSourceFile(resolved)) pending.push(resolved);
      }
    }
    return marker;
  };
  const packedTargets = (value) => {
    const pattern = new RegExp(
      `^${escapeRegex(`package/${value.slice(2)}`).replaceAll('*', '.*')}$`,
    );
    return value.includes('*')
      ? [...archiveEntries]
          .filter((entry) => pattern.test(entry) && !entry.endsWith('/'))
          .map((entry) => entry.slice(8))
      : [value.slice(2)];
  };
  const validatedConditions = new WeakSet();
  const validateSvelteTargets = (value, subpath) => {
    if (value === null) return 0;
    if (typeof value === 'string') {
      if (!value.startsWith('./'))
        fail(`Export ${subpath} has a non-relative svelte target: ${value}`);
      const targets = packedTargets(value);
      if (
        !targets.length ||
        targets.some((target) => !isRuntimeSourceFile(target))
      )
        fail(`Export ${subpath} has no usable packed svelte target: ${value}`);
      for (const target of targets) reachesSvelte(resolve(packageRoot, target));
      return targets.length;
    }
    const children = Array.isArray(value)
      ? value
      : value && typeof value === 'object'
        ? Object.entries(value)
            .filter(([key]) => key !== 'types' && !key.startsWith('types@'))
            .map(([, child]) => child)
        : [];
    return children.reduce(
      (count, child) => count + validateSvelteTargets(child, subpath),
      0,
    );
  };
  const inspect = (value, subpath, scopes = []) => {
    if (typeof value === 'string') {
      if (!value.startsWith('./'))
        fail(
          `Export ${subpath} must name a package-relative packed target: ${value}`,
        );
      const targets = packedTargets(value);
      for (const target of targets) {
        if (!isRuntimeSourceFile(target)) continue;
        const marker = reachesSvelte(resolve(packageRoot, target));
        if (!marker) continue;
        const effective = scopes.find(
          ({ conditions }) =>
            conditions.svelte !== undefined && conditions.svelte !== null,
        );
        if (!effective) {
          fail(
            `Export ${subpath} (${value}) reaches Svelte runtime via ${marker}; add an effective "svelte" condition with a packaged runtime target before fallback runtime conditions (types first)`,
          );
        }
        const keys = Object.keys(effective.conditions);
        const svelteIndex = keys.indexOf('svelte');
        if (
          (keys.includes('types') && keys[0] !== 'types') ||
          keys.slice(0, svelteIndex).some((key) => key !== 'types')
        ) {
          fail(
            `Export ${subpath} (${value}) has unusable condition order; put types first, then svelte before import/default and other runtime conditions`,
          );
        }
        // Svelte-aware bundlers may consume raw source while other consumers
        // use a separate compiled entry. Presence, order and packaged targets
        // are statically checkable; API equivalence needs consumer tests.
        if (!validatedConditions.has(effective.conditions)) {
          if (!validateSvelteTargets(effective.conditions.svelte, subpath))
            fail(`Export ${subpath} has no effective packed svelte target`);
          validatedConditions.add(effective.conditions);
        }
      }
      return;
    }
    if (value === null) return;
    if (Array.isArray(value)) {
      for (const child of value) inspect(child, subpath, scopes);
      return;
    }
    if (!value || typeof value !== 'object')
      fail(`Invalid export map for ${subpath}`);
    for (const [condition, child] of Object.entries(value)) {
      if (condition === 'types' || condition.startsWith('types@')) continue;
      if (condition.startsWith('.')) {
        if (!resourceExports.has(condition)) inspect(child, condition, []);
      } else inspect(child, subpath, [{ conditions: value }, ...scopes]);
    }
  };
  if (packageJson.exports !== undefined) inspect(packageJson.exports, '.');
}

function collectMissingTypeImports(packageRoot, typeEntryFiles) {
  const missing = [];
  const importPattern =
    /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(['"]([^'"]+)['"]\)/g;
  const pending = [...typeEntryFiles];
  const scanned = new Set();

  while (pending.length > 0) {
    const filePath = pending.pop();
    if (!filePath || scanned.has(filePath)) {
      continue;
    }

    scanned.add(filePath);
    const source = stripComments(readFileSync(filePath, 'utf8'));
    const seenSpecifiers = new Set();

    for (const match of source.matchAll(importPattern)) {
      const specifier = match[1] || match[2];
      if (!specifier?.startsWith('.')) {
        continue;
      }

      if (seenSpecifiers.has(specifier)) {
        continue;
      }
      seenSpecifiers.add(specifier);

      const basePath = resolve(dirname(filePath), specifier);
      if (!isWithinPackageRoot(packageRoot, basePath)) {
        missing.push(
          `${filePath.replace(`${packageRoot}/`, '')} -> ${specifier}`,
        );
        continue;
      }
      const targetPath = findExistingPackageCandidate(
        packageRoot,
        basePath,
        resolveTypeCandidates,
      );

      if (!targetPath) {
        missing.push(
          `${filePath.replace(`${packageRoot}/`, '')} -> ${specifier}`,
        );
        continue;
      }

      if (isTypeSourceFile(targetPath)) {
        pending.push(targetPath);
      }
    }
  }

  return missing;
}

const args = process.argv.slice(2);
const tarballFlagIndex = args.indexOf('--tarball');
const suppliedTarball =
  tarballFlagIndex === -1 ? undefined : args[tarballFlagIndex + 1];
if (tarballFlagIndex !== -1 && !suppliedTarball) {
  fail('--tarball requires a path');
}
const packageArgument = args.find(
  (arg, index) =>
    !arg.startsWith('-') &&
    (tarballFlagIndex === -1 || index !== tarballFlagIndex + 1),
);
const packageDir = resolve(process.cwd(), packageArgument ?? '.');
const packageJsonPath = join(packageDir, 'package.json');
const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
const npmConfigDryRunKey = 'npm_config_dry_run';
const npmConfigDryRunUpperKey = 'NPM_CONFIG_DRY_RUN';

const tempDir = mkdtempSync(join(tmpdir(), 'smrt-pack-'));

try {
  let tarballPath;
  if (suppliedTarball) {
    tarballPath = resolve(process.cwd(), suppliedTarball);
    if (!existsSync(tarballPath)) {
      fail(`Supplied tarball does not exist: ${tarballPath}`);
    }
  } else {
    run(
      'npm',
      ['pack', '--json', '--ignore-scripts', '--pack-destination', tempDir],
      {
        cwd: packageDir,
        env: {
          ...process.env,
          [npmConfigDryRunKey]: 'false',
          [npmConfigDryRunUpperKey]: 'false',
        },
      },
    );
    const archives = readdirSync(tempDir).filter((name) => /\.tgz$/.test(name));
    const tarballName = archives.length === 1 ? archives[0] : undefined;

    if (!tarballName) {
      fail(
        `npm pack must write exactly one archive for ${packageJson.name}; found ${archives.length}`,
      );
    }
    tarballPath = join(tempDir, tarballName);
  }

  const archiveListing = run('tar', ['-tf', tarballPath]);
  const archiveEntries = new Set(
    archiveListing
      .split('\n')
      .map((entry) => entry.trim())
      .filter(Boolean),
  );

  run('tar', ['-xf', tarballPath, '-C', tempDir]);
  const packageRoot = join(tempDir, 'package');
  const packedPackageJson = JSON.parse(
    readFileSync(join(packageRoot, 'package.json'), 'utf8'),
  );
  const resourceExports = collectResourceExports(
    packedPackageJson,
    archiveEntries,
  );
  const typePaths = collectTypePaths(packedPackageJson);
  const runtimePaths = collectRuntimePaths(packedPackageJson, resourceExports);
  const missing = typePaths.filter(
    (typePath) => !archiveHasPath(archiveEntries, typePath),
  );

  const missingRuntime = runtimePaths.filter(
    (runtimePath) => !archiveHasPath(archiveEntries, runtimePath),
  );

  verifySvelteExportConditions(
    packageRoot,
    packedPackageJson,
    archiveEntries,
    resourceExports,
  );
  const runtimeEntryFiles = collectPackageEntryFiles(
    packageRoot,
    runtimePaths,
    resolveRuntimeCandidates,
    isRuntimeSourceFile,
  );
  const typeEntryFiles = collectPackageEntryFiles(
    packageRoot,
    typePaths,
    resolveTypeCandidates,
    isTypeSourceFile,
  );
  const missingRelativeRuntimeImports = collectMissingRelativeRuntimeImports(
    packageRoot,
    runtimeEntryFiles,
  );
  const missingTypeImports = collectMissingTypeImports(
    packageRoot,
    typeEntryFiles,
  );

  if (
    missing.length > 0 ||
    missingRuntime.length > 0 ||
    missingRelativeRuntimeImports.length > 0 ||
    missingTypeImports.length > 0
  ) {
    fail(
      `${packageJson.name} is missing required package artifacts in the packed artifact:\n${[
        ...missing.map((typePath) => `- types: ${typePath}`),
        ...missingRuntime.map((runtimePath) => `- runtime: ${runtimePath}`),
        ...missingRelativeRuntimeImports.map(
          (entry) => `- relative import target: ${entry}`,
        ),
        ...missingTypeImports.map((entry) => `- type import target: ${entry}`),
      ].join('\n')}`,
    );
  }

  console.log(
    `✅ Verified packed exports for ${packageJson.name}: ${[
      ...typePaths.map((typePath) => `types=${typePath}`),
      ...runtimePaths.map((runtimePath) => `runtime=${runtimePath}`),
      ...[...resourceExports].map((subpath) => `resource=${subpath}`),
    ].join(', ')}`,
  );
} catch (error) {
  console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
