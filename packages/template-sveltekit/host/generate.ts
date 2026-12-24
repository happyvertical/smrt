/** Source customization points for a normal cookbook app, generated from installed manifests. */
import { existsSync } from 'node:fs';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateCookbook } from '@happyvertical/smrt-core/cookbook';
import {
  catalogFromManifests,
  readInstalledManifests,
} from '@happyvertical/smrt-svelte/cookbook/server';
import type { Cookbook } from '@happyvertical/smrt-types';
import type { Adapter } from '@sveltejs/kit';
import type { Plugin } from 'vite';
import {
  hostCompositionIdentity,
  hostCookbookLibrary,
} from './cookbook-library.js';
import { withoutHostOwned } from './host-owned.js';
import { INTAKE_PACKAGES } from './intake-models.js';
import { compileCookbookNativeProfile } from './native-profile.js';
import { PHONE_HANDLER_SLOT } from './phone-handler-slot.js';

const cookbookFile = 'smrt.cookbook.json';
const applicationFile = 'smrt.application.json';

interface CompositionSource {
  document: unknown;
  expose?: string[];
}

async function readComposition(root: string): Promise<CompositionSource> {
  const application = join(root, applicationFile);
  if (existsSync(application)) {
    const config: unknown = JSON.parse(await readFile(application, 'utf8'));
    const { initialComposition, hostedModels } =
      config && typeof config === 'object' && !Array.isArray(config)
        ? (config as { initialComposition?: unknown; hostedModels?: unknown })
        : {};
    if (
      !Array.isArray(hostedModels) ||
      hostedModels.some(
        (ref) => typeof ref !== 'string' || !/^@[^/]+\/[^:]+:[^:]+$/.test(ref),
      )
    )
      throw new Error(
        `[smrt] ${applicationFile} must declare hostedModels as an array of provider-qualified refs. Use [] for no hosted models.`,
      );
    return {
      document: initialComposition,
      expose: [...new Set<string>(hostedModels)].sort(),
    };
  }
  if (!existsSync(join(root, cookbookFile)))
    throw new Error(
      `[smrt] No hosted model exposure configured. Declare hostedModels in ${applicationFile} or restore ${cookbookFile} for runtime composition.`,
    );
  return {
    document: JSON.parse(await readFile(join(root, cookbookFile), 'utf8')),
  };
}

