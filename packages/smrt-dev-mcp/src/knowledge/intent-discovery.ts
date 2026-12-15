import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import {
  defaultIntentIndexCandidates,
  findIntentPackageRoot,
  type IntentRow,
  PACKAGED_INTENT_INDEX,
  parseIntentIndex,
} from '../tools/intent-index.js';
import { OKF_BUNDLE_DIR_NAME, OKF_BUNDLE_PARENT_DIRS } from './okf-bundle.js';

interface IntentProvenance {
  source: 'project-bundle' | 'packaged-index' | 'source-checkout';
  indexPath: string;
  contentHash: string;
  release?: string;
}

export interface IntentMatch {
  intent: string;
  intentPage: string;
  entryPoint: string;
  homePackages: {
    name: string;
    installation: 'installed' | 'workspace' | 'not-installed';
    version?: string;
  }[];
  exposure: 'unchecked';
  provenance: IntentProvenance;
}

interface IntentIndex {
  rows: IntentRow[];
  provenance: IntentProvenance;
}

interface ProjectPackage {
  name: string;
  version?: string;
  isInstalledDependency: boolean;
}

const COMMON_WORDS = new Set([
  'and',
  'can',
  'for',
  'from',
  'happyvertical',
  'how',
  'into',
  'sdk',
  'smrt',
  'the',
  'use',
  'using',
  'what',
  'when',
  'which',
  'with',
]);

export function normalizeIntentQuery(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Rank authored phrases and aliases against natural-language queries. */
export function scoreIntentTerms(
  query: string,
  terms: readonly string[],
  match: 'phrase-or-keyword' | 'fuzzy' = 'fuzzy',
): number {
  const normalized = normalizeIntentQuery(query);
  const queryTokens = new Set(normalized.split(' '));
  let bestScore = 0;
  for (const term of terms) {
    const phrase = normalizeIntentQuery(term);
    const tokens = phrase
      .split(' ')
      .filter((token) => token.length >= 3 && !COMMON_WORDS.has(token));
    if (tokens.length === 0) continue;

    const exact = ` ${normalized} `.includes(` ${phrase} `);
    const count = new Set(tokens.filter((token) => queryTokens.has(token)))
      .size;
    const keyword = queryTokens.size === 1 && count === 1;
    const score = exact
      ? 10 + count
      : (match === 'phrase-or-keyword' && keyword) ||
          (match === 'fuzzy' && count >= 2)
        ? count
        : 0;
    bestScore = Math.max(score, bestScore);
  }
  return bestScore;
}

function readIndex(
  path: string,
  source: IntentProvenance['source'],
  root: string,
  release?: string,
): IntentIndex | undefined {
  try {
    const realPath = realpathSync(path);
    const withinRoot = relative(realpathSync(root), realPath);
    if (
      source === 'project-bundle' &&
      (withinRoot === '..' ||
        withinRoot.startsWith(`..${sep}`) ||
        isAbsolute(withinRoot))
    ) {
      return undefined;
    }
    const stat = statSync(realPath);
    if (!stat.isFile() || stat.size > 256 * 1024) return undefined;
    const markdown = readFileSync(realPath, 'utf8');
    const rows = parseIntentIndex(markdown).filter(
      (row) => row.intent && row.entryPoint && row.homePackages.length > 0,
    );
    if (rows.length === 0) return undefined;
    return {
      rows,
      provenance: {
        source,
        indexPath: path,
        contentHash: `sha256:${createHash('sha256').update(markdown).digest('hex')}`,
        ...(release ? { release } : {}),
      },
    };
  } catch {
    return undefined;
  }
}

function readRelease(packageRoot: string): string | undefined {
  try {
    const metadata = JSON.parse(
      readFileSync(join(packageRoot, 'package.json'), 'utf8'),
    );
    return metadata.name === '@happyvertical/smrt-dev-mcp' &&
      typeof metadata.version === 'string'
      ? `${metadata.name}@${metadata.version}`
      : undefined;
  } catch {
    return undefined;
  }
}

export function discoverIntents(options: {
  rootDir: string;
  query: string;
  browse?: boolean;
  packages: readonly ProjectPackage[];
  includeHome?: (name: string) => boolean;
  /** Test seam for a packed installation fixture. */
  packageRoot?: string;
}): IntentMatch[] {
  if (!options.browse && !options.query.trim()) return [];
  const packageRoot = options.packageRoot ?? findIntentPackageRoot();
  const indices = OKF_BUNDLE_PARENT_DIRS.map((parent) =>
    readIndex(
      join(options.rootDir, parent, OKF_BUNDLE_DIR_NAME, 'intents', 'index.md'),
      'project-bundle',
      options.rootDir,
    ),
  );
  if (packageRoot) {
    const packagedPath = join(packageRoot, PACKAGED_INTENT_INDEX);
    for (const path of defaultIntentIndexCandidates(packageRoot)) {
      const packaged = path === packagedPath;
      const index = readIndex(
        path,
        packaged ? 'packaged-index' : 'source-checkout',
        packageRoot,
        packaged ? readRelease(packageRoot) : undefined,
      );
      if (!index) continue;
      indices.push(index);
      break;
    }
  }

  const seen = new Set<string>();
  const localPackages = new Map(options.packages.map((pkg) => [pkg.name, pkg]));
  const matches: { score: number; result: IntentMatch }[] = [];
  const includeHome = options.includeHome;
  for (const index of indices) {
    if (!index) continue;
    for (const row of index.rows) {
      if (seen.has(row.intentPage)) continue;
      seen.add(row.intentPage);
      if (
        includeHome &&
        !row.homePackages.some(({ packageName }) => includeHome(packageName))
      )
        continue;

      const phrases = [
        row.intent,
        row.intentPage.replace(/^\/intents\//, '').replace(/\.md$/, ''),
        ...row.homePackages.map(({ packageName }) => packageName),
        ...Array.from(
          row.entryPoint.matchAll(/`([^`]+)`/g),
          (match) => match[1],
        ),
      ];
      const score = options.browse
        ? 1
        : scoreIntentTerms(options.query, phrases);
      if (!score) continue;
      matches.push({
        score,
        result: {
          intent: row.intent,
          intentPage: row.intentPage,
          entryPoint: row.entryPoint,
          homePackages: row.homePackages.map(({ packageName }) => {
            const pkg = localPackages.get(packageName);
            return {
              name: packageName,
              installation: pkg?.isInstalledDependency
                ? 'installed'
                : pkg
                  ? 'workspace'
                  : 'not-installed',
              ...(pkg?.version ? { version: pkg.version } : {}),
            };
          }),
          exposure: 'unchecked',
          provenance: index.provenance,
        },
      });
    }
  }
  if (options.browse) return matches.map(({ result }) => result);
  return matches
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ result }) => result);
}

export function renderIntentMatches(matches: readonly IntentMatch[]): string[] {
  if (matches.length === 0) return [];
  return [
    '## SMRT intent matches',
    '',
    'Entry points are catalog evidence. Check the local export and the current principal’s runtime exposure separately.',
    '',
    ...matches.flatMap((match) => {
      const { source, indexPath, release, contentHash } = match.provenance;
      return [
        `- **${match.intent}** (${match.intentPage}): ${match.entryPoint}`,
        `  - Evidence: ${source}${release ? ` (${release})` : ''}, ${indexPath}, ${contentHash}`,
        `  - Project packages: ${match.homePackages
          .map(
            ({ name, installation, version }) =>
              `${name}${version ? `@${version}` : ''} (${installation})`,
          )
          .join(', ')}. Runtime exposure: ${match.exposure}.`,
      ];
    }),
    '',
  ];
}
