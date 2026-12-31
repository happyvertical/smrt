// Which worker an app host boots from, in one place (#6349). The engine host
// and the shell host (whose adapter-node build inlines its own engine copy)
// both resolve through `selectWorker`, so the two cannot diverge.
//
// SMRT_APP_SHELL_WORKER:
//   unset | source  the compiled/source worker (today's default)
//   bundle          the split bundle, STRICT: refused when missing or invalid
//   auto            the bundle only if it validates, else the source worker
//                   with a recorded reason
// A host-supplied `workerUrl` always wins (the callers handle that).
//
// Validation runs ONCE per process, lazily at the first selection, and is
// memoized (process-wide, so inlined engine copies share it).
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EngineError } from './errors.ts';
import {
  sha256,
  WORKER_BUNDLE_INPUT,
  WORKER_BUNDLE_MANIFEST,
  type WorkerBundlePackage,
  workerBundleInputDigest,
} from './worker-bundle-recipe.ts';

export type WorkerMode = 'bundle' | 'source';
/** Why an `auto` bundle was not used (or a strict `bundle` was refused). */
export type WorkerFallbackReason =
  | 'missing'
  | 'manifest-invalid'
  | 'version-mismatch'
  | 'digest-mismatch';
export type WorkerSelectionReason =
  | WorkerFallbackReason
  | 'default' // env unset: the source worker
  | 'requested' // env asked for it (`source`, or a valid strict `bundle`)
  | 'verified' // `auto` and the bundle validated
  | 'host-supplied'; // the host passed its own workerUrl

/** What a host decided, for logs, the health payload and tests. */
export interface WorkerModeInfo {
  mode: WorkerMode;
  reason: WorkerSelectionReason;
}
export interface WorkerSelection extends WorkerModeInfo {
  url: URL | string;
}
export type WorkerBundleCheck =
  | { ok: true }
  | { ok: false; reason: WorkerFallbackReason };

/**
 * The split worker bundle (`tools/bundle-worker.mjs`, #5213): next to the
 * compiled engine or in the source tree (tests). Absent until built.
 * It is the package's `worker-bundle/`, outside `dist/`: never published.
 * A host whose engine copy is inlined in its own build passes `near`, the
 * published `engine/worker` URL, to find the package's `dist/`.
 */
export function bundledWorkerUrl(
  near: URL | string = import.meta.url,
): URL | null {
  const u = new URL('../../worker-bundle/app-worker.js', near);
  return existsSync(fileURLToPath(u)) ? u : null;
}

/** `SMRT_APP_SHELL_WORKER=bundle` (strict) selects the bundled worker. */
export function wantsBundledWorker(): boolean {
  return process.env.SMRT_APP_SHELL_WORKER === 'bundle';
}

/**
 * Validate a bundle: its manifest parses, names this package's version, the
 * entry output still has its recorded digest, and the compiled worker it was
 * built from (`dist/engine/app-worker.js`) still has the recorded input digest.
 * `inputDigest` must equal the digest of the recorded `inputs` map (a pure
 * computation, no file reads). The other `inputs` entries are informational:
 * the bundle is self-contained at run time, so re-hashing every bundled
 * `dist/` file at boot would cost I/O for files the worker never loads (and a
 * product's pruned tree need not keep them).
 * Pure and unmemoized; {@link selectWorker} memoizes it per process.
 */
export function checkWorkerBundle(entry: URL): WorkerBundleCheck {
  const file = fileURLToPath(entry);
  if (!existsSync(file)) return { ok: false, reason: 'missing' };
  const dir = dirname(file);
  const root = dirname(dir);
  let m: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(dir, WORKER_BUNDLE_MANIFEST), 'utf8'),
    );
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('not an object');
    m = parsed as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'manifest-invalid' };
  }
  const isDigests = (v: unknown): v is Record<string, string> =>
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.values(v).every((x) => typeof x === 'string');
  const { outputs, inputs } = m;
  if (
    m.schema !== 1 ||
    typeof m.appShellVersion !== 'string' ||
    typeof m.entry !== 'string' ||
    m.entry !== basename(m.entry) ||
    m.entry !== basename(file) ||
    !isDigests(outputs) ||
    !isDigests(inputs) ||
    typeof m.inputDigest !== 'string' ||
    m.inputDigest !== workerBundleInputDigest(inputs)
  )
    return { ok: false, reason: 'manifest-invalid' };
  let version: unknown;
  try {
    version = (
      JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
        version?: unknown;
      }
    ).version;
  } catch {
    version = undefined;
  }
  if (version !== m.appShellVersion)
    return { ok: false, reason: 'version-mismatch' };
  const digestOf = (path: string): string | null => {
    try {
      return sha256(readFileSync(path));
    } catch {
      return null;
    }
  };
  const recordedEntry = outputs[m.entry];
  if (!recordedEntry || digestOf(file) !== recordedEntry)
    return { ok: false, reason: 'digest-mismatch' };
  const recordedInput = inputs[WORKER_BUNDLE_INPUT];
  if (
    !recordedInput ||
    digestOf(join(root, WORKER_BUNDLE_INPUT)) !== recordedInput
  )
    return { ok: false, reason: 'digest-mismatch' };
  return { ok: true };
}

/** A package's modules in a bundle: its version and each module's file URL. */
export interface PackedPackage {
  version: string;
  /** Package-relative module file (`dist/index.js`) to the bundled file's URL. */
  modules: Record<string, string>;
}

