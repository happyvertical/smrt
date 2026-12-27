import { ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { ManagedLocalInferenceAvailability } from '../local-inference/index.js';
import { LLAMA_MODEL_CATALOG } from '../local-llama/index.js';
import {
  createModelBank,
  type ModelBankDownload,
  type ModelBankOptions,
  type ModelPackManifest,
} from '../model-bank/index.js';
import { managedLocalModelControl } from './control.js';
import { mountManagedLocalModelRoutes } from './routes.js';

// Holds one post-download verification so a test can act while it is running.
const gate = vi.hoisted(() => ({ armed: false, entered: () => {} }));
vi.mock('../model-bank/storage.js', async (original) => {
  const actual = await original<typeof import('../model-bank/storage.js')>();
  return {
    ...actual,
    async verifyFile(
      ...args: Parameters<typeof actual.verifyFile>
    ): ReturnType<typeof actual.verifyFile> {
      const signal = args[3];
      if (gate.armed && signal) {
        gate.armed = false;
        gate.entered();
        await abortable(signal);
      }
      return actual.verifyFile(...args);
    },
  };
});

function abortable(signal: AbortSignal) {
  return new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {
      once: true,
    });
  });
}

const origin = 'https://curated.invalid';
const contents = new Map<string, Buffer>();

function fixturePack(
  id: string,
  files: string[],
  license: string,
  requirements: Partial<ModelPackManifest['requirements']> = {},
): ModelPackManifest {
  return {
    target: { id, kind: 'managed', label: `Fixture ${id}` },
    revision: 'revision-1',
    origin,
    license: { id: license, notice: `${id} license notice` },
    requirements: {
      backend: 'fixture',
      minimumMemoryBytes: 16,
      ...requirements,
    },
    files: files.map((text, index) => {
      const bytes = Buffer.from(text);
      const name = `${id}-${index + 1}.gguf`;
      contents.set(name, bytes);
      return {
        name,
        url: `${origin}/revision-1/${name}`,
        bytes: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      };
    }),
  };
}

const small = fixturePack('small-1.5-pack', ['small model fixture'], 'MIT');
const medium = fixturePack(
  'medium-1.5-pack',
  ['medium model fixture, a larger download'],
  'Apache-2.0',
);
const large = fixturePack(
  'large-pack',
  ['large pack first shard', 'large pack second shard, a bit longer'],
  'LLAMA-2',
  { minimumMemoryBytes: 64 },
);
const linuxOnly = fixturePack('linux-pack', ['linux fixture'], 'MIT', {
  platforms: ['linux'],
});
// Its runtime is missing and cannot be fetched (was the noRuntime pack).
const noRuntime = fixturePack('no-runtime-pack', ['no runtime'], 'MIT');
const packs = [small, medium, large, linuxOnly, noRuntime];
const size = (pack: ModelPackManifest) =>
  pack.files.reduce((total, file) => total + file.bytes, 0);

