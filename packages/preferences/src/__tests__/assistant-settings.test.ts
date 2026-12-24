import { expect, it } from 'vitest';
import {
  isAssistantSettings,
  LOCAL_AUTONOMY_CHOICES,
} from '../../../inference/src/assistant-settings.js';
import { assistantSettingsPreferenceKind } from '../kinds/assistant-settings.js';

// The kind keeps its own copy of inference's lists; this keeps them the same.
it('stores exactly the assistant settings inference knows', () => {
  const stored = (payload: unknown) =>
    assistantSettingsPreferenceKind.validate(payload, {
      scope: 'tenant',
    } as Parameters<typeof assistantSettingsPreferenceKind.validate>[1]).ok;
  for (const payload of [
    {},
    { protectLocalCli: false, previewBeforeApply: true },
    ...LOCAL_AUTONOMY_CHOICES.map((localAutonomy) => ({ localAutonomy })),
    { localAutonomy: true },
    { localAutonomy: 'always' },
    { escalateToWorkflow: 'full' },
    { another: true },
  ])
    expect(stored(payload), JSON.stringify(payload)).toBe(
      isAssistantSettings(payload),
    );
  expect(stored({ localAutonomy: 'records' })).toBe(true);
  expect(stored({ localAutonomy: 'always' })).toBe(false);
});
