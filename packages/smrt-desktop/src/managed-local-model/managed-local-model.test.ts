import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { ManagedLocalInferenceAvailability } from '../local-inference/index.js';
import {
  createModelBank,
  type ModelPackManifest,
} from '../model-bank/index.js';
import { managedLocalModelControl } from './control.js';
import {
  desktopManagedLocalModel,
  mountManagedLocalModelRoutes,
  registerDesktopManagedLocalModelPlan,
  registerPackagedDesktopManagedLocalModel,
} from './index.js';

const model = Buffer.from('tiny managed model fixture');
const origin = 'https://curated.invalid';
const pack: ModelPackManifest = {
  target: { id: 'tiny-fixture', kind: 'managed', label: 'Fixture' },
  revision: 'revision-1',
  origin,
  license: { id: 'MIT', notice: 'Fixture license notice' },
  requirements: { backend: 'fixture', minimumMemoryBytes: 1 },
  files: [
    {
      name: 'tiny.gguf',
      url: `${origin}/revision-1/tiny.gguf`,
      bytes: model.byteLength,
      sha256: createHash('sha256').update(model).digest('hex'),
    },
  ],
};

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  while (roots.length) {
    const root = roots.pop();
    if (root) await rm(root, { recursive: true, force: true });
  }
});

const url = new URL('http://127.0.0.1:4141/api/connect-ai/managed-local-model');
function event(body?: unknown, requestOrigin = url.origin) {
  return {
    url,
    request: new Request(
      url,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: {
              origin: requestOrigin,
              'content-type': 'application/json',
            },
            body: JSON.stringify(body),
          },
    ),
  };
}

interface Envelope {
  availability: ManagedLocalInferenceAvailability | null;
  blockedReason?: string;
  offer?: string;
  selected: boolean;
}

async function fixture(
  options: {
    /** `false`: the runtime is missing or fails verification. */
    runtime?: boolean;
    /** The runtime is missing until a prerequisite step fetches it. */
    fetchRuntime?: { installed: boolean; step: () => Promise<void> };
    holdFirstTransfer?: boolean;
    memory?: { short: boolean };
  } = {},
) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'smrt-managed-route-'));
  roots.push(dataRoot);
  const started = Promise.withResolvers<void>();
  let hold = options.holdFirstTransfer === true;
  const download = vi.fn(
    async ({ signal, destination, storageRoot, onProgress }) => {
      if (hold) {
        hold = false;
        onProgress({ bytesWritten: 1 });
        started.resolve();
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        });
      }
      await writeFile(join(storageRoot, destination), model);
      onProgress({ bytesWritten: model.byteLength });
    },
  );
  const bank = await createModelBank({
    dataRoot,
    catalog: { version: 1, packs: [pack] },
    checkRuntime: async () =>
      options.runtime === false
        ? 'runtime-unavailable'
        : options.fetchRuntime && !options.fetchRuntime.installed
          ? 'runtime-missing'
          : 'ready',
    ...(options.fetchRuntime
      ? {
          prerequisite: {
            label: 'Fixture runtime',
            license: { id: 'MIT', notice: 'https://runtime.invalid/LICENSE' },
            expectedBytes: 40,
            requiredDiskBytes: 80,
            install: async ({ onProgress }) => {
              await options.fetchRuntime?.step();
              onProgress({ bytesWritten: 40 });
              if (options.fetchRuntime) options.fetchRuntime.installed = true;
            },
          },
        }
      : {}),
    downloadFile: download,
  });
  const provider = {
    target: pack.target,
    vision: true,
    status: vi.fn(async () => ({
      target: pack.target,
      readiness: { state: 'ready' as const },
    })),
    complete: vi.fn(async () => ({ text: 'synthetic answer' })),
    chat: vi.fn(async () => {
      throw new Error('The fixture does not serve chat requests.');
    }),
    stop: vi.fn(async () => {}),
  };
  const control = managedLocalModelControl({
    pack,
    bank: async () => bank,
    provider,
    ...(options.memory
      ? {
          availableMemoryShortfall: () =>
            options.memory?.short
              ? ('insufficient-memory' as const)
              : undefined,
        }
      : {}),
    planned: { label: 'Planned compact model', expectedBytes: 1_000 },
  });
  let selected = false;
  const binding = {
    ownerId: 'local-owner',
    tenantId: 'local-tenant',
    sessionId: 'fixture-session',
    canManage: true,
    selected: async () => selected,
    select: vi.fn(async () => {
      selected = true;
      return true;
    }),
  };
  const authorize = vi.fn(async () => binding as typeof binding | null);
  const routes = mountManagedLocalModelRoutes({
    authorize,
    control: () => control,
  });
  const readState = async () => {
    const response = await routes.GET(event());
    expect(response.ok, await response.clone().text()).toBe(true);
    return (await response.json()) as Envelope;
  };
  const action = (type: 'download' | 'use' | 'cancel', offer?: string) => ({
    action: type,
    targetId: pack.target.id,
    revision: pack.revision,
    offer,
    ...(type === 'download'
      ? { licenseId: pack.license.id, acceptLicense: true }
      : {}),
  });
  return {
    routes,
    binding,
    authorize,
    bank,
    provider,
    control,
    download,
    started,
    readState,
    action,
  };
}