/** Generate empty same-name subclasses once; never overwrite the person's extensions. */
export async function generateCookbookSubclasses(
  options: { root?: string; objectsDir?: string; composition?: Cookbook } = {},
) {
  const root = await realpath(resolve(options.root ?? process.cwd()));
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  if (!/^@[^/]+\/[^/]+$/.test(pkg.name ?? ''))
    throw new Error('App subclasses need a scoped package name');
  const directory = resolve(root, options.objectsDir ?? 'src/lib/objects');
  const path = relative(root, directory);
  if (path.startsWith('..') || isAbsolute(path))
    throw new Error('objectsDir must be inside the app');
  const manifests = withoutHostOwned(await readInstalledManifests(root));
  const catalog = catalogFromManifests(manifests);
  const checked = validateCookbook(
    options.composition ?? (await readComposition(root)).document,
    { recipes: catalog.recipes.map((r) => r.id) },
  );
  if (!checked.ok) throw new Error(checked.errors.join('; '));
  const wanted = new Set(checked.cookbook.features ?? []);
  for (const recipe of catalog.recipes)
    if (checked.cookbook.recipes.includes(recipe.id)) {
      for (const model of recipe.models) wanted.add(model);
      for (const nav of recipe.nav) wanted.add(nav.model);
    }
  const names = new Map<string, string>();
  const sources = [...wanted]
    .filter((id) => !id.startsWith(`${pkg.name}:`))
    .sort()
    .map((id) => {
      const model = catalog.models.find((m) => m.id === id);
      if (!model) throw new Error(`Installed model is missing: ${id}`);
      const previous = names.get(model.name);
      if (previous && previous !== id)
        throw new Error(
          `App identity collision: ${previous} and ${id} both need ${pkg.name}:${model.name}`,
        );
      names.set(model.name, id);
      const manifest = manifests.find((m) =>
        Object.values(m.objects ?? {}).some((raw) => raw.qualifiedName === id),
      );
      const raw = Object.values(manifest?.objects ?? {}).find(
        (raw) => raw.qualifiedName === id,
      ) as { importPath?: string; exportName?: string } | undefined;
      const importPath = raw?.importPath ?? manifest?.packageName;
      const exportName = raw?.exportName ?? model.name;
      if (
        !importPath ||
        !/^@[\w-]+\/[\w-]+(?:\/[\w.-]+)*$/.test(importPath) ||
        importPath.split('/').includes('..') ||
        !/^[\w-]+$/.test(model.packageId) ||
        !/^[A-Za-z_$][\w$]*$/.test(exportName) ||
        !/^[A-Za-z_$][\w$]*$/.test(model.name)
      )
        throw new Error(`Model has no safe public import: ${id}`);
      return {
        file: join(directory, model.packageId, `${model.name}.ts`),
        source: `import { ${exportName} as ${model.name}Base } from '${importPath}';\nimport { smrt } from '@happyvertical/smrt-core';\n\n@smrt({ replaceParent: true })\nexport class ${model.name} extends ${model.name}Base {}\n`,
      };
    });
  const written: string[] = [];
  const existing: string[] = [];
  for (const { file, source } of sources) {
    let ancestor = resolve(file, '..');
    for (;;) {
      try {
        const at = relative(root, await realpath(ancestor));
        if (at.startsWith('..') || isAbsolute(at))
          throw new Error('objectsDir must resolve inside the app');
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        ancestor = resolve(ancestor, '..');
      }
    }
    await mkdir(resolve(file, '..'), { recursive: true });
    try {
      await writeFile(file, source, { flag: 'wx' });
      written.push(relative(root, file));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      existing.push(relative(root, file));
    }
  }
  return { written, existing };
}

