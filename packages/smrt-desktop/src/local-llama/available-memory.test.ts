import { afterEach, expect, it, vi } from 'vitest';

const exec = vi.hoisted(() => ({
  calls: [] as unknown[][],
  impl: (): string => '',
}));
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: vi.fn((...args: unknown[]) => {
    exec.calls.push(args);
    return exec.impl();
  }),
}));

const {
  measureAvailableMemory,
  parseVmStatAvailableBytes,
  readAvailableMemory,
  resetAvailableMemoryCache,
} = await import('./available-memory.js');

// Captured from /usr/bin/vm_stat on the admitted Mac16,9 (64 GiB, Darwin
// 25.6.0) on 2026-12-21. os.freemem() at the same moment was 15.60 GiB.
const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                   941927.
Pages active:                                1125170.
Pages inactive:                              1112693.
Pages speculative:                             11098.
Pages throttled:                                   0.
Pages wired down:                             393106.
Pages purgeable:                               13679.
"Translation faults":                    16533943577.
Pages copy-on-write:                       966257577.
Pages zero filled:                        9303890168.
Pages reactivated:                         183698717.
Pages purged:                                7806043.
File-backed pages:                            626472.
Anonymous pages:                             1622489.
Pages stored in compressor:                  1436823.
Pages occupied by compressor:                 559060.
Decompressions:                            129066421.
Compressions:                              201834858.
Pageins:                                   200067815.
Pageouts:                                     404972.
Swapins:                                     2726027.
Swapouts:                                    4157967.
`;
// (941927 + 1112693 + 11098 + 13679) * 16384, about 31.73 GiB.
const VM_STAT_BYTES = 2_079_397 * 16_384;
const TOTAL = 68_719_476_736;

const seams = (
  overrides: Partial<Parameters<typeof measureAvailableMemory>[0]> = {},
) => ({
  platform: 'darwin' as NodeJS.Platform,
  totalBytes: TOTAL,
  now: () => 0,
  vmStat: () => VM_STAT,
  freemem: () => 1,
  ...overrides,
});

afterEach(() => {
  resetAvailableMemoryCache();
  exec.calls.length = 0;
  exec.impl = () => '';
});

it('sums free, inactive, speculative and purgeable pages', () => {
  expect(parseVmStatAvailableBytes(VM_STAT)).toBe(VM_STAT_BYTES);
  // Intel Macs report 4 KiB pages.
  expect(
    parseVmStatAvailableBytes(
      VM_STAT.replace('page size of 16384', 'page size of 4096'),
    ),
  ).toBe(2_079_397 * 4096);
  // CRLF and trailing whitespace are tolerated.
  expect(parseVmStatAvailableBytes(VM_STAT.replaceAll('\n', '  \r\n'))).toBe(
    VM_STAT_BYTES,
  );
});

it('refuses malformed vm_stat output', () => {
  const without = (name: string) =>
    VM_STAT.split('\n')
      .filter((line) => !line.startsWith(`Pages ${name}:`))
      .join('\n');
  for (const output of [
    '',
    'Mac16,9\n',
    VM_STAT.replace('Mach Virtual Memory Statistics', 'Memory'),
    VM_STAT.replace('page size of 16384', 'page size of 0'),
    VM_STAT.replace('page size of 16384', 'page size of 12288'),
    VM_STAT.replace('page size of 16384', 'page size of 1048576'),
    without('free'),
    without('inactive'),
    without('speculative'),
    without('purgeable'),
    VM_STAT.replace('941927.', '-941927.'),
    VM_STAT.replace('941927.', '94e1927.'),
    VM_STAT.replace('941927.', '941927'),
    VM_STAT.replace('941927.', '9999999999999999.'),
    `${VM_STAT}Pages free:                                   1.\n`,
    VM_STAT + ' '.repeat(16 * 1024),
  ]) {
    expect(parseVmStatAvailableBytes(output)).toBeUndefined();
  }
  expect(
    parseVmStatAvailableBytes(undefined as unknown as string),
  ).toBeUndefined();
});

it('fails closed when vm_stat is missing, times out or reads above total', () => {
  expect(measureAvailableMemory(seams())).toBe(VM_STAT_BYTES);
  for (const vmStat of [
    () => {
      throw Object.assign(new Error('spawnSync /usr/bin/vm_stat ETIMEDOUT'), {
        code: 'ETIMEDOUT',
      });
    },
    () => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    },
    () => 'garbage',
  ]) {
    expect(measureAvailableMemory(seams({ vmStat }))).toBe('unreadable');
  }
  expect(measureAvailableMemory(seams({ totalBytes: VM_STAT_BYTES - 1 }))).toBe(
    'unreadable',
  );
});

it('keeps os.freemem() on other platforms and never runs vm_stat there', () => {
  const vmStat = vi.fn(() => VM_STAT);
  expect(
    measureAvailableMemory(
      seams({ platform: 'linux', vmStat, freemem: () => 42 }),
    ),
  ).toBe(42);
  expect(
    measureAvailableMemory(
      seams({ platform: 'win32', vmStat, freemem: () => Number.NaN }),
    ),
  ).toBe('unreadable');
  expect(vmStat).not.toHaveBeenCalled();
});

it('runs only the fixed absolute vm_stat with no arguments, shell or environment', () => {
  if (process.platform !== 'darwin') return;
  exec.impl = () => VM_STAT;
  const reading = readAvailableMemory();
  expect(exec.calls).toHaveLength(1);
  const [file, args, options] = exec.calls[0] as [
    string,
    string[],
    Record<string, unknown>,
  ];
  expect(file).toBe('/usr/bin/vm_stat');
  expect(args).toEqual([]);
  expect(options).toMatchObject({ env: {}, timeout: 1000, maxBuffer: 16384 });
  expect(options.shell).toBeUndefined();
  // The real host's totalmem bounds the reading; the fixture fits 64 GiB.
  expect([VM_STAT_BYTES, 'unreadable']).toContain(reading);
});

it('caches a reading, including an unreadable one, for a few seconds', () => {
  let now = 1000;
  let output = VM_STAT;
  const vmStat = vi.fn(() => output);
  const current = seams({ now: () => now, vmStat });
  expect(readAvailableMemory(current)).toBe(VM_STAT_BYTES);
  output = 'garbage';
  now += 4999;
  expect(readAvailableMemory(current)).toBe(VM_STAT_BYTES);
  expect(vmStat).toHaveBeenCalledTimes(1);
  now += 1;
  expect(readAvailableMemory(current)).toBe('unreadable');
  output = VM_STAT;
  now += 1000;
  expect(readAvailableMemory(current)).toBe('unreadable');
  now += 4000;
  expect(readAvailableMemory(current)).toBe(VM_STAT_BYTES);
  // A clock that steps backwards re-reads instead of trusting the cache.
  output = 'garbage';
  now -= 10;
  expect(readAvailableMemory(current)).toBe('unreadable');
});
