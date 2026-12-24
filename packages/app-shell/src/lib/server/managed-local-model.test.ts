import type { DesktopManagedLocalModel } from '@happyvertical/smrt-desktop/managed-local-model';
import { CUSTOMIZE_INFERENCE_PERMISSION } from '@happyvertical/smrt-inference/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  GET,
  POST,
} from '../../routes/api/connect-ai/managed-local-model/+server.ts';
import { asSettingsOwner, assistantSettings } from './agent-cli/service.ts';
import {
  resolveAssistantOptions,
  resolveTrackedAssistantOptions,
} from './assistant/config.ts';
import { createAiModelFactory, type ModelRequest } from './assistant/model.ts';
import {
  ownerSession,
  readShellInferenceDefaults,
  shellInferenceController,
} from './inference.ts';
import { managedLocalChoice } from './managed-local-model.ts';
import { runAs } from './owner.ts';
import { openShell, type ShellHarness } from './test-support.ts';

const fake = vi.hoisted(() => ({
  control: vi.fn(),
  restoreSession: vi.fn(),
  hasApplicationPermission: vi.fn(),
}));
vi.mock(
  '@happyvertical/smrt-desktop/managed-local-model',
  async (original) => ({
    ...(await original<
      typeof import('@happyvertical/smrt-desktop/managed-local-model')
    >()),
    desktopManagedLocalModel: fake.control,
  }),
);
vi.mock('./smrt.ts', () => ({
  runtime: {
    sessionCookie: { name: 'fixture-session' },
    localRuntime: async () => ({ restoreSession: fake.restoreSession }),
    hasApplicationPermission: fake.hasApplicationPermission,
  },
}));

const target = {
  id: 'fixture-managed',
  label: 'Fixture model',
  kind: 'managed',
} as const;
const revision = 'fixture-v1';
const availability = {
  target,
  model: {
    revision,
    expectedBytes: 4,
    license: { id: 'MIT', notice: 'https://fixture.example/license' },
  },
  readiness: { state: 'ready' },
} as const;
const complete = vi.fn(async () => ({ text: 'Local answer' }));
const provider = { target, status: async () => availability, complete };
const control: DesktopManagedLocalModel = {
  status: vi.fn(async () => availability),
  acknowledgeLicense: vi.fn(),
  install: vi.fn(),
  cancel: vi.fn(),
  activate: vi.fn(async () => availability),
  selected: vi.fn(async () => provider),
  unload: vi.fn(async () => {}),
  stop: vi.fn(),
};

const origin = 'http://127.0.0.1:4789';
const url = new URL('/api/connect-ai/managed-local-model', origin);
let shell: ShellHarness;
beforeEach(async () => {
  shell = await openShell();
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '1');
  vi.stubEnv('SMRT_DESKTOP_OWNER_LINK_SECRET', 'synthetic-launch');
  vi.stubEnv('HOST', '127.0.0.1');
  vi.stubEnv('PORT', '4789');
  vi.stubEnv('ORIGIN', origin);
  fake.control.mockReturnValue(control);
  fake.hasApplicationPermission.mockResolvedValue(true);
  // The cookie holds a token; the session it belongs to has an id of its own.
  fake.restoreSession.mockImplementation(async (token: string) => ({
    sessionId: `${token}-id`,
    user: { id: shell.owner.id },
    tenantId: shell.owner.tenantId,
    parent: null,
    permissionCeiling: null,
    authMethod: 'local-bootstrap',
  }));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  await shell.close();
});

function event(
  body?: Record<string, unknown>,
  source = origin,
  sessionId = 'synthetic-session',
) {
  return {
    url,
    request: new Request(url, {
      method: body ? 'POST' : 'GET',
      headers: { origin: source, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    }),
    cookies: { get: () => sessionId },
    locals: {
      sessionId: `${sessionId}-id`,
      user: { id: shell.owner.id },
      tenantId: shell.owner.tenantId,
    },
  } as never;
}

const choose = (offer: unknown) => ({
  action: 'use',
  targetId: target.id,
  revision,
  offer,
});
const preference = () => managedLocalChoice(shell.owner);

it('requires a live full owner session and native wrapper origin to offer activation', async () => {
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '0');
  const browser = await (await GET(event())).json();
  expect(browser).toMatchObject({ blockedReason: 'desktop-required' });
  expect(browser).not.toHaveProperty('offer');
  expect((await POST(event(choose('made-up')))).status).toBe(403);

  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '1');
  expect(
    (await POST(event(choose('made-up'), 'https://elsewhere.example'))).status,
  ).toBe(403);
  fake.restoreSession.mockResolvedValueOnce({
    sessionId: 'synthetic-session-id',
    user: { id: shell.owner.id },
    tenantId: shell.owner.tenantId,
    parent: null,
    permissionCeiling: ['inference.customize'],
    authMethod: 'local-bootstrap',
  });
  expect((await GET(event())).status).toBe(403);
  fake.restoreSession.mockResolvedValueOnce(null);
  expect((await GET(event())).status).toBe(403);
  expect(control.activate).not.toHaveBeenCalled();
  expect(await preference()).toBeUndefined();
});

