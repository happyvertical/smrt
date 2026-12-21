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
  QUALIFIED_HOSTS,
  qualifiedLlamaSettings,
} = await import('./qualification.js');

const LLAMA = 'fac2b1567e5ad734819fb2d30287d7e64721255d';
const PACK = 'e87f176479d0855a907a41277aca2f8ee7a09523';
const KEY = `${LLAMA}:${PACK}:Mac16,9:25.6.0`;
const PROFILE = {
  device: 'MTL0',
  contextTokens: 8192,
  minimumMemoryBytes: 68_719_476_736,
  minimumAvailableMemoryBytes: 2_147_483_648,
};
const TOTAL = 68_719_476_736;
const FREE = 4 * 1024 ** 3;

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

it('admits exactly one host: update this test deliberately to add another', () => {
  expect([...QUALIFIED_HOSTS]).toEqual([[KEY, PROFILE]]);
  expect(Object.isFrozen(QUALIFIED_HOSTS.get(KEY))).toBe(true);
});

it('keys the admission to the revisions this branch pins', () => {
  expect(LLAMA_DARWIN_ARM64_RELEASE.revision).toBe(LLAMA);
  expect(QWEN35_MODEL_PACK.revision).toBe(PACK);
  expect(QWEN4_MODEL_PACK.revision).not.toBe(PACK);
});

it('qualifies the measured Mac16,9 on Darwin 25.6.0 for the Qwen3.5 pack', () => {
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK)).toEqual(PROFILE);
  host.free = PROFILE.minimumAvailableMemoryBytes;
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK)).toEqual(PROFILE);
});

it('refuses every near miss of the admitted host', () => {
  const check = () => qualifiedLlamaSettings(QWEN35_MODEL_PACK);

  host.release = '25.6.1';
  expect(check()).toBe('runtime-unavailable');
  host.release = '25.5.0';
  expect(check()).toBe('runtime-unavailable');
  host.release = '25.6.0';

  host.model = 'Mac16,8';
  expect(check()).toBe('runtime-unavailable');
  host.model = 'Mac16,90';
  expect(check()).toBe('runtime-unavailable');
  host.model = 'Mac16,9';

  host.total = TOTAL - 1;
  expect(check()).toBe('insufficient-memory');
  host.total = 32 * 1024 ** 3;
  expect(check()).toBe('insufficient-memory');
  host.total = TOTAL;

  host.free = PROFILE.minimumAvailableMemoryBytes - 1;
  expect(check()).toBe('insufficient-memory');
  host.free = 'unreadable';
  expect(check()).toBe('memory-unreadable');
  host.free = FREE;

  setProcess('darwin', 'x64');
  expect(check()).toBe('unsupported-platform');
  setProcess('linux', 'arm64');
  expect(check()).toBe('unsupported-platform');
  setProcess('darwin', 'arm64');

  expect(check()).toEqual(PROFILE);
});

it('refuses the same pack name at a different pinned revision', () => {
  expect(
    qualifiedLlamaSettings({ ...QWEN35_MODEL_PACK, revision: '0'.repeat(40) }),
  ).toBe('runtime-unavailable');
});

it('never admits the Qwen4 pack on the admitted host', () => {
  expect(qualifiedLlamaSettings()).toBe('runtime-unavailable');
  expect(qualifiedLlamaSettings(QWEN4_MODEL_PACK)).toBe('runtime-unavailable');
});

it('refuses a different llama runtime or pack revision for the same host', () => {
  const tail = 'Mac16,9:25.6.0';
  const other = '0'.repeat(40);
  for (const key of [
    `${other}:${PACK}:${tail}`,
    `${LLAMA}:${other}:${tail}`,
    `${LLAMA}:${QWEN4_MODEL_PACK.revision}:${tail}`,
    `${LLAMA}:${PACK}:Mac16,9`,
    `${LLAMA}:${PACK}:Mac16,9:25.6`,
  ]) {
    expect(
      checkHost(
        'darwin',
        'arm64',
        TOTAL,
        FREE,
        () => key,
        QUALIFIED_HOSTS,
        QWEN35_MODEL_PACK,
      ),
    ).toBe('runtime-unavailable');
  }
});

it('checks the available-memory floor only in the start scope', () => {
  host.free = 1;
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host')).toEqual(PROFILE);
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'start')).toBe(
    'insufficient-memory',
  );
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK)).toBe('insufficient-memory');
  expect(llamaAvailableMemoryShortfall(QWEN35_MODEL_PACK)).toBe(
    'insufficient-memory',
  );
  host.free = 'unreadable';
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host')).toEqual(PROFILE);
  expect(llamaAvailableMemoryShortfall(QWEN35_MODEL_PACK)).toBe(
    'memory-unreadable',
  );
  host.free = FREE;
  expect(llamaAvailableMemoryShortfall(QWEN35_MODEL_PACK)).toBe(undefined);
  // The total-memory floor and the host key hold in both scopes.
  host.total = TOTAL - 1;
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host')).toBe(
    'insufficient-memory',
  );
  expect(llamaAvailableMemoryShortfall(QWEN35_MODEL_PACK)).toBe(undefined);
  host.total = TOTAL;
  host.model = 'Mac16,8';
  host.free = 1;
  expect(qualifiedLlamaSettings(QWEN35_MODEL_PACK, 'host')).toBe(
    'runtime-unavailable',
  );
  // Not qualified at all is not a memory shortfall.
  expect(llamaAvailableMemoryShortfall(QWEN35_MODEL_PACK)).toBe(undefined);
});

it('names low total memory, an unqualified host and a missing runtime apart for the bank', async () => {
  const { checkManagedLlamaRuntime } = await import('./index.js');
  const check = () =>
    checkManagedLlamaRuntime('/does/not/exist', {
      modelId: QWEN35_MODEL_PACK.target.id,
    });
  // Qualified host, runtime files absent; a low available reading is not
  // consulted here (it gates offers and start, not status).
  host.free = 1;
  expect(await check()).toBe('runtime-unavailable');
  host.free = FREE;
  host.total = TOTAL - 1;
  expect(await check()).toBe('insufficient-memory');
  host.total = TOTAL;
  host.model = 'Mac16,8';
  expect(await check()).toBe('runtime-unavailable');
  setProcess('linux', 'arm64');
  expect(await check()).toBe('unsupported-backend');
});
