import {
  buildKnowledgeIndex,
  discoverIntents,
  formatCapabilityBinding,
  resolveCapabilityDiscovery,
} from '@happyvertical/smrt-dev-mcp/knowledge';
import packageJson from '../../package.json' with { type: 'json' };
import type { CLICommand } from '../cli-generator.js';
import { APP_START_GUIDE_URL } from './app-start-guide.js';
import { DEFAULT_TEMPLATE } from './cookbook/apply.js';
import {
  CATEGORIES,
  type CatalogEntry,
  LAYERS,
  packageInstall,
  projectEntries,
  readReleaseCatalog,
  searchEntries,
  shortText,
} from './onboard-catalog.js';

const { version } = packageJson;
const SCHEMA_VERSION = 1;
const GUIDE_LIMIT = 8;
const CATALOG_LIMIT = 8;
const MAX_LIMIT = 20;
const MAX_QUERY_LENGTH = 500;
const MAX_DIAGNOSTICS = 5;

const overview =
  'SMRT extends TypeScript domain models with persistence, generated interfaces, and AI operations.';
const layout = [
  'Follow the project AGENTS.md. Look for domain classes in the source tree and smrt.config.ts for framework configuration.',
  'Build the project to generate its manifest. Application routes, UI, and policy wiring live with the application.',
];
const concepts = [
  'Objects are @smrt() domain classes. Collections query and manage objects through the configured database.',
  'The build manifest records models, schemas, and declared operations. Migrations apply the schema.',
  'Cookbooks are design-time inputs only. Use one platform shell per app. Products own their policy and SDKs.',
  'Generated REST, CLI, MCP, and AI surfaces expose declared operations. Runtime permissions and tenant context govern access.',
];
const gettingStarted = [
  `Use smrt cookbook validate <file> to check a blueprint. The smrt cookbook apply default (${DEFAULT_TEMPLATE}) still bundles a legacy host. Do not extend it.`,
  'Use smrt kitchen for planning. Keep routes and composition in app source.',
  'See the separate smrt-start repository for a production-shaped reference and an explicit git-template option.',
];
const nextSteps = [
  'smrt catalog:browse --category package',
  'smrt catalog:search <query>',
  'smrt catalog:suggest <idea>',
  'smrt docs:agents',
];

const formatOption = {
  type: 'string',
  short: 'f',
  description: 'Output format: markdown or json',
  default: 'markdown',
} as const;
const catalogOptions = {
  format: formatOption,
  category: {
    type: 'string',
    description: `Filter by category (${CATEGORIES.join(', ')})`,
  },
  layer: {
    type: 'string',
    description: `Filter by layer (${LAYERS.join(', ')})`,
  },
  limit: {
    type: 'number',
    description: `Results per category (1–${MAX_LIMIT})`,
    default: CATALOG_LIMIT,
  },
} as const;

function outputFormat(options: Record<string, unknown>): 'markdown' | 'json' {
  const format = options.format ?? 'markdown';
  if (format !== 'markdown' && format !== 'json') {
    throw new Error('--format must be markdown or json');
  }
  return format;
}

function list(items: string[]): string {
  return items.map((item) => `- ${item}`).join('\n');
}

