import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KnowledgePackage } from '@happyvertical/smrt-dev-mcp/knowledge';
import {
  createRecipeIndex,
  loadManifestPath,
  manifestPathForPackageDir,
} from './cookbook/recipe-index.js';
import { isValidPackageName } from './docs-knowledge-bundle.js';
import {
  catalogFromIndex,
  loadLibrary,
  packageRoot,
} from './kitchen/mcp/catalog.js';

export const CATEGORIES = [
  'package',
  'recipe',
  'cookbook',
  'component',
  'surface',
  'intent',
  'capability',
] as const;
export const LAYERS = ['smrt', 'sdk', 'workspace'] as const;

export type CatalogCategory = (typeof CATEGORIES)[number];
export type CatalogLayer = (typeof LAYERS)[number];
export type CatalogOrigin =
  | 'installed'
  | 'workspace'
  | 'cli-release'
  | 'release-catalog'
  | 'project-bundle'
  | 'source-checkout';

export interface CatalogEntry {
  category: CatalogCategory;
  layer: CatalogLayer;
  id: string;
  title?: string;
  summary?: string;
  packageName?: string;
  version?: string;
  source: string;
  origin: CatalogOrigin;
  guide?: string;
  localStatus?: string;
  localVersion?: string;
  catalogRelease?: string;
  contentHash?: string;
  importPath?: string;
  symbol?: string;
  invocation?: string;
  exposure?: 'unknown' | 'denied' | 'exposed';
  reason?: string;
  next?: string;
}

export interface SearchEntry extends CatalogEntry {
  keywords?: string;
}

export function shortText(value: string, max = 240): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Strip terminal controls from project metadata.
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function packageInstall(
  name: string,
  version: string,
): string | undefined {
  if (
    isValidPackageName(name) &&
    /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/.test(version)
  ) {
    return `pnpm add --save-exact ${name}@${version}`;
  }
  return undefined;
}

export function projectEntries(
  packages: readonly KnowledgePackage[],
  cliVersion: string,
  warnings: string[],
): SearchEntry[] {
  const library = loadLibrary([], warnings);
  return [
    ...packages.flatMap((pkg) => packageEntries(pkg, warnings)),
    ...library.map(
      (cookbook): SearchEntry => ({
        category: 'cookbook',
        layer: 'smrt',
        id: cookbook.id,
        title: cookbook.name,
        summary: cookbook.document.recipes.join(', '),
        keywords: cookbook.document.features.join(' '),
        origin: 'cli-release',
        version: cliVersion,
        source: `cookbooks/${cookbook.id}.cookbook.json`,
        next: 'smrt kitchen',
      }),
    ),
  ];
}

function packageEntries(
  pkg: KnowledgePackage,
  warnings: string[],
): SearchEntry[] {
  const origin = pkg.isInstalledDependency ? 'installed' : 'workspace';
  const meta = {
    layer: pkg.kind,
    origin,
    packageName: pkg.name,
    version: pkg.version,
  } as const;
  const guide = pkg.docSource ? join(pkg.directory, pkg.docSource) : undefined;
  const doc = pkg.agentDoc ?? '';
  const headings = doc.match(/^#{1,6}\s+[^\n]+/gm)?.join(' ');
  let description: string | undefined;
  try {
    const metadata = JSON.parse(
      readFileSync(join(pkg.directory, 'package.json'), 'utf8'),
    );
    if (typeof metadata.description === 'string')
      description = metadata.description;
  } catch {
    // The knowledge index supplies the visible metadata when package.json is absent.
  }
  const summary = pkg.domainKnowledge?.summary ?? description;
  const manifestPath = manifestPathForPackageDir(pkg.directory);
  const recipeIndex = createRecipeIndex();
  if (!pkg.domainKnowledge?.recipes && manifestPath) {
    loadManifestPath(recipeIndex, manifestPath, (message) =>
      warnings.push(message),
    );
  }
  const recipes: readonly {
    id: string;
    label: string;
    summary?: string;
    synonyms?: string[];
  }[] =
    pkg.domainKnowledge?.recipes ??
    (recipeIndex.packages.has(pkg.name)
      ? catalogFromIndex(recipeIndex).recipes
      : []);
  const artifact = pkg.domainKnowledgePath ?? manifestPath ?? pkg.directory;
  const surfaces =
    pkg.domainKnowledge?.surfaces ??
    pkg.mcpTools.map((tool) => ({
      kind: 'mcp',
      name: tool.name,
      operation: tool.operation,
      description: undefined,
    }));
  return [
    {
      ...meta,
      category: 'package',
      id: pkg.name,
      summary,
      keywords: [
        headings,
        ...pkg.moduleDocs.map((entry) => entry.module),
        ...pkg.exportKeys,
      ].join(' '),
      source: guide ?? join(pkg.directory, 'package.json'),
      guide,
    },
    ...recipes.map(
      (recipe): SearchEntry => ({
        ...meta,
        category: 'recipe',
        id: recipe.id,
        title: recipe.label,
        summary: recipe.summary,
        keywords: recipe.synonyms?.join(' '),
        source: pkg.domainKnowledge?.recipes
          ? artifact
          : (manifestPath ?? artifact),
        next: 'smrt kitchen',
      }),
    ),
    ...pkg.objects.map(
      (object): SearchEntry => ({
        ...meta,
        category: 'component',
        id: object.qualifiedName ?? object.className,
        title: object.className,
        summary:
          pkg.domainKnowledge?.objects.find(
            (model) => model.name === object.className,
          )?.description ?? object.collection,
        source: artifact,
        guide,
      }),
    ),
    ...surfaces.map(
      (surface): SearchEntry => ({
        ...meta,
        category: 'surface',
        id: `${surface.kind}:${surface.name}`,
        summary: surface.description ?? surface.operation,
        source: artifact,
        exposure: 'unknown',
      }),
    ),
  ];
}

export function searchEntries(
  entries: SearchEntry[],
  query: string,
): CatalogEntry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.flatMap(({ keywords, ...entry }) => {
    const search = [
      entry.id,
      entry.title,
      entry.summary,
      entry.packageName,
      keywords,
    ]
      .join(' ')
      .toLowerCase();
    return terms.every((term) => search.includes(term)) ? [entry] : [];
  });
}

export interface ReleaseCatalog {
  coverage: 'available' | 'partial' | 'unavailable';
  entries: SearchEntry[];
  diagnostics: string[];
}

export function readReleaseCatalog(version: string): ReleaseCatalog {
  const path = join(packageRoot(), 'dist', 'knowledge', 'catalog.json');
  try {
    const input = JSON.parse(readFileSync(path, 'utf8'));
    if (
      input?.schemaVersion === 1 &&
      input.cliVersion === version &&
      Array.isArray(input.entries) &&
      input.entries.every(
        (row: SearchEntry) =>
          row &&
          CATEGORIES.includes(row.category) &&
          row.layer === 'smrt' &&
          row.origin === 'release-catalog' &&
          typeof row.id === 'string' &&
          typeof row.source === 'string',
      ) &&
      Array.isArray(input.diagnostics) &&
      input.diagnostics.every((message: unknown) => typeof message === 'string')
    ) {
      return {
        coverage: input.diagnostics.length ? 'partial' : 'available',
        entries: input.entries,
        diagnostics: input.diagnostics,
      };
    }
    return {
      coverage: 'unavailable',
      entries: [],
      diagnostics: ['Shipped SMRT catalog version does not match this CLI.'],
    };
  } catch {
    return {
      coverage: 'unavailable',
      entries: [],
      diagnostics: ['Shipped SMRT catalog is missing or unreadable.'],
    };
  }
}
