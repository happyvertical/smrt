import type { LocalAutonomy } from '@happyvertical/smrt-inference';

/**
 * How well a model on this computer handles people's records, measured by
 * `pnpm grade:model` (evals/). A grade decides only which changes wait for the
 * owner; every model gets every tool. A model that is not listed always asks.
 *
 * - `strong`: works like an online AI.
 * - `good`: adds and edits single records directly.
 * - `basic`: asks before every change.
 */
export type ModelGrade = 'strong' | 'good' | 'basic';

interface GradedModel {
  /** The name of its download in this app, when it has one. */
  id?: string;
  /** SHA-256 of the weights: a name can come to mean another model. */
  weights: string;
  /** Run by this app itself. */
  app?: ModelGrade;
  /** The same weights run by Ollama, which can answer differently. */
  ollama?: ModelGrade;
  /** The suite in evals/cases.ts it was graded with. */
  suite: number;
}

const GRADES: readonly GradedModel[] = [
  {
    id: 'qwen3.5-4b-q4-k-m',
    weights: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
    app: 'basic',
    ollama: 'basic',
    suite: 3,
  },
];

/** By its download in this app, or by the weights Ollama runs. */
export const gradeOf = (
  model: { id: string } | { weights: string | undefined },
): ModelGrade | null =>
  ('id' in model
    ? GRADES.find(({ id }) => id === model.id)?.app
    : GRADES.find(({ weights }) => weights === model.weights)?.ollama) ?? null;

/** Which changes run without asking: none, single records, or as online. */
export type DirectChanges = 'none' | 'records' | 'online';

export function directChanges(
  choice: LocalAutonomy | undefined,
  grade: ModelGrade | null,
): DirectChanges {
  if (choice === 'full') return 'online';
  if (choice === 'records') return 'records';
  if (choice === 'ask') return 'none';
  return grade === 'strong' ? 'online' : grade === 'good' ? 'records' : 'none';
}

const weightsByModel = new Map<string, Promise<string | undefined>>();
/**
 * The weights behind an Ollama model's name. Asked at most once a minute, and
 * unknown when Ollama does not say: then the model counts as not graded.
 */
export function ollamaWeights(baseUrl: string, model: string) {
  const key = `${baseUrl} ${model}`;
  let found = weightsByModel.get(key);
  if (!found) {
    found = (async () => {
      const response = await fetch(`${baseUrl}/api/show`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model }),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) return undefined;
      const { modelfile } = (await response.json()) as { modelfile?: unknown };
      return /^FROM .*sha256[-:]([a-f0-9]{64})\s*$/m.exec(
        String(modelfile ?? ''),
      )?.[1];
    })().catch(() => undefined);
    weightsByModel.set(key, found);
    setTimeout(() => weightsByModel.delete(key), 60_000).unref();
  }
  return found;
}
