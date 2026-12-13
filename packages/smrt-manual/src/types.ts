export interface ManualChapterSource {
  readonly id: string;
  readonly title: string;
  readonly markdown: string;
}

export type ManualEmbeddingProvider = (
  texts: readonly string[],
) => Promise<readonly (readonly number[])[]>;

export interface ProductManualOptions {
  readonly chapters: readonly ManualChapterSource[];
  /** Return a root-relative chapter URL with no fragment. */
  readonly chapterUrl: (chapterId: string) => string;
  readonly embed?: ManualEmbeddingProvider;
  /** Minimum cosine similarity for semantic matches, from 0 to 1. Defaults to 0.5. */
  readonly minimumSimilarity?: number;
}

export interface ManualChapterSummary {
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export interface ManualSection {
  readonly id: string;
  readonly heading: string;
  /** The first chapter heading belongs to the route. An intro has no heading. */
  readonly level: number | null;
  readonly html: string;
  readonly url: string;
}

export interface ManualChapter extends ManualChapterSummary {
  readonly sections: readonly ManualSection[];
}

export interface ManualSearchResult {
  readonly chapterId: string;
  readonly chapterTitle: string;
  readonly heading: string;
  /** The original Markdown passage, with its heading given separately. */
  readonly text: string;
  readonly url: string;
}

export interface ProductManual {
  readonly chapters: readonly ManualChapterSummary[];
  getChapter(id: string): ManualChapter | undefined;
  search(query: string, limit?: number): Promise<readonly ManualSearchResult[]>;
}

/** The indexed manual returned by createProductManual. */
export interface IndexedProductManual extends ProductManual {
  /** Strong lexical matches only. Never invokes an embedding provider. */
  searchLexicalEvidence(
    query: string,
    limit?: number,
  ): readonly ManualSearchResult[];
}
