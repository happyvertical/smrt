import type { CookbookAppData } from '@happyvertical/smrt-svelte/cookbook/server';
import { expect, it, vi } from 'vitest';
import { load } from '../cookbook-template/src/routes/+page.server.js';
import { projectCookbookCollections } from '../host/composition-admission.js';

vi.mock('#lib/server/cookbook.js', () => ({ homePath: () => '/settings' }));

const app: CookbookAppData = {
  cookbook: {
    $schema: 'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
    version: 1,
    recipes: [],
    features: ['@fixture/commerce:Estimate'],
    policies: [],
  },
  catalog: { models: [], recipes: [] },
  warnings: [],
};

function loadHome(compositionConfigured: boolean, search = '') {
  return load({
    locals: { user: { id: 'owner' } },
    url: new URL(`http://127.0.0.1/${search}`),
    parent: async () => ({
      compositionConfigured,
      cookbookApp: projectCookbookCollections(
        compositionConfigured
          ? app
          : { ...app, cookbook: { ...app.cookbook, features: [] } },
        new Set(),
        [],
      ),
    }),
  } as Parameters<typeof load>[0]);
}

it('takes a configured app to Settings when it has no available collection pages', async () => {
  await expect(loadHome(true)).rejects.toMatchObject({
    status: 303,
    location: '/settings',
  });
});

it('keeps the first-run home for an unconfigured app', async () => {
  await expect(loadHome(false)).resolves.toEqual({ fresh: true });
});

it('keeps the assistant open through the redirect, and nothing else', async () => {
  await expect(loadHome(true, '?assistant=1&next=/x')).rejects.toMatchObject({
    location: '/settings?assistant=1',
  });
});