const dirs: string[] = [];
afterEach(async () => {
  gate.armed = false;
  gate.entered = () => {};
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

const url = new URL('http://127.0.0.1:4141/api/connect-ai/managed-local-model');
function event(body?: unknown) {
  return {
    url,
    request: new Request(
      url,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: {
              origin: url.origin,
              'content-type': 'application/json',
            },
            body: JSON.stringify(body),
          },
    ),
  };
}

interface PackView {
  availability: ManagedLocalInferenceAvailability;
  blockedReason?: string;
  offer?: string;
  selected: boolean;
  memory?: { requiredBytes: number; totalBytes: number };
  disk?: { requiredBytes: number; freeBytes: number };
  fit?: Record<string, unknown> & { verdict: string };
  grade?: 'strong' | 'good' | 'basic' | 'ungraded';
}
interface Envelope {
  availability: ManagedLocalInferenceAvailability | null;
  blockedReason?: string;
  offer?: string;
  selected: boolean;
  planned?: unknown;
  availabilities?: PackView[];
}

interface Mods {
  createModelBank: typeof createModelBank;
  managedLocalModelControl: typeof managedLocalModelControl;
  mountManagedLocalModelRoutes: typeof mountManagedLocalModelRoutes;
}
const current: Mods = {
  createModelBank,
  managedLocalModelControl,
  mountManagedLocalModelRoutes,
};
/** A new module instance stands in for a restarted sidecar. */
async function restarted(): Promise<Mods> {
  vi.resetModules();
  const [bank, control, routes] = await Promise.all([
    import('../model-bank/index.js'),
    import('./control.js'),
    import('./routes.js'),
  ]);
  return {
    createModelBank: bank.createModelBank,
    managedLocalModelControl: control.managedLocalModelControl,
    mountManagedLocalModelRoutes: routes.mountManagedLocalModelRoutes,
  };
}

async function fixture(options: { memoryBytes?: number } = {}) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'smrt-managed-packs-'));
  dirs.push(dataRoot);
  // The owner's machine changes while the offers stay valid.
  const hardware = {
    platform: 'darwin' as NodeJS.Platform,
    arch: 'arm64',
    memoryBytes: options.memoryBytes ?? 32,
  };
  const disk = { free: 10_000n };
  let selection: { targetId: string; revision: string } | undefined;
  const write = async ({
    destination,
    storageRoot,
    onProgress,
  }: ModelBankDownload) => {
    const bytes = contents.get(destination);
    if (!bytes) throw new Error('unregistered fixture');
    await writeFile(join(storageRoot, destination), bytes);
    onProgress({ bytesWritten: bytes.byteLength });
  };
  let intercept:
    | undefined
    | ((input: ModelBankDownload) => Promise<'handled' | undefined>);
  const download = vi.fn(async (input: ModelBankDownload) => {
    if ((await intercept?.(input)) !== 'handled') await write(input);
  });
  const providers = new Map(
    packs.map((pack) => [
      pack.target.id,
      {
        target: pack.target,
        status: vi.fn(async () => ({
          target: pack.target,
          readiness: { state: 'ready' as const },
        })),
        complete: vi.fn(async () => ({
          text: `answer from ${pack.target.id}`,
        })),
        stop: vi.fn(async () => {}),
      },
    ]),
  );
  const binding = {
    ownerId: 'local-owner',
    tenantId: 'local-tenant',
    sessionId: 'fixture-session',
    canManage: true,
    selected: async (targetId: string, revision: string) =>
      selection?.targetId === targetId && selection.revision === revision,
    select: vi.fn(async (targetId: string, revision: string) => {
      selection = { targetId, revision };
      return true;
    }),
  };
  async function assemble(
    mods: Mods = current,
    catalog = packs,
    extra: {
      runtime?: (
        targetId: string,
      ) => Awaited<ReturnType<ModelBankOptions['checkRuntime']>> | undefined;
      memoryShort?: (
        targetId: string,
      ) => 'insufficient-memory' | 'memory-unreadable' | undefined;
      fit?: Parameters<typeof mods.managedLocalModelControl>[0]['fit'];
    } = {},
  ) {
    const bank = await mods.createModelBank({
      dataRoot,
      catalog: { version: 1, packs: catalog },
      checkRuntime: async ({ target }) =>
        extra.runtime?.(target.id) ??
        (target.id === noRuntime.target.id ? 'runtime-unavailable' : 'ready'),
      downloadFile: download,
      hardware,
      availableBytes: async () => disk.free,
    });
    const control = mods.managedLocalModelControl({
      packs: catalog.map((pack) => ({
        pack,
        provider: providers.get(pack.target.id) as never,
      })),
      bank: async () => bank,
      ...(extra.fit ? { fit: extra.fit } : {}),
      ...(extra.memoryShort
        ? { availableMemoryShortfall: extra.memoryShort }
        : {}),
      planned: { label: 'Planned compact model', expectedBytes: 1_000 },
    });
    const routes = mods.mountManagedLocalModelRoutes({
      authorize: async () => binding,
      control: () => control,
    });
    const read = async () => {
      const response = await routes.GET(event());
      expect(response.ok, await response.clone().text()).toBe(true);
      return (await response.json()) as Envelope;
    };
    const post = (body: unknown) => routes.POST(event(body));
    return { bank, control, routes, read, post };
  }
  return {
    hardware,
    disk,
    write,
    get intercept() {
      return intercept;
    },
    set intercept(value: typeof intercept) {
      intercept = value;
    },
    dataRoot,
    download,
    providers,
    binding,
    assemble,
    choose(pack: ModelPackManifest) {
      selection = { targetId: pack.target.id, revision: pack.revision };
    },
  };
}

const view = (envelope: Envelope, pack: ModelPackManifest) => {
  const found = envelope.availabilities?.find(
    (item) => item.availability.target.id === pack.target.id,
  );
  if (!found) throw new Error(`missing ${pack.target.id}`);
  return found;
};
const action = (
  type: 'download' | 'use' | 'cancel',
  pack: ModelPackManifest,
  offer?: string,
) => ({
  action: type,
  targetId: pack.target.id,
  revision: pack.revision,
  offer,
  ...(type === 'download'
    ? { licenseId: pack.license.id, acceptLicense: true }
    : {}),
});