it('activates only against the current exact offer and pins the private text transport', async () => {
  const owner = { ...shell.owner, scopes: [CUSTOMIZE_INFERENCE_PERMISSION] };
  const save = (
    choices: Parameters<
      ReturnType<typeof shellInferenceController>['saveDefaults']
    >[1],
  ) =>
    runAs(owner, () =>
      shellInferenceController().saveDefaults(ownerSession(owner), choices),
    );
  const previous = {
    mode: 'local',
    provider: 'ollama',
    model: 'fixture-ollama',
  } as const;
  expect(await save(previous)).toMatchObject({ ok: true });
  const { offer } = await (await GET(event())).json();
  const replacement = await POST(
    event(choose(offer), origin, 'second-synthetic-session'),
  );
  expect(replacement.ok).toBe(false);
  expect(control.activate).not.toHaveBeenCalled();
  const selected = await POST(event(choose(offer)));
  expect(selected.status).toBe(200);
  expect(await selected.json()).toMatchObject({ selected: true });
  expect(await preference()).toEqual({ targetId: target.id, revision });
  expect(await runAs(owner, readShellInferenceDefaults)).toMatchObject(
    previous,
  );
  expect(control.install).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();

  const options = await resolveTrackedAssistantOptions(
    shell.owner,
    {},
    {
      db: shell.db,
      className: 'AppShellAssistant',
    },
  );
  expect(options).toMatchObject({
    binding: { source: 'local', label: { model: target.id } },
  });
  const model = await createAiModelFactory()({
    principal: shell.owner,
    engine: 'api',
  });
  const request: ModelRequest = {
    messages: [
      { role: 'system', content: 'System' },
      { role: 'user', content: 'Question' },
    ],
    tools: [],
    maxTokens: 2048,
    signal: new AbortController().signal,
    onText: vi.fn(),
  };
  await expect(model.complete(request)).resolves.toMatchObject({
    text: 'Local answer',
    toolCalls: [],
  });
  expect(complete).toHaveBeenCalledWith(
    expect.objectContaining({
      system: 'System',
      prompt: '[{"role":"user","content":"Question"}]',
      maxOutputTokens: 1024,
    }),
  );
  await expect(resolveAssistantOptions(shell.owner)).rejects.toThrow(
    /selected managed model/,
  );
  expect(await save({ mode: 'off' })).toMatchObject({ ok: true });
  await expect(model.complete(request)).rejects.toMatchObject({
    reason: 'off',
  });
  expect(await preference()).toMatchObject({ targetId: target.id });
  await asSettingsOwner(shell.owner, () =>
    assistantSettings().write({ engine: 'api' }),
  );
  expect(await preference()).toBeUndefined();
  await expect(model.complete(request)).rejects.toMatchObject({
    reason: 'unconfigured',
  });
  expect(complete).toHaveBeenCalledTimes(1);
});

it('frees the model when another AI, or none, is chosen, and lets its answer end', async () => {
  const use = async () => {
    const { offer } = await (await GET(event())).json();
    expect((await POST(event(choose(offer)))).status).toBe(200);
    expect(control.unload).toHaveBeenLastCalledWith(target.id);
  };
  const write = (
    patch: Parameters<ReturnType<typeof assistantSettings>['write']>[0],
  ) => asSettingsOwner(shell.owner, () => assistantSettings().write(patch));
  await use();
  const model = await createAiModelFactory()({
    principal: shell.owner,
    engine: 'api',
  });
  complete.mockImplementationOnce(async () => {
    await write({ engine: 'chatgpt' });
    return { text: 'The answer already asked for' };
  });
  await expect(
    model.complete({
      messages: [{ role: 'user', content: 'Question' }],
      tools: [],
      signal: new AbortController().signal,
      onText: vi.fn(),
    } as unknown as ModelRequest),
  ).resolves.toMatchObject({ text: 'The answer already asked for' });
  expect(control.unload).toHaveBeenLastCalledWith(undefined);
  await use();
  await write({ aiSkipped: true });
  expect(control.unload).toHaveBeenLastCalledWith(undefined);
  await use();
  vi.mocked(control.unload as () => Promise<void>).mockClear();
  await write({ theme: undefined });
  expect(control.unload).not.toHaveBeenCalled();
  expect(control.stop).not.toHaveBeenCalled();
});