/** Prepare one verified installed-provider superset for both Vite generators. */
export async function prepareCookbookHost(
  options: {
    root?: string;
    objectsDir?: string;
    collectionAliases?: Readonly<Record<string, string>>;
  } = {},
) {
  const root = await realpath(resolve(options.root ?? process.cwd()));
  const objectsDir = options.objectsDir ?? 'src/lib/objects';
  const source = await readComposition(root);
  const manifests = withoutHostOwned(await readInstalledManifests(root)).filter(
    // Host-owned packages (host-owned.ts) are left out of the catalog: the
    // host registers the models it needs below, never their recipes.
    (manifest) => manifest.packageName !== '@happyvertical/smrt-core',
  );
  const packageJson = JSON.parse(
    await readFile(join(root, 'package.json'), 'utf8'),
  );
  if (
    source.expose !== undefined &&
    packageJson.smrtNativeProfile !== undefined
  )
    throw new Error(
      `[smrt] smrtNativeProfile requires runtime composition. Scaffold a new bundled app with --runtime-composition and use ${cookbookFile} instead of ${applicationFile}.`,
    );
  const nativeProfile = compileCookbookNativeProfile(
    packageJson.smrtNativeProfile,
    manifests,
  );
  // Host-owned models: the narrow questions set behind owner questions, never
  // the whole of smrt-projects, and never part of the recipe catalog or the
  // hosted (REST, MCP) model list. The host imports it unconditionally, so an
  // app without it cannot build: say so here rather than fail later.
  const hostOwned = ['@happyvertical/smrt-projects/questions'];
  for (const name of hostOwned)
    if (
      !existsSync(
        join(
          root,
          'node_modules',
          ...name.split('/').slice(0, 2),
          'package.json',
        ),
      )
    )
      throw new Error(
        `[smrt] ${name.split('/').slice(0, 2).join('/')} must be installed: the cookbook host imports it for owner questions.`,
      );
  // Document intake: the host registers smrt-ingestion's models and the assets
  // and tags behind them (never their recipes: `withoutHostOwned` above). The
  // host imports ingestion unconditionally, like smrt-projects.
  for (const name of INTAKE_PACKAGES)
    if (
      !existsSync(
        join(root, 'node_modules', ...name.split('/'), 'package.json'),
      )
    )
      throw new Error(
        `[smrt] ${name} must be installed: the cookbook host imports it for document intake.`,
      );
  const providers = [
    ...new Set([
      ...manifests.map((manifest) => manifest.packageName),
      ...hostOwned,
      ...INTAKE_PACKAGES,
    ]),
  ].sort();
  const catalog = catalogFromManifests(manifests, true);
  const checked = validateCookbook(source.document, {
    recipes: catalog.recipes.map((r) => r.id),
  });
  if (!checked.ok) {
    const input = source.expose ? applicationFile : cookbookFile;
    throw new Error(`[smrt] ${input}: ${checked.errors.join('; ')}`);
  }
  const { cookbook } = checked;
  const cookbooks = hostCookbookLibrary(
    packageJson.smrtNativeProfile,
    cookbook,
  );
  const declared = new Set(catalog.models.map((model) => model.id));
  const expose =
    source.expose ??
    [
      ...new Set([
        ...catalog.recipes.flatMap((recipe) => [
          ...recipe.models,
          ...recipe.nav.map((entry) => entry.model),
        ]),
        ...(cookbook.features ?? []),
        ...(cookbooks ?? []).flatMap(({ document }) =>
          document.features.filter((ref) => declared.has(ref)),
        ),
      ]),
    ].sort();
  const missing = expose.filter((ref) => !declared.has(ref));
  if (source.expose && missing.length > 0)
    throw new Error(
      `[smrt] ${applicationFile} lists uninstalled models: ${missing.join(', ')}`,
    );
  const subclasses = await generateCookbookSubclasses({
    root,
    objectsDir,
    composition: cookbook,
  });
  const require = createRequire(join(root, 'package.json'));
  const { build } = await import(pathToFileURL(require.resolve('vite')).href);
  const {
    smrtPlugin,
    serializeSmrtGenerationSnapshot,
    sha256SmrtGenerationSnapshot,
  } = await import('@happyvertical/smrt-core/vite-plugin');
  const {
    smrtConsumer,
    separateHostedStiCollections,
    aliasHostedCollections,
    findInstalledPackageJson,
  } = await import('@happyvertical/smrt-core/consumer-plugin');
  await mkdir(join(root, '.smrt'), { recursive: true });
  const entry = join(root, '.smrt/exposure-entry.js');
  await writeFile(entry, 'export {};\n');
  await build({
    root,
    configFile: false,
    logLevel: 'error',
    plugins: [
      smrtPlugin({
        projectRoot: root,
        include: [`${objectsDir}/**/*.ts`],
        generateTypes: false,
        svelteKit: { enabled: false, lazyActivation: true },
      }),
      smrtConsumer({
        projectRoot: root,
        packages: providers,
        generateTypes: false,
        svelteKit: false,
        lazyActivation: true,
      }),
    ],
    build: { write: false, rollupOptions: { input: entry } },
  });
  const manifest = aliasHostedCollections(
    separateHostedStiCollections(
      JSON.parse(await readFile(join(root, '.smrt/manifest.json'), 'utf8')),
      expose,
      (key, definition) => definition.qualifiedName ?? key,
    ),
    options.collectionAliases ?? {},
    expose,
  );
  // Linked provider sources may live outside the host. Snapshot paths are
  // portable under their common ancestor and verified by core on every use.
  let sourceRoot = root;
  const providerSourceRoots = new Map<string, string | undefined>();
  for (const definition of Object.values(manifest.objects) as Array<{
    filePath?: string;
    packageName?: string;
  }>) {
    if (!definition.filePath || !isAbsolute(definition.filePath)) continue;
    // A published manifest can name an existing publisher checkout. Only
    // source belonging to this installed provider (including workspace links)
    // may widen the snapshot root or contribute a source digest.
    if (
      definition.packageName &&
      definition.packageName !== manifest.packageName
    ) {
      if (!providerSourceRoots.has(definition.packageName)) {
        const metadata = findInstalledPackageJson(definition.packageName, root);
        providerSourceRoots.set(
          definition.packageName,
          metadata ? dirname(metadata) : undefined,
        );
      }
      const packageRoot = providerSourceRoots.get(definition.packageName);
      const path = packageRoot
        ? relative(packageRoot, definition.filePath)
        : '..';
      if (
        !packageRoot ||
        path === '..' ||
        path.startsWith(`..${sep}`) ||
        isAbsolute(path) ||
        !existsSync(definition.filePath)
      ) {
        delete definition.filePath;
        continue;
      }
    }
    while (relative(sourceRoot, definition.filePath).startsWith('..'))
      sourceRoot = dirname(sourceRoot);
  }
  const provenance = 'smrt-cookbook-host-v1';
  const contents = serializeSmrtGenerationSnapshot(manifest, provenance, {
    sourceRoot,
  });
  const sha256 = sha256SmrtGenerationSnapshot(contents);
  const snapshotPath = `.smrt/host-snapshots/${sha256.slice(7)}.json`;
  const generationSnapshot = {
    path: snapshotPath,
    sha256,
    provenance,
    sourceRoot,
  };
  await mkdir(join(root, '.smrt/host-snapshots'), { recursive: true });
  try {
    await writeFile(join(root, snapshotPath), contents, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  await writeFile(
    join(root, '.smrt/host-options.json'),
    `${JSON.stringify(
      {
        packages: providers,
        expose,
        generationSnapshot,
      },
      null,
      2,
    )}\n`,
  );
  const app = {
    cookbook: checked.cookbook,
    compositionIdentity: hostCompositionIdentity(
      manifests,
      packageJson.smrtNativeProfile,
    ),
    ...(source.expose === undefined ? {} : { hostedModels: expose }),
    catalog: {
      ...catalog,
      ...(cookbooks ? { cookbooks } : {}),
      recipes: catalog.recipes.map((r) => ({
        ...r,
        requires: r.requires ?? [],
      })),
    },
  };
  // Use the preset's existing generated-declaration directory, never app-owned types.
  const typesDir = join(root, 'src/lib/types/smrt-generated');
  await mkdir(typesDir, { recursive: true });
  await writeFile(
    join(typesDir, 'cookbook-host.d.ts'),
    `// Generated by cookbookHostVite; do not edit.\ndeclare module 'virtual:smrt-cookbook-app' {\n  export const explicitComposition: boolean;\n  export const app: NonNullable<import('@happyvertical/smrt-template-sveltekit/host/server').CookbookHostOptions['app']>;\n  export const initialApp: import('@happyvertical/smrt-svelte/cookbook/server').CookbookAppData;\n}\ndeclare module 'virtual:smrt-cookbook-native-profile' {\n  export const nativeStockProfile: unknown;\n}\ndeclare module 'virtual:smrt-cookbook-native-reports' {\n  export const nativeReports: unknown;\n}\n`,
  );

  return {
    subclasses,
    providers,
    expose,
    generationSnapshot,
    app,
    nativeProfile,
    nativeReports: packageJson.smrtNativeProfile === 'stock-market',
    warnings: checked.warnings,
    explicitComposition: source.expose !== undefined,
  };
}

/**
 * The app's Node adapter, whose `build/handler.js` also offers the request
 * handler to the host: it serves paired phones with it, on a listener of its
 * own, if the owner turned phone access on. `build/index.js` loads that file
 * too. Without this the app runs the same, and phone access says that this
 * server cannot serve phones.
 */
export function cookbookAdapter(
  adapter: Adapter,
  options: { out?: string } = {},
): Adapter {
  return {
    ...adapter,
    async adapt(builder) {
      await adapter.adapt(builder);
      const out = options.out ?? 'build';
      const handler = await readFile(join(out, 'handler.js'), 'utf8');
      await writeFile(
        join(out, 'handler.js'),
        `${handler}
import { handler as serve } from './handler.js';
const phones = (globalThis[Symbol.for(${JSON.stringify(PHONE_HANDLER_SLOT)})] ??= {});
phones.handler = serve;
phones.serve?.(serve);
`,
      );
      const index = await readFile(join(out, 'index.js'), 'utf8');
      await writeFile(
        join(out, 'index.js'),
        `import './handler.js';\n${index}`,
      );
    },
  };
}

/** Vite entry for a complete lazy cookbook host, with no app-owned snapshot script. */
export async function cookbookHostVite(
  options: Parameters<typeof prepareCookbookHost>[0] = {},
): Promise<Array<{ name: string }>> {
  const prepared = await prepareCookbookHost(options);
  const { smrt } = await import('@happyvertical/smrt-core/vite');
  const plugins = await smrt({
    projectRoot: options.root,
    objectsDir: options.objectsDir,
    packages: prepared.providers,
    expose: prepared.expose,
    generationSnapshot: prepared.generationSnapshot,
    lazyActivation: true,
  });
  // Keep the existing portable public shape across consumers' Vite versions;
  // validate the actual hooks against this build's Vite internally.
  const catalogPlugin: Plugin = {
    name: 'smrt-cookbook-catalog',
    // This Node-only server seam resolves its own SDK dependency. Bundling a
    // linked workspace copy can hoist the SDK back into the host's boot chunk.
    config() {
      return {
        ssr: {
          external: [
            '@happyvertical/smrt-app-mcp',
            '@happyvertical/smrt-app-cli',
            '@happyvertical/smrt-cli',
          ],
        },
      };
    },
    configResolved(config) {
      config.logger.info(
        `[smrt] Starter exposure: ${prepared.explicitComposition ? applicationFile : cookbookFile} (${prepared.expose.length} selected)`,
      );
    },
    resolveId(id) {
      if (
        id === 'virtual:smrt-cookbook-app' ||
        id === 'virtual:smrt-cookbook-native-profile' ||
        id === 'virtual:smrt-cookbook-native-reports'
      )
        return `\0${id}`;
      return null;
    },
    load(id) {
      if (id === '\0virtual:smrt-cookbook-native-profile')
        return prepared.nativeProfile;
      if (id === '\0virtual:smrt-cookbook-native-reports')
        return prepared.nativeReports
          ? `import { RuntimeReportsRoute, RuntimeReportDetailRoute, createRuntimeReportsHttpClient } from '@happyvertical/smrt-reports/svelte';
export const nativeReports = { RuntimeReportsRoute, RuntimeReportDetailRoute, createRuntimeReportsHttpClient };`
          : 'export const nativeReports = null;';
      return id === '\0virtual:smrt-cookbook-app'
        ? `import { narrowCatalog } from '@happyvertical/smrt-svelte/cookbook/server';
export const explicitComposition = ${prepared.explicitComposition};
export const app = JSON.parse(${JSON.stringify(JSON.stringify(prepared.app))}, (_key, value) => value && typeof value === "object" ? Object.freeze(value) : value);
const selected = narrowCatalog(app.catalog, { recipes: app.cookbook.recipes, features: app.cookbook.features ?? [] });
export const initialApp = Object.freeze({ cookbook: app.cookbook, catalog: Object.freeze({ recipes: Object.freeze(selected.recipes), models: Object.freeze(selected.models) }), warnings: Object.freeze(${JSON.stringify(prepared.warnings)}) });
`
        : null;
    },
  };
  return [...plugins, catalogPlugin];
}