/** Holds the first transfer of a pack until it is aborted. */
function holdTransfer(
  f: Awaited<ReturnType<typeof fixture>>,
  pack: ModelPackManifest,
) {
  const started = Promise.withResolvers<void>();
  let held = false;
  f.intercept = async (input) => {
    if (held || input.destination !== pack.files[0].name) return undefined;
    held = true;
    input.onProgress({ bytesWritten: 1 });
    started.resolve();
    await abortable(input.signal);
    return 'handled';
  };
  return started.promise;
}

it('describes every pack with its own suitability, reason, numbers and offer', async () => {
  const f = await fixture();
  const { read } = await f.assemble();
  const envelope = await read();
  const [s, m, l, lin, unq] = [small, medium, large, linuxOnly, noRuntime].map(
    (pack) => view(envelope, pack),
  );

  expect(s.availability.readiness).toEqual({
    state: 'license-required',
    reason: 'license-required',
  });
  expect(s.availability.model.license.id).toBe('MIT');
  expect(m.availability.model.license.id).toBe('Apache-2.0');
  expect(s.availability.model.expectedBytes).toBe(size(small));
  expect(m.availability.model.expectedBytes).toBe(size(medium));
  expect(size(small)).not.toBe(size(medium));
  expect(l.availability.model.expectedBytes).toBe(size(large));
  expect(s.availability.target.label).toBe('Fixture small-1.5-pack');
  expect(s.memory).toEqual({ requiredBytes: 16, totalBytes: 32 });
  expect(s.disk).toEqual({ requiredBytes: size(small), freeBytes: 10_000 });
  expect(l.memory).toEqual({ requiredBytes: 64, totalBytes: 32 });
  expect(s.blockedReason).toBeUndefined();
  expect(s.offer).toBeTruthy();
  expect(m.offer).toBeTruthy();
  expect(m.offer).not.toBe(s.offer);

  expect(l.blockedReason).toBe('insufficient-memory');
  expect(l.availability.readiness).toMatchObject({
    state: 'incompatible',
    reason: 'insufficient-memory',
  });
  expect(l).not.toHaveProperty('offer');
  expect(lin.blockedReason).toBe('unsupported-platform');
  // Was `qualification-required`: no allowlist remains, so a pack whose
  // runtime cannot be used names the runtime.
  expect(unq.blockedReason).toBe('runtime-unavailable');
  expect(unq.availability.readiness.state).toBe('unavailable');
  expect(unq).not.toHaveProperty('offer');
  expect(JSON.stringify(envelope)).not.toContain(origin);

  // Existing hosts keep reading the default pack from the top level.
  expect(envelope.availability).toEqual(s.availability);
  expect(envelope.offer).toBe(s.offer);
  expect(envelope).toMatchObject({ selected: false });
  expect(envelope).not.toHaveProperty('blockedReason');

  // A selected pack that cannot run collapses to the legacy three reasons.
  f.choose(large);
  const blocked = await read();
  expect(blocked).toMatchObject({
    blockedReason: 'unavailable',
    selected: true,
    planned: { label: 'Planned compact model', expectedBytes: 1_000 },
  });
  expect(blocked.availability?.target.id).toBe(large.target.id);
  expect(blocked).not.toHaveProperty('offer');
  expect(view(blocked, large).blockedReason).toBe('insufficient-memory');
  f.choose(noRuntime);
  expect(await read()).toMatchObject({ blockedReason: 'unavailable' });
  expect(JSON.stringify(await read())).not.toContain('qualification-required');
});

it('names a missing runtime, a memory shortage and a small machine distinctly', async () => {
  const f = await fixture();
  const short = new Set([medium.target.id]);
  let unreadable = false;
  const { read } = await f.assemble(current, packs, {
    runtime: (id) =>
      id === small.target.id ? 'runtime-unavailable' : undefined,
    memoryShort: (id) =>
      short.has(id)
        ? 'insufficient-memory'
        : unreadable && id !== small.target.id
          ? 'memory-unreadable'
          : undefined,
  });
  const envelope = await read();
  // Runtime files missing: not a fit issue.
  expect(view(envelope, small)).toMatchObject({
    availability: {
      readiness: { state: 'unavailable', reason: 'runtime-unavailable' },
    },
    blockedReason: 'runtime-unavailable',
  });
  expect(view(envelope, small)).not.toHaveProperty('offer');
  // Fits, but short of available memory right now: transient.
  expect(view(envelope, medium)).toMatchObject({
    availability: {
      readiness: { state: 'unavailable', reason: 'insufficient-memory' },
    },
    blockedReason: 'insufficient-memory',
  });
  expect(view(envelope, medium)).not.toHaveProperty('offer');
  // Too large for total memory: permanent, same reason, other state.
  expect(view(envelope, large)).toMatchObject({
    availability: {
      readiness: { state: 'incompatible', reason: 'insufficient-memory' },
    },
    blockedReason: 'insufficient-memory',
  });
  expect(view(envelope, noRuntime).blockedReason).toBe('runtime-unavailable');
  // The legacy top level keeps its three reasons.
  expect(envelope).toMatchObject({ blockedReason: 'unavailable' });
  short.clear();
  expect(view(await read(), medium).blockedReason).toBeUndefined();
  // A reading that failed is refused like a shortage, under its own name.
  unreadable = true;
  expect(view(await read(), medium)).toMatchObject({
    availability: {
      readiness: { state: 'unavailable', reason: 'memory-unreadable' },
    },
    blockedReason: 'memory-unreadable',
  });
  expect(view(await read(), medium)).not.toHaveProperty('offer');
});

