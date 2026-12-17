#!/usr/bin/env node
// Worker boot and memory bench for app-shell app workers (#6349, #6350).
//
// Measures, per worker mode (`source` = the default `dist/engine/app-worker.js`
// graph, `bundle` = the esbuild split bundle from `tools/bundle-worker.mjs`):
//   - boot: spawn -> `ready`, median and p90 over --runs boots (after
//     --warmup throwaway boots), each on a fresh data dir. Split into the
//     worker's own `bootMs` (register/schema/SQLite) and the rest
//     (thread start + module load), plus the host load average.
//   - heap: `v8.getHeapStatistics()` of the worker's own isolate at ready
//     (`Worker#getHeapStatistics()`; used_heap_size, total_heap_size,
//     external_memory), for the first worker and the mean of all of them.
//   - process cost: RSS delta after 1, 5 and 10 workers, and per worker.
//   - memory returned: RSS after every worker is closed vs the baseline.
//
// Run it against a built package (`pnpm build`, which also builds the bundle)
// with plain `node` (no tsx loader). An empty app, a bare AppHost and SQLite
// in-process only; no containers.
//
//   node tools/bench-worker-boot.mjs [--modes source,bundle] [--runs 30]
//        [--warmup 3] [--young-mb N] [--old-mb N] [--node <path>] [--json]
//
//   --node <path>   run the measurements under another node binary (for
//                   example a pointer-compression build); the report names
//                   the binary's version and whether it is compressed.
//   --young-mb N    worker young-generation cap in MiB (default: the host's
//                   own default); `--young-mb 0` leaves V8's own sizing.
//   --old-mb N      worker old-generation cap in MiB.
//
// Each mode runs its boot timings and its memory series in separate child
// processes, so one never inherits the other's allocator high-water.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getHeapStatistics } from 'node:v8';
import { parseArgs } from 'node:util';

const self = fileURLToPath(import.meta.url);
const root = join(dirname(self), '..');
const MIB = 1048576;
const mib = (n) => Math.round((n / MIB) * 10) / 10;
const rssMib = () => process.memoryUsage.rss() / MIB;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { values: opt } = parseArgs({
  options: {
    modes: { type: 'string', default: 'source,bundle' },
    runs: { type: 'string', default: '30' },
    warmup: { type: 'string', default: '3' },
    'young-mb': { type: 'string' },
    'old-mb': { type: 'string' },
    node: { type: 'string' },
    json: { type: 'boolean', default: false },
    child: { type: 'string' },
    mode: { type: 'string' },
  },
});

