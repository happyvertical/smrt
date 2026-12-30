import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { TOOLS } from '../tool-catalog.js';
import {
  defaultIntentIndexCandidates,
  findIntentPackageRoot,
  type IntentRow,
  parseIntentIndex,
} from '../tools/intent-index.js';
import { resolveCapabilityDiscovery } from './capability-discovery.js';
import {
  buildKnowledgeIndex,
  type KnowledgePackage,
  type SmrtKnowledgeIndex,
} from './index.js';
import { OKF_BUNDLE_DIR_NAME, OKF_BUNDLE_PARENT_DIRS } from './okf-bundle.js';

export const CAPABILITY_ENTITY_KINDS = [
  'intent',
  'package',
  'model',
  'service',
  'recipe',
  'ui-slot',
  'cli-command',
  'mcp-tool',
  'sdk-capability',
] as const;

export type CapabilityEntityKind = (typeof CAPABILITY_ENTITY_KINDS)[number];
export type CapabilityInstallStatus = 'installed' | 'workspace' | 'available';

export interface CapabilitySearchMatch {
  rank: number;
  score: number;
  kind: CapabilityEntityKind;
  id: string;
  name: string;
  packageName: string;
  installStatus: CapabilityInstallStatus;
  installHint?: string;
  version?: string;
  entrypoint: string;
  summary: string;
  intentPage?: string;
  componentPage?: string;
  matchedTerms: string[];
}

export interface FindCapabilityOptions {
  query: string;
  rootDir?: string;
  kinds?: readonly CapabilityEntityKind[];
  package?: string;
  installedOnly?: boolean;
  limit?: number;
  /** Optional prebuilt knowledge index to avoid rescanning in batch callers. */
  index?: SmrtKnowledgeIndex;
  /** Test seam for packaged intent/catalog root override. */
  packageRoot?: string;
}

export interface FindCapabilityResult {
  query: string;
  rootDir: string;
  totalCandidates: number;
  totalMatches: number;
  matches: CapabilitySearchMatch[];
}

interface CandidateRecord {
  kind: CapabilityEntityKind;
  id: string;
  name: string;
  packageName: string;
  installStatus: CapabilityInstallStatus;
  installHint?: string;
  version?: string;
  entrypoint: string;
  summary: string;
  intentPage?: string;
  componentPage?: string;
  primaryTerms: string[];
  secondaryTerms: string[];
}

interface ShippedCatalogEntry {
  category?: string;
  id?: string;
  title?: string;
  summary?: string;
  packageName?: string;
  version?: string;
  keywords?: string;
  entrypoint?: string;
}

interface ShippedUiSlotEntry {
  id?: string;
  slotId?: string;
  label?: string;
  title?: string;
  packageName?: string;
  version?: string;
  summary?: string;
  entrypoint?: string;
  category?: string;
  propsInterface?: string;
}

interface ShippedServiceEntry {
  id?: string;
  symbol?: string;
  packageName?: string;
  version?: string;
  subpath?: string;
  importPath?: string;
  entrypoint?: string;
  summary?: string;
}

interface ShippedCliCommandEntry {
  command?: string;
  name?: string;
  aliases?: string[];
  summary?: string;
}

interface ShippedCapabilitiesPayload {
  cliVersion?: string;
  uiSlots: ShippedUiSlotEntry[];
  services: ShippedServiceEntry[];
  cliCommands: ShippedCliCommandEntry[];
}

const DEFAULT_LIMIT = 15;
const MAX_LIMIT = 100;

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'app',
  'for',
  'from',
  'happyvertical',
  'how',
  'in',
  'into',
  'of',
  'on',
  'or',
  'sdk',
  'smrt',
  'the',
  'to',
  'use',
  'using',
  'via',
  'what',
  'when',
  'which',
  'with',
]);

/** Domain synonym expansion so natural-language planning queries hit framework terms. */
const QUERY_SYNONYMS = new Map<string, readonly string[]>([
  ['nightly', ['scheduled', 'schedule', 'cron', 'recurring']],
  ['daily', ['scheduled', 'schedule', 'cron', 'recurring']],
  ['hourly', ['scheduled', 'schedule', 'cron', 'recurring']],
  ['cron', ['scheduled', 'schedule', 'recurring', 'agentschedule']],
  ['queue', ['background', 'job', 'jobs', 'worker', 'taskrunner']],
  ['retry', ['background', 'job', 'jobs', 'retries']],
  ['signature', ['hmac', 'webhook', 'signing', 'security', 'signed']],
  ['hmac', ['signature', 'webhook', 'signing', 'security']],
  ['override', ['policy', 'policies', 'subclass', 'replaceparent', 'override']],
  [
    'money',
    ['minor', 'currency', 'cents', 'integer', 'price', 'amount', 'invoice'],
  ],
  ['cents', ['money', 'minor', 'currency', 'integer']],
  ['billing', ['invoice', 'invoicing', 'commerce', 'subscription', 'payment']],
  ['appointment', ['booking', 'bookings', 'reservation', 'calendar']],
  ['ticket', ['support', 'case', 'cases']],
  ['accounting', ['ledger', 'ledgers', 'journal', 'bookkeeping']],
  ['stock', ['inventory', 'sku', 'movement', 'warehouse']],
  ['test', ['vitest', 'testing', 'minimal', 'smrtvitestplugin']],
]);

const BUILTIN_CLI_COMMANDS: ReadonlyArray<{
  command: string;
  summary: string;
  keywords: string;
}> = [
  {
    command: 'smrt add <package> [--plan|--apply]',
    summary:
      'Declaratively install and wire an @happyvertical/smrt-* package into smrt.config.ts.',
    keywords: 'install mount add package dependency consumer.packages',
  },
  {
    command: 'smrt remove <package> [--plan|--apply]',
    summary:
      'Plan or apply (--apply) unwiring an @happyvertical/smrt-* package and pruning stale manifest entries.',
    keywords: 'uninstall remove package dependency prune manifest apply',
  },
  {
    command: 'smrt doctor [--db|--ai|--packages]',
    summary:
      'Umbrella diagnostics for live DB schema parity, AI tier bindings, agent surface, and mounted packages.',
    keywords: 'health parity schema diagnostic packages ai agent surface',
  },
  {
    command: 'smrt db:migrate [--dry-run|--postgres-safe]',
    summary:
      'Plan and execute tracked database migrations from registered manifests.',
    keywords: 'database schema migration ddl postgres sqlite duckdb',
  },
  {
    command: 'smrt db:status [--parity]',
    summary:
      'Report pending migrations, failed migration status, and live database parity.',
    keywords: 'database migration parity diff schema status',
  },
  {
    command: 'smrt cookbook apply <file> [dir]',
    summary:
      'Scaffold a new SMRT project from an initial *.cookbook.json starter blueprint.',
    keywords: 'scaffold starter blueprint template kitchen create app',
  },
  {
    command: 'smrt cookbook status',
    summary:
      'Inspect drift between an opt-in cookbook host journal and smrt.cookbook.json.',
    keywords: 'cookbook drift journal application definition host status',
  },
  {
    command: 'smrt cookbook export',
    summary:
      'Export live cookbook host journal state back to a cookbook JSON document.',
    keywords: 'cookbook drift export journal application definition',
  },
  {
    command: 'smrt kitchen [dir]',
    summary:
      'Launch the interactive local Planner to compose recipes into an initial cookbook scaffold.',
    keywords: 'planner recipe cookbook scaffold visual starter',
  },
  {
    command: 'smrt docs:agents',
    summary:
      'Export .agents/smrt-framework.md and the full SMRT intent + component knowledge bundle.',
    keywords: 'agents documentation okf bundle intents skills',
  },
  {
    command: 'smrt knowledge:find <query> [--json]',
    summary:
      'Search SMRT packages, @smrt() models, services, recipes, UI slots, CLI commands, MCP tools, and intents.',
    keywords: 'find capability search discover catalog intent model recipe',
  },
];

