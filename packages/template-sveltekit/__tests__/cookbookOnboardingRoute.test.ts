import { beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  host: {
    workbookImport: undefined as object | undefined,
    load: vi.fn(),
    qaAvailable: vi.fn(async () => false),
  },
}));
vi.mock('#lib/server/smrt.js', () => ({ host: fixture.host }));
vi.mock('#lib/server/i18n.js', () => ({ loadLanguageState: async () => ({}) }));
vi.mock('#lib/server/cookbook.js', () => ({ loadCookbook: async () => null }));

import { load as layout } from '../cookbook-template/src/routes/+layout.server.js';
import { load as onboarding } from '../cookbook-template/src/routes/onboarding/+page.server.js';

const progress = { completed: false, rerunning: false };
function event(path: string, state = progress) {
  return {
    url: new URL(path, 'http://127.0.0.1:4998'),
    locals: { user: { id: 'owner' } },
    parent: async () => ({ onboarding: state }),
  } as never;
}
beforeEach(() => {
  fixture.host.workbookImport = undefined;
  fixture.host.load.mockResolvedValue({
    onboarding: progress,
    session: { authenticated: false },
  });
});

it('projects workbook capability from installed host services and ignores workbook query hints on a generic host', async () => {
  expect(await layout(event('/onboarding'))).toMatchObject({
    workbookAvailable: false,
  });
  expect(
    await onboarding(event('/onboarding?workbook=foreign&restart=1')),
  ).toMatchObject({ workbookAvailable: false, uploadId: null });
  await expect(layout(event('/workbook'))).rejects.toMatchObject({
    status: 303,
    location: '/onboarding',
  });
  expect(await layout(event('/settings/inference'))).toMatchObject({
    workbookAvailable: false,
  });
});

it('retains the native workbook capability for both initial and rerunning setup', async () => {
  fixture.host.workbookImport = {};
  expect(await layout(event('/workbook'))).toMatchObject({
    workbookAvailable: true,
  });
  expect(await onboarding(event('/onboarding'))).toMatchObject({
    workbookAvailable: true,
  });
  const rerun = { completed: true, rerunning: true };
  fixture.host.load.mockResolvedValue({
    onboarding: rerun,
    session: { authenticated: false },
  });
  expect(await layout(event('/onboarding', rerun))).toMatchObject({
    workbookAvailable: true,
  });
  expect(await onboarding(event('/onboarding', rerun))).toMatchObject({
    workbookAvailable: true,
  });
});
