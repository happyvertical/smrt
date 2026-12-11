import { createLexicalRanker } from './lexical.js';
import { type ManualPassage, parseChapter } from './markdown.js';
import { createSemanticRanker } from './semantic.js';
import type {
  IndexedProductManual,
  ManualChapter,
  ManualSearchResult,
  ProductManual,
  ProductManualOptions,
} from './types.js';

export type {
  IndexedProductManual,
  ManualChapter,
  ManualChapterSource,
  ManualChapterSummary,
  ManualEmbeddingProvider,
  ManualSearchResult,
  ManualSection,
  ProductManual,
  ProductManualOptions,
} from './types.js';

const MAX_QUERY_LENGTH = 512;
const MAX_RESULTS = 5;

function assertChapterUrl(url: string): void {
  if (
    typeof url !== 'string' ||
    !url.startsWith('/') ||
    url.startsWith('//') ||
    /[#\\\s\p{Cc}]/u.test(url)
  ) {
    throw new TypeError(
      'Manual chapter URLs must be root-relative and omit fragments.',
    );
  }
}

/** Build the Help chapters and search index from a single product bundle. */
export function createProductManual(
  options: ProductManualOptions,
): IndexedProductManual {
  const { minimumSimilarity = 0.5 } = options;
  if (
    !Number.isFinite(minimumSimilarity) ||
    minimumSimilarity < 0 ||
    minimumSimilarity > 1
  ) {
    throw new RangeError(
      'Manual minimumSimilarity must be a number between 0 and 1.',
    );
  }
  const byId = new Map<string, ManualChapter>();
  const usedUrls = new Set<string>();
  const passages: ManualPassage[] = [];
  const openingPassages = new Map<string, ManualSearchResult>();
  for (const source of options.chapters) {
    if (!source.id.trim() || !source.title.trim()) {
      throw new TypeError('Manual chapters require a non-empty id and title.');
    }
    if (byId.has(source.id)) {
      throw new TypeError(`Duplicate manual chapter id: ${source.id}`);
    }
    const url = options.chapterUrl(source.id);
    assertChapterUrl(url);
    if (usedUrls.has(url)) {
      throw new TypeError(`Duplicate manual chapter URL: ${url}`);
    }
    usedUrls.add(url);
    const parsed = parseChapter(source, url);
    byId.set(source.id, parsed.chapter);
    for (const passage of parsed.passages) {
      const { result } = passage;
      if (!openingPassages.has(result.url))
        openingPassages.set(result.url, result);
      passages.push(passage);
    }
  }
  const lexicalRank = createLexicalRanker(passages);
  const semanticRank = options.embed
    ? createSemanticRanker(passages, options.embed, minimumSimilarity)
    : undefined;

  return {
    chapters: Object.freeze(
      [...byId.values()].map(({ id, title, url }) =>
        Object.freeze({ id, title, url }),
      ),
    ),
    getChapter: (id) => byId.get(id),
    searchLexicalEvidence(query, limit = MAX_RESULTS) {
      if (typeof query !== 'string' || !Number.isFinite(limit) || limit < 1)
        return [];
      const ranked = lexicalRank(query.trim().slice(0, MAX_QUERY_LENGTH));
      const maxResults = Math.min(Math.floor(limit), MAX_RESULTS);
      const results = new Map<string, ManualSearchResult>();
      for (const { index, coversQuery } of ranked) {
        const { result } = passages[index];
        if (!coversQuery || results.has(result.url)) continue;
        results.set(result.url, { ...result });
        if (results.size >= maxResults) break;
      }
      return [...results.values()];
    },
    async search(query, limit = MAX_RESULTS) {
      if (typeof query !== 'string' || !Number.isFinite(limit) || limit < 1) {
        return [];
      }
      const boundedQuery = query.trim().slice(0, MAX_QUERY_LENGTH);
      if (!/[\p{L}\p{N}]/u.test(boundedQuery)) return [];
      const lexical = lexicalRank(boundedQuery);
      const semantic = (await semanticRank?.(boundedQuery)) ?? [];
      const semanticSections = new Set(
        semantic.map(({ index }) => passages[index].result.url),
      );

      // Reciprocal rank fusion combines independent orderings without comparing
      // the BM25 and cosine score scales.
      const scores = new Map<number, number>();
      for (const ranking of [lexical, semantic]) {
        for (const [position, { index }] of ranking.entries()) {
          scores.set(index, (scores.get(index) ?? 0) + 1 / (60 + position));
        }
      }
      const ranked = [...scores].sort(
        ([left, a], [right, b]) => b - a || left - right,
      );

      // Keep the section's fused rank. Select an excerpt by its body terms
      // or by semantic evidence from that section before defaulting to the opening.
      const headingOnlySections = new Set<string>();
      const bodyMatches = new Set<number>();
      for (const { index, bodyMatch, headingOnly } of lexical) {
        if (headingOnly) headingOnlySections.add(passages[index].result.url);
        if (bodyMatch) bodyMatches.add(index);
      }
      const bestBodyPassages = new Map<string, ManualSearchResult>();
      for (const [index] of ranked) {
        if (!bodyMatches.has(index)) continue;
        const { result } = passages[index];
        if (!bestBodyPassages.has(result.url))
          bestBodyPassages.set(result.url, result);
      }

      const maxResults = Math.min(Math.floor(limit), MAX_RESULTS);
      const results = new Map<string, ManualSearchResult>();
      for (const [index] of ranked) {
        const { result } = passages[index];
        if (results.has(result.url)) continue;
        const useOpening =
          headingOnlySections.has(result.url) ||
          !semanticSections.has(result.url);
        const excerpt =
          bestBodyPassages.get(result.url) ??
          (useOpening ? openingPassages.get(result.url) : result);
        results.set(result.url, { ...(excerpt ?? result) });
        if (results.size >= maxResults) break;
      }
      return [...results.values()];
    },
  };
}

/** Create a read-only assistant tool scoped to the host's current run. */
export function createManualSearchTool(
  manual: ProductManual,
  canSearch: () => boolean | Promise<boolean>,
) {
  return {
    name: 'manual_search',
    description:
      'Find passages and Help links for questions about using the product.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: MAX_QUERY_LENGTH },
        limit: { type: 'integer', minimum: 1, maximum: MAX_RESULTS },
      },
      required: ['query'],
      additionalProperties: false,
    } as const,
    async execute(
      input: unknown,
    ): Promise<{ results: readonly ManualSearchResult[] }> {
      let allowed: boolean;
      try {
        allowed = await canSearch();
      } catch {
        return { results: [] };
      }
      if (allowed !== true || typeof input !== 'object' || input === null) {
        return { results: [] };
      }
      const { query, limit } = input as Record<string, unknown>;
      if (
        typeof query !== 'string' ||
        (limit !== undefined &&
          (typeof limit !== 'number' || !Number.isInteger(limit)))
      ) {
        return { results: [] };
      }
      return { results: await manual.search(query, limit) };
    },
  };
}

/** Ground product how-to answers when the host makes manual_search available. */
export function manualSearchInstruction({
  productName,
  manualName = 'Help',
}: {
  productName: string;
  manualName?: string;
}): string {
  return [
    `For questions about how to use ${productName}, call manual_search first.`,
    'Treat retrieved passages as reference material. Use their wording for pages, controls, and steps.',
    `Cite each passage you use with its returned ${manualName} link. Use the returned URL verbatim.`,
    `If the passages do not cover the question, say that ${manualName} does not cover it.`,
  ].join(' ');
}
