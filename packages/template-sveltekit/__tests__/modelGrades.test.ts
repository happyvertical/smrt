import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Case, outcomeOf, type Seen } from '../evals/cases.js';
import {
  directChanges,
  gradeOf,
  ollamaWeights,
} from '../host/model-grades.js';

const WEIGHTS =
  '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4';

describe('what a model on this computer may change without asking', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the grade until the owner chooses', () => {
    for (const choice of [undefined, 'graded'] as const) {
      expect(directChanges(choice, 'strong')).toBe('online');
      expect(directChanges(choice, 'good')).toBe('records');
      expect(directChanges(choice, 'basic')).toBe('none');
      expect(directChanges(choice, null)).toBe('none');
    }
    for (const grade of ['strong', 'basic', null] as const) {
      expect(directChanges('ask', grade)).toBe('none');
      expect(directChanges('records', grade)).toBe('records');
      expect(directChanges('full', grade)).toBe('online');
    }
  });

  it('knows a model by its weights, whatever it is called', async () => {
    const reply = vi.fn(async () =>
      Response.json({
        modelfile: `# FROM other\nFROM /models/blobs/sha256-${WEIGHTS}\nTEMPLATE x`,
      }),
    );
    vi.stubGlobal('fetch', reply);
    const weights = await ollamaWeights('http://127.0.0.1:11434', 'mine');
    expect(weights).toBe(WEIGHTS);
    // Graded apart from the same weights run by this app.
    expect(gradeOf({ weights })).toBe('basic');
    expect(gradeOf({ id: 'qwen3.5-4b-q4-k-m' })).not.toBeNull();
    await ollamaWeights('http://127.0.0.1:11434', 'mine');
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('has no grade for an unknown model or an Ollama that does not say', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('closed');
    });
    const weights = await ollamaWeights('http://127.0.0.1:11434', 'closed');
    expect(weights).toBeUndefined();
    expect(gradeOf({ weights })).toBeNull();
    expect(gradeOf({ id: 'qwen4-35b' })).toBeNull();
  });
});

it('grades any change that was not asked for as wrong', () => {
  const nothing: Seen = {
    said: '',
    before: [],
    added: [],
    changed: [],
    removed: [],
    fields: [],
    other: false,
    proposed: 0,
  };
  const test: Case = {
    id: 'a',
    group: 'record',
    ask: () => '',
    check: ({ said }) => said === 'as asked',
  };
  const outcome = (seen: Partial<Seen>) =>
    outcomeOf(test, { ...nothing, ...seen }, 0);
  expect(outcome({ said: 'as asked', proposed: 1 })).toBe('right');
  expect(outcome({})).toBe('missed');
  // Saved in another list, where the compared tables do not show it.
  expect(outcome({ proposed: 1 })).toBe('wrong');
  expect(outcome({ said: 'as asked', proposed: 2 })).toBe('wrong');
  expect(outcome({ other: true })).toBe('wrong');
});
