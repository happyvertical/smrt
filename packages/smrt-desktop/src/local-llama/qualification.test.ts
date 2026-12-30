import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Every host fact qualifiedLlamaSettings reads is mocked, so these results do
// not depend on the machine running the suite (including the admitted one).
const host = vi.hoisted(() => ({
  model: 'Mac16,9',
  release: '25.6.0',
  total: 0,
  free: 0 as number | 'unreadable',
}));
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  release: () => host.release,
  totalmem: () => host.total,
}));
// The available-memory reader has its own parser tests; here it is the
// host fact, so qualification never depends on this machine's vm_stat.
vi.mock('./available-memory.js', () => ({
  readAvailableMemory: () => host.free,
}));
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: vi.fn(() => `${host.model}\n`),
}));

const { LLAMA_DARWIN_ARM64_RELEASE, QWEN4_MODEL_PACK, QWEN35_MODEL_PACK } =
  await import('./pins.js');
const {
  checkHost,
  llamaAvailableMemoryShortfall,
  llamaPackFit,
  VERIFIED_CONFIGURATIONS,
  qualifiedLlamaSettings,
} = await import('./qualification.js');

const LLAMA = 'fac2b1567e5ad734819fb2d30287d7e64721255d';
const PACK = 'e87f176479d0855a907a41277aca2f8ee7a09523';
const KEY = `${LLAMA}:${PACK}:Mac16,9:25.6.0`;
const MEASURED = {
  device: 'MTL0',
  contextTokens: 32_768,
  memoryBytes: 68_719_476_736,
};
const GIB = 1024 ** 3;
const TOTAL = 68_719_476_736;
const FREE = 4 * GIB;
// fit.ts estimate for Qwen3.5 text weights at context 16,384.
const QWEN35 = {
  minimumMemoryBytes: 8_657_834_586,
  minimumAvailableMemoryBytes: 2_718_304_557,
};

const platform = Object.getOwnPropertyDescriptor(process, 'platform');
const arch = Object.getOwnPropertyDescriptor(process, 'arch');
function setProcess(p: string, a: string) {
  Object.defineProperty(process, 'platform', { value: p });
  Object.defineProperty(process, 'arch', { value: a });
}

beforeEach(() => {
  Object.assign(host, {
    model: 'Mac16,9',
    release: '25.6.0',
    total: TOTAL,
    free: FREE,
  });
  setProcess('darwin', 'arm64');
});
afterEach(() => {
  if (platform) Object.defineProperty(process, 'platform', platform);
  if (arch) Object.defineProperty(process, 'arch', arch);
});

// Replaces "admits exactly one host": the entry is now badge data only.
it('keeps exactly one measured configuration as data: update deliberately', () => {
  expect([...VERIFIED_CONFIGURATIONS]).toEqual([[KEY, MEASURED]]);
  expect(Object.isFrozen(VERIFIED_CONFIGURATIONS.get(KEY))).toBe(true);
});

it('keys the measured configuration to the revisions this branch pins', () => {
  expect(LLAMA_DARWIN_ARM64_RELEASE.revision).toBe(LLAMA);
  expect(QWEN35_MODEL_PACK.revision).toBe(PACK);
  expect(QWEN4_MODEL_PACK.revision).not.toBe(PACK);
});

// Replaces "qualifies the measured Mac16,9": the match only adds a badge
// and the measured device.
it('marks the measured Mac16,9 on Darwin 25.6.0 verified with its device', () => {
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK)).toEqual({
    device: 'MTL0',
    contextTokens: 32_768,
    ...QWEN35,
    verdict: 'comfortable',
    verified: true,
  });
  host.free = QWEN35.minimumAvailableMemoryBytes;
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK)).toMatchObject({
    verified: true,
  });
});

// Replaces "refuses every near miss of the admitted host": a near miss now
// gets the offer with general defaults and no badge.
it('offers every other Apple silicon Mac with general defaults and no badge', () => {
  const general = {
    contextTokens: 32_768,
    ...QWEN35,
    verdict: 'comfortable',
    verified: false,
  };
  const check = () => qualifiedLlamaSettings(QWEN35_MODEL_PACK);
  for (const change of [
    { release: '25.6.1' },
    { release: '25.5.0' },
    { model: 'Mac16,8' },
    { model: 'Mac16,90' },
    { model: 'Mac14,2', total: 16 * GIB },
  ]) {
    Object.assign(host, change);
    expect(check()).toEqual(general);
    Object.assign(host, { model: 'Mac16,9', release: '25.6.0', total: TOTAL });
  }
  // Same model and OS but a different memory size is not the measured machine.
  host.total = 32 * GIB;
  expect(check()).toEqual(general);
  host.total = TOTAL;

  host.free = QWEN35.minimumAvailableMemoryBytes - 1;
  expect(check()).toBe('insufficient-memory');
  host.free = 'unreadable';
  expect(check()).toBe('memory-unreadable');
  host.free = FREE;

  setProcess('darwin', 'x64');
  expect(check()).toBe('unsupported-platform');
  setProcess('linux', 'arm64');
  expect(check()).toBe('unsupported-platform');
  setProcess('win32', 'x64');
  expect(check()).toBe('unsupported-platform');
});

it('loses only the badge when the hardware model cannot be read', async () => {
  const { execFileSync } = await import('node:child_process');
  vi.mocked(execFileSync).mockImplementationOnce(() => {
    throw new Error('no sysctl');
  });
  const settings = qualifiedLlamaSettings(QWEN35_MODEL_PACK);
  expect(settings).toMatchObject({ verified: false });
  expect(settings).not.toHaveProperty('device');
});

