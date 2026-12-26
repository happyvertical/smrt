import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { installRecipePackages, RECIPES } from './recipe-catalog.ts';

const src = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function inspectGraph(
  entries: string[],
  read: (file: string) => string = (file) => readFileSync(file, 'utf8'),
  resolveImport: (
    file: string,
    specifier: string,
  ) => string | undefined = resolveWorkspaceImport,
) {
  const seen = new Set<string>();
  const forbidden: string[] = [];
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = ts.createSourceFile(
      file,
      read(file),
      ts.ScriptTarget.Latest,
      true,
    );
    const imports: string[] = [];
    const visit = (node: ts.Node): void => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      )
        imports.push(node.moduleSpecifier.text);
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          node.expression.getText(source) === 'require')
      ) {
        const argument = node.arguments[0];
        if (argument && ts.isStringLiteralLike(argument))
          imports.push(argument.text);
        // Core's workspace/plugin loaders have runtime-selected dependencies.
        // Engine modules themselves must keep every dependency statically auditable.
        // The one exception (#6516): `package-import.ts` loads a module of a
        // package an app turned on, from the list the host read out of that
        // package's manifest. No other engine file may import by a variable.
        else if (
          file.startsWith(`${src}/engine/`) &&
          relative(src, file) !== 'engine/package-import.ts'
        )
          forbidden.push(`${relative(src, file)}: non-static import`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (let specifier of imports) {
      const self = '@happyvertical/smrt-app-shell';
      if (
        specifier === `${self}/engine` ||
        specifier === `${self}/engine/worker`
      )
        specifier = `./${specifier.endsWith('/worker') ? 'app-worker' : 'index'}.ts`;
      else if (specifier === self || specifier.startsWith(`${self}/`)) {
        forbidden.push(`${relative(src, file)} -> ${specifier}`);
        continue;
      }
      if (
        /^(svelte(?:\/|$)|@sveltejs\/|#lib(?:\/|$)|\$app(?:\/|$)|@happyvertical\/smrt-svelte(?:\/|$)|@happyvertical\/[^/]+\/svelte(?:\/|$))/.test(
          specifier,
        ) ||
        /\.svelte(?:\?|$)/.test(specifier)
      ) {
        forbidden.push(`${relative(src, file)} -> ${specifier}`);
        continue;
      }
      const resolved = resolveImport(file, specifier);
      if (resolved) {
        if (
          resolved.startsWith(`${src}/`) &&
          relative(resolve(src, 'engine'), resolved).startsWith('..')
        )
          forbidden.push(
            `${relative(src, file)} -> ${relative(src, resolved)}`,
          );
        else queue.push(resolved);
      } else if (specifier.startsWith('.') || workspacePackage(specifier))
        forbidden.push(`${relative(src, file)}: unresolved ${specifier}`);
    }
  }
  return { seen, forbidden };
}

const packages = resolve(src, '../..');
const workspaceNames = new Set(
  readdirSync(packages).flatMap((name) => {
    const manifest = resolve(packages, name, 'package.json');
    return existsSync(manifest)
      ? [JSON.parse(readFileSync(manifest, 'utf8')).name]
      : [];
  }),
);
function workspacePackage(specifier: string): boolean {
  const name = specifier.startsWith('@')
    ? specifier.split('/').slice(0, 2).join('/')
    : specifier.split('/')[0];
  return workspaceNames.has(name);
}
function resolveWorkspaceImport(
  file: string,
  specifier: string,
): string | undefined {
  const resolved = ts.resolveModuleName(
    specifier,
    file,
    {
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      allowJs: true,
      resolveJsonModule: true,
    },
    ts.sys,
  ).resolvedModule?.resolvedFileName;
  if (!resolved) return undefined;
  // Follow workspace sources rather than terminating at package-name imports or
  // declaration stubs. External dependencies remain outside this repo guard.
  const canonical = realpathSync(resolved);
  if (
    !canonical.startsWith(`${packages}/`) ||
    canonical.includes('/node_modules/')
  )
    return undefined;
  const source = canonical
    .replace('/dist/', '/src/')
    .replace(/\.d\.ts$|\.js$/, '.ts');
  return [source, canonical].find(existsSync);
}

