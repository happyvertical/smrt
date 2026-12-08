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

function words(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .replaceAll('’', "'")
      .match(/[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}\p{N}]+)*/gu) ?? []
  )
    .map(
      (word) =>
        negativeContractions.get(word) ??
        word.replace(/(?:n't|'(?:s|m|re|ve|d|ll))$/u, ''),
    )
    .filter((word) => !commonWords.has(word))
    .map(stem);
}

interface IndexedPassage {
  index: number;
  length: number;
  frequencies: Map<string, number>;
}

export interface RankedPassage {
  index: number;
  score: number;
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
    const passage = { index, length, frequencies };
    for (const term of frequencies.keys()) {
      const matches = postings.get(term);
      if (matches) matches.push(passage);
      else postings.set(term, [passage]);
    }
  }
  const averageLength = Math.max(1, totalLength / (passages.length || 1));
  const k1 = 1.2;
  const b = 0.75;

  return (query: string): RankedPassage[] => {
    const scores = new Map<number, number>();
    for (const term of new Set(words(query))) {
      const matches = postings.get(term);
      if (!matches) continue;
      const idf = Math.log1p(
        (passages.length - matches.length + 0.5) / (matches.length + 0.5),
      );
      for (const { index, length, frequencies } of matches) {
        const tf = frequencies.get(term) ?? 0;
        const normalization = k1 * (1 - b + (b * length) / averageLength);
        const score = (idf * tf * (k1 + 1)) / (tf + normalization);
        scores.set(index, (scores.get(index) ?? 0) + score);
      }
    }
    return [...scores]
      .map(([index, score]) => ({ index, score }))
      .sort(
        (left, right) => right.score - left.score || left.index - right.index,
      );
  };
}
