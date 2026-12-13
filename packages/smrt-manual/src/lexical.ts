import type { ManualPassage } from './markdown.js';

const negativeContractions = new Map([
  ["can't", 'can'],
  ["won't", 'will'],
  ["shan't", 'shall'],
  ["ain't", 'is'],
]);

const commonWords = new Set(
  'a an and are as at be by can could did do does for from had has have how i in is it me my of on or our shall should so than that the their this to was were what when where which who will with would you your'.split(
    ' ',
  ),
);

function stem(word: string): string {
  if (!/^[a-z]{4,}$/.test(word)) return word;
  return word
    .replace(/(?<=[a-z]{3})(?:ies|s(?<!ss))$/, (suffix) =>
      suffix === 'ies' ? 'y' : '',
    )
    .replace(/(?<=[a-z]{3})(?:ing|ed)$/, '')
    .replace(/(?<=[a-z]{3})e$/, '');
}

function normalizeApostrophes(word: string): string[] {
  const base = word.replace(/(?:'(?:s|m|re|ve|d|ll))+$/u, '');
  const normalized =
    negativeContractions.get(base) ?? base.replace(/n't$/u, '');
  const parts = normalized.split("'");
  // Elided prefixes should not create hits, while standalone letters still can.
  return parts.length > 1 && parts[0].length === 1 ? parts.slice(1) : parts;
}

function words(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .replaceAll('’', "'")
      .match(/[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}\p{N}]+)*/gu) ?? []
  )
    .flatMap(normalizeApostrophes)
    .filter((word) => !commonWords.has(word))
    .map(stem);
}

interface IndexedPassage {
  index: number;
  length: number;
  frequencies: Map<string, number>;
  bodyTerms: ReadonlySet<string>;
  sectionTerms: ReadonlySet<string>;
}

export interface RankedPassage {
  index: number;
  score: number;
}

interface LexicalRankedPassage extends RankedPassage {
  bodyMatch: boolean;
  headingOnly: boolean;
  coversQuery: boolean;
}

interface LexicalMatch {
  score: number;
  bodyMatch: boolean;
  headingTermCount: number;
  matchedTerms: number;
}

export function createLexicalRanker(passages: readonly ManualPassage[]) {
  const postings = new Map<string, IndexedPassage[]>();
  let totalLength = 0;
  for (const [index, { result, ancestors }] of passages.entries()) {
    const { chapterTitle, heading, text } = result;
    const bodyTerms = words(text);
    const headingTerms = words([...ancestors, heading].join(' '));
    const titleTerms = heading === chapterTitle ? [] : words(chapterTitle);
    const frequencies = new Map<string, number>();
    // Put heading matches above tangential mentions in a chapter's body.
    for (const term of [...bodyTerms, ...titleTerms, ...headingTerms]) {
      frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    }
    for (const term of new Set(headingTerms)) {
      frequencies.set(term, (frequencies.get(term) ?? 0) + 3);
    }
    const length = bodyTerms.length + titleTerms.length + headingTerms.length;
    totalLength += length;
    const passage = {
      index,
      length,
      frequencies,
      bodyTerms: new Set(bodyTerms),
      sectionTerms: new Set([...titleTerms, ...headingTerms]),
    };
    for (const term of frequencies.keys()) {
      const matches = postings.get(term);
      if (matches) matches.push(passage);
      else postings.set(term, [passage]);
    }
  }
  const averageLength = Math.max(1, totalLength / (passages.length || 1));
  const k1 = 1.2;
  const b = 0.75;

  return (query: string): LexicalRankedPassage[] => {
    const terms = new Set(words(query));
    const matchesByIndex = new Map<number, LexicalMatch>();
    for (const term of terms) {
      const matches = postings.get(term);
      if (!matches) continue;
      const idf = Math.log1p(
        (passages.length - matches.length + 0.5) / (matches.length + 0.5),
      );
      for (const {
        index,
        length,
        frequencies,
        bodyTerms,
        sectionTerms,
      } of matches) {
        const match = matchesByIndex.get(index) ?? {
          score: 0,
          bodyMatch: false,
          headingTermCount: 0,
          matchedTerms: 0,
        };
        // Repeating a section word in its body helps rank the section but
        // does not identify a more specific place to begin reading it.
        if (sectionTerms.has(term)) match.headingTermCount += 1;
        else if (bodyTerms.has(term)) match.bodyMatch = true;
        match.matchedTerms += 1;
        const tf = frequencies.get(term) ?? 0;
        const normalization = k1 * (1 - b + (b * length) / averageLength);
        match.score += (idf * tf * (k1 + 1)) / (tf + normalization);
        matchesByIndex.set(index, match);
      }
    }
    return [...matchesByIndex]
      .map(([index, { score, bodyMatch, headingTermCount, matchedTerms }]) => ({
        index,
        score,
        bodyMatch,
        headingOnly: headingTermCount === terms.size,
        // A common single term in a multi-term question is weak evidence.
        coversQuery: matchedTerms >= Math.ceil((terms.size * 2) / 3),
      }))
      .sort(
        (left, right) => right.score - left.score || left.index - right.index,
      );
  };
}