it('maps a total-memory refusal from checkRuntime to insufficient-memory', async () => {
  const f = await fixture();
  const { read } = await f.assemble(current, packs, {
    runtime: (id) =>
      id === small.target.id ? 'insufficient-memory' : undefined,
  });
  expect(view(await read(), small)).toMatchObject({
    availability: {
      readiness: { state: 'incompatible', reason: 'insufficient-memory' },
    },
    blockedReason: 'insufficient-memory',
  });
});

it('reports a disk shortage per pack without hiding the default offer', async () => {
  const f = await fixture();
  f.disk.free = 5n;
  const { read, post, bank } = await f.assemble();
  const before = await read();
  // The numbers are disclosed before any license is accepted.
  expect(view(before, small).disk).toEqual({
    requiredBytes: size(small),
    freeBytes: 5,
  });
  expect(view(before, small).availability.readiness.state).toBe(
    'license-required',
  );
  expect(view(before, small)).not.toHaveProperty('blockedReason');

  expect((await post(action('download', small, before.offer))).status).toBe(
    200,
  );
  await vi.waitFor(async () =>
    expect((await bank.status(small.target.id)).readiness).toEqual({
      state: 'insufficient-disk',
      reason: 'insufficient-disk',
    }),
  );
  const after = await read();
  expect(view(after, small).blockedReason).toBe('insufficient-disk');
  // The wizard keeps its disk message because the top level is unchanged.
  expect(after.availability?.readiness.state).toBe('insufficient-disk');
  expect(after).not.toHaveProperty('blockedReason');
  expect(after.offer).toBeTruthy();
  expect(f.download).not.toHaveBeenCalled();
});

it('rejects an offer for one pack used on another and keeps it valid for its own pack', async () => {
  const f = await fixture();
  const { read, post, bank } = await f.assemble();
  const envelope = await read();
  const forSmall = view(envelope, small).offer;
  const response = await post(action('download', medium, forSmall));
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ code: 'stale_offer' });
  expect((await bank.status(medium.target.id)).readiness.state).toBe(
    'license-required',
  );
  expect(f.download).not.toHaveBeenCalled();
  expect((await post(action('download', small, forSmall))).status).toBe(200);
  await vi.waitFor(async () =>
    expect((await bank.status(small.target.id)).readiness.state).toBe('ready'),
  );
});

it('takes every shipped model ID, and refuses one the catalogue would', async () => {
  const f = await fixture();
  const { post } = await f.assemble();
  const offer = '00000000-0000-0000-0000-000000000000';
  for (const pack of LLAMA_MODEL_CATALOG.packs)
    for (const type of ['download', 'cancel', 'use'] as const) {
      // Past the request check: only the made-up offer is refused.
      const response = await post(action(type, pack, offer));
      expect(await response.json(), pack.target.id).toEqual({
        code: 'stale_offer',
      });
    }
  for (const id of ['../small', '.small', 'small.', 'small/1', 'Small', '']) {
    const response = await post({
      ...action('cancel', small, offer),
      targetId: id,
    });
    expect(response.status, id).toBe(400);
  }
});

it('does not stale an offer when free memory or disk changes', async () => {
  const f = await fixture();
  const { read, post, bank } = await f.assemble();
  const first = await read();
  const offer = view(first, small).offer;
  f.hardware.memoryBytes = 40;
  f.disk.free = 900n;
  const second = await read();
  expect(view(second, small).offer).toBe(offer);
  expect(view(second, small).memory?.totalBytes).toBe(40);
  expect(view(second, small).disk?.freeBytes).toBe(900);
  f.disk.free = 800n;
  expect((await post(action('download', small, offer))).status).toBe(200);
  await vi.waitFor(async () =>
    expect((await bank.status(small.target.id)).readiness.state).toBe('ready'),
  );
});

