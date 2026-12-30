import {
  normalizeActivityDefinition,
  normalizeActivityTeachingMaterial,
} from '@happyvertical/smrt-education/activity';
import type { ActivityDraft } from './activity-ui-types.js';

export function normalizeActivityDraft(input: unknown): ActivityDraft {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('draft: expected an object');
  }
  const extra = Object.keys(input).find(
    (key) => !['definition', 'prompt', 'teachingMaterial'].includes(key),
  );
  if (extra) throw new Error(`draft.${extra}: unknown field`);
  const { definition, prompt, teachingMaterial } =
    input as Partial<ActivityDraft>;
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 20_000) {
    throw new Error(
      'prompt: expected non-empty text of at most 20000 characters',
    );
  }
  const activity = normalizeActivityDefinition(definition);
  return {
    definition: activity,
    prompt,
    ...(teachingMaterial === undefined
      ? {}
      : {
          teachingMaterial: normalizeActivityTeachingMaterial(
            activity,
            teachingMaterial,
          ),
        }),
  };
}
