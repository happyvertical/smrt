import { beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  host: {
    workbookImport: undefined as object | undefined,
    load: vi.fn(),
    inferenceSettings: {
      load: vi.fn(async () => ({ defaults: { keySet: false }, providers: [] })),
      connectKey: vi.fn(async () => ({ ok: true })),
      canCustomize: vi.fn(() => true),
    },
    onboarding: vi.fn(async () => Response.json({ step: 'ai' })),
    qaAvailable: vi.fn(async () => false),
    attention: { state: vi.fn(async () => null) },
  },
}));
vi.mock('#lib/server/smrt.js', () => ({ host: fixture.host }));
vi.mock('#lib/server/i18n.js', () => ({
  loadLanguageState: async () => ({}),
  nativeLanguageSnapshot: async () => ({}),
}));
vi.mock('#lib/server/cookbook.js', () => ({ loadCookbook: async () => null }));

import { load as layout } from '../cookbook-template/src/routes/+layout.server.js';
import {
  actions,
  load as onboarding,
} from '../cookbook-template/src/routes/onboarding/+page.server.js';

const progress = { completed: false, rerunning: false };
function event(path: string, state = progress) {
  return {
    url: new URL(path, 'http://127.0.0.1:4998'),
    locals: { user: { id: 'owner' }, tenantId: 'tenant' },
    depends: () => {},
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
    inference: { defaults: { keySet: false }, providers: [] },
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

it('same-page inference writes require the native active owner AI step', async () => {
  const payload = new FormData();
  payload.set(
    'payload',
    JSON.stringify({ provider: 'openai', apiKey: 'fake-key' }),
  );
  const input = () =>
    ({
      ...(event('/onboarding?/connectKey') as object),
      request: new Request('http://127.0.0.1:4998/onboarding?/connectKey', {
        method: 'POST',
        body: payload,
      }),
    }) as never;
  await expect(actions.connectKey(input())).rejects.toMatchObject({
    status: 404,
  });
  fixture.host.workbookImport = {};
  fixture.host.onboarding.mockResolvedValueOnce(
    Response.json({}, { status: 403 }),
  );
  await expect(actions.connectKey(input())).rejects.toMatchObject({
    status: 403,
  });
  fixture.host.onboarding.mockResolvedValueOnce(
    Response.json({ step: 'welcome' }),
  );
  await expect(actions.connectKey(input())).rejects.toMatchObject({
    status: 409,
  });
  expect(fixture.host.inferenceSettings.connectKey).not.toHaveBeenCalled();
  expect(await actions.connectKey(input())).toEqual({ ok: true });
});

it('sends /settings/assistant to the Connect AI section of Settings instead of a 404', async () => {
  const { load } = await import(
    '../cookbook-template/src/routes/settings/assistant/+page.server.js'
  );
  expect.assertions(1);
  try {
    load({} as never);
  } catch (thrown) {
    expect(thrown).toMatchObject({
      status: 307,
      location: '/settings#connect-ai',
    });
  }
});

it('opens a finished setup again from the empty app, and otherwise goes home', async () => {
  fixture.host.workbookImport = {};
  const finished = { completed: true, rerunning: false };
  await expect(
    onboarding(event('/onboarding', finished)),
  ).rejects.toMatchObject({ status: 303, location: '/' });
  expect(
    await onboarding(event('/onboarding?restart=1', finished)),
  ).toMatchObject({ onboarding: finished });
});