it('discloses the fit verdict and figures beside each pack, outside the offer', async () => {
  const f = await fixture();
  let verdict: 'comfortable' | 'tight' | 'too-large' = 'comfortable';
  const fit = vi.fn(
    (targetId: string, disk: { freeBytes: number; requiredBytes: number }) =>
      targetId === linuxOnly.target.id
        ? undefined
        : {
            verdict,
            estimatedBytes: 10,
            requiredBytes: 20,
            availableFloorBytes: 5,
            contextTokens: 8192,
            totalMemoryBytes: 32,
            availableMemoryBytes: null,
            freeDiskBytes: disk.freeBytes,
            requiredDiskBytes: disk.requiredBytes,
            ...(targetId === small.target.id
              ? { verified: true as const }
              : {}),
          },
  );
  const { read } = await f.assemble(current, packs, { fit });
  const first = await read();
  expect(view(first, small).fit).toEqual({
    verdict: 'comfortable',
    estimatedBytes: 10,
    requiredBytes: 20,
    availableFloorBytes: 5,
    contextTokens: 8192,
    totalMemoryBytes: 32,
    availableMemoryBytes: null,
    freeDiskBytes: 10_000,
    requiredDiskBytes: size(small),
    verified: true,
  });
  expect(view(first, medium).fit).not.toHaveProperty('verified');
  expect(view(first, linuxOnly)).not.toHaveProperty('fit');
  // A tight fit is offered with its warning; the verdict never stales it.
  verdict = 'tight';
  const second = await read();
  expect(view(second, small).fit?.verdict).toBe('tight');
  expect(view(second, small).offer).toBe(view(first, small).offer);
  // A failing fit reader drops the figures, never the list.
  fit.mockImplementation(() => {
    throw new Error('unreadable');
  });
  expect(view(await read(), small)).not.toHaveProperty('fit');
});

it('accepts a license per pack and requires acceptance again when a pack binding changes', async () => {
  const f = await fixture();
  const { read, post, bank, control } = await f.assemble();
  const envelope = await read();
  expect(
    (await post(action('download', small, view(envelope, small).offer))).status,
  ).toBe(200);
  await vi.waitFor(async () =>
    expect((await bank.status(small.target.id)).readiness.state).toBe('ready'),
  );
  expect((await bank.status(medium.target.id)).readiness.state).toBe(
    'license-required',
  );
  await expect(
    control.acknowledgeLicense(medium.target.id, medium.revision, 'MIT'),
  ).rejects.toThrow('selection changed');
  await expect(
    control.acknowledgeLicense(small.target.id, 'other', 'MIT'),
  ).rejects.toThrow('selection changed');

  const edited = { ...small, revision: 'revision-2' };
  const reopened = await current.createModelBank({
    dataRoot: f.dataRoot,
    catalog: { version: 1, packs: [edited] },
    checkRuntime: async () => 'ready',
    downloadFile: f.download,
    hardware: f.hardware,
    availableBytes: async () => f.disk.free,
  });
  expect((await reopened.status(small.target.id)).readiness.state).toBe(
    'license-required',
  );
});

it('rejects a second concurrent download with a clear reason and leaves its license unaccepted', async () => {
  const f = await fixture();
  const { read, post, bank } = await f.assemble();
  const started = holdTransfer(f, small);
  const envelope = await read();
  expect(
    (await post(action('download', small, view(envelope, small).offer))).status,
  ).toBe(200);
  await started;
  const running = await read();
  expect(view(running, small).availability.readiness).toEqual({
    state: 'installing',
    progress: {
      bytesWritten: 1,
      expectedBytes: size(small),
      phase: 'downloading',
    },
  });

  const refused = await post(
    action('download', medium, view(envelope, medium).offer),
  );
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({ code: 'download_in_progress' });
  expect((await bank.status(medium.target.id)).readiness.state).toBe(
    'license-required',
  );
  expect(f.download).toHaveBeenCalledTimes(1);

  expect(
    (await post(action('cancel', small, view(running, small).offer))).status,
  ).toBe(200);
  await vi.waitFor(async () =>
    expect((await bank.status(small.target.id)).readiness.state).toBe(
      'cancelled',
    ),
  );
  // The refused offer was not consumed and now succeeds.
  expect(
    (await post(action('download', medium, view(envelope, medium).offer)))
      .status,
  ).toBe(200);
  await vi.waitFor(async () =>
    expect((await bank.status(medium.target.id)).readiness.state).toBe('ready'),
  );
});