async function onboard(_args: string[], options: Record<string, unknown>) {
  const format = outputFormat(options);
  const index = await buildKnowledgeIndex({ includeDocs: false });
  const localGuides = index.packages.flatMap((pkg) =>
    pkg.docSource
      ? [
          {
            name: pkg.name,
            version: pkg.version,
            origin: pkg.isInstalledDependency ? 'installed' : 'workspace',
            path: `${pkg.directory}/${pkg.docSource}`,
          },
        ]
      : [],
  );
  const release = index.packages.length
    ? undefined
    : readReleaseCatalog(version);
  const guides = release
    ? release.entries.flatMap((entry) =>
        entry.category === 'package' && entry.guide && entry.version
          ? [
              {
                name: entry.id,
                version: entry.version,
                origin: entry.origin,
                path: entry.guide,
              },
            ]
          : [],
      )
    : localGuides;
  const result = {
    schemaVersion: SCHEMA_VERSION,
    cliVersion: version,
    overview,
    layout,
    concepts,
    appStartGuide: APP_START_GUIDE_URL,
    gettingStarted,
    nextSteps,
    packageGuides: guides.slice(0, GUIDE_LIMIT).map((pkg) => ({
      name: shortText(pkg.name),
      version: shortText(pkg.version),
      origin: pkg.origin,
      path: shortText(pkg.path, 512),
    })),
    omittedPackageGuides: Math.max(0, guides.length - GUIDE_LIMIT),
    diagnostics:
      release?.diagnostics
        .slice(0, MAX_DIAGNOSTICS)
        .map((message) => shortText(message)) ?? [],
  };
  console.log(
    format === 'json'
      ? JSON.stringify(result, null, 2)
      : [
          `# SMRT onboarding (CLI ${version}, format v${SCHEMA_VERSION})`,
          overview,
          `## Project layout\n${list(layout)}`,
          `## Core concepts\n${list(concepts)}`,
          `## Starting a project\n[Start here for smrt app work](${result.appStartGuide})\n\n${list(gettingStarted)}`,
          `## Next commands\n${list(nextSteps)}`,
          '## Package guidance',
          result.packageGuides.length
            ? list(
                result.packageGuides.map(
                  (pkg) =>
                    `${pkg.name}@${pkg.version} (${pkg.origin}) — ${pkg.path}`,
                ),
              )
            : 'Run in a SMRT project to find available package guides.',
          result.omittedPackageGuides
            ? `${result.omittedPackageGuides} more guides are available through smrt catalog:browse.`
            : '',
          result.diagnostics.length
            ? `## Diagnostics\n${list(result.diagnostics)}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
  );
}

function boundedEntry(entry: CatalogEntry): CatalogEntry {
  return Object.fromEntries(
    Object.entries(entry).flatMap(([key, value]) =>
      typeof value === 'string'
        ? [
            [
              key,
              shortText(value, key === 'source' || key === 'guide' ? 512 : 240),
            ],
          ]
        : [],
    ),
  ) as unknown as CatalogEntry;
}

function renderEntry(entry: CatalogEntry): string {
  const label =
    entry.title && entry.title !== entry.id
      ? `${entry.title} (${entry.id})`
      : entry.id;
  const binding = entry.importPath
    ? `${entry.importPath} · ${entry.invocation ?? entry.symbol}`
    : undefined;
  const status = entry.localStatus
    ? `local ${entry.localStatus}${entry.localVersion ? ` ${entry.localVersion}` : ''}`
    : undefined;
  const exposure = entry.exposure ? `exposure ${entry.exposure}` : undefined;
  return `- ${[label, entry.version, entry.origin, entry.source, binding, status, exposure, entry.summary, entry.reason, entry.next].filter(Boolean).join(' · ')}`;
}

async function catalog(
  mode: 'browse' | 'search' | 'suggest',
  args: string[],
  options: Record<string, unknown>,
) {
  const format = outputFormat(options);
  const { category, layer } = options;
  const limit = Number(options.limit ?? CATALOG_LIMIT);
  if (
    category !== undefined &&
    !CATEGORIES.some((value) => value === category)
  ) {
    throw new Error(`--category must be one of ${CATEGORIES.join(', ')}`);
  }
  if (layer !== undefined && !LAYERS.some((value) => value === layer)) {
    throw new Error(`--layer must be one of ${LAYERS.join(', ')}`);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new Error(`--limit must be an integer from 1 to ${MAX_LIMIT}`);
  }
  const query = args.join(' ').trim();
  if ((mode === 'search' && !query) || query.length > MAX_QUERY_LENGTH) {
    throw new Error(
      `Enter a query between 1 and ${MAX_QUERY_LENGTH} characters`,
    );
  }
  const index = await buildKnowledgeIndex();
  const warnings: string[] = [];
  const local = projectEntries(index.packages, version, warnings);
  const release = readReleaseCatalog(version);
  const projectPackages = new Set(index.packages.map((pkg) => pkg.name));
  const visibleEntries = [
    ...local,
    ...release.entries.filter(
      (entry) => !entry.packageName || !projectPackages.has(entry.packageName),
    ),
  ];
  const [intents, sdk] = await Promise.all([
    discoverIntents({
      rootDir: index.rootDir,
      packages: index.packages,
      query,
      browse: mode === 'browse',
    }),
    resolveCapabilityDiscovery({
      rootDir: index.rootDir,
      query,
      browse: mode === 'browse',
    }),
  ]);
  const intentHomes = new Set(
    intents.flatMap((intent) => intent.homePackages.map((home) => home.name)),
  );
  const matchingEntries = searchEntries(visibleEntries, query);
  if (mode === 'suggest' && query) {
    const found = new Set(
      matchingEntries
        .filter((entry) => entry.category === 'package')
        .map((entry) => entry.id),
    );
    for (const { keywords: _keywords, ...entry } of visibleEntries) {
      if (
        entry.category === 'package' &&
        intentHomes.has(entry.id) &&
        !found.has(entry.id)
      ) {
        matchingEntries.push(entry);
        found.add(entry.id);
      }
    }
  }
  const entries: CatalogEntry[] = [
    ...matchingEntries.map((entry) => {
      if (mode !== 'suggest') return entry;
      const reason =
        entry.category === 'package' && intentHomes.has(entry.id)
          ? 'Owns a matching SMRT intent.'
          : query
            ? 'Matches catalog metadata.'
            : entry.origin === 'installed' || entry.origin === 'workspace'
              ? 'Available in the current project.'
              : 'Available in the pinned release catalog.';
      const next =
        entry.next ??
        (entry.category === 'package' &&
        entry.origin === 'release-catalog' &&
        entry.version
          ? packageInstall(entry.id, entry.version)
          : entry.guide
            ? 'smrt docs:agents'
            : undefined);
      return { ...entry, reason, next };
    }),
    ...intents.flatMap((match): CatalogEntry[] =>
      match.homePackages.map((home) => ({
        category: 'intent',
        layer: 'smrt',
        id: `${match.intentPage} (${home.name})`,
        title: match.intent,
        packageName: home.name,
        version: home.version,
        origin:
          match.provenance.source === 'packaged-index'
            ? 'release-catalog'
            : match.provenance.source,
        source: match.provenance.indexPath,
        contentHash: match.provenance.contentHash,
        catalogRelease: match.provenance.release,
        summary: match.entryPoint,
        localStatus: home.installation,
        exposure: 'unknown',
        ...(mode === 'suggest'
          ? {
              reason: 'Matches a published SMRT intent.',
              next: 'smrt knowledge:architecture-context',
            }
          : {}),
      })),
    ),
    ...sdk.matches.map(
      ({
        capability,
        catalogVersion,
        docsUrl,
        local,
        exposure,
      }): CatalogEntry => ({
        category: 'capability',
        layer: 'sdk',
        id: capability.id,
        title: capability.title,
        packageName: capability.binding.packageName,
        version: catalogVersion,
        origin: 'release-catalog',
        source: docsUrl,
        contentHash: sdk.digest,
        summary: capability.effects.join(', '),
        importPath: capability.binding.importPath,
        symbol: capability.binding.symbol,
        invocation: formatCapabilityBinding(capability.binding),
        localStatus: local.status,
        localVersion: local.version,
        exposure,
        ...(mode === 'suggest'
          ? {
              reason:
                'Matches an SDK capability in the pinned release catalog.',
              next:
                local.status === 'missing'
                  ? packageInstall(
                      capability.binding.packageName,
                      catalogVersion,
                    )
                  : undefined,
            }
          : {}),
      }),
    ),
  ];
  const sections = CATEGORIES.filter(
    (value) => category === undefined || value === category,
  ).map((value) => {
    const matches = entries.filter(
      (entry) =>
        entry.category === value &&
        (layer === undefined || entry.layer === layer),
    );
    return {
      category: value,
      total: matches.length,
      entries: matches.slice(0, limit).map(boundedEntry),
    };
  });
  const diagnostics = [
    sdk.diagnostic,
    ...release.diagnostics,
    ...warnings,
    ...index.diagnostics.map((item) => item.message),
  ].filter((value): value is string => Boolean(value));
  const result = {
    schemaVersion: SCHEMA_VERSION,
    cliVersion: version,
    mode,
    query: shortText(query, MAX_QUERY_LENGTH),
    scope: index.packages.length ? 'project' : 'release',
    projectRoot: index.packages.length
      ? shortText(index.rootDir, 512)
      : undefined,
    smrtCatalog: { release: version, coverage: release.coverage },
    sdkCatalog: {
      status: sdk.catalogStatus,
      release: sdk.release,
      digest: sdk.digest,
      coverage: sdk.coverage,
      verifiedAbsences: sdk.verifiedAbsences
        .slice(0, MAX_DIAGNOSTICS)
        .map((absence) => ({
          packageName: shortText(absence.packageName),
          reason: shortText(absence.reason),
        })),
    },
    sections,
    diagnostics: diagnostics
      .slice(0, MAX_DIAGNOSTICS)
      .map((message) => shortText(message)),
    omittedDiagnostics: Math.max(0, diagnostics.length - MAX_DIAGNOSTICS),
  };
  console.log(
    format === 'json'
      ? JSON.stringify(result, null, 2)
      : [
          `# SMRT catalog ${mode} (CLI ${version}, format v${SCHEMA_VERSION})`,
          result.projectRoot
            ? `Project: ${result.projectRoot}`
            : 'Catalog scope: shipped release',
          `SMRT release catalog: ${result.smrtCatalog.coverage} (${version})`,
          `SDK catalog: ${sdk.catalogStatus}${sdk.release ? ` (${sdk.release.version}, ${sdk.release.revision}, ${sdk.digest})` : ''}`,
          ...sections
            .filter(({ total }) => total)
            .map(({ category, total, entries }) =>
              [
                `## ${category} (${entries.length} of ${total})`,
                ...entries.map(renderEntry),
              ].join('\n'),
            ),
          sections.every(({ total }) => total === 0)
            ? 'No catalog entries matched.'
            : '',
          result.sdkCatalog.verifiedAbsences.length
            ? `## Verified SDK absences\n${list(result.sdkCatalog.verifiedAbsences.map((absence) => `${absence.packageName} · ${absence.reason}`))}`
            : '',
          result.diagnostics.length
            ? `## Diagnostics\n${list(result.diagnostics)}`
            : '',
          result.omittedDiagnostics
            ? `${result.omittedDiagnostics} more diagnostics were omitted.`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
  );
}

export const onboardCommands: Record<string, CLICommand> = {
  onboard: {
    name: 'onboard',
    description: `Orient a coding agent to SMRT and discover available package guidance. Start here for smrt app work: ${APP_START_GUIDE_URL}`,
    args: [],
    options: { format: formatOption },
    handler: onboard,
  },
  'catalog:browse': {
    name: 'catalog:browse',
    description: 'Browse SMRT and SDK catalog metadata by layer or category',
    args: [],
    options: catalogOptions,
    handler: (args, options) => catalog('browse', args, options),
  },
  'catalog:search': {
    name: 'catalog:search',
    description: 'Find packages, recipes, features, and bindings by query',
    args: ['query'],
    options: catalogOptions,
    handler: (args, options) => catalog('search', args, options),
  },
  'catalog:suggest': {
    name: 'catalog:suggest',
    description: 'Suggest catalog entries and next steps for a project or idea',
    args: ['[idea...]'],
    options: catalogOptions,
    handler: (args, options) => catalog('suggest', args, options),
  },
};