it('keeps both engine entry graphs independent of shell UI and SvelteKit', () => {
  const entries = [
    resolve(src, 'engine/index.ts'),
    resolve(src, 'engine/app-worker.ts'),
  ];
  for (const entry of readdirSync(resolve(src, 'engine'), {
    recursive: true,
    withFileTypes: true,
  }))
    if (
      entry.isFile() &&
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.test.ts')
    )
      entries.push(resolve(entry.parentPath, entry.name));
  const { seen, forbidden } = inspectGraph(entries);
  expect(seen).toContain(resolve(packages, 'core/src/index.ts'));
  expect(seen).toContain(resolve(packages, 'core/src/runtime-model.ts'));
  expect(forbidden).toEqual([]);
});

it('the package modules a worker loads for a recipe reach no shell UI or Svelte either (#6516)', () => {
  // What `package-import.ts` loads is outside the graph above. These are the
  // packages this suite turns on: the same walk, from the modules the catalog
  // names for them, as their sources.
  installRecipePackages([
    '@happyvertical/smrt-products',
    '@happyvertical/smrt-inventory',
  ]);
  const urls = new Set(
    Object.values(RECIPES).flatMap((recipe) =>
      recipe.package
        ? [...(recipe.modules ?? []), ...(recipe.operationSurface ?? [])]
        : [],
    ),
  );
  const entries = [...urls]
    .filter((url) => url.startsWith('file:'))
    .map((url) => {
      const built = realpathSync(fileURLToPath(url));
      const source = built.replace('/dist/', '/src/').replace(/\.js$/, '');
      // Products builds `src/stock-setup.ts` to `dist/lib/stock-setup.js`.
      const flat = source.replace('/src/lib/', '/src/');
      return (
        [`${source}.ts`, `${source}/index.ts`, `${flat}.ts`].find(existsSync) ??
        built
      );
    });
  expect(entries.length).toBeGreaterThan(1);
  expect(entries.every((file) => file.includes('/src/'))).toBe(true);
  const { seen, forbidden } = inspectGraph(entries);
  expect(seen).toContain(resolve(packages, 'inventory/src/stock/surface.ts'));
  expect(seen).toContain(
    resolve(packages, 'products/src/lib/product-stock-setup.ts'),
  );
  expect(forbidden).toEqual([]);
});

it.each([
  '@happyvertical/smrt-reports/svelte',
  '@happyvertical/smrt-svelte',
  '@happyvertical/smrt-svelte/widgets',
  '@happyvertical/another-package/svelte',
])('rejects Svelte reached directly or transitively through %s', (specifier) => {
  const files: Record<string, string> = {
    '/entry.ts': `import '${specifier}';`,
    '/transitive.ts': "export * from '@happyvertical/fixture';",
    '/workspace.ts': `export * from '${specifier}';`,
  };
  const read = (file: string) => files[file];
  const resolver = (_file: string, name: string) =>
    name === '@happyvertical/fixture' ? '/workspace.ts' : undefined;
  expect(inspectGraph(['/entry.ts'], read, resolver).forbidden).toHaveLength(1);
  expect(
    inspectGraph(['/transitive.ts'], read, resolver).forbidden,
  ).toHaveLength(1);
});

it('fails closed when a workspace import cannot resolve', () => {
  const { forbidden } = inspectGraph(
    ['/entry.ts'],
    () => "import '@happyvertical/smrt-core/missing-entry';",
    () => undefined,
  );
  expect(forbidden).toEqual([
    expect.stringContaining(
      'unresolved @happyvertical/smrt-core/missing-entry',
    ),
  ]);
});

it('detects forbidden imports introduced inside the actual core source graph', () => {
  const core = resolve(packages, 'core/src/runtime-model.ts');
  const { seen, forbidden } = inspectGraph(
    [resolve(src, 'engine/index.ts')],
    (file) =>
      readFileSync(file, 'utf8') +
      (file === core ? "\nimport '@sveltejs/kit';" : ''),
  );
  expect(seen).toContain(core);
  expect(forbidden).toContainEqual(
    expect.stringContaining('core/src/runtime-model.ts -> @sveltejs/kit'),
  );
});