it('lets exactly one of two racing sessions claim the download slot and records no license for the loser', async () => {
  const f = await fixture();
  const { read, post, bank, control } = await f.assemble();
  // A second owner session on the same control, so neither is per-owner locked.
  const second = current.mountManagedLocalModelRoutes({
    authorize: async () => ({ ...f.binding, sessionId: 'second-session' }),
    control: () => control,
  });
  const envelope = await read();
  const other = (await (await second.GET(event())).json()) as Envelope;
  const acknowledge = vi.spyOn(control, 'acknowledgeLicense');

  const [a, b] = await Promise.all([
    post(action('download', small, view(envelope, small).offer)),
    second.POST(event(action('download', medium, view(other, medium).offer))),
  ]);
  expect([a.status, b.status].sort()).toEqual([200, 409]);
  const [won, lost] = a.status === 200 ? [small, medium] : [medium, small];
  const refused = a.status === 200 ? b : a;
  expect(await refused.json()).toEqual({ code: 'download_in_progress' });
  expect(acknowledge).toHaveBeenCalledTimes(1);
  expect(acknowledge.mock.calls[0][0]).toBe(won.target.id);
  expect((await bank.status(lost.target.id)).readiness.state).toBe(
    'license-required',
  );
  await vi.waitFor(async () =>
    expect((await bank.status(won.target.id)).readiness.state).toBe('ready'),
  );
  expect(f.download).toHaveBeenCalledTimes(won.files.length);
});

it('shows verification distinctly and cancels during it', async () => {
  const f = await fixture();
  const { read, post, bank } = await f.assemble();
  const verifying = Promise.withResolvers<void>();
  gate.entered = verifying.resolve;
  f.intercept = async (input) => {
    await f.write(input);
    gate.armed = true;
    return 'handled';
  };
  const envelope = await read();
  expect(
    (await post(action('download', small, view(envelope, small).offer))).status,
  ).toBe(200);
  await verifying.promise;
  const running = await read();
  expect(view(running, small).availability.readiness).toEqual({
    state: 'installing',
    progress: {
      bytesWritten: size(small),
      expectedBytes: size(small),
      phase: 'verifying',
    },
  });
  expect(
    (await post(action('cancel', small, view(running, small).offer))).status,
  ).toBe(200);
  await vi.waitFor(async () =>
    expect((await read()).availability?.readiness.state).toBe('cancelled'),
  );
  expect(await bank.resolveInstalled(small.target.id)).toBeNull();
});

it('reports interrupted after a restart and resumes from the verified shard', async () => {
  const f = await fixture({ memoryBytes: 128 });
  const first = await f.assemble();
  const partial = Buffer.from('partial');
  const secondShard = Promise.withResolvers<void>();
  f.intercept = async (input) => {
    if (input.destination !== large.files[1].name) return undefined;
    await writeFile(join(input.storageRoot, input.destination), partial);
    input.onProgress({ bytesWritten: partial.byteLength });
    secondShard.resolve();
    await abortable(input.signal);
    return 'handled';
  };
  const envelope = await first.read();
  expect(
    (await first.post(action('download', large, view(envelope, large).offer)))
      .status,
  ).toBe(200);
  await secondShard.promise;
  expect(f.download).toHaveBeenCalledTimes(2);

  // The sidecar is gone: a new module instance reads the same data root.
  f.intercept = undefined;
  f.download.mockClear();
  const second = await f.assemble(await restarted());
  const after = await second.read();
  expect(view(after, large).availability.readiness).toEqual({
    state: 'not-installed',
    reason: 'interrupted',
  });
  expect(
    after.availabilities?.map((item) => item.availability.target.id),
  ).toEqual(packs.map((pack) => pack.target.id));
  expect(
    (await second.post(action('download', large, view(after, large).offer)))
      .status,
  ).toBe(200);
  await vi.waitFor(async () =>
    expect(
      (await second.read()).availabilities?.find(
        (item) => item.availability.target.id === large.target.id,
      )?.availability.readiness.state,
    ).toBe('ready'),
  );
  // Only the unfinished shard was fetched again.
  expect(f.download).toHaveBeenCalledTimes(1);
  expect(f.download.mock.calls[0][0].destination).toBe(large.files[1].name);
  await first.bank.cancel(large.target.id);
});