// Replaces "refuses the same pack name at a different pinned revision" and
// "refuses a different llama runtime or pack revision": other revisions are
// offered, unverified.
it('offers other runtime or pack revisions without the badge', () => {
  expect(
    qualifiedLlamaSettings({ ...QWEN35_MODEL_PACK, revision: '0'.repeat(40) }),
  ).toMatchObject({ verified: false });
  const tail = 'Mac16,9:25.6.0';
  const other = '0'.repeat(40);
  for (const key of [
    `${other}:${PACK}:${tail}`,
    `${LLAMA}:${other}:${tail}`,
    `${LLAMA}:${QWEN4_MODEL_PACK.revision}:${tail}`,
    `${LLAMA}:${PACK}:Mac16,9`,
  ]) {
    expect(
      checkHost(
        'darwin',
        'arm64',
        TOTAL,
        FREE,
        () => key,
        VERIFIED_CONFIGURATIONS,
        QWEN35_MODEL_PACK,
      ),
    ).toMatchObject({ verified: false });
  }
});

// Replaces "never admits the Qwen4 pack on the admitted host".
it('offers Qwen4 on 64 GiB as tight and refuses it on 32 GiB as too large', () => {
  host.free = 32 * GIB;
  expect(qualifiedLlamaSettings(QWEN4_MODEL_PACK)).toMatchObject({
    verdict: 'tight',
    verified: false,
  });
  expect(qualifiedLlamaSettings()).toMatchObject({ verdict: 'tight' });
  host.free = FREE;
  // Below half the estimate free right now: a momentary shortage.
  expect(qualifiedLlamaSettings(QWEN4_MODEL_PACK)).toBe('insufficient-memory');
  host.total = 32 * GIB;
  expect(qualifiedLlamaSettings(QWEN4_MODEL_PACK, 'host')).toBe(
    'insufficient-memory',
  );
});

it('checks the available-memory floor only in the start scope', () => {
  host.free = 1;
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host')).toMatchObject(
    QWEN35,
  );
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'start')).toBe(
    'insufficient-memory',
  );
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK)).toBe('insufficient-memory');
  expect(llamaAvailableMemoryShortfall(QWEN35_MODEL_PACK)).toBe(
    'insufficient-memory',
  );
  host.free = 'unreadable';
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host')).toMatchObject(
    QWEN35,
  );
  expect(llamaAvailableMemoryShortfall(QWEN35_MODEL_PACK)).toBe(
    'memory-unreadable',
  );
  host.free = FREE;
  expect(llamaAvailableMemoryShortfall(QWEN35_MODEL_PACK)).toBe(undefined);
  // Too large in total holds in both scopes and is not a momentary shortfall.
  host.total = 4 * GIB;
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host')).toBe(
    'insufficient-memory',
  );
  host.free = 1;
  expect(llamaAvailableMemoryShortfall(QWEN35_MODEL_PACK)).toBe(undefined);
});

// Replaces "names low total memory, an unqualified host and a missing
// runtime apart for the bank": there is no unqualified host any more.
it('names a too-large pack and a missing runtime apart for the bank', async () => {
  const { checkManagedLlamaRuntime } = await import('./index.js');
  const check = () =>
    checkManagedLlamaRuntime('/does/not/exist', {
      modelId: QWEN35_MODEL_PACK.target.id,
    });
  // Runtime files absent; a low available reading is not consulted here (it
  // gates offers and start, not status).
  host.free = 1;
  expect(await check()).toBe('runtime-unavailable');
  host.free = FREE;
  host.model = 'Mac16,8';
  expect(await check()).toBe('runtime-unavailable');
  host.total = 4 * GIB;
  expect(await check()).toBe('insufficient-memory');
  host.total = TOTAL;
  setProcess('linux', 'arm64');
  expect(await check()).toBe('unsupported-backend');
});

it('discloses the fit, the estimate and the machine figures per pack', () => {
  const disk = { freeBytes: 100e9, requiredBytes: 3_413_361_504 };
  expect(llamaPackFit(QWEN35_MODEL_PACK, disk)).toEqual({
    verdict: 'comfortable',
    estimatedBytes: 5_436_609_114,
    requiredBytes: QWEN35.minimumMemoryBytes,
    availableFloorBytes: QWEN35.minimumAvailableMemoryBytes,
    contextTokens: 32_768,
    totalMemoryBytes: TOTAL,
    availableMemoryBytes: FREE,
    freeDiskBytes: disk.freeBytes,
    requiredDiskBytes: disk.requiredBytes,
    verified: true,
  });
  host.model = 'Mac16,8';
  host.free = 'unreadable';
  expect(llamaPackFit(QWEN35_MODEL_PACK, disk)).toMatchObject({
    availableMemoryBytes: null,
  });
  expect(llamaPackFit(QWEN35_MODEL_PACK, disk)).not.toHaveProperty('verified');
  host.total = 32 * GIB;
  expect(llamaPackFit(QWEN4_MODEL_PACK, disk)).toMatchObject({
    verdict: 'too-large',
  });
  setProcess('linux', 'x64');
  expect(llamaPackFit(QWEN35_MODEL_PACK, disk)).toBeUndefined();
});

it('charges vision for the projector and keeps text-only measurements separate', () => {
  const text = qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host');
  const vision = qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host', true);
  if (typeof text === 'string' || typeof vision === 'string')
    throw new Error('unexpected refusal');
  expect(text.verified).toBe(true);
  expect(vision.verified).toBe(false);
  expect(vision.minimumMemoryBytes).toBeGreaterThan(text.minimumMemoryBytes);
  host.free = text.minimumAvailableMemoryBytes;
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK)).toEqual(text);
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'start', true)).toBe(
    'insufficient-memory',
  );
  host.total = QWEN35_MODEL_PACK.requirements.minimumMemoryBytes;
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host', true)).toBe(
    'insufficient-memory',
  );
});