it('keeps the existing connection if the owner loses permission during activation', async () => {
  await asSettingsOwner(shell.owner, () =>
    assistantSettings().write({ engine: 'chatgpt' }),
  );
  const { offer } = await (await GET(event())).json();
  vi.mocked(control.activate).mockImplementationOnce(async () => {
    fake.hasApplicationPermission.mockResolvedValue(false);
    return availability;
  });

  expect((await POST(event(choose(offer)))).ok).toBe(false);
  expect(await preference()).toBeUndefined();
  expect(
    await asSettingsOwner(shell.owner, () => assistantSettings().read()),
  ).toMatchObject({ engine: 'chatgpt' });
  expect(complete).not.toHaveBeenCalled();
});

const withReadiness = (
  readiness: (typeof availability)['readiness'] | Record<string, unknown>,
) => ({ ...availability, readiness }) as never;

/** Everything a settings write could touch: the assistant and inference choices. */
async function settingsSnapshot() {
  return JSON.stringify({
    assistant: await asSettingsOwner(shell.owner, () =>
      assistantSettings().read(),
    ),
    inference: await asSettingsOwner(shell.owner, readShellInferenceDefaults),
  });
}

it('leaves every stored setting untouched through a failed, corrupted or cancelled install', async () => {
  await asSettingsOwner(shell.owner, () =>
    assistantSettings().write({ engine: 'chatgpt' }),
  );
  const before = await settingsSnapshot();
  expect(before).toContain('chatgpt');
  let readiness: Record<string, unknown> = { state: 'license-required' };
  vi.mocked(control.status).mockImplementation(async () =>
    withReadiness(readiness),
  );
  const offerNow = async () => (await (await GET(event())).json()).offer;
  const download = (offer: unknown) => ({
    action: 'download',
    targetId: target.id,
    revision,
    offer,
    licenseId: availability.model.license.id,
    acceptLicense: true,
  });
  try {
    // A transfer that fails.
    vi.mocked(control.install).mockImplementationOnce(async () => {
      readiness = { state: 'failed', reason: 'transfer-failed' };
      return withReadiness(readiness);
    });
    expect((await POST(event(download(await offerNow())))).status).toBe(200);
    expect(control.install).toHaveBeenCalledTimes(1);
    expect(await settingsSnapshot()).toBe(before);

    // A retry that fails the integrity check.
    vi.mocked(control.install).mockImplementationOnce(async () => {
      readiness = { state: 'failed', reason: 'integrity-failure' };
      return withReadiness(readiness);
    });
    expect((await POST(event(download(await offerNow())))).status).toBe(200);
    expect(control.install).toHaveBeenCalledTimes(2);
    expect(
      (await (await GET(event())).json()).availability.readiness,
    ).toMatchObject({ reason: 'integrity-failure' });
    expect(await settingsSnapshot()).toBe(before);

    // An install the owner cancels.
    readiness = {
      state: 'installing',
      progress: { bytesWritten: 1, expectedBytes: 4 },
    };
    vi.mocked(control.cancel).mockImplementationOnce(async () => {
      readiness = { state: 'cancelled' };
      return true;
    });
    expect(
      (
        await POST(
          event({
            action: 'cancel',
            targetId: target.id,
            revision,
            offer: await offerNow(),
          }),
        )
      ).status,
    ).toBe(200);
    expect(control.cancel).toHaveBeenCalledTimes(1);
    expect(await settingsSnapshot()).toBe(before);

    expect(control.activate).not.toHaveBeenCalled();
    expect(control.selected).not.toHaveBeenCalled();
    expect(await preference()).toBeUndefined();

    // Positive control: the same snapshot does change once an owner uses it.
    readiness = { state: 'ready' };
    expect((await POST(event(choose(await offerNow())))).status).toBe(200);
    expect(await preference()).toEqual({ targetId: target.id, revision });
    expect(await settingsSnapshot()).not.toBe(before);
  } finally {
    vi.mocked(control.status).mockImplementation(async () => availability);
  }
});
