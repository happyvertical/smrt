import { expect, it, vi } from 'vitest';

vi.mock('./model-messages.js', async (importOriginal) => {
  const { modelEnglishMessages } =
    await importOriginal<typeof import('./model-messages.js')>();
  return {
    modelEnglishMessages: {
      ...modelEnglishMessages,
      'marketing.campaign_list.campaign': 'Conflicting model contributor',
    },
  };
});

it('rejects a conflicting model contributor when importing the catalog', async () => {
  await expect(import('./catalog.js')).rejects.toThrow(
    'Conflicting message marketing.campaign_list.campaign (en)',
  );
});
