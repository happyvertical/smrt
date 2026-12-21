import type { DesktopManagedLocalModel } from '@happyvertical/smrt-desktop/managed-local-model';
import { CUSTOMIZE_INFERENCE_PERMISSION } from '@happyvertical/smrt-inference/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { asSettingsOwner, assistantSettings } from './agent-cli/service.ts';
import {
  allowsManagedModelMcp,
  MANAGED_MODEL_PROPOSE_TOOL,
  MANAGED_MODEL_STATUS_TOOL,
} from './managed-model-tools.ts';
import { callTool, toolsFor } from './policy.ts';
import { openShell, type ShellHarness } from './test-support.ts';

const fake = vi.hoisted(() => ({ control: vi.fn() }));
vi.mock(
  '@happyvertical/smrt-desktop/managed-local-model',
  async (original) => ({
    ...(await original<
      typeof import('@happyvertical/smrt-desktop/managed-local-model')
    >()),
    desktopManagedLocalModel: fake.control,
  }),
);

// Distinct sentinels so a leak of any hardware or offer figure is findable.
const MEMORY = 987_654_321;
const FREE_DISK = 123_456_789;
const pack = (
  id: string,
  state: string,
  extra: { reason?: string; disk?: number; bytes?: number } = {},
) => ({
  availability: {
    target: { id, label: `Label ${id}`, kind: 'managed' },
    model: {
      revision: `${id}-v1`,
      expectedBytes: extra.bytes ?? 4_000,
      license: { id: 'MIT', notice: 'https://fixture.example/notice-text' },
    },
    readiness: { state, ...(extra.reason ? { reason: extra.reason } : {}) },
  },
  disclosure: {
    memory: { requiredBytes: MEMORY, totalBytes: MEMORY + 1 },
    disk: { requiredBytes: extra.disk ?? 4_000, freeBytes: FREE_DISK },
  },
});
const packs = [
  pack('small', 'ready', { bytes: 2_000 }),
  pack('medium', 'license-required', { bytes: 5_000 }),
  pack('large', 'incompatible', {
    reason: 'insufficient-memory',
    bytes: 9_000,
  }),
  pack('huge', 'insufficient-disk', { bytes: 20_000 }),
  pack('gated', 'unavailable', { bytes: 7_000 }),
];
const mutators = {
  acknowledgeLicense: vi.fn(),
  install: vi.fn(),
  cancel: vi.fn(),
  activate: vi.fn(),
  selected: vi.fn(),
  stop: vi.fn(),
};
const control = {
  ...mutators,
  status: vi.fn(async () => packs[0].availability),
  list: vi.fn(async () => packs),
  // Deprecated and ignored: no allowlist gates a pack any more.
  qualificationBlocked: (id?: string) => id === 'gated',
} as unknown as DesktopManagedLocalModel;

let shell: ShellHarness;
beforeEach(async () => {
  shell = await openShell();
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '1');
  vi.stubEnv('SMRT_DESKTOP_OWNER_LINK_SECRET', 'synthetic-launch');
  vi.stubEnv('HOST', '127.0.0.1');
  vi.stubEnv('PORT', '4789');
  vi.stubEnv('ORIGIN', 'http://127.0.0.1:4789');
  fake.control.mockReturnValue(control);
  await asSettingsOwner(shell.owner, () =>
    assistantSettings().write({
      engine: 'api',
      managedLocal: { targetId: 'small', revision: 'small-v1' },
    }),
  );
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  await shell.close();
});

const settings = () =>
  asSettingsOwner(shell.owner, () => assistantSettings().read());
const calledMutator = () =>
  Object.values(mutators).some((fn) => fn.mock.calls.length > 0);