function stemToken(token: string): string {
  if (token.length > 5 && token.endsWith('ies')) {
    return `${token.slice(0, -3)}y`;
  }
  if (
    token.length > 5 &&
    (token.endsWith('ches') ||
      token.endsWith('shes') ||
      token.endsWith('sses') ||
      token.endsWith('xes') ||
      token.endsWith('zes'))
  ) {
    return token.slice(0, -2);
  }
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) {
    return token.slice(0, -1);
  }
  return token;
}

/** Split camelCase / PascalCase / punctuation into normalized lowercase tokens. */
export function tokenizeCapabilityText(text: string): string[] {
  const expanded = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!expanded) return [];
  const out: string[] = [];
  for (const raw of expanded.split(/\s+/)) {
    if (raw.length < 2 || STOP_WORDS.has(raw)) continue;
    out.push(raw);
    const stemmed = stemToken(raw);
    if (stemmed !== raw && stemmed.length >= 2 && !STOP_WORDS.has(stemmed)) {
      out.push(stemmed);
    }
  }
  return [...new Set(out)];
}

function normalizePhrase(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function installMeta(
  packageName: string,
  localPackages: ReadonlyMap<string, KnowledgePackage>,
  fallbackVersion?: string,
): {
  installStatus: CapabilityInstallStatus;
  installHint?: string;
  version?: string;
} {
  const local = localPackages.get(packageName);
  if (local) {
    return {
      installStatus: local.isInstalledDependency ? 'installed' : 'workspace',
      version: local.version,
    };
  }
  const isSmrt =
    packageName.startsWith('@happyvertical/smrt-') ||
    packageName === '@happyvertical/smrter';
  return {
    installStatus: 'available',
    installHint: isSmrt ? `smrt add ${packageName}` : `pnpm add ${packageName}`,
    ...(fallbackVersion ? { version: fallbackVersion } : {}),
  };
}

/**
 * Release-catalog candidates that were not already discovered in the locally
 * installed copy of `packageName` do not exist in the local version (for
 * example, a 0.81.x model absent from a locally installed 0.77.x package).
 * Keep their release version and `'available'` status so `--installed-only`
 * and version reporting never misreport uninstalled release capabilities.
 */
function releaseCandidateMeta(
  packageName: string,
  localPackages: ReadonlyMap<string, KnowledgePackage>,
  releaseVersion?: string,
): {
  installStatus: CapabilityInstallStatus;
  installHint: string;
  version?: string;
} {
  const local = localPackages.get(packageName);
  const isSmrt =
    packageName.startsWith('@happyvertical/smrt-') ||
    packageName === '@happyvertical/smrter';
  const installHint = local
    ? releaseVersion
      ? `pnpm up ${packageName}@^${releaseVersion}`
      : `pnpm up ${packageName}`
    : isSmrt
      ? `smrt add ${packageName}`
      : `pnpm add ${packageName}`;
  return {
    installStatus: 'available',
    installHint,
    ...(releaseVersion ? { version: releaseVersion } : {}),
  };
}

function componentConceptPage(packageName: string): string | undefined {
  if (
    !packageName.startsWith('@happyvertical/smrt-') &&
    packageName !== '@happyvertical/smrter'
  ) {
    return undefined;
  }
  return `/components/${packageName.replace(/^@[^/]+\//, '')}.md`;
}

function readPackageDescription(pkgDir: string): string | undefined {
  try {
    const json = JSON.parse(
      readFileSync(join(pkgDir, 'package.json'), 'utf8'),
    ) as { description?: unknown };
    return typeof json.description === 'string' && json.description.trim()
      ? json.description.trim()
      : undefined;
  } catch {
    return undefined;
  }
}

/** Extract static UI slot declarations from `<pkg>/src/ui.ts` or `<pkg>/dist/ui.js`. */
function extractPackageUiSlots(
  pkgDir: string,
  packageName: string,
): Array<{
  id: string;
  label: string;
  description: string;
  category?: string;
  propsInterface?: string;
}> {
  const candidate = [
    join(pkgDir, 'src', 'ui.ts'),
    join(pkgDir, 'dist', 'ui.js'),
    join(pkgDir, 'dist', 'ui.d.ts'),
  ].find((file) => existsSync(file));
  if (!candidate) return [];
  let source = '';
  try {
    source = readFileSync(candidate, 'utf8');
  } catch {
    return [];
  }
  const slots: Array<{
    id: string;
    label: string;
    description: string;
    category?: string;
    propsInterface?: string;
  }> = [];
  const blockPattern =
    /(?:['"]([a-z0-9-]+)['"]|([a-zA-Z0-9_]+))\s*:\s*\{([^{}]*?id\s*:\s*['"]([a-z0-9-]+)['"][^{}]*?)\}/gms;
  const seen = new Set<string>();
  for (const match of source.matchAll(blockPattern)) {
    const body = match[3];
    const id = match[4];
    if (!id || seen.has(id)) continue;
    const label =
      /label\s*:\s*['"]([^'"]+)['"]/.exec(body)?.[1] ?? `${packageName} ${id}`;
    const description =
      /description\s*:\s*['"]([^'"]+)['"]/.exec(body)?.[1] ??
      `UI slot ${id} exported by ${packageName}/ui`;
    const category = /category\s*:\s*['"]([^'"]+)['"]/.exec(body)?.[1];
    const propsInterface = /propsInterface\s*:\s*['"]([^'"]+)['"]/.exec(
      body,
    )?.[1];
    seen.add(id);
    slots.push({ id, label, description, category, propsInterface });
  }
  return slots;
}

const SERVICE_NAME_EXACT_RE =
  /^(?:[A-Z][A-Za-z0-9]*(?:Service|Dispatcher|Resolver|Runner|Driver|Store|Builder|Limiter|Coordinator|Adapter|Gate|Engine)|(?:create|register|resolve|open|mount|define|with|smrt|build|check|validate|run|serve|enable)[A-Z][A-Za-z0-9]*(?:Plugin|Service|Runner|Driver|Jobs|Store|Runtime|Bus|Client|Prompt|Approval|Policy|Window|Host|Routes|Handler|Handlers|Tools|Turn)?)$/;

function resolveRelativeModuleSource(
  fromFile: string,
  specifier: string,
): string | undefined {
  if (!specifier.startsWith('.')) return undefined;
  const baseDir = dirname(fromFile);
  const stripped = specifier.replace(
    /\.(d\.mts|d\.cts|d\.ts|mjs|cjs|js|ts)$/,
    '',
  );
  const candidates = [
    resolve(baseDir, specifier),
    resolve(baseDir, `${stripped}.ts`),
    resolve(baseDir, `${stripped}.d.ts`),
    resolve(baseDir, stripped, 'index.ts'),
    resolve(baseDir, stripped, 'index.d.ts'),
    resolve(baseDir, `${stripped}.js`),
  ];
  return candidates.find(
    (file) => existsSync(file) && /\.(d\.ts|ts|mts|js|mjs)$/.test(file),
  );
}

function collectModuleValueExports(
  entryFile: string,
  visited: Set<string> = new Set(),
): Set<string> {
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

  const typeOnlyDecls = new Set<string>();
  for (const m of content.matchAll(
    /(?:^|\n)\s*(?:export\s+)?(?:declare\s+)?(?:type|interface)\s+([A-Za-z_$][\w$]*)\b/g,
  )) {
    typeOnlyDecls.add(m[1]);
  }
  for (const m of content.matchAll(/(?:^|\n)\s*import\s+type\s*\{([^}]+)\}/g)) {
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

  const directValueDecls = new Set<string>();
  const valueNames = new Set<string>();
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
          const targetFile = resolveRelativeModuleSource(realEntry, fromSpec);
          return targetFile
            ? collectModuleValueExports(targetFile, new Set(visited))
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
    const targetFile = resolveRelativeModuleSource(realEntry, m[1]);
    if (targetFile) {
      for (const sym of collectModuleValueExports(targetFile, visited)) {
        valueNames.add(sym);
      }
    }
  }

  return valueNames;
}

function resolvePackageExportDeclaration(
  pkgDir: string,
  target: unknown,
): string | undefined {
  let targetStr = '';
  if (typeof target === 'string') {
    targetStr = target;
  } else if (Array.isArray(target)) {
    for (const item of target) {
      const resolved = resolvePackageExportDeclaration(pkgDir, item);
      if (resolved) return resolved;
    }
    return undefined;
  } else if (target && typeof target === 'object') {
    const map = target as Record<string, unknown>;
    for (const key of ['import', 'default', 'node', 'browser', 'types']) {
      if (map[key]) {
        const resolved = resolvePackageExportDeclaration(pkgDir, map[key]);
        if (resolved) return resolved;
      }
    }
    return undefined;
  }
  if (!targetStr || targetStr.includes('*')) return undefined;
  const rel = targetStr.replace(/^\.\//, '');
  const stripped = rel
    .replace(/^dist\/lib\//, '')
    .replace(/^dist\//, '')
    .replace(/\.(d\.mts|d\.cts|d\.ts|mjs|cjs|js)$/, '');
  // Prefer authored `src/` TypeScript first (preserves `export type` vs runtime
  // value exports and relative `export *` edges), falling back to `dist/*.d.ts`.
  const candidates = [
    join(pkgDir, 'src', `${stripped}.ts`),
    join(pkgDir, 'src', stripped, 'index.ts'),
    join(pkgDir, `${stripped}.ts`),
    join(pkgDir, 'dist', `${stripped}.d.ts`),
    join(pkgDir, 'dist', 'lib', `${stripped}.d.ts`),
    join(pkgDir, rel),
  ];
  return candidates.find(
    (file) => existsSync(file) && /\.(d\.ts|ts|mts|js|mjs)$/.test(file),
  );
}

/**
 * Extract verified exported service/helper/plugin symbols across all exported
 * subpaths of `pkg`, excluding `@smrt()` model and collection class names and
 * type-only declarations so domain models and TypeScript interfaces/aliases are
 * never misclassified as runtime services.
 */
function extractPackageServiceSymbols(pkg: KnowledgePackage): Array<{
  id: string;
  symbol: string;
  entrypoint: string;
  summary: string;
}> {
  const found = new Map<
    string,
    { id: string; symbol: string; entrypoint: string; summary: string }
  >();
  const excludedSymbols = new Set<string>();
  for (const obj of pkg.objects) {
    excludedSymbols.add(obj.className);
    if (obj.collection) excludedSymbols.add(obj.collection);
  }

  let rawExports: unknown = { '.': './dist/index.d.ts' };
  try {
    const pkgJson = JSON.parse(
      readFileSync(join(pkg.directory, 'package.json'), 'utf8'),
    ) as { exports?: unknown };
    if (pkgJson.exports !== undefined) {
      rawExports = pkgJson.exports;
    }
  } catch {
    // Fall back to root entry candidates.
  }

  const subpaths: Array<[string, unknown]> =
    rawExports && typeof rawExports === 'object' && !Array.isArray(rawExports)
      ? Object.keys(rawExports as Record<string, unknown>).every(
          (k) => !k.startsWith('.'),
        )
        ? [['.', rawExports]]
        : Object.entries(rawExports as Record<string, unknown>).filter(([k]) =>
            k.startsWith('.'),
          )
      : [['.', rawExports]];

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
    const exportFile =
      resolvePackageExportDeclaration(pkg.directory, target) ??
      (subpath === '.'
        ? [
            join(pkg.directory, 'src', 'index.ts'),
            join(pkg.directory, 'dist', 'index.d.ts'),
          ].find((file) => existsSync(file))
        : undefined);
    if (!exportFile) continue;
    const importPath =
      subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`;
    for (const symbol of collectModuleValueExports(exportFile)) {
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
      if (!found.has(id)) {
        found.set(id, {
          id,
          symbol,
          entrypoint: `${importPath} (${symbol})`,
          summary: `Exported capability ${symbol} from ${importPath}.`,
        });
      }
    }
  }
  return [...found.values()];
}

function loadIntentCatalog(
  rootDir: string,
  packageRoot?: string,
): Array<{
  row: IntentRow;
  pageDescription?: string;
  pageBodyText?: string;
}> {
  const resolvedPkgRoot = packageRoot ?? findIntentPackageRoot();
  const candidateDirs: string[] = [];
  for (const parent of OKF_BUNDLE_PARENT_DIRS) {
    candidateDirs.push(join(rootDir, parent, OKF_BUNDLE_DIR_NAME, 'intents'));
  }
  if (resolvedPkgRoot) {
    for (const indexPath of defaultIntentIndexCandidates(resolvedPkgRoot)) {
      candidateDirs.push(dirname(indexPath));
    }
  }
  const seenSlugs = new Set<string>();
  const out: Array<{
    row: IntentRow;
    pageDescription?: string;
    pageBodyText?: string;
  }> = [];

  for (const dir of candidateDirs) {
    const indexPath = join(dir, 'index.md');
    if (!existsSync(indexPath)) continue;
    let rows: IntentRow[] = [];
    try {
      rows = parseIntentIndex(readFileSync(indexPath, 'utf8'));
    } catch {
      continue;
    }
    for (const row of rows) {
      if (seenSlugs.has(row.intentPage)) continue;
      seenSlugs.add(row.intentPage);
      const slugFile = join(dir, row.intentPage.replace(/^\/intents\//, ''));
      let pageDescription: string | undefined;
      let pageBodyText: string | undefined;
      if (existsSync(slugFile)) {
        try {
          const pageText = readFileSync(slugFile, 'utf8');
          const descMatch = /^description:\s*(.+)$/m.exec(pageText);
          if (descMatch) {
            pageDescription = descMatch[1]
              .trim()
              .replace(/^(["'])(.*)\1$/, '$2');
          }
          pageBodyText = pageText.replace(/^---[\s\S]*?---/, '').trim();
        } catch {
          // Optional enrichment only.
        }
      }
      out.push({ row, pageDescription, pageBodyText });
    }
  }
  return out;
}

function loadShippedReleaseCatalog(
  rootDir: string,
  packageRoot?: string,
): ShippedCatalogEntry[] {
  const resolvedPkgRoot = packageRoot ?? findIntentPackageRoot();
  const candidates: string[] = [];
  if (resolvedPkgRoot) {
    candidates.push(join(resolvedPkgRoot, 'dist', 'knowledge', 'catalog.json'));
    const maybePackagesDir = dirname(resolvedPkgRoot);
    if (
      existsSync(
        join(maybePackagesDir, 'cli', 'dist', 'knowledge', 'catalog.json'),
      )
    ) {
      candidates.push(
        join(maybePackagesDir, 'cli', 'dist', 'knowledge', 'catalog.json'),
      );
    }
  }
  candidates.push(
    join(
      rootDir,
      'node_modules',
      '@happyvertical',
      'smrt-cli',
      'dist',
      'knowledge',
      'catalog.json',
    ),
    join(
      rootDir,
      'node_modules',
      '@happyvertical',
      'smrt-dev-mcp',
      'dist',
      'knowledge',
      'catalog.json',
    ),
  );

  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
        entries?: unknown[];
      };
      if (Array.isArray(parsed.entries)) {
        return parsed.entries.filter(
          (item): item is ShippedCatalogEntry =>
            !!item && typeof item === 'object',
        );
      }
    } catch {
      // Try next candidate.
    }
  }
  return [];
}

function scanMonorepoCliCommands(rootDir: string): ShippedCliCommandEntry[] {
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

  const quoted =
    '(?:\'((?:[^\'\\\\]|\\\\.)*)\'|"((?:[^"\\\\]|\\\\.)*)"|`((?:[^`\\\\$]|\\\\.|\\$(?!\\{))*)`)';
  const pattern = new RegExp(
    `name\\s*:\\s*['"]([a-z][a-z0-9:_-]*(?:\\s+[a-z0-9:_-]+)*)['"]\\s*,\\s*(?:aliases\\s*:\\s*\\[([^\\]]*)\\]\\s*,\\s*)?description\\s*:\\s*${quoted}(?:\\s*,\\s*aliases\\s*:\\s*\\[([^\\]]*)\\])?`,
    'gms',
  );
  const seen = new Map<string, ShippedCliCommandEntry>();
  for (const file of files) {
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const m of text.matchAll(pattern)) {
      const cmdName = m[1].trim();
      if (cmdName === 'smrt' || cmdName.length < 2) continue;
      const rawDesc = m[3] ?? m[4] ?? m[5] ?? '';
      const summary = rawDesc
        .replace(/\\(['"`\\])/g, '$1')
        .replace(/\\n/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!summary) continue;
      const aliasText = `${m[2] ?? ''} ${m[6] ?? ''}`;
      const aliases = [
        ...aliasText.matchAll(
          /['"]([a-z][a-z0-9:_-]*(?:\s+[a-z0-9:_-]+)*)['"]/g,
        ),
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
    try {
      const appText = readFileSync(appCliPath, 'utf8');
      const appBlock =
        /APP_COMMANDS[\s\S]*?Object\.freeze\(\{([\s\S]*?)\}\);/.exec(
          appText,
        )?.[1];
      if (appBlock) {
        const appEntryPattern = new RegExp(
          `(?:['"]([^'"]+)['"]|([a-z][a-z0-9-]*))\\s*:\\s*${quoted}`,
          'gms',
        );
        for (const m of appBlock.matchAll(appEntryPattern)) {
          const rawSpec = (m[1] ?? m[2] ?? '').trim();
          const subName = rawSpec.split(/\s+/)[0];
          const rawDesc = m[3] ?? m[4] ?? m[5] ?? '';
          const summary = rawDesc
            .replace(/\\(['"`\\])/g, '$1')
            .replace(/\\n/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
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
    } catch {
      // Optional enrichment.
    }
  }

  return [...seen.values()];
}

function collectInstalledCliDistBundleText(
  cliDir: string,
  maxDepth = 3,
): string {
  const distDir = join(cliDir, 'dist');
  if (!existsSync(distDir)) return '';
  const chunks: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      const full = join(dir, name);
      if (/\.(mjs|cjs|js)$/.test(name)) {
        try {
          chunks.push(readFileSync(full, 'utf8'));
        } catch {
          // Ignore unreadable chunk.
        }
      } else if (!name.includes('.')) {
        walk(full, depth + 1);
      }
    }
  };
  walk(distDir, 0);
  return chunks.join('\n');
}

function loadInstalledCliCommandCheck(
  localCli: KnowledgePackage | undefined,
  shippedCliVersion?: string,
): ((canonicalName: string) => boolean) | null {
  if (!localCli?.isInstalledDependency) return null;
  if (shippedCliVersion && localCli.version === shippedCliVersion) {
    return () => true;
  }
  const localCapsPath = join(
    localCli.directory,
    'dist',
    'knowledge',
    'capabilities.json',
  );
  if (existsSync(localCapsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(localCapsPath, 'utf8')) as {
        cliCommands?: ShippedCliCommandEntry[];
      };
      if (Array.isArray(parsed.cliCommands)) {
        const names = new Set<string>();
        for (const cmd of parsed.cliCommands) {
          if (cmd.name) names.add(cmd.name);
          if (cmd.command) names.add(cmd.command.replace(/^smrt\s+/, ''));
          for (const alias of cmd.aliases ?? []) names.add(alias);
        }
        return (canonicalName: string) => {
          const base = canonicalName.split(/\s+/)[0];
          return names.has(canonicalName) || names.has(base);
        };
      }
    } catch {
      // Fall back to bundle inspection below.
    }
  }
  const bundleText = collectInstalledCliDistBundleText(localCli.directory);
  return (canonicalName: string) => {
    if (!bundleText) return false;
    if (canonicalName.startsWith('app ')) {
      const sub = canonicalName.slice('app '.length).split(/\s+/)[0];
      return (
        (bundleText.includes(`'${sub}'`) ||
          bundleText.includes(`"${sub}"`) ||
          bundleText.includes(`${sub}:`)) &&
        (bundleText.includes('APP_COMMANDS') || bundleText.includes('smrt app'))
      );
    }
    return (
      bundleText.includes(`'${canonicalName}'`) ||
      bundleText.includes(`"${canonicalName}"`)
    );
  };
}

function loadShippedCapabilities(
  rootDir: string,
  packageRoot?: string,
): ShippedCapabilitiesPayload {
  const resolvedPkgRoot = packageRoot ?? findIntentPackageRoot();
  const candidates: string[] = [];
  if (resolvedPkgRoot) {
    candidates.push(
      join(resolvedPkgRoot, 'dist', 'knowledge', 'capabilities.json'),
    );
    const maybePackagesDir = dirname(resolvedPkgRoot);
    if (
      existsSync(
        join(maybePackagesDir, 'cli', 'dist', 'knowledge', 'capabilities.json'),
      )
    ) {
      candidates.push(
        join(maybePackagesDir, 'cli', 'dist', 'knowledge', 'capabilities.json'),
      );
    }
  }
  candidates.push(
    join(
      rootDir,
      'node_modules',
      '@happyvertical',
      'smrt-cli',
      'dist',
      'knowledge',
      'capabilities.json',
    ),
    join(
      rootDir,
      'node_modules',
      '@happyvertical',
      'smrt-dev-mcp',
      'dist',
      'knowledge',
      'capabilities.json',
    ),
  );

  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
        cliVersion?: unknown;
        uiSlots?: unknown[];
        services?: unknown[];
        cliCommands?: unknown[];
      };
      return {
        ...(typeof parsed.cliVersion === 'string'
          ? { cliVersion: parsed.cliVersion }
          : {}),
        uiSlots: Array.isArray(parsed.uiSlots)
          ? parsed.uiSlots.filter(
              (item): item is ShippedUiSlotEntry =>
                !!item && typeof item === 'object',
            )
          : [],
        services: Array.isArray(parsed.services)
          ? parsed.services.filter(
              (item): item is ShippedServiceEntry =>
                !!item && typeof item === 'object',
            )
          : [],
        cliCommands: Array.isArray(parsed.cliCommands)
          ? parsed.cliCommands.filter(
              (item): item is ShippedCliCommandEntry =>
                !!item && typeof item === 'object',
            )
          : [],
      };
    } catch {
      // Try next candidate.
    }
  }
  return {
    uiSlots: [],
    services: [],
    cliCommands: scanMonorepoCliCommands(rootDir),
  };
}

function readSurfaceLedgerSummaries(rootDir: string): Map<string, string> {
  const map = new Map<string, string>();
  const ledgerPath = join(rootDir, 'surface-ledger.json');
  if (!existsSync(ledgerPath)) return map;
  try {
    const entries = JSON.parse(readFileSync(ledgerPath, 'utf8')) as Array<{
      kind?: string;
      name?: string;
      summary?: string;
    }>;
    if (!Array.isArray(entries)) return map;
    for (const entry of entries) {
      if (
        typeof entry?.kind === 'string' &&
        typeof entry?.name === 'string' &&
        typeof entry?.summary === 'string' &&
        entry.summary.trim()
      ) {
        map.set(`${entry.kind}:${entry.name}`, entry.summary.trim());
      }
    }
  } catch {
    // Optional enrichment.
  }
  return map;
}

function scoreCandidate(
  queryPhrase: string,
  directTokens: readonly string[],
  synonymTokens: ReadonlySet<string>,
  candidate: CandidateRecord,
): { score: number; matchedTerms: string[] } {
  if (directTokens.length === 0) {
    return { score: 1, matchedTerms: [] };
  }

  const primaryText = candidate.primaryTerms.join(' ');
  const secondaryText = candidate.secondaryTerms.join(' ');
  const primaryNorm = normalizePhrase(primaryText);
  const secondaryNorm = normalizePhrase(secondaryText);
  const primaryTokenSet = new Set(tokenizeCapabilityText(primaryText));
  const secondaryTokenSet = new Set(tokenizeCapabilityText(secondaryText));

  let score = 0;
  const matched = new Set<string>();

  if (queryPhrase.length >= 3) {
    const idNorm = normalizePhrase(candidate.name);
    if (idNorm === queryPhrase) {
      score += 45;
      matched.add(candidate.name);
    } else if (` ${primaryNorm} `.includes(` ${queryPhrase} `)) {
      score += 28;
      matched.add(queryPhrase);
    } else if (` ${secondaryNorm} `.includes(` ${queryPhrase} `)) {
      score += 14;
      matched.add(queryPhrase);
    }
  }

  let directHits = 0;
  for (const token of directTokens) {
    const stem = stemToken(token);
    const inPrimary =
      primaryTokenSet.has(token) ||
      primaryTokenSet.has(stem) ||
      primaryNorm.includes(token);
    const inSecondary =
      secondaryTokenSet.has(token) ||
      secondaryTokenSet.has(stem) ||
      (token.length >= 4 && secondaryNorm.includes(token));
    if (inPrimary) {
      score += 12;
      directHits += 1;
      matched.add(token);
    } else if (inSecondary) {
      score += 5;
      directHits += 1;
      matched.add(token);
    }
  }

  for (const syn of synonymTokens) {
    if (matched.has(syn)) continue;
    const stem = stemToken(syn);
    if (primaryTokenSet.has(syn) || primaryTokenSet.has(stem)) {
      score += 6;
      matched.add(syn);
    } else if (secondaryTokenSet.has(syn) || secondaryTokenSet.has(stem)) {
      score += 2;
      matched.add(syn);
    }
  }

  if (score === 0) return { score: 0, matchedTerms: [] };

  // Multi-term coverage bonus when the candidate covers all or most query words.
  if (directTokens.length >= 2 && directHits === directTokens.length) {
    score += 18;
  } else if (
    directTokens.length >= 3 &&
    directHits >= directTokens.length - 1
  ) {
    score += 8;
  }

  // Prefer high-signal architectural entry points over generated CRUD noise on ties.
  const kindBoost: Record<CapabilityEntityKind, number> = {
    intent: 6,
    recipe: 4,
    service: 4,
    model: 4,
    package: 3,
    'ui-slot': 3,
    'sdk-capability': 3,
    'cli-command': 2,
    'mcp-tool': 1,
  };
  score += kindBoost[candidate.kind];

  return { score, matchedTerms: [...matched] };
}

/**
 * Deterministic capability search across SMRT packages, `@smrt()` models,
 * services, recipes, UI slots, CLI commands, MCP tools, SDK capabilities, and
 * developer intents (#6630).
 */
export async function findCapability(
  options: FindCapabilityOptions,
): Promise<FindCapabilityResult> {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const query = (options.query ?? '').trim();
  const limit = Math.min(
    MAX_LIMIT,
    Math.max(1, Math.trunc(options.limit ?? DEFAULT_LIMIT)),
  );
  const allowedKinds =
    options.kinds && options.kinds.length > 0 ? new Set(options.kinds) : null;
  const packageFilter = options.package?.trim().toLowerCase();

  const index =
    options.index ??
    (await buildKnowledgeIndex({ rootDir, includeDocs: true }));
  const ledgerSummaries = readSurfaceLedgerSummaries(index.rootDir);
  const hasAuthoredMemberPackages = index.packages.some(
    (pkg) => !pkg.isWorkspaceRoot && !pkg.isInstalledDependency,
  );
  const localPackages = new Map<string, KnowledgePackage>();
  for (const pkg of index.packages) {
    const rootHasAuthoredSurface =
      pkg.objects.length > 0 ||
      (pkg.recipes?.length ?? pkg.domainKnowledge?.recipes?.length ?? 0) > 0 ||
      (pkg.domainKnowledge?.surfaces?.length ?? 0) > 0 ||
      pkg.exportKeys.includes('./ui');
    if (
      pkg.isWorkspaceRoot &&
      hasAuthoredMemberPackages &&
      !rootHasAuthoredSurface
    ) {
      continue;
    }
    localPackages.set(pkg.name, pkg);
  }

  const candidates = new Map<string, CandidateRecord>();
  const addCandidate = (record: CandidateRecord) => {
    const key = `${record.kind}\0${record.id}`;
    if (!candidates.has(key)) {
      candidates.set(key, record);
    }
  };

  // 1. Intents (from full packaged or monorepo intent index + intent pages)
  const intents = loadIntentCatalog(index.rootDir, options.packageRoot);
  for (const { row, pageDescription, pageBodyText } of intents) {
    const matchedHome =
      row.homePackages.find((h) => localPackages.has(h.packageName)) ??
      row.homePackages[0];
    const primaryHome = matchedHome?.packageName ?? '@happyvertical/smrt-core';
    const meta = installMeta(primaryHome, localPackages);
    const homeList = row.homePackages.map((h) => h.packageName).join(', ');
    addCandidate({
      kind: 'intent',
      id: row.intentPage,
      name: row.intent,
      packageName: primaryHome,
      ...meta,
      entrypoint: row.entryPoint.replace(/\\\|/g, '|'),
      summary:
        pageDescription ??
        `${row.intent} — home package(s): ${homeList}. Entry point: ${row.entryPoint.replace(/\\\|/g, '|')}`,
      intentPage: row.intentPage,
      componentPage: matchedHome?.componentPage,
      primaryTerms: [
        row.intent,
        row.intentPage.replace(/^\/intents\//, '').replace(/\.md$/, ''),
        row.entryPoint,
        ...row.homePackages.map((h) => h.name),
      ],
      secondaryTerms: [
        pageDescription ?? '',
        pageBodyText ?? '',
        ...row.signals.map((s) => s.value),
      ],
    });
  }

  // 2. Discovered local / workspace / installed packages (including single-package root apps)
  for (const pkg of localPackages.values()) {
    const meta = installMeta(pkg.name, localPackages, pkg.version);
    const compPage = componentConceptPage(pkg.name);
    const pkgSummary =
      pkg.domainKnowledge?.summary ??
      ledgerSummaries.get(`package:${pkg.name}`) ??
      readPackageDescription(pkg.directory) ??
      `SMRT package ${pkg.name}`;
    const docHeadings =
      pkg.agentDoc?.match(/^#{1,6}\s+[^\n]+/gm)?.join(' ') ?? '';

    addCandidate({
      kind: 'package',
      id: pkg.name,
      name: pkg.name,
      packageName: pkg.name,
      ...meta,
      entrypoint: pkg.name,
      summary: pkgSummary,
      componentPage: compPage,
      primaryTerms: [
        pkg.name,
        pkg.name.replace(/^@happyvertical\/(?:smrt-)?/, ''),
        pkgSummary,
      ],
      secondaryTerms: [
        docHeadings,
        ...pkg.exportKeys,
        ...pkg.moduleDocs.map((d) => d.module),
      ],
    });

    // Models
    const domainObjects = new Map(
      (pkg.domainKnowledge?.objects ?? []).map((obj) => [obj.name, obj]),
    );
    for (const object of pkg.objects) {
      if (
        object.qualifiedName?.includes(':') &&
        !object.qualifiedName.startsWith(`${pkg.name}:`)
      ) {
        continue;
      }
      const qualified =
        object.qualifiedName ?? `${pkg.name}:${object.className}`;
      const dkObj = domainObjects.get(object.className);
      const fieldNames = object.fields.map((f) => f.name);
      const methodNames = object.methods;
      const modelSummary =
        dkObj?.description ??
        ledgerSummaries.get(`model:${qualified}`) ??
        `@smrt() model ${object.className}${object.tableName ? ` (table ${object.tableName})` : ''} in ${pkg.name}.`;
      addCandidate({
        kind: 'model',
        id: qualified,
        name: object.className,
        packageName: pkg.name,
        ...meta,
        entrypoint: `${pkg.name} (${object.className})`,
        summary: modelSummary,
        componentPage: compPage,
        primaryTerms: [
          object.className,
          qualified,
          object.tableName ?? '',
          object.collection ?? '',
          modelSummary,
        ],
        secondaryTerms: [...fieldNames, ...methodNames, pkgSummary],
      });
    }

    // Recipes
    for (const recipe of pkg.recipes ?? pkg.domainKnowledge?.recipes ?? []) {
      addCandidate({
        kind: 'recipe',
        id: recipe.id,
        name: recipe.label || recipe.id,
        packageName: pkg.name,
        ...meta,
        entrypoint: `${pkg.name} (recipe ${recipe.id})`,
        summary:
          recipe.summary ??
          `SMRT recipe ${recipe.id} (${recipe.label}) provided by ${pkg.name}.`,
        componentPage: compPage,
        primaryTerms: [
          recipe.id,
          recipe.label,
          ...(recipe.synonyms ?? []),
          recipe.summary ?? '',
        ],
        secondaryTerms: [pkg.name, pkgSummary],
      });
    }

    // UI Slots
    if (pkg.exportKeys.includes('./ui')) {
      for (const slot of extractPackageUiSlots(pkg.directory, pkg.name)) {
        addCandidate({
          kind: 'ui-slot',
          id: `${pkg.name}/ui#${slot.id}`,
          name: `${slot.label} (${slot.id})`,
          packageName: pkg.name,
          ...meta,
          entrypoint: `${pkg.name}/ui (${slot.id}${slot.propsInterface ? `: ${slot.propsInterface}` : ''})`,
          summary: slot.description,
          componentPage: compPage,
          primaryTerms: [
            slot.id,
            slot.label,
            slot.description,
            slot.category ?? '',
            slot.propsInterface ?? '',
          ],
          secondaryTerms: [pkg.name, 'ui slot svelte component', pkgSummary],
        });
      }
    }

    // Exported services & helpers
    for (const svc of extractPackageServiceSymbols(pkg)) {
      addCandidate({
        kind: 'service',
        id: svc.id,
        name: svc.symbol,
        packageName: pkg.name,
        ...meta,
        entrypoint: svc.entrypoint,
        summary: `${svc.summary} ${pkgSummary}`,
        componentPage: compPage,
        primaryTerms: [svc.symbol, svc.entrypoint],
        secondaryTerms: [pkg.name, pkgSummary, docHeadings],
      });
    }

    // Surfaces (CLI & MCP)
    for (const surface of pkg.domainKnowledge?.surfaces ?? []) {
      if (surface.kind === 'cli') {
        addCandidate({
          kind: 'cli-command',
          id: `${pkg.name}#cli:${surface.name}`,
          name: surface.name,
          packageName: pkg.name,
          ...meta,
          entrypoint: `smrt ${surface.name}`,
          summary:
            surface.description ??
            `Generated CLI command (${surface.operation}) from ${pkg.name}.`,
          componentPage: compPage,
          primaryTerms: [surface.name, surface.description ?? ''],
          secondaryTerms: [pkg.name, surface.operation],
        });
      } else if (surface.kind === 'mcp') {
        addCandidate({
          kind: 'mcp-tool',
          id: `${pkg.name}#mcp:${surface.name}`,
          name: surface.name,
          packageName: pkg.name,
          ...meta,
          entrypoint: `${pkg.name} (MCP tool ${surface.name})`,
          summary:
            surface.description ??
            `Generated MCP tool (${surface.operation}) from ${pkg.name}.`,
          componentPage: compPage,
          primaryTerms: [surface.name, surface.description ?? ''],
          secondaryTerms: [pkg.name, surface.operation],
        });
      }
    }
  }

  // 3. Shipped release catalog fallback (discovers uninstalled or newer-release
  //    packages, models, recipes, and surfaces in standalone downstream projects)
  for (const entry of loadShippedReleaseCatalog(
    index.rootDir,
    options.packageRoot,
  )) {
    const pkgName = entry.packageName ?? entry.id;
    if (typeof pkgName !== 'string' || typeof entry.id !== 'string') continue;
    const meta = releaseCandidateMeta(pkgName, localPackages, entry.version);
    const compPage = componentConceptPage(pkgName);
    if (entry.category === 'package') {
      addCandidate({
        kind: 'package',
        id: entry.id,
        name: entry.id,
        packageName: pkgName,
        ...meta,
        entrypoint: entry.id,
        summary: entry.summary ?? `SMRT package ${entry.id}`,
        componentPage: compPage,
        primaryTerms: [
          entry.id,
          entry.id.replace(/^@happyvertical\/(?:smrt-)?/, ''),
          entry.summary ?? '',
        ],
        secondaryTerms: [entry.keywords ?? ''],
      });
    } else if (entry.category === 'component') {
      addCandidate({
        kind: 'model',
        id: entry.id,
        name: entry.title ?? entry.id,
        packageName: pkgName,
        ...meta,
        entrypoint: `${pkgName} (${entry.title ?? entry.id})`,
        summary:
          entry.summary ??
          `@smrt() model ${entry.title ?? entry.id} in ${pkgName}.`,
        componentPage: compPage,
        primaryTerms: [entry.title ?? '', entry.id, entry.summary ?? ''],
        secondaryTerms: [pkgName, entry.keywords ?? ''],
      });
    } else if (entry.category === 'recipe') {
      addCandidate({
        kind: 'recipe',
        id: entry.id,
        name: entry.title ?? entry.id,
        packageName: pkgName,
        ...meta,
        entrypoint: `${pkgName} (recipe ${entry.id})`,
        summary: entry.summary ?? `SMRT recipe ${entry.id} in ${pkgName}.`,
        componentPage: compPage,
        primaryTerms: [
          entry.id,
          entry.title ?? '',
          entry.keywords ?? '',
          entry.summary ?? '',
        ],
        secondaryTerms: [pkgName],
      });
    } else if (entry.category === 'surface') {
      const isCli = entry.id.startsWith('cli:');
      const isMcp = entry.id.startsWith('mcp:');
      if (!isCli && !isMcp) continue;
      const cleanName = entry.id.replace(/^(?:cli|mcp):/, '');
      addCandidate({
        kind: isCli ? 'cli-command' : 'mcp-tool',
        id: `${pkgName}#${entry.id}`,
        name: cleanName,
        packageName: pkgName,
        ...meta,
        entrypoint: isCli
          ? `smrt ${cleanName}`
          : `${pkgName} (MCP ${cleanName})`,
        summary:
          entry.summary ?? `Generated surface ${cleanName} in ${pkgName}.`,
        componentPage: compPage,
        primaryTerms: [cleanName, entry.summary ?? ''],
        secondaryTerms: [pkgName],
      });
    }
  }

  // 3b. Shipped UI slots, verified exported services, and registered CLI commands
  const shippedCapabilities = loadShippedCapabilities(
    index.rootDir,
    options.packageRoot,
  );
  for (const slot of shippedCapabilities.uiSlots) {
    if (typeof slot.packageName !== 'string' || typeof slot.id !== 'string') {
      continue;
    }
    const meta = releaseCandidateMeta(
      slot.packageName,
      localPackages,
      slot.version,
    );
    const compPage = componentConceptPage(slot.packageName);
    addCandidate({
      kind: 'ui-slot',
      id: slot.id,
      name: slot.title ?? slot.label ?? slot.id,
      packageName: slot.packageName,
      ...meta,
      entrypoint: slot.entrypoint ?? `${slot.packageName}/ui`,
      summary: slot.summary ?? `UI slot ${slot.id} in ${slot.packageName}/ui.`,
      componentPage: compPage,
      primaryTerms: [
        slot.slotId ?? '',
        slot.label ?? '',
        slot.title ?? '',
        slot.id,
        slot.summary ?? '',
        slot.propsInterface ?? '',
      ],
      secondaryTerms: [
        slot.packageName,
        slot.category ?? '',
        'ui slot svelte component',
      ],
    });
  }

  for (const svc of shippedCapabilities.services) {
    if (
      typeof svc.packageName !== 'string' ||
      typeof svc.id !== 'string' ||
      typeof svc.symbol !== 'string'
    ) {
      continue;
    }
    const meta = releaseCandidateMeta(
      svc.packageName,
      localPackages,
      svc.version,
    );
    const compPage = componentConceptPage(svc.packageName);
    addCandidate({
      kind: 'service',
      id: svc.id,
      name: svc.symbol,
      packageName: svc.packageName,
      ...meta,
      entrypoint: svc.entrypoint ?? `${svc.packageName} (${svc.symbol})`,
      summary:
        svc.summary ??
        `Exported capability ${svc.symbol} from ${svc.importPath ?? svc.packageName}.`,
      componentPage: compPage,
      primaryTerms: [svc.symbol, svc.entrypoint ?? '', svc.importPath ?? ''],
      secondaryTerms: [svc.packageName],
    });
  }

  // 4. Registered CLI commands (from shipped capabilities + built-in summary list) & Dev MCP tools
  const defaultCliMeta = installMeta(
    '@happyvertical/smrt-cli',
    localPackages,
    shippedCapabilities.cliVersion,
  );
  const installedCliHasCommand = loadInstalledCliCommandCheck(
    localPackages.get('@happyvertical/smrt-cli'),
    shippedCapabilities.cliVersion,
  );
  const cliCommandMetaFor = (canonicalName: string) => {
    if (installedCliHasCommand && !installedCliHasCommand(canonicalName)) {
      return releaseCandidateMeta(
        '@happyvertical/smrt-cli',
        localPackages,
        shippedCapabilities.cliVersion,
      );
    }
    return defaultCliMeta;
  };
  for (const cmd of shippedCapabilities.cliCommands) {
    const commandStr =
      cmd.command ?? (cmd.name ? `smrt ${cmd.name}` : undefined);
    if (!commandStr || typeof cmd.summary !== 'string') continue;
    const canonicalName = cmd.name ?? commandStr.replace(/^smrt\s+/, '');
    const cmdMeta = cliCommandMetaFor(canonicalName);
    addCandidate({
      kind: 'cli-command',
      id: `cli:${canonicalName}`,
      name: commandStr,
      packageName: '@happyvertical/smrt-cli',
      ...cmdMeta,
      entrypoint: commandStr,
      summary: cmd.summary,
      componentPage: '/components/smrt-cli.md',
      primaryTerms: [
        commandStr,
        canonicalName,
        ...(cmd.aliases ?? []),
        cmd.summary,
      ],
      secondaryTerms: ['cli command smrt'],
    });
  }
  for (const cmd of BUILTIN_CLI_COMMANDS) {
    const canonicalName = cmd.command
      .replace(/^smrt\s+/, '')
      .split(/\s+\[/)[0]
      .split(/\s+</)[0]
      .trim();
    const cmdMeta = cliCommandMetaFor(canonicalName);
    addCandidate({
      kind: 'cli-command',
      id: `cli:${canonicalName}`,
      name: cmd.command,
      packageName: '@happyvertical/smrt-cli',
      ...cmdMeta,
      entrypoint: cmd.command,
      summary: cmd.summary,
      componentPage: '/components/smrt-cli.md',
      primaryTerms: [cmd.command, canonicalName, cmd.summary],
      secondaryTerms: [cmd.keywords],
    });
  }

  const devMcpMeta = installMeta('@happyvertical/smrt-dev-mcp', localPackages);
  for (const tool of TOOLS) {
    addCandidate({
      kind: 'mcp-tool',
      id: `@happyvertical/smrt-dev-mcp#${tool.name}`,
      name: tool.name,
      packageName: '@happyvertical/smrt-dev-mcp',
      ...devMcpMeta,
      entrypoint: `@happyvertical/smrt-dev-mcp (MCP tool ${tool.name})`,
      summary: tool.description ?? `Development MCP tool ${tool.name}.`,
      componentPage: '/components/smrt-dev-mcp.md',
      primaryTerms: [tool.name, tool.description ?? ''],
      secondaryTerms: ['mcp tool development agent'],
    });
  }

  // 5. Pinned HappyVertical SDK capabilities
  const sdkResult = await resolveCapabilityDiscovery({
    rootDir: index.rootDir,
    query,
    browse: !query,
  });
  for (const match of sdkResult.matches) {
    const pkgName = match.capability.binding.packageName;
    const isInstalled =
      match.local.status === 'binding-available' ||
      match.local.status === 'version-unverified';
    const installHint = isInstalled
      ? undefined
      : match.local.status === 'export-missing'
        ? match.catalogVersion
          ? `pnpm up ${pkgName}@^${match.catalogVersion}`
          : `pnpm up ${pkgName}`
        : `pnpm add ${pkgName}`;
    const version = isInstalled
      ? (match.local.version ?? match.catalogVersion)
      : match.catalogVersion;
    addCandidate({
      kind: 'sdk-capability',
      id: `sdk:${match.capability.id}`,
      name: match.capability.title,
      packageName: pkgName,
      installStatus: isInstalled ? 'installed' : 'available',
      ...(installHint ? { installHint } : {}),
      version,
      entrypoint: `${match.capability.binding.importPath} (${match.capability.binding.symbol})`,
      summary: `${match.capability.title} — ${match.capability.binding.importPath} (${match.capability.binding.symbol}).`,
      primaryTerms: [
        match.capability.title,
        match.capability.binding.symbol,
        match.capability.binding.importPath,
        ...match.capability.aliases,
      ],
      secondaryTerms: [pkgName],
    });
  }

  // Filter & score deterministically
  const queryPhrase = normalizePhrase(query);
  const directTokens = tokenizeCapabilityText(query);
  const synonymTokens = new Set<string>();
  for (const token of directTokens) {
    for (const syn of QUERY_SYNONYMS.get(token) ?? []) {
      synonymTokens.add(syn);
    }
    const stemmed = stemToken(token);
    for (const syn of QUERY_SYNONYMS.get(stemmed) ?? []) {
      synonymTokens.add(syn);
    }
  }

  const scored: Array<{
    record: CandidateRecord;
    score: number;
    matchedTerms: string[];
  }> = [];

  for (const record of candidates.values()) {
    if (allowedKinds && !allowedKinds.has(record.kind)) continue;
    if (options.installedOnly && record.installStatus === 'available') continue;
    if (
      packageFilter &&
      !record.packageName.toLowerCase().includes(packageFilter)
    ) {
      continue;
    }
    const { score, matchedTerms } = scoreCandidate(
      queryPhrase,
      directTokens,
      synonymTokens,
      record,
    );
    if (score <= 0) continue;
    scored.push({ record, score, matchedTerms });
  }

  scored.sort(
    (left, right) =>
      right.score - left.score ||
      left.record.packageName.localeCompare(right.record.packageName) ||
      left.record.kind.localeCompare(right.record.kind) ||
      left.record.id.localeCompare(right.record.id),
  );

  const matches: CapabilitySearchMatch[] = scored
    .slice(0, limit)
    .map(({ record, score, matchedTerms }, idx) => ({
      rank: idx + 1,
      score,
      kind: record.kind,
      id: record.id,
      name: record.name,
      packageName: record.packageName,
      installStatus: record.installStatus,
      ...(record.installHint ? { installHint: record.installHint } : {}),
      ...(record.version ? { version: record.version } : {}),
      entrypoint: record.entrypoint,
      summary: record.summary,
      ...(record.intentPage ? { intentPage: record.intentPage } : {}),
      ...(record.componentPage ? { componentPage: record.componentPage } : {}),
      matchedTerms,
    }));

  return {
    query,
    rootDir: index.rootDir,
    totalCandidates: candidates.size,
    totalMatches: scored.length,
    matches,
  };
}

export function renderFindCapabilityMarkdown(
  result: FindCapabilityResult,
): string {
  const lines = [
    `# SMRT Capability Search: ${result.query || '(all)'}`,
    '',
    `Showing ${result.matches.length} of ${result.totalMatches} match(es) across ${result.totalCandidates} indexed capabilities.`,
    '',
  ];
  if (result.matches.length === 0) {
    lines.push(
      'No matching capabilities found. If no upstream package owns this capability, keep app-specific domain code in `src/lib/modules/<domain>/` or open an issue on `happyvertical/smrt` for missing framework infrastructure.',
    );
    return lines.join('\n');
  }
  for (const match of result.matches) {
    const status =
      match.installStatus === 'available'
        ? `available — \`${match.installHint ?? `smrt add ${match.packageName}`}\``
        : `${match.installStatus}${match.version ? ` @${match.version}` : ''}`;
    lines.push(
      `${match.rank}. **[${match.kind}] ${match.name}** — \`${match.packageName}\` (${status})`,
      `   - Entry point: \`${match.entrypoint}\``,
      `   - Summary: ${match.summary}`,
    );
    if (match.intentPage || match.componentPage) {
      const refs = [match.intentPage, match.componentPage].filter(Boolean);
      lines.push(`   - Docs: ${refs.map((r) => `\`${r}\``).join(', ')}`);
    }
  }
  return lines.join('\n');
}
