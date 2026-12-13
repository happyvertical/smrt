import type { RankedPassage } from './lexical.js';
import type { ManualPassage } from './markdown.js';
import type { ManualEmbeddingProvider } from './types.js';

const BATCH_SIZE = 16;
const MAX_QUERY_WAIT_MS = 350;
const MAX_QUERY_IN_FLIGHT = 4;
const INDEX_RETRY_MS = 30_000;

function unitVector(
  vector: readonly number[] | undefined,
): number[] | undefined {
  if (!Array.isArray(vector) || vector.length === 0 || vector.length > 16_384) {
    return;
  }
  let largest = 0;
  for (const value of vector) {
    if (!Number.isFinite(value)) return;
    largest = Math.max(largest, Math.abs(value));
  }
  if (largest === 0) return;
  const scaled = vector.map((value) => value / largest);
  const length = Math.sqrt(
    scaled.reduce((sum, value) => sum + value * value, 0),
  );
  return scaled.map((value) => value / length);
}

export function createSemanticRanker(
  passages: readonly ManualPassage[],
  embed: ManualEmbeddingProvider,
  minimumSimilarity: number,
) {
  let index: readonly number[][] | undefined;
  let building = false;
  let retryAt = 0;
  let queriesInFlight = 0;

  async function buildIndex() {
    const prepared: number[][] = [];
    for (let offset = 0; offset < passages.length; offset += BATCH_SIZE) {
      const batch = passages
        .slice(offset, offset + BATCH_SIZE)
        .map(
          ({ embeddingContext, result }) =>
            `${embeddingContext}\n${result.text}`,
        );
      const vectors = await embed(batch);
      if (!Array.isArray(vectors) || vectors.length !== batch.length) return;
      for (const rawVector of vectors) {
        const vector = unitVector(rawVector);
        if (!vector || (prepared[0] && vector.length !== prepared[0].length)) {
          return;
        }
        prepared.push(vector);
      }
    }
    index = prepared;
  }

  async function rank(
    query: string,
    prepared: readonly number[][],
  ): Promise<RankedPassage[]> {
    const vectors = await embed([query]);
    const vector =
      Array.isArray(vectors) && vectors.length === 1
        ? unitVector(vectors[0])
        : undefined;
    if (!vector || vector.length !== prepared[0]?.length) return [];
    // Allow for rounding when a dot product is at the configured floor.
    const roundingTolerance = Number.EPSILON * vector.length;
    return prepared
      .map((passage, index) => ({
        index,
        score: passage.reduce(
          (sum, value, position) => sum + value * vector[position],
          0,
        ),
      }))
      .filter(({ score }) => score + roundingTolerance >= minimumSimilarity)
      .sort(
        (left, right) => right.score - left.score || left.index - right.index,
      );
  }

  return async (query: string): Promise<RankedPassage[]> => {
    if (passages.length === 0) return [];
    if (!index) {
      if (!building && Date.now() >= retryAt) {
        // Share the pass with simultaneous callers and serve lexical results
        // while the index is incomplete.
        building = true;
        void buildIndex()
          .catch(() => undefined)
          .finally(() => {
            building = false;
            retryAt = Date.now() + INDEX_RETRY_MS;
          });
      }
      return [];
    }
    if (queriesInFlight >= MAX_QUERY_IN_FLIGHT) return [];

    queriesInFlight += 1;
    const ranking = rank(query, index)
      .catch(() => [])
      .finally(() => {
        queriesInFlight -= 1;
      });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<RankedPassage[]>((resolve) => {
      timer = setTimeout(() => resolve([]), MAX_QUERY_WAIT_MS);
    });
    // A slow callback keeps its slot until it settles to bound provider load.
    return Promise.race([ranking, deadline]).finally(() => clearTimeout(timer));
  };
}