it('cancels a pack that is downloading when the control stops', async () => {
  const f = await fixture();
  const { read, post, bank, control } = await f.assemble();
  let aborted = false;
  const started = holdTransfer(f, medium);
  const envelope = await read();
  expect(
    (await post(action('download', medium, view(envelope, medium).offer)))
      .status,
  ).toBe(200);
  await started;
  f.download.mock.calls[0][0].signal.addEventListener('abort', () => {
    aborted = true;
  });
  await control.stop();
  expect(aborted).toBe(true);
  expect(await bank.resolveInstalled(medium.target.id)).toBeNull();
  expect((await bank.status(medium.target.id)).readiness.state).toBe(
    'cancelled',
  );
  for (const provider of f.providers.values())
    expect(provider.stop).toHaveBeenCalledTimes(1);
  await expect(control.status()).rejects.toThrow('unavailable');
});

it('stops the running model when another pack is selected', async () => {
  const f = await fixture();
  const { bank, control } = await f.assemble();
  for (const pack of [small, medium]) {
    await bank.acknowledgeLicense(pack.target.id, pack.revision);
    expect((await bank.install(pack.target.id)).readiness.state).toBe('ready');
  }
  const a = f.providers.get(small.target.id);
  const b = f.providers.get(medium.target.id);
  const first = await control.selected(small.target.id, small.revision);
  expect(first?.target).toEqual(small.target);
  expect(a?.stop).not.toHaveBeenCalled();
  const second = await control.selected(medium.target.id, medium.revision);
  expect(second?.target).toEqual(medium.target);
  expect(a?.stop).toHaveBeenCalledTimes(1);
  expect(b?.stop).not.toHaveBeenCalled();
  // A handle for the earlier pack cannot run beside the new one.
  await first?.complete({ system: 's', prompt: 'p', maxOutputTokens: 1 });
  expect(b?.stop).toHaveBeenCalledTimes(1);
  expect(a?.complete).toHaveBeenCalledTimes(1);
  expect(await control.selected(small.target.id, 'unreviewed')).toBeNull();
});

/** Two installed packs, with no machinery left to run. */
async function readyPacks() {
  const f = await fixture();
  const { bank, control } = await f.assemble();
  for (const pack of [small, medium]) {
    await bank.acknowledgeLicense(pack.target.id, pack.revision);
    await bank.install(pack.target.id);
  }
  return { control, providers: f.providers };
}
const question = (prompt: string) => ({
  system: 's',
  prompt,
  maxOutputTokens: 8,
});

it('frees the running model after its answer, and starts it again when asked', async () => {
  const { control, providers } = await readyPacks();
  const provider = await control.selected(small.target.id, small.revision);
  const runtime = providers.get(small.target.id);
  let finish = (_reply: { text: string }) => {};
  runtime?.complete.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const answer = provider?.complete(question('long'));
  await vi.waitFor(() => expect(runtime?.complete).toHaveBeenCalledTimes(1));
  const freed = control.unload?.();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(runtime?.stop).not.toHaveBeenCalled();
  finish({ text: 'the whole answer' });
  await expect(answer).resolves.toEqual({ text: 'the whole answer' });
  await freed;
  expect(runtime?.stop).toHaveBeenCalledTimes(1);
  // Nothing is running now, and the control itself was not shut down.
  await control.unload?.();
  expect(runtime?.stop).toHaveBeenCalledTimes(1);
  expect((await control.status(small.target.id)).readiness.state).toBe('ready');
  await provider?.complete(question('again'));
  await control.unload?.(small.target.id);
  expect(runtime?.stop).toHaveBeenCalledTimes(1);
  await control.stop();
});

it('lets one pack finish its answer before another takes the memory', async () => {
  const { control, providers } = await readyPacks();
  const first = await control.selected(small.target.id, small.revision);
  const runtime = providers.get(small.target.id);
  let finish = (_reply: { text: string }) => {};
  runtime?.complete.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const answer = first?.complete(question('long'));
  await vi.waitFor(() => expect(runtime?.complete).toHaveBeenCalledTimes(1));
  // Choosing does not wait for the answer; the next question does.
  const second = await control.selected(medium.target.id, medium.revision);
  const next = second?.complete(question('next'));
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(runtime?.stop).not.toHaveBeenCalled();
  expect(providers.get(medium.target.id)?.complete).not.toHaveBeenCalled();
  finish({ text: 'done' });
  await expect(answer).resolves.toEqual({ text: 'done' });
  await next;
  expect(runtime?.stop).toHaveBeenCalledTimes(1);
  await control.stop();
});

