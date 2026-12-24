import { execFileSync } from 'node:child_process';
import { freemem, totalmem } from 'node:os';

/**
 * Memory the OS can hand to a new process now, in bytes, or `'unreadable'`.
 * Callers treat `'unreadable'` as insufficient: the reading fails closed.
 */
export type AvailableMemoryReading = number | 'unreadable';

// vm_stat prints about 1.3 KiB; anything far larger is not its output.
const MAX_VM_STAT_BYTES = 16 * 1024;
const CACHE_MS = 5000;
// The four counters macOS treats as reclaimable without paging anything out.
// This matches what libuv's uv_get_available_memory() reports on Darwin
// (Node 26.15 / libuv 1.52.1, measured equal to the byte), but the packaged
// sidecar pins an older Node, so read the counters directly.
const RECLAIMABLE = ['free', 'inactive', 'speculative', 'purgeable'] as const;

/**
 * Parse `/usr/bin/vm_stat` output into free + inactive + speculative +
 * purgeable pages times the reported page size. Returns `undefined` for
 * anything that is not exactly the expected shape: a missing or duplicated
 * counter, a non-integer, an unusual page size, or oversized output.
 */
export function parseVmStatAvailableBytes(output: string): number | undefined {
  if (typeof output !== 'string' || output.length > MAX_VM_STAT_BYTES) return;
  const lines = output.split('\n');
  const header =
    /^Mach Virtual Memory Statistics: \(page size of (\d{1,6}) bytes\)$/.exec(
      lines[0]?.trim() ?? '',
    );
  if (!header) return;
  const pageSize = Number(header[1]);
  // Apple silicon uses 16 KiB pages, Intel 4 KiB; both are powers of two.
  if (pageSize < 4096 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0)
    return;
  const counts = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const match = /^Pages ([a-z][a-z ]{0,40}):\s+(\d{1,15})\.$/.exec(
      line.trim(),
    );
    if (!match) continue;
    if (counts.has(match[1])) return;
    counts.set(match[1], Number(match[2]));
  }
  let pages = 0;
  for (const name of RECLAIMABLE) {
    const count = counts.get(name);
    if (count === undefined || !Number.isSafeInteger(count)) return;
    pages += count;
  }
  const bytes = pages * pageSize;
  return Number.isSafeInteger(bytes) ? bytes : undefined;
}

export interface AvailableMemorySeams {
  platform: NodeJS.Platform;
  totalBytes: number;
  now(): number;
  /** Runs the fixed `/usr/bin/vm_stat` with no arguments; may throw. */
  vmStat(): string;
  freemem(): number;
}

function runVmStat(): string {
  // Fixed absolute binary, no arguments, no shell, empty environment, a short
  // timeout and a bounded buffer: there is no injection surface.
  return execFileSync('/usr/bin/vm_stat', [], {
    encoding: 'utf8',
    timeout: 1000,
    maxBuffer: MAX_VM_STAT_BYTES,
    env: {},
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/**
 * One reading without caching. On macOS `os.freemem()` counts only pages that
 * are free right now and excludes inactive, speculative and purgeable pages
 * the kernel reclaims on demand, so it swings by gigabytes on an idle Mac.
 * Darwin therefore reads vm_stat; other platforms keep `os.freemem()`.
 */
export function measureAvailableMemory(
  seams: AvailableMemorySeams,
): AvailableMemoryReading {
  if (seams.platform !== 'darwin') {
    const free = seams.freemem();
    return Number.isSafeInteger(free) && free >= 0 ? free : 'unreadable';
  }
  let bytes: number | undefined;
  try {
    bytes = parseVmStatAvailableBytes(seams.vmStat());
  } catch {
    return 'unreadable';
  }
  // A reading above physical memory is not a reading.
  if (bytes === undefined || bytes > seams.totalBytes) return 'unreadable';
  return bytes;
}

let cached: { at: number; value: AvailableMemoryReading } | undefined;

/**
 * Cached for a few seconds so status polls do not spawn a process each time.
 * An unreadable result is cached too, so a failing vm_stat is not re-run on
 * every poll; it still fails closed.
 */
export function readAvailableMemory(
  seams: AvailableMemorySeams = {
    platform: process.platform,
    totalBytes: totalmem(),
    now: Date.now,
    vmStat: runVmStat,
    freemem,
  },
): AvailableMemoryReading {
  const at = seams.now();
  if (cached && at >= cached.at && at - cached.at < CACHE_MS)
    return cached.value;
  const value = measureAvailableMemory(seams);
  cached = { at, value };
  return value;
}

/** Test-only: forget the cached reading. */
export function resetAvailableMemoryCache(): void {
  cached = undefined;
}