it('projects planned information in the browser without registering a managed download', async () => {
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '0');
  vi.stubEnv('SMRT_DESKTOP_OWNER_LINK_SECRET', 'synthetic-wrapper-signal');
  vi.stubEnv('SMRT_DATA_DIR', tmpdir());
  const downloadFile = vi.fn();
  expect(registerPackagedDesktopManagedLocalModel({ downloadFile })).toBeNull();
  expect(desktopManagedLocalModel()).toBeNull();
  expect(downloadFile).not.toHaveBeenCalled();
  registerDesktopManagedLocalModelPlan({
    label: 'Planned browser-visible model',
    expectedBytes: 2_000,
  });
  const routes = mountManagedLocalModelRoutes({
    authorize: async () => ({
      ownerId: 'browser-owner',
      tenantId: 'browser-tenant',
      sessionId: 'browser-session',
      selected: async () => false,
      select: async () => false,
    }),
  });
  expect(await (await routes.GET(event())).json()).toEqual({
    availability: null,
    blockedReason: 'desktop-required',
    selected: false,
    planned: { label: 'Planned browser-visible model', expectedBytes: 2_000 },
  });
});

it('registers the curated native control lazily behind reserved wrapper signals', async () => {
  vi.stubEnv('SMRT_DESKTOP_KEYCHAIN', '1');
  const root = await mkdtemp(join(tmpdir(), 'smrt-managed-registration-'));
  roots.push(root);
  vi.stubEnv('SMRT_DATA_DIR', root);
  vi.stubEnv('SMRT_DESKTOP_OWNER_LINK_SECRET', '');
  const downloadFile = vi.fn();
  expect(registerPackagedDesktopManagedLocalModel({ downloadFile })).toBeNull();
  vi.stubEnv('SMRT_DESKTOP_OWNER_LINK_SECRET', 'synthetic-wrapper-signal');
  const control = registerPackagedDesktopManagedLocalModel({ downloadFile });
  expect(control).toBe(desktopManagedLocalModel());
  expect(await readdir(root)).toEqual([]);
  await control?.stop();
  expect(desktopManagedLocalModel()).toBeNull();
  expect(await readdir(root)).toEqual([]);
  expect(downloadFile).not.toHaveBeenCalled();
});

// Was "projects a qualified offer only...": with no allowlist the blocked
// case is an unusable runtime, reported as `unavailable`, never
// `qualification-required`.
it('projects an offer only at the privileged local owner boundary', async () => {
  const { routes, readState, binding, action, download } = await fixture({
    runtime: false,
  });
  const unavailable = await readState();
  expect(unavailable).toMatchObject({
    availability: { readiness: { state: 'unavailable' } },
    blockedReason: 'unavailable',
    planned: { label: 'Planned compact model', expectedBytes: 1_000 },
    selected: false,
  });
  expect(unavailable).not.toHaveProperty('offer');
  binding.canManage = false;
  expect(await readState()).toMatchObject({
    availability: null,
    blockedReason: 'desktop-required',
  });
  expect(
    (
      await routes.POST(
        event(action('download', '10000000-0000-0000-0000-000000000000')),
      )
    ).status,
  ).toBe(403);
  expect(download).not.toHaveBeenCalled();
});

