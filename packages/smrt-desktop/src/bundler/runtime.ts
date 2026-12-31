/**
 * The real-machine seams of the bundler: the default filesystem, pnpm runner,
 * Node acquisition, measurement and environment. The CLI composes these; the
 * tests inject fakes instead. This is the only module that touches
 * `child_process`, `http` and `net`.
 */

import { execFile, spawn, spawnSync } from 'node:child_process';
import { promises as fsp, readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve as resolvePath, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildChildEnv } from './child-env.js';
import { BundleError } from './errors.js';
import {
  type DataDirectory,
  type MeasureChild,
  type MeasureSeams,
  measureBundle,
  type SpawnRequest,
} from './measure.js';
import { acquireNodeBinary, type NodeArchiveTransfer } from './node-dist.js';
import { nodeTreeFs, type TreeFs } from './paths.js';
import { createPnpmRunner } from './pnpm-runner.js';
import type {
  BundleSeams,
  EsbuildLike,
  WorkerBundleExternalLoad,
  WorkerBundleRequest,
  WorkerBundleResult,
} from './run.js';

/** Where downloaded Node archives are cached (untrusted, re-hashed on use). */
export function defaultNodeCacheDir(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string {
  switch (platform) {
    case 'darwin':
      return join(home, 'Library', 'Caches', 'smrt-desktop', 'node');
    case 'win32': {
      const base = env.LOCALAPPDATA;
      return win32.join(
        base !== undefined && win32.isAbsolute(base)
          ? base
          : win32.join(home, 'AppData', 'Local'),
        'smrt-desktop',
        'node',
      );
    }
    default: {
      const xdg = env.XDG_CACHE_HOME;
      return join(
        xdg?.startsWith('/') ? xdg : join(home, '.cache'),
        'smrt-desktop',
        'node',
      );
    }
  }
}

/** Version of this package: the nearest `package.json` with its name. */
export function readToolVersion(startUrl: string = import.meta.url): string {
  let dir = dirname(fileURLToPath(startUrl));
  for (let i = 0; i < 6; i += 1) {
    try {
      const manifest = JSON.parse(
        readFileSync(join(dir, 'package.json'), 'utf8'),
      ) as { name?: unknown; version?: unknown };
      if (
        manifest.name === '@happyvertical/smrt-desktop' &&
        typeof manifest.version === 'string'
      ) {
        return manifest.version;
      }
    } catch {
      // Not here; keep walking up.
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return '0.0.0';
}

async function diskUsage(root: string): Promise<number | undefined> {
  if (process.platform === 'win32') return undefined;
  let total = 0;
  const visit = async (path: string): Promise<void> => {
    const stats = await fsp.lstat(path);
    total += (stats.blocks ?? 0) * 512;
    if (stats.isDirectory()) {
      for (const name of await fsp.readdir(path)) {
        await visit(join(path, name));
      }
    }
  };
  await visit(root);
  return total;
}

interface ProcessRow {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  /** `ps` state; a leading `Z` is a zombie (already dead). */
  readonly stat: string;
}

const PS_ARGS = ['-A', '-o', 'pid=,ppid=,pgid=,stat='];

function parseProcessRows(stdout: string): ProcessRow[] | undefined {
  const rows: ProcessRow[] = [];
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)/.exec(line);
    if (match !== null) {
      rows.push({
        pid: Number(match[1]),
        ppid: Number(match[2]),
        pgid: Number(match[3]),
        stat: match[4] as string,
      });
    }
  }
  return rows.length === 0 ? undefined : rows;
}

/** The process table (`ps -A -o pid=,ppid=,pgid=,stat=`), or `undefined`. */
function processTable(): Promise<ProcessRow[] | undefined> {
  return new Promise((resolve) => {
    execFile(
      'ps',
      PS_ARGS,
      { timeout: 5000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        resolve(error === null ? parseProcessRows(stdout) : undefined);
      },
    );
  });
}

/** The same table, synchronously: for `exit` and signal handlers only. */
function processTableSync(): ProcessRow[] | undefined {
  try {
    const result = spawnSync('ps', PS_ARGS, {
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return result.status === 0 ? parseProcessRows(result.stdout) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * While a measured child is alive, make the CLI's own death take it down too.
 *
 * The child leads its own session/group (`detached`), so a terminal Ctrl+C or
 * a SIGTERM aimed at the CLI no longer reaches it, and the `finally` that
 * would stop it never runs when the process is killed. `cleanup` therefore
 * runs synchronously from `exit`, `SIGINT` and `SIGTERM`. After a signal the
 * default behaviour is restored: unless another listener still handles that
 * signal, the process exits with `128 + signal`, as it would have without us.
 * The returned function removes the handlers (idempotent).
 */
function killOnProcessExit(cleanup: () => void): () => void {
  const signals = [
    ['SIGINT', 2],
    ['SIGTERM', 15],
  ] as const;
  const onExit = (): void => cleanup();
  const listeners = signals.map(([name, number]) => {
    const listener = (): void => {
      cleanup();
      release();
      if (process.listenerCount(name) === 0) process.exit(128 + number);
    };
    return [name, listener] as const;
  });
  let released = false;
  function release(): void {
    if (released) return;
    released = true;
    process.removeListener('exit', onExit);
    for (const [name, listener] of listeners) {
      process.removeListener(name, listener);
    }
  }
  process.once('exit', onExit);
  for (const [name, listener] of listeners) process.once(name, listener);
  return release;
}

/** Every process below `root` in the parent chain (not `root` itself). */
export function descendantsOf(
  rows: readonly ProcessRow[],
  root: number,
): number[] {
  const children = new Map<number, number[]>();
  for (const row of rows) {
    const list = children.get(row.ppid) ?? [];
    list.push(row.pid);
    children.set(row.ppid, list);
  }
  const found: number[] = [];
  const seen = new Set<number>([root]);
  const queue = [root];
  for (let index = 0; index < queue.length; index += 1) {
    for (const child of children.get(queue[index] as number) ?? []) {
      if (!seen.has(child)) {
        seen.add(child);
        found.push(child);
        queue.push(child);
      }
    }
  }
  return found;
}

function probe(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'EPERM';
  }
}

/**
 * Spawn a measured sidecar as a process group leader (POSIX) and return a
 * handle whose `kill` signals the whole group plus every descendant seen in
 * the process table (a grandchild that called `setsid` or was spawned
 * `detached` is in another group but still has the child above it until it
 * dies), and whose `alive` reports whether anything is left.
 *
 * Residual: a process that double-forks away (its parent exits first, so it
 * is re-parented) AND leaves the group is not found. Windows has no process
 * group semantics here: `kill` stops the direct child only, `alive` reports
 * nothing (a job object is a tracked follow-up).
 */
export function spawnMeasuredChild(
  request: SpawnRequest,
  posix: boolean = process.platform !== 'win32',
): MeasureChild {
  const child = spawn(request.command, [...request.args], {
    cwd: request.cwd,
    env: { ...request.env },
    stdio: 'ignore',
    shell: false,
    windowsHide: true,
    detached: posix,
  });
  const exit = new Promise<unknown>((resolve) => {
    child.on('error', () => resolve(undefined));
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
  const pid = child.pid;
  if (!posix || pid === undefined) {
    const release = killOnProcessExit(() => {
      child.kill('SIGKILL');
    });
    return {
      pid,
      kill: (signal) => {
        child.kill(signal);
      },
      exit,
      release,
    };
  }
  const known = new Set<number>();
  const refresh = async (): Promise<void> => {
    const rows = await processTable();
    if (rows === undefined) return;
    for (const descendant of descendantsOf(rows, pid)) known.add(descendant);
  };
  const signal = (name: 'SIGTERM' | 'SIGKILL'): void => {
    try {
      process.kill(-pid, name);
    } catch {
      // The group is already gone.
    }
    for (const other of known) {
      try {
        process.kill(other, name);
      } catch {
        // Already gone.
      }
    }
  };
  const release = killOnProcessExit(() => {
    // The descendants must be read while the tree is intact: once the group
    // is dead its children are re-parented and no longer lead back to `pid`.
    const rows = processTableSync();
    if (rows !== undefined) {
      for (const descendant of descendantsOf(rows, pid)) known.add(descendant);
    }
    signal('SIGKILL');
  });
  return {
    pid,
    async kill(name) {
      await refresh();
      signal(name);
    },
    exit,
    release,
    async alive() {
      const rows = await processTable();
      if (rows === undefined) {
        return probe(-pid) || [...known].some(probe);
      }
      return rows.some(
        (row) =>
          !row.stat.startsWith('Z') && (row.pgid === pid || known.has(row.pid)),
      );
    },
  };
}

/** `MeasureSeams` backed by the real machine. */
export function createNodeMeasureSeams(): MeasureSeams {
  return {
    spawn: (request) => spawnMeasuredChild(request),
    version(request): Promise<string> {
      return new Promise((resolve) => {
        const child = spawn(request.command, [...request.args], {
          cwd: request.cwd,
          env: { ...request.env },
          stdio: ['ignore', 'pipe', 'ignore'],
          shell: false,
          windowsHide: true,
        });
        let out = '';
        child.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
        });
        child.on('error', () => resolve('unknown'));
        child.on('close', () => resolve(out.trim().slice(0, 64) || 'unknown'));
      });
    },
    health(url, timeoutMs): Promise<number | undefined> {
      return new Promise((resolve) => {
        const req = httpRequest(
          url,
          { method: 'GET', agent: false, timeout: timeoutMs },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        );
        req.on('timeout', () => {
          req.destroy();
          resolve(undefined);
        });
        req.on('error', () => resolve(undefined));
        req.end();
      });
    },
    freePort(): Promise<number> {
      return new Promise((resolve, reject) => {
        const server = createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const address = server.address();
          const port =
            address !== null && typeof address === 'object' ? address.port : 0;
          server.close(() => resolve(port));
        });
      });
    },
    now: () => performance.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    async makeDataDir(): Promise<DataDirectory> {
      // The runtime refuses a data path with a symlinked component, and
      // `/tmp` and `/var` are symlinks on macOS: use the real directory.
      const base = await fsp.realpath(tmpdir());
      const root = await fsp.mkdtemp(join(base, 'smrt-desktop-measure-'));
      const path = join(root, 'data');
      const appData = join(root, 'AppData', 'Roaming');
      const localAppData = join(root, 'AppData', 'Local');
      try {
        await fsp.mkdir(path, { mode: 0o700 });
        if (process.platform === 'win32') {
          await fsp.mkdir(appData, { recursive: true, mode: 0o700 });
          await fsp.mkdir(localAppData, { recursive: true, mode: 0o700 });
        }
      } catch (error) {
        await fsp.rm(root, { recursive: true, force: true });
        throw error;
      }
      return {
        path,
        environment: {
          HOME: root,
          USERPROFILE: root,
          APPDATA: appData,
          LOCALAPPDATA: localAppData,
          XDG_DATA_HOME: join(root, '.local', 'share'),
          XDG_STATE_HOME: join(root, '.local', 'state'),
          XDG_CONFIG_HOME: join(root, '.config'),
          XDG_CACHE_HOME: join(root, '.cache'),
        },
        dispose: () => fsp.rm(root, { recursive: true, force: true }),
      };
    },
    diskUsage,
  };
}

/** The recipe module the staged app shell publishes (`./worker-bundle-recipe`). */
interface WorkerBundleRecipe {
  workerBundleOptions(args: {
    entry: string;
    outdir: string;
    packages?: readonly unknown[];
  }): Record<string, unknown>;
  /** Absent in an app shell that cannot pack packages into its bundle. */
  workerBundlePackages?(
    packages: readonly string[],
    from: URL | string,
  ): readonly unknown[];
  writeWorkerBundleManifest(args: {
    metafile: {
      inputs: Record<string, unknown>;
      outputs: Record<string, unknown>;
    };
    outdir: string;
    packageRoot: string;
    appShellVersion: string;
    esbuildVersion: string;
    cwd?: string;
    packages?: readonly unknown[];
  }): unknown;
}

/**
 * Build the app shell's worker bundle with the caller's esbuild and the
 * STAGED app shell's own recipe (so the bundle matches the version that
 * ships), then write its `manifest.json`. esbuild runs with the package as
 * its working directory, so metafile keys and path comments are relative to
 * it: no staging path reaches the output, and the same tree gives the same
 * bytes. A bare import that resolves to nothing in the tree (an optional
 * peer that is not installed) stays an import, as it is for the source
 * worker; the scan counts it.
 */
export async function buildWorkerBundle(
  esbuild: EsbuildLike,
  request: WorkerBundleRequest,
): Promise<WorkerBundleResult> {
  const recipe = (await import(
    pathToFileURL(request.recipe).href
  )) as WorkerBundleRecipe;
  if (
    typeof recipe.workerBundleOptions !== 'function' ||
    typeof recipe.writeWorkerBundleManifest !== 'function'
  ) {
    throw new Error('worker bundle recipe has an unexpected shape');
  }
  // The product's packages, read by the app shell's own recipe from the
  // staged tree (their manifests name the modules a worker imports). An app
  // shell without that function would build a bundle that refuses them.
  let packages: readonly unknown[] | undefined;
  const offered = request.packages ?? [];
  if (offered.length > 0) {
    if (typeof recipe.workerBundlePackages !== 'function') {
      throw new BundleError('worker_bundle_package_missing', {
        subjects: [...offered],
      });
    }
    try {
      packages = recipe.workerBundlePackages(
        offered,
        pathToFileURL(resolvePath(request.packageDir, 'package.json')),
      );
    } catch {
      throw new BundleError('worker_bundle_package_missing', {
        subjects: [...offered],
      });
    }
  }
  const options = recipe.workerBundleOptions({
    entry: request.entry,
    outdir: request.outdir,
    ...(packages === undefined ? {} : { packages }),
  });
  const external = [
    ...(Array.isArray(options.external) ? (options.external as string[]) : []),
    ...request.external,
  ];
  const result = await esbuild.build({
    ...options,
    absWorkingDir: request.packageDir,
    external,
    metafile: true,
    logLevel: 'silent',
    plugins: [
      {
        name: 'smrt-desktop-unresolved-external',
        setup(build: {
          onResolve(
            options: { filter: RegExp },
            callback: (args: {
              path: string;
              kind: string;
              importer: string;
              resolveDir: string;
              pluginData?: unknown;
            }) => Promise<unknown>,
          ): void;
          resolve(
            path: string,
            options: Record<string, unknown>,
          ): Promise<{ errors: readonly unknown[] } & Record<string, unknown>>;
        }) {
          const probe = Symbol('probe');
          build.onResolve({ filter: /^[^./]/ }, async (args) => {
            if (args.pluginData === probe || args.path.startsWith('node:')) {
              return undefined;
            }
            const resolved = await build.resolve(args.path, {
              kind: args.kind,
              importer: args.importer,
              resolveDir: args.resolveDir,
              pluginData: probe,
            });
            if (resolved.errors.length > 0) {
              return { path: args.path, external: true };
            }
            return {
              path: resolved.path,
              external: resolved.external,
              namespace: resolved.namespace,
              sideEffects: resolved.sideEffects,
              suffix: resolved.suffix,
              pluginData: resolved.pluginData,
            };
          });
        },
      },
    ],
  });
  if (result.metafile === undefined) {
    throw new Error('esbuild returned no metafile');
  }
  recipe.writeWorkerBundleManifest({
    metafile: result.metafile,
    outdir: request.outdir,
    packageRoot: request.packageDir,
    appShellVersion: request.appShellVersion,
    esbuildVersion: esbuild.version,
    cwd: request.packageDir,
    ...(packages === undefined ? {} : { packages }),
  });
  return {
    esbuildVersion: esbuild.version,
    loads: externalLoadsOf(result.metafile, request.packageDir),
  };
}

/**
 * The `import()` loads of external packages esbuild recorded, by the bundled
 * source file that made them and the output file it landed in (metafile keys
 * are relative to `packageDir`, the working directory). esbuild records one
 * entry per `import()` occurrence, with the specifier decoded and folded as it
 * writes it, so this is the authoritative account of a chunk's `import()`s.
 * Only those are attributed: `require()` (written as esbuild's `__require`
 * helper, which the scanner does not read as a load) and `*.resolve()`
 * (`import.meta.resolve` is not recorded at all, and the scanner cannot tell
 * it from `require.resolve`) are not, so they keep needing the app shell's
 * approval. Sorted, so the same tree gives the same list.
 */
function externalLoadsOf(
  metafile: {
    inputs: Record<string, unknown>;
    outputs: Record<string, unknown>;
  },
  packageDir: string,
): WorkerBundleExternalLoad[] {
  const counts = new Map<string, WorkerBundleExternalLoad>();
  for (const [outputKey, output] of Object.entries(metafile.outputs)) {
    const contributing = (output as { inputs?: unknown }).inputs;
    if (typeof contributing !== 'object' || contributing === null) continue;
    const outputPath = resolvePath(packageDir, outputKey);
    for (const inputKey of Object.keys(contributing)) {
      const imports = (
        metafile.inputs[inputKey] as { imports?: unknown } | undefined
      )?.imports;
      if (!Array.isArray(imports)) continue;
      const inputPath = resolvePath(packageDir, inputKey);
      for (const item of imports as Record<string, unknown>[]) {
        if (
          item?.external !== true ||
          item.kind !== 'dynamic-import' ||
          typeof item.path !== 'string'
        ) {
          continue;
        }
        const kind = 'dynamic' as const;
        const id = `${outputPath}\0${inputPath}\0${kind}\0${item.path}`;
        const seen = counts.get(id);
        counts.set(
          id,
          seen === undefined
            ? {
                output: outputPath,
                input: inputPath,
                specifier: item.path,
                kind,
                count: 1,
              }
            : { ...seen, count: seen.count + 1 },
        );
      }
    }
  }
  return [...counts.values()].sort((a, b) =>
    `${a.output}\0${a.input}\0${a.kind}\0${a.specifier}` <
    `${b.output}\0${b.input}\0${b.kind}\0${b.specifier}`
      ? -1
      : 1,
  );
}

export interface CreateBundleSeamsOptions {
  readonly fs?: TreeFs;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly keepStaging?: boolean;
  readonly sourceDateEpoch?: number;
  readonly onStage?: BundleSeams['onStage'];
  readonly nodeArchiveTransfer?: NodeArchiveTransfer;
  /**
   * Loads the pinned esbuild of the BUILD tooling (`@happyvertical/smrt-cli`
   * passes its own). Needed only by a product with `workerBundle` on; this
   * package never depends on esbuild, so it never reaches a `--prod` tree.
   */
  readonly loadEsbuild?: () => Promise<EsbuildLike>;
}

/** The production seams: real filesystem, pnpm, nodejs.org and processes. */
export function createBundleSeams(
  options: CreateBundleSeamsOptions = {},
): BundleSeams {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const pnpm = createPnpmRunner({ platform });
  const epochText = env.SOURCE_DATE_EPOCH;
  const epoch =
    options.sourceDateEpoch ??
    (epochText !== undefined && /^\d{1,12}$/.test(epochText)
      ? Number(epochText)
      : undefined);
  return {
    fs: options.fs ?? nodeTreeFs,
    platform,
    arch: options.arch ?? process.arch,
    env,
    toolVersion: readToolVersion(),
    nodeVersion: process.versions.node,
    defaultNodeCacheDir: defaultNodeCacheDir(platform, env, homedir()),
    acquireNode: (acquire) =>
      acquireNodeBinary({
        ...acquire,
        ...(options.nodeArchiveTransfer === undefined
          ? {}
          : { nodeArchiveTransfer: options.nodeArchiveTransfer }),
      }),
    runPnpm: (request) => pnpm.run(request),
    ...(options.loadEsbuild === undefined
      ? {}
      : {
          bundleWorker: async (request: WorkerBundleRequest) => {
            let esbuild: EsbuildLike;
            try {
              esbuild = await (
                options.loadEsbuild as () => Promise<EsbuildLike>
              )();
            } catch {
              throw new BundleError('worker_bundle_tool_missing');
            }
            return buildWorkerBundle(esbuild, request);
          },
        }),
    pnpmVersion: (childEnv, cwd) => pnpm.version(childEnv, cwd),
    measure: (input) =>
      measureBundle(
        {
          executablePath: input.executablePath,
          resourcesDir: input.resourcesDir,
          bundleRoot: input.bundleRoot,
          sidecar: input.sidecar,
          baseEnv: buildChildEnv(input.baseEnv, {}, { platform }),
          files: input.files,
        },
        createNodeMeasureSeams(),
      ),
    ...(options.keepStaging === undefined
      ? {}
      : { keepStaging: options.keepStaging }),
    ...(epoch === undefined ? {} : { sourceDateEpoch: epoch }),
    ...(options.onStage === undefined ? {} : { onStage: options.onStage }),
  };
}