/**
 * The SMRT packages whose modules travel in the bundle `entry` belongs to
 * (`packages` in its manifest), by package name: empty for a bundle of the
 * engine alone, or one whose record of them cannot be trusted. Each module
 * names a file of the bundle's own folder whose bytes still have the digest
 * the build recorded; a package with one that does not is left out whole, so
 * its recipes are refused, not half loaded.
 */
export function packedPackages(
  entry: URL | string,
): Record<string, PackedPackage> {
  const out: Record<string, PackedPackage> = {};
  let dir: string;
  let m: { outputs?: unknown; packages?: unknown };
  try {
    dir = dirname(fileURLToPath(entry));
    m = JSON.parse(readFileSync(join(dir, WORKER_BUNDLE_MANIFEST), 'utf8'));
  } catch {
    return out;
  }
  const outputs = m?.outputs as Record<string, unknown> | undefined;
  if (!outputs || !m.packages || typeof m.packages !== 'object') return out;
  for (const [name, value] of Object.entries(
    m.packages as Record<string, Partial<WorkerBundlePackage>>,
  )) {
    if (
      typeof value?.version !== 'string' ||
      !value.modules ||
      typeof value.modules !== 'object'
    )
      continue;
    const modules: Record<string, string> = {};
    let whole = true;
    for (const [file, output] of Object.entries(value.modules)) {
      let digest: string | null = null;
      if (typeof output === 'string' && output === basename(output))
        try {
          digest = sha256(readFileSync(join(dir, output)));
        } catch {
          digest = null;
        }
      if (digest === null || outputs[output as string] !== digest) {
        whole = false;
        break;
      }
      modules[file] = pathToFileURL(join(dir, output as string)).href;
    }
    if (whole) out[name] = { version: value.version, modules };
  }
  return out;
}

interface ProcessState {
  checks: Map<string, WorkerBundleCheck>;
  checksRun: number;
  logged: boolean;
}
const STATE_KEY = Symbol.for('@happyvertical/smrt-app-shell/worker-select');
function state(): ProcessState {
  const g = globalThis as { [STATE_KEY]?: ProcessState };
  g[STATE_KEY] ??= { checks: new Map(), checksRun: 0, logged: false };
  return g[STATE_KEY];
}

/** How many bundle validations ran in this process (tests). */
export function workerBundleChecksRun(): number {
  return state().checksRun;
}
/** Forget the memoized checks and the one-time log line (tests only). */
export function resetWorkerSelection(): void {
  const s = state();
  s.checks.clear();
  s.checksRun = 0;
  s.logged = false;
}

function memoizedCheck(entry: URL): WorkerBundleCheck {
  const s = state();
  let r = s.checks.get(entry.href);
  if (!r) {
    r = checkWorkerBundle(entry);
    s.checksRun++;
    s.checks.set(entry.href, r);
  }
  return r;
}

export interface SelectWorkerOptions {
  /**
   * Where to look for the package's `worker-bundle/`, in order; each is a URL
   * inside the package (default: this module). A thunk may throw: it is
   * skipped (an unresolvable package URL).
   */
  near?: ReadonlyArray<URL | string | (() => URL | string)>;
  /** The source worker, used by `source` and by an `auto` fallback. */
  source: () => URL | string;
  /** Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
}

function logOnce(info: WorkerModeInfo): void {
  const s = state();
  if (s.logged) return;
  s.logged = true;
  try {
    process.stderr.write(
      `app-shell worker mode=${info.mode} reason=${info.reason}\n`,
    );
  } catch {
    // Logging never fails a boot.
  }
}

/** Pick the worker per the mode above. Throws `refused` for a bad strict `bundle`. */
export function selectWorker(opts: SelectWorkerOptions): WorkerSelection {
  const raw = (opts.env ?? process.env).SMRT_APP_SHELL_WORKER;
  const done = (sel: WorkerSelection): WorkerSelection => {
    logOnce(sel);
    return sel;
  };
  if (raw !== 'bundle' && raw !== 'auto')
    return done({
      mode: 'source',
      reason: raw === 'source' ? 'requested' : 'default',
      url: opts.source(),
    });
  let bundle: URL | null = null;
  const candidates = opts.near ?? [import.meta.url];
  for (const n of candidates) {
    try {
      bundle = bundledWorkerUrl(typeof n === 'function' ? n() : n);
    } catch {
      bundle = null;
    }
    if (bundle) break;
  }
  const check: WorkerBundleCheck = bundle
    ? memoizedCheck(bundle)
    : { ok: false, reason: 'missing' };
  if (check.ok && bundle)
    return done({
      mode: 'bundle',
      reason: raw === 'auto' ? 'verified' : 'requested',
      url: bundle,
    });
  const reason = check.ok ? 'missing' : check.reason;
  if (raw === 'bundle') {
    // Strict: say it on the line too, then refuse.
    logOnce({ mode: 'source', reason });
    throw new EngineError(
      reason === 'missing'
        ? 'SMRT_APP_SHELL_WORKER=bundle but the worker bundle is not built (run the package build)'
        : `SMRT_APP_SHELL_WORKER=bundle but the worker bundle is not valid (${reason}); rebuild it with the package build`,
      'refused',
    );
  }
  return done({ mode: 'source', reason, url: opts.source() });
}

/** The mode of a host that was given its own `workerUrl`. */
export function suppliedWorkerMode(url: URL | string): WorkerModeInfo {
  const text = typeof url === 'string' ? url : url.href;
  return {
    mode: /[\\/]worker-bundle[\\/]/.test(text) ? 'bundle' : 'source',
    reason: 'host-supplied',
  };
}