it('withholds the download offer while memory is short, never an installed model', async () => {
  const memory = { short: true };
  const { routes, readState, control, download, action, binding } =
    await fixture({ memory });
  const short = await readState();
  expect(short.availability?.readiness).toEqual({
    state: 'unavailable',
    reason: 'insufficient-memory',
  });
  expect(short).not.toHaveProperty('offer');
  expect(
    await control.install(pack.target.id, pack.revision, pack.license.id),
  ).toMatchObject({
    readiness: { state: 'unavailable', reason: 'insufficient-memory' },
  });
  // An offer made while memory was available goes stale once it is short.
  memory.short = false;
  const offered = await readState();
  expect(offered.availability?.readiness.state).toBe('license-required');
  memory.short = true;
  expect(
    (await routes.POST(event(action('download', offered.offer)))).status,
  ).toBe(409);
  expect(download).not.toHaveBeenCalled();
  memory.short = false;
  const again = await readState();
  expect(
    (await routes.POST(event(action('download', again.offer)))).status,
  ).toBe(200);
  await vi.waitFor(async () =>
    expect((await readState()).availability?.readiness.state).toBe('ready'),
  );
  // Installed: a short reading neither flips status nor blocks selection.
  memory.short = true;
  const installed = await readState();
  expect(installed.availability?.readiness).toEqual({ state: 'ready' });
  expect(
    (await routes.POST(event(action('use', installed.offer)))).status,
  ).toBe(200);
  expect(binding.select).toHaveBeenCalledOnce();
  expect(await control.selected(pack.target.id, pack.revision)).not.toBeNull();
});

it('rejects edited, cross-owner and revoked disclosures before writing acceptance or transferring', async () => {
  const { routes, readState, authorize, binding, bank, action, download } =
    await fixture();
  const initial = await readState();
  const request = action('download', initial.offer);
  expect(initial.availability?.readiness.state).toBe('license-required');
  expect(JSON.stringify(initial)).not.toContain(origin);
  expect(
    (
      await routes.POST(
        event({ ...request, sourceUrl: 'https://intruder.invalid' }),
      )
    ).status,
  ).toBe(400);
  expect(
    (await routes.POST(event(request, 'https://intruder.invalid'))).status,
  ).toBe(403);
  expect(
    (await routes.POST(event({ ...request, licenseId: 'Apache-2.0' }))).status,
  ).toBe(409);
  authorize.mockResolvedValueOnce({ ...binding, ownerId: 'someone-else' });
  expect((await routes.POST(event(request))).status).toBe(409);
  authorize.mockResolvedValueOnce({
    ...binding,
    sessionId: 'replaced-session',
  });
  expect((await routes.POST(event(request))).status).toBe(409);
  authorize
    .mockResolvedValueOnce(binding)
    .mockResolvedValueOnce({ ...binding, sessionId: 'changed-during-status' });
  expect((await routes.POST(event(request))).status).toBe(403);
  authorize.mockResolvedValueOnce(binding).mockResolvedValueOnce(null);
  expect((await routes.POST(event(request))).status).toBe(403);
  expect((await bank.status(pack.target.id)).readiness.state).toBe(
    'license-required',
  );
  expect(download).not.toHaveBeenCalled();
});

it('keeps an offer good however long its screen stays open', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const { routes, readState, action, bank, binding } = await fixture();
    const shown = await readState();
    vi.setSystemTime(Date.now() + 3 * 24 * 60 * 60_000);
    expect(
      (await routes.POST(event(action('download', shown.offer)))).status,
    ).toBe(200);
    await vi.waitFor(async () =>
      expect((await bank.status(pack.target.id)).readiness.state).toBe('ready'),
    );
    const ready = await readState();
    vi.setSystemTime(Date.now() + 3 * 24 * 60 * 60_000);
    expect((await routes.POST(event(action('use', ready.offer)))).status).toBe(
      200,
    );
    expect(binding.select).toHaveBeenCalledOnce();
    // Still one use each.
    expect((await routes.POST(event(action('use', ready.offer)))).status).toBe(
      409,
    );
  } finally {
    vi.useRealTimers();
  }
});

