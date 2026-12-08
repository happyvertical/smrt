import { createLexicalRanker } from './lexical.js';
import { parseChapter } from './markdown.js';
import { createSemanticRanker } from './semantic.js';
import type {
  ManualChapter,
  ManualSearchResult,
  ProductManual,
  ProductManualOptions,
} from './types.js';

export type {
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
const MAX_RESULT_LENGTH = 3_000;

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
): ProductManual {
  const byId = new Map<string, ManualChapter>();
  const usedUrls = new Set<string>();
  const passages: ManualSearchResult[] = [];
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
    passages.push(...parsed.passages);
  }
  const lexicalRank = createLexicalRanker(passages);
  const semanticRank = options.embed
    ? createSemanticRanker(passages, options.embed)
    : undefined;

  return {
    chapters: Object.freeze(
      [...byId.values()].map(({ id, title, url }) =>
        Object.freeze({ id, title, url }),
      ),
    ),
    getChapter: (id) => byId.get(id),
    async search(query, limit = MAX_RESULTS) {
      if (typeof query !== 'string' || !Number.isFinite(limit) || limit < 1) {
        return [];
      }
      const boundedQuery = query.trim().slice(0, MAX_QUERY_LENGTH);
      if (!/[\p{L}\p{N}]/u.test(boundedQuery)) return [];
      const lexical = lexicalRank(boundedQuery);
      const semantic = (await semanticRank?.(boundedQuery)) ?? [];

      // Reciprocal rank fusion combines independent orderings without comparing
      // the BM25 and cosine score scales.
      const scores = new Map<number, number>();
      for (const ranking of [lexical, semantic]) {
        for (const [position, { index }] of ranking.entries()) {
          scores.set(index, (scores.get(index) ?? 0) + 1 / (60 + position));
        }
      }
      return [...scores]
        .sort(([left, a], [right, b]) => b - a || left - right)
        .slice(0, Math.min(limit, MAX_RESULTS))
        .map(([index]) => {
          const passage = passages[index];
          return { ...passage, text: passage.text.slice(0, MAX_RESULT_LENGTH) };
        });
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
