// A selected managed local model never falls back to a cloud provider. While
// an owner's stored managed choice cannot run, chat and workbook design stop
// with an unavailable error; the provider SDK and the network are never
// touched even with a cloud API key in the environment. The control case
// removes only the stored choice and shows the same key does reach the cloud.

import type { AIClientOptions } from '@happyvertical/ai';
import {
  createTrackedAiClient,
  InferenceUnavailableError,
} from '@happyvertical/smrt-core';
import type { DesktopManagedLocalModel } from '@happyvertical/smrt-desktop/managed-local-model';
import { resolvePrompt } from '@happyvertical/smrt-prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { businessWorkbook } from '../../../../test-support/import-workbook.ts';
import { asSettingsOwner, assistantSettings } from '../agent-cli/service.ts';
import { createImportAssistant } from '../import-assistant.ts';
import { importPlanPrompt } from '../import-workflow.ts';
import { openShell, runAs, type ShellHarness } from '../test-support.ts';
import {
  assistantStatus,
  resolveAssistantOptions,
  resolveTrackedAssistantOptions,
} from './config.ts';
import { createAiModelFactory, type ModelRequest } from './model.ts';

const cloud = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@happyvertical/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@happyvertical/ai')>()),
  async getAI(client: AIClientOptions) {
    return {
      async chat(_messages: unknown, options: Record<string, unknown>) {
        await cloud.send(client, options);
        return {
          content: JSON.stringify(businessWorkbook().plan),
          finishReason: 'stop',
          model: 'cloud-model',
        };
      },
    };
  },
}));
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

const target = {
  id: 'fixture-managed',
  label: 'Fixture model',
  kind: 'managed',
} as const;
const revision = 'fixture-v1';
const origin = 'http://127.0.0.1:4790';
const cloudEnv = { ANTHROPIC_API_KEY: 'sk-ant-cloud-key' };
const request: ModelRequest = {
  messages: [{ role: 'user', content: 'Question' }],
  tools: [],
  maxTokens: 64,
  signal: new AbortController().signal,
  onText: vi.fn(),
};

const localComplete = vi.fn(async () => ({ text: 'local answer' }));
const selected = vi.fn();
const control = { selected } as unknown as DesktopManagedLocalModel;
const installed = { target, status: async () => ({}), complete: localComplete };

let shell: ShellHarness;
const egress = vi.fn(() => Promise.reject(new Error('network forbidden')));
beforeEach(async () => {
  shell = await openShell();
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '1');
  vi.stubEnv('SMRT_DESKTOP_OWNER_LINK_SECRET', 'synthetic-launch');
  vi.stubEnv('HOST', '127.0.0.1');
  vi.stubEnv('PORT', '4790');
  vi.stubEnv('ORIGIN', origin);
  // The process environment carries a cloud key too (workbook design reads it).
  vi.stubEnv('ANTHROPIC_API_KEY', cloudEnv.ANTHROPIC_API_KEY);
  vi.stubGlobal('fetch', egress);
  fake.control.mockReturnValue(control);
  selected.mockResolvedValue(installed);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  await shell.close();
});

const chooseManaged = () =>
  asSettingsOwner(shell.owner, () =>
    assistantSettings().write({
      engine: 'api',
      managedLocal: { targetId: target.id, revision },
    }),
  );
const noCloudCalls = () => {
  expect(cloud.send).not.toHaveBeenCalled();
  expect(egress).not.toHaveBeenCalled();
};

async function planInput() {
  const tracked = createTrackedAiClient({
    db: shell.db,
    tenantId: shell.owner.tenantId,
    transcript: false,
  });
  const { context } = await tracked.openRun({
    type: 'workflow',
    definitionKey: 'app-shell.import',
    ownerId: shell.owner.id,
    budget: {},
  });
  return {
    engine: 'api' as const,
    prompt: await resolvePrompt(importPlanPrompt.key, {
      variables: {
        schema: '{}',
        facts: 'Bounded workbook facts',
        findings: '[]',
        repairErrors: '[]',
        repairOutput: '',
      },
    }),
    parent: { context, stepIndex: 0, name: 'Plan and load' },
    signal: new AbortController().signal,
  };
}

const broken: Record<string, () => void> = {
  'no managed control is registered': () => fake.control.mockReturnValue(null),
  'the model is missing or not ready': () => selected.mockResolvedValue(null),
  'the control returns another target': () =>
    selected.mockResolvedValue({
      ...installed,
      target: { ...target, id: 'someone-else' },
    }),
  'the request is not on the privileged desktop origin': () =>
    vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '0'),
};

describe('a stored managed choice that cannot run', () => {
  it.each(
    Object.entries(broken),
  )('stops chat when %s', async (_name, arrange) => {
    await chooseManaged();
    arrange();
    await expect(
      createAiModelFactory({ env: cloudEnv })({
        principal: shell.owner,
        engine: 'api',
      }),
    ).rejects.toMatchObject({
      name: InferenceUnavailableError.name,
      reason: 'unconfigured',
    });
    await expect(
      resolveTrackedAssistantOptions(
        shell.owner,
        { env: cloudEnv },
        { db: shell.db, className: 'AppShellAssistant' },
      ),
    ).rejects.toBeInstanceOf(InferenceUnavailableError);
    // The API-key resolver refuses to build a cloud target at all.
    await expect(
      resolveAssistantOptions(shell.owner, { env: cloudEnv }),
    ).rejects.toThrow(/selected managed model is local/);
    expect(await assistantStatus(shell.owner, { env: cloudEnv })).toMatchObject(
      { configured: false },
    );
    noCloudCalls();
  });

  it.each(
    Object.entries(broken),
  )('stops workbook interpretation when %s', async (_name, arrange) => {
    await chooseManaged();
    arrange();
    const assistant = createImportAssistant({ db: shell.db });
    await expect(
      assistant.connection(shell.owner, 'api'),
    ).rejects.toBeInstanceOf(InferenceUnavailableError);
    await expect(
      assistant.plan(shell.owner, await planInput()),
    ).rejects.toBeInstanceOf(InferenceUnavailableError);
    noCloudCalls();
  });

  it('does not retry on the cloud when the local model fails mid-request', async () => {
    await chooseManaged();
    localComplete.mockRejectedValueOnce(new Error('model crashed'));
    const model = await createAiModelFactory({ env: cloudEnv })({
      principal: shell.owner,
      engine: 'api',
    });
    await expect(
      runAs(shell.owner, () => model.complete(request)),
    ).rejects.toThrow();
    expect(localComplete).toHaveBeenCalledTimes(1);
    noCloudCalls();
  });
});

describe('control: no managed choice stored', () => {
  beforeEach(() =>
    asSettingsOwner(shell.owner, () =>
      assistantSettings().write({ engine: 'api' }),
    ),
  );

  it('reaches the cloud provider for chat with the same key', async () => {
    const model = await createAiModelFactory({ env: cloudEnv })({
      principal: shell.owner,
      engine: 'api',
    });
    await runAs(shell.owner, () => model.complete(request));
    expect(cloud.send).toHaveBeenCalledTimes(1);
    expect(selected).not.toHaveBeenCalled();
    expect(localComplete).not.toHaveBeenCalled();
  });

  it('reaches the cloud provider for workbook interpretation', async () => {
    const assistant = createImportAssistant({ db: shell.db });
    await assistant.plan(shell.owner, await planInput());
    expect(cloud.send).toHaveBeenCalledTimes(1);
    expect(selected).not.toHaveBeenCalled();
  });
});