it('installs only after explicit acceptance, reports progress, cancels and retries before a separate activation', async () => {
  const {
    routes,
    readState,
    bank,
    control,
    binding,
    provider,
    action,
    started,
    download,
  } = await fixture({ holdFirstTransfer: true });
  const initial = await readState();
  const request = action('download', initial.offer);
  const admitted = await routes.POST(event(request));
  expect(admitted.status).toBe(200);
  await started.promise;
  expect((await routes.POST(event(request))).status).toBe(409);
  const running = await readState();
  expect(running.availability?.readiness).toEqual({
    state: 'installing',
    progress: {
      bytesWritten: 1,
      expectedBytes: model.byteLength,
      phase: 'downloading',
    },
  });
  expect(await bank.resolveInstalled(pack.target.id)).toBeNull();
  expect(
    (await routes.POST(event(action('cancel', running.offer)))).status,
  ).toBe(200);
  await vi.waitFor(async () =>
    expect((await readState()).availability?.readiness.state).toBe('cancelled'),
  );
  const retry = await readState();
  expect(
    (await routes.POST(event(action('download', retry.offer)))).status,
  ).toBe(200);
  await vi.waitFor(async () =>
    expect((await readState()).availability?.readiness.state).toBe('ready'),
  );
  expect(download).toHaveBeenCalledTimes(2);
  expect(binding.select).not.toHaveBeenCalled();
  const available = await readState();
  expect(await control.selected(pack.target.id, 'unreviewed')).toBeNull();
  const activated = await routes.POST(event(action('use', available.offer)));
  expect(await activated.json()).toMatchObject({ selected: true });
  const selectedProvider = await control.selected(
    pack.target.id,
    pack.revision,
  );
  expect(selectedProvider?.target).toEqual(provider.target);
  expect(selectedProvider?.vision).toBe(true);
  expect(provider.complete).not.toHaveBeenCalled();
  await Promise.all([control.stop(), control.stop()]);
  expect(provider.stop).toHaveBeenCalledTimes(1);
  if (!selectedProvider) throw new Error('Expected a selected provider');
  await expect(
    selectedProvider.complete({
      system: 'fixture',
      prompt: 'after stop',
      maxOutputTokens: 1,
    }),
  ).rejects.toThrow('selection changed');
  expect(provider.complete).not.toHaveBeenCalled();
});

it('offers a pack with a missing runtime, binds the runtime licence and fetches it first', async () => {
  const fetchRuntime = { installed: false, step: vi.fn(async () => {}) };
  const { routes, readState, action, download, bank } = await fixture({
    fetchRuntime,
  });
  const offered = await readState();
  expect(offered.blockedReason).toBeUndefined();
  expect(offered.availability?.runtime).toEqual({
    label: 'Fixture runtime',
    license: { id: 'MIT', notice: 'https://runtime.invalid/LICENSE' },
    expectedBytes: 40,
  });
  expect(offered.offer).toBeTruthy();
  // The runtime licence is part of what the offer binds: once the runtime is
  // present the old offer is stale.
  fetchRuntime.installed = true;
  const response = await routes.POST(event(action('download', offered.offer)));
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ code: 'stale_offer' });
  fetchRuntime.installed = false;
  const fresh = await readState();
  expect(
    (await routes.POST(event(action('download', fresh.offer)))).status,
  ).toBe(200);
  await vi.waitFor(async () =>
    expect((await bank.status(pack.target.id)).readiness.state).toBe('ready'),
  );
  expect(fetchRuntime.step).toHaveBeenCalledOnce();
  expect(download).toHaveBeenCalledOnce();
  expect((await readState()).availability).not.toHaveProperty('runtime');
});