const num = (v, name) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name}: a whole number`);
  return n;
};
const runs = num(opt.runs, 'runs');
const warmup = num(opt.warmup, 'warmup');
const youngMb = num(opt['young-mb'], 'young-mb');
const oldMb = num(opt['old-mb'], 'old-mb');

function percentile(xs, p) {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}
const median = (xs) => percentile(xs, 50);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const stat = (xs) => ({
  median: round(median(xs)),
  p90: round(percentile(xs, 90)),
});
function round(n) {
  return n === null ? null : Math.round(n * 10) / 10;
}

// ---------------------------------------------------------------- child ----

async function loadEngine(mode) {
  // The engine reads this when it picks a worker URL; `source` must not see it.
  if (mode === 'bundle') process.env.SMRT_APP_SHELL_WORKER = 'bundle';
  else delete process.env.SMRT_APP_SHELL_WORKER;
  return import(join(root, 'dist/engine/index.js'));
}

function workerLimits() {
  const l = {};
  if (youngMb !== undefined) l.youngMb = youngMb === 0 ? null : youngMb;
  if (oldMb !== undefined) l.oldMb = oldMb;
  return Object.keys(l).length ? l : undefined;
}

async function openOne(engine, dirs) {
  const dir = mkdtempSync(join(tmpdir(), 'bench-worker-'));
  dirs.push(dir);
  const limits = workerLimits();
  const t = performance.now();
  const host = await engine.AppHost.open(dir, {
    store: new engine.MemoryVersionStore(),
    ...(limits ? { workerLimits: limits } : {}),
  });
  const total = performance.now() - t;
  // The host keeps its running worker handle in a private field.
  const handle = host.app;
  const info = await handle.ready;
  return { host, handle, total, bootMs: info.bootMs ?? 0 };
}

async function childBoot(mode) {
  const engine = await loadEngine(mode);
  const dirs = [];
  const total = [];
  const startImport = [];
  const bootMs = [];
  try {
    for (let i = 0; i < warmup + runs; i++) {
      const r = await openOne(engine, dirs);
      await r.host.close();
      if (i < warmup) continue;
      total.push(r.total);
      bootMs.push(r.bootMs);
      startImport.push(r.total - r.bootMs);
    }
  } finally {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
  return {
    runs,
    warmup,
    loadavg: loadavg().map((x) => Math.round(x * 100) / 100),
    totalMs: stat(total),
    startImportMs: stat(startImport),
    bootMs: stat(bootMs),
  };
}

async function childMem(mode) {
  const engine = await loadEngine(mode);
  const dirs = [];
  const hosts = [];
  const heaps = [];
  const settle = async () => {
    await sleep(300);
    globalThis.gc?.();
    await sleep(100);
  };
  try {
    // The engine's own modules are loaded; no worker has run yet, so the
    // baseline is the host process the workers are added to.
    await settle();
    const baseline = rssMib();
    const rssAt = {};
    for (let n = 1; n <= 10; n++) {
      const r = await openOne(engine, dirs);
      hosts.push(r.host);
      await sleep(200);
      const s = await r.handle.worker.getHeapStatistics();
      heaps.push({
        used: s.used_heap_size,
        total: s.total_heap_size,
        external: s.external_memory,
      });
      if (n === 1 || n === 5 || n === 10) {
        await settle();
        const delta = rssMib() - baseline;
        rssAt[n] = { deltaMiB: round(delta), perWorkerMiB: round(delta / n) };
      }
    }
    const main = getHeapStatistics();
    const peak = rssMib();
    for (const h of hosts) await h.close();
    await settle();
    await sleep(1000);
    globalThis.gc?.();
    const after = rssMib();
    const h1 = heaps[0];
    const heapMiB = (h) => ({
      used: mib(h.used),
      total: mib(h.total),
      external: mib(h.external),
    });
    return {
      baselineRssMiB: round(baseline),
      peakRssMiB: round(peak),
      afterCloseRssMiB: round(after),
      returnedMiB: round(peak - after),
      afterCloseOverBaselineMiB: round(after - baseline),
      rssAt,
      workerHeapMiB: {
        first: heapMiB(h1),
        mean: heapMiB({
          used: mean(heaps.map((h) => h.used)),
          total: mean(heaps.map((h) => h.total)),
          external: mean(heaps.map((h) => h.external)),
        }),
      },
      mainHeapUsedMiB: mib(main.used_heap_size),
    };
  } finally {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
}

if (opt.child) {
  const mode = opt.mode;
  const result =
    opt.child === 'boot' ? await childBoot(mode) : await childMem(mode);
  process.stdout.write(`\n@@RESULT@@${JSON.stringify(result)}\n`);
  process.exit(0);
}

// --------------------------------------------------------------- parent ----

const modes = opt.modes.split(',').map((m) => m.trim());
for (const m of modes)
  if (m !== 'source' && m !== 'bundle')
    throw new Error(`--modes: source and/or bundle, not "${m}"`);

const nodeBin = opt.node ?? process.execPath;

function runChild(kind, mode) {
  const args = [
    '--expose-gc',
    self,
    `--child=${kind}`,
    `--mode=${mode}`,
    `--runs=${runs}`,
    `--warmup=${warmup}`,
    ...(youngMb === undefined ? [] : [`--young-mb=${youngMb}`]),
    ...(oldMb === undefined ? [] : [`--old-mb=${oldMb}`]),
  ];
  const r = spawnSync(nodeBin, args, {
    encoding: 'utf8',
    maxBuffer: 64 * MIB,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const line = r.stdout.split('\n').find((l) => l.startsWith('@@RESULT@@'));
  if (r.status !== 0 || !line)
    throw new Error(`${kind} child for ${mode} failed (exit ${r.status})`);
  return JSON.parse(line.slice('@@RESULT@@'.length));
}

const nodeInfo = JSON.parse(
  spawnSync(
    nodeBin,
    [
      '-p',
      'JSON.stringify({version:process.version,arch:process.arch,pointerCompression:!!process.config.variables.v8_enable_pointer_compression})',
    ],
    { encoding: 'utf8' },
  ).stdout,
);

const report = {
  node: { bin: nodeBin, ...nodeInfo },
  limits: {
    youngMb: youngMb === undefined ? 'host default' : youngMb || 'V8 default',
    oldMb: oldMb ?? 'host default',
  },
  modes: {},
};
for (const mode of modes) {
  if (!opt.json) process.stderr.write(`[bench] ${mode}: boot...\n`);
  const boot = runChild('boot', mode);
  if (!opt.json) process.stderr.write(`[bench] ${mode}: memory...\n`);
  const mem = runChild('mem', mode);
  report.modes[mode] = { boot, mem };
}

if (opt.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const cols = modes;
  const rows = [];
  const add = (label, f) =>
    rows.push([label, ...cols.map((m) => String(f(report.modes[m])))]);
  add('boot total ms (median / p90)', (m) => `${m.boot.totalMs.median} / ${m.boot.totalMs.p90}`);
  add('  start + import ms', (m) => `${m.boot.startImportMs.median} / ${m.boot.startImportMs.p90}`);
  add('  bootMs (register/schema)', (m) => `${m.boot.bootMs.median} / ${m.boot.bootMs.p90}`);
  add('heap used MiB (first / mean)', (m) => `${m.mem.workerHeapMiB.first.used} / ${m.mem.workerHeapMiB.mean.used}`);
  add('heap total MiB (first / mean)', (m) => `${m.mem.workerHeapMiB.first.total} / ${m.mem.workerHeapMiB.mean.total}`);
  add('external MiB (first / mean)', (m) => `${m.mem.workerHeapMiB.first.external} / ${m.mem.workerHeapMiB.mean.external}`);
  for (const n of [1, 5, 10])
    add(`RSS +MiB at ${n} worker${n > 1 ? 's' : ''} (per worker)`, (m) => `+${m.mem.rssAt[n].deltaMiB} (${m.mem.rssAt[n].perWorkerMiB})`);
  add('RSS baseline MiB', (m) => m.mem.baselineRssMiB);
  add('RSS after close vs baseline MiB', (m) => `${m.mem.afterCloseRssMiB} (+${m.mem.afterCloseOverBaselineMiB}; returned ${m.mem.returnedMiB})`);
  const w0 = Math.max(...rows.map((r) => r[0].length));
  const ws = cols.map((_, i) => Math.max(cols[i].length, ...rows.map((r) => r[i + 1].length)));
  const line = (r) =>
    `${r[0].padEnd(w0)}  ${r.slice(1).map((c, i) => c.padEnd(ws[i])).join('  ')}`;
  console.log(
    `node ${report.node.version} ${report.node.arch} pointerCompression=${report.node.pointerCompression} (${report.node.bin})`,
  );
  console.log(
    `limits: young=${report.limits.youngMb} old=${report.limits.oldMb}  runs=${runs} warmup=${warmup}  loadavg=${report.modes[modes[0]].boot.loadavg.join(' ')}`,
  );
  console.log(line(['', ...cols]));
  for (const r of rows) console.log(line(r));
}