it('lists every pack with reason codes and the selection, and nothing else', async () => {
  const result = await callTool(shell.owner, MANAGED_MODEL_STATUS_TOOL, {});
  expect(result.structuredContent).toEqual({
    status: 'ok',
    settingsHref: '/settings/assistant',
    models: [
      {
        id: 'small',
        label: 'Label small',
        downloadBytes: 2_000,
        state: 'ready',
        selected: true,
      },
      {
        id: 'medium',
        label: 'Label medium',
        downloadBytes: 5_000,
        state: 'license-required',
        selected: false,
      },
      {
        id: 'large',
        label: 'Label large',
        downloadBytes: 9_000,
        state: 'incompatible',
        selected: false,
        blockedReason: 'insufficient-memory',
      },
      {
        id: 'huge',
        label: 'Label huge',
        downloadBytes: 20_000,
        state: 'insufficient-disk',
        selected: false,
        blockedReason: 'insufficient-disk',
      },
      {
        id: 'gated',
        label: 'Label gated',
        downloadBytes: 7_000,
        state: 'unavailable',
        selected: false,
        // Was `qualification-required`, which is never emitted now.
        blockedReason: 'unavailable',
      },
    ],
  });
  const wire = JSON.stringify(result);
  for (const leak of [
    String(MEMORY),
    String(FREE_DISK),
    'freeBytes',
    'totalBytes',
    'requiredBytes',
    '"offer"',
    '"license"',
    'MIT',
    'notice-text',
  ])
    expect(wire).not.toContain(leak);
  expect(calledMutator()).toBe(false);
});

it('answers desktop-required without the privileged desktop control', async () => {
  fake.control.mockReturnValue(null);
  expect(
    (await callTool(shell.owner, MANAGED_MODEL_STATUS_TOOL, {}))
      .structuredContent,
  ).toMatchObject({ status: 'desktop-required', models: [] });
  fake.control.mockReturnValue(control);
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '0');
  expect(
    (await callTool(shell.owner, MANAGED_MODEL_STATUS_TOOL, {}))
      .structuredContent,
  ).toMatchObject({ status: 'desktop-required', models: [] });
  expect(control.list).not.toHaveBeenCalled();
});

it('propose points to Settings and changes nothing', async () => {
  const before = await settings();
  const result = await callTool(shell.owner, MANAGED_MODEL_PROPOSE_TOOL, {
    model: 'medium',
  });
  expect(result.structuredContent).toMatchObject({
    status: 'review-in-settings',
    settingsHref: '/settings/assistant',
    model: { id: 'medium', state: 'license-required', selected: false },
  });
  expect(await settings()).toEqual(before);
  expect(calledMutator()).toBe(false);
  // Unknown names and extra arguments are refused, still without effect.
  expect(
    await callTool(shell.owner, MANAGED_MODEL_PROPOSE_TOOL, { model: 'nope' }),
  ).toMatchObject({ isError: true });
  expect(
    await callTool(shell.owner, MANAGED_MODEL_PROPOSE_TOOL, {
      model: 'medium',
      acceptLicense: true,
    }),
  ).toMatchObject({ isError: true });
  expect(await settings()).toEqual(before);
  expect(calledMutator()).toBe(false);
});

it('denies non-owners and hides the tools from them', async () => {
  for (const who of [shell.member, shell.stranger]) {
    expect((await toolsFor(who)).map((t) => t.name)).not.toContain(
      MANAGED_MODEL_STATUS_TOOL,
    );
    for (const name of [MANAGED_MODEL_STATUS_TOOL, MANAGED_MODEL_PROPOSE_TOOL])
      await expect(
        callTool(
          who,
          name,
          name === MANAGED_MODEL_PROPOSE_TOOL ? { model: 'small' } : {},
        ),
      ).rejects.toMatchObject({ status: 403 });
  }
  expect(control.list).not.toHaveBeenCalled();
});

it('a bearer client needs the inference grant', () => {
  const bearer = { kind: 'human', identity: { id: 'x' }, scopes: [] } as never;
  expect(allowsManagedModelMcp(bearer)).toBe(false);
  expect(
    allowsManagedModelMcp({
      kind: 'human',
      identity: { id: 'x' },
      scopes: [CUSTOMIZE_INFERENCE_PERMISSION],
    } as never),
  ).toBe(true);
  expect(allowsManagedModelMcp({ kind: 'agent' } as never)).toBe(false);
});