it('keeps stored selections and top-level fields working for a non-default pack', async () => {
  const f = await fixture();
  const { read, post, bank } = await f.assemble();
  await bank.acknowledgeLicense(medium.target.id, medium.revision);
  expect((await bank.install(medium.target.id)).readiness.state).toBe('ready');
  const envelope = await read();
  expect(envelope.availability?.target.id).toBe(small.target.id);
  const offer = view(envelope, medium).offer;
  const used = await post(action('use', medium, offer));
  expect(used.status).toBe(200);
  expect(f.binding.select).toHaveBeenCalledWith(
    medium.target.id,
    medium.revision,
  );
  const chosen = await read();
  expect(chosen).toMatchObject({
    selected: true,
    availability: {
      target: { id: medium.target.id },
      model: { revision: medium.revision },
      readiness: { state: 'ready' },
    },
  });
  expect(view(chosen, medium).selected).toBe(true);
  expect(view(chosen, small).selected).toBe(false);
});

it('discloses no hardware numbers without the privileged desktop control', async () => {
  const f = await fixture();
  const { routes } = await f.assemble();
  f.binding.canManage = false;
  const denied = await (await routes.GET(event())).json();
  expect(denied).toEqual({
    availability: null,
    blockedReason: 'desktop-required',
    selected: false,
    planned: { label: 'Planned compact model', expectedBytes: 1_000 },
  });
  expect(JSON.stringify(denied)).not.toMatch(/memory|disk|availabilities/);
  const none = mountManagedLocalModelRoutes({
    authorize: async () => ({ ...f.binding, canManage: true }),
    control: () => null,
  });
  expect(await (await none.GET(event())).json()).toEqual({
    availability: null,
    blockedReason: 'desktop-required',
    selected: false,
  });
});

it('lets the control itself admit only one transfer at a time', async () => {
  const f = await fixture();
  const { bank, control } = await f.assemble();
  const started = holdTransfer(f, small);
  for (const pack of [small, medium]) {
    await control.acknowledgeLicense(
      pack.target.id,
      pack.revision,
      pack.license.id,
    );
  }
  await control.install(small.target.id, small.revision, small.license.id);
  await started;
  expect(control.activeDownload?.()).toBe(small.target.id);
  await expect(
    control.install(medium.target.id, medium.revision, medium.license.id),
  ).rejects.toMatchObject({ code: 'download_in_progress' });
  // Joining the running pack's own transfer is still allowed.
  await expect(
    control.install(small.target.id, small.revision, small.license.id),
  ).resolves.toMatchObject({ readiness: { state: 'installing' } });
  expect((await bank.status(medium.target.id)).readiness.state).toBe(
    'not-installed',
  );
  await control.stop();
});

it('counts reservations per pack so one requester cannot free another’s slot', async () => {
  const f = await fixture();
  const { control } = await f.assemble();
  const reserve = control.reserveDownload;
  if (!reserve) throw new Error('control lacks reserveDownload');
  const a = reserve.call(control, small.target.id);
  const b = reserve.call(control, small.target.id);
  // A loses ownership and releases; B still holds the slot for the same pack.
  a();
  a();
  expect(control.activeDownload?.()).toBe(small.target.id);
  expect(() => reserve.call(control, medium.target.id)).toThrow(
    expect.objectContaining({ code: 'download_in_progress' }),
  );
  b();
  expect(control.activeDownload?.()).toBeUndefined();
  const c = reserve.call(control, medium.target.id);
  expect(control.activeDownload?.()).toBe(medium.target.id);
  c();
  await control.stop();
});

it('invalidates outstanding reservations when the control stops', async () => {
  const f = await fixture();
  const { control } = await f.assemble();
  const reserve = control.reserveDownload;
  if (!reserve) throw new Error('control lacks reserveDownload');
  const release = reserve.call(control, small.target.id);
  await control.stop();
  expect(control.activeDownload?.()).toBeUndefined();
  expect(() => release()).not.toThrow();
  expect(() => reserve.call(control, small.target.id)).toThrow();
  await expect(
    control.install(small.target.id, small.revision, small.license.id),
  ).rejects.toThrow('selection changed');
  expect(f.download).not.toHaveBeenCalled();
});

it('states how each model did in the application’s own test, where it has one', async () => {
  const f = await fixture();
  const { control, read } = await f.assemble();
  const firstPack = (await read()).availabilities?.[0];
  ok(firstPack, 'expected an available pack');
  expect(firstPack).not.toHaveProperty('grade');
  const graded = mountManagedLocalModelRoutes({
    authorize: async () => f.binding,
    control: () => control,
    grade: (id) => (id === small.target.id ? 'good' : null),
  });
  const { availabilities } = (await (
    await graded.GET(event())
  ).json()) as Envelope;
  ok(availabilities, 'expected graded availabilities');
  expect(availabilities.map((pack) => pack.grade)).toEqual(
    availabilities.map((_, index) => (index ? 'ungraded' : 'good')),
  );
});
