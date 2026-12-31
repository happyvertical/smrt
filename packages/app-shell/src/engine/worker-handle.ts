// The host's handle on one app runtime thread.

import { MessageChannel, type MessagePort, Worker } from 'node:worker_threads';
import { windowsCustodyEnvironment } from '@happyvertical/smrt-app-runtime/windows-storage';
import type { AppLimits } from './app-limits.ts';
import {
  type Broker,
  type BrokerPool,
  type DatabaseConfig,
  forWorker,
  type WorkerDatabaseConfig,
} from './db/index.ts';
import { useWindowsBuiltinSqlite } from './db/sqlite-storage.ts';
import type { AppDefinition, Migration } from './definition.ts';
import {
  CapacityError,
  DatabaseBusyError,
  EngineError,
  StaleFenceError,
  WorkerCrashedError,
} from './errors.ts';
import { safeSandboxText } from './method-bounds.ts';
import {
  METHOD_RUNNER_UNAVAILABLE,
  type MethodExecutor,
  MethodRunnerBusyError,
  methodRunnerUnavailable,
  unavailableError,
} from './method-executor.ts';
import type { MethodLease } from './method-slots.ts';
import {
  type EnginePrincipal,
  mintSystemPrincipal,
  requirePrincipal,
  tenantFor,
} from './principal.ts';
import { recipeCatalogFor } from './recipe-catalog.ts';
import {
  BOOT_OP,
  type BootInfo,
  type CancelAck,
  type LimitInfo,
  limitDetails,
  type MethodReply,
  type MethodRequest,
  OP_LANES,
  type WorkerOp,
  type WorkerReply,
} from './worker-protocol.ts';

/** The app answered with an error (as opposed to the thread dying). */
export class AppCallError extends Error {
  readonly user: boolean;
  /** The call was refused by the ownership fence (#5190); nothing was written. */
  readonly stale: boolean;
  /** Set when the worker refused the caller (#5188). */
  readonly code?: 'unauthorized' | 'forbidden';
  /** Allowlisted context for cap and invoice draft refusals. */
  readonly details?: Record<string, unknown>;
  constructor(
    message: string,
    user: boolean,
    stale = false,
    details?: Record<string, unknown>,
    code?: 'unauthorized' | 'forbidden',
  ) {
    super(message);
    this.details = details;
    this.code = code;
    this.name = 'AppCallError';
    this.user = user;
    this.stale = stale;
  }
}

/**
 * The environment an app worker thread gets: named variables only, never the
 * process's whole environment. A thread started without `env` receives a copy
 * of `process.env`, so method code that escaped into the thread would read the
 * deployment's database URL, the master key and every other secret (the
 * thread itself holds no database login: its operations go through the host's
 * broker). What the worker legitimately reads is runtime behaviour, not
 * credentials: Node's mode and locale, core's registry/diagnostic switches,
 * the shell's worker-mode flags and the test harness's manifest paths. Anything
 * else needs to be added here by name, on purpose.
 */
export const WORKER_ENV_ALLOW: readonly string[] = [
  'NODE_ENV',
  'TZ',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TMPDIR',
  'TEMP',
  'TMP',
  'NO_COLOR',
  'FORCE_COLOR',
  'SMRT_STRICT_REGISTRY',
  'SMRT_VERBOSE',
  'SMRT_DISABLE_DISCOVERY_CACHE',
  'SMRT_CAPTURE_ORIGIN_MAIN',
  'SMRT_BUILD_MANIFEST',
  // Test harness: the module-load recorder names its log by this variable.
  'SMRT_LOAD_LOG',
  'SMRT_APP_SHELL_WORKER',
  'SMRT_APP_SHELL_DB',
  // Android: the folder app.db must be inside (a path, not a secret).
  'SMRT_APP_PRIVATE_ROOT',
  'SMRT_VITEST_AUTO_SCHEMA',
  '__SMRT_TEST_MANIFEST_PATHS__',
  // Test harness: PGlite. Named, never a `SMRT_TEST_` prefix: that prefix also
  // carries database URLs (`SMRT_TEST_POSTGRES_URL`) that no app thread may see.
  'SMRT_TEST_PGLITE',
  'VITEST',
  'JEST_WORKER_ID',
];
/** `source` reduced to what an app worker thread may see (see {@link WORKER_ENV_ALLOW}). */
export function workerEnv(
  source: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  arch: string = process.arch,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(source))
    if (v !== undefined && WORKER_ENV_ALLOW.includes(k)) out[k] = v;
  if (useWindowsBuiltinSqlite(platform, arch))
    Object.assign(out, windowsCustodyEnvironment(source));
  return out;
}

/** The app's heap is bounded; a runaway app cannot starve the host. */
export const WORKER_HEAP_MB = 512;

/**
 * V8 memory limits of one app worker thread (`resourceLimits`). The young
 * generation is committed up front, and left to itself V8 sizes it at about
 * 48 MiB per thread, empty most of the time; capping it is the cheapest way to
 * shrink an idle worker (#5212). The old generation is the runaway-app bound.
 */
export interface WorkerLimits {
  /** Young generation cap in MiB; `null` leaves V8's own sizing. */
  youngMb?: number | null;
  /** Old generation cap in MiB. Default {@link WORKER_HEAP_MB}. */
  oldMb?: number;
  /**
   * PostgreSQL only: the server cancels any one statement of an app's
   * operation that runs longer than this (ms), so a runaway query in one app
   * holds neither its worker nor a connection. Set transaction-locally, so it
   * never reaches another app's use of a pooled connection. Default: none.
   * SQLite (the desktop) has no equivalent and ignores it.
   */
  statementTimeoutMs?: number;
  /**
   * PostgreSQL and PGlite: the broker rolls an operation back, and refuses its
   * further statements, once its transaction has been open this long (ms).
   * On a server PostgreSQL the statement it is running is cancelled first, so
   * the rollback does not wait behind it. The call then fails. Default: none.
   */
  opDeadlineMs?: number;
  /**
   * The same deadline for data-lane operations only (users' reads and writes),
   * used when `opDeadlineMs` is not set: boot, migration, snapshots and copies
   * (the owner lane) legitimately run long. The hosted shell defaults it to 60 s.
   */
  dataOpDeadlineMs?: number;
  /**
   * PostgreSQL only: the process-wide budget of connections (#5464, #5188).
   * With `pool`, every worker's operations share ONE bounded pool that the
   * budget reserved once (a refusal throws at once), so a swap, a report
   * worker or a rehearsal costs no connections of its own. Without it (a
   * budget with no pool, or none), each worker opens its own pool and reserves
   * `take(size)` for as long as the thread lives.
   */
  connections?: ConnectionBudget;
}

/** What {@link WorkerLimits.connections} asks of the host. */
export interface ConnectionBudget {
  /** The pool size for a worker whose config names none (per-worker pools only). */
  poolSize: number;
  /** Reserve `n` connections (throws when none are left); returns the release. */
  take(n: number): () => void;
  /**
   * The process's one shared pool for the server `config` reaches, created
   * (and its connections reserved) on first use. Present on the hosted
   * profile; absent, a worker takes a pool of its own through `take`.
   */
  pool?(config: Extract<DatabaseConfig, { kind: 'postgres' }>): BrokerPool;
}

/**
 * The engine default (and the desktop's): a 16 MiB nursery. The hosted shell
 * applies {@link HOSTED_YOUNG_MB} instead (#6350: about 11 MiB less RSS per
 * worker, list reads about 16% slower).
 */
export const DEFAULT_WORKER_LIMITS = {
  youngMb: 16,
  oldMb: WORKER_HEAP_MB,
} as const satisfies WorkerLimits;

/** The cloud profile's young generation default (MiB), resolved once by the shell host. */
export const HOSTED_YOUNG_MB = 4;
/** Largest young generation a host or an app may ask for (MiB). */
export const MAX_YOUNG_MB = 64;

/** Node's `resourceLimits` for a {@link WorkerLimits} (unset fields use the defaults). */
export function resourceLimitsFor(limits: WorkerLimits = {}) {
  const young =
    limits.youngMb === undefined
      ? DEFAULT_WORKER_LIMITS.youngMb
      : limits.youngMb;
  for (const [name, v] of [
    ['statementTimeoutMs', limits.statementTimeoutMs],
    ['opDeadlineMs', limits.opDeadlineMs],
    ['dataOpDeadlineMs', limits.dataOpDeadlineMs],
  ] as const)
    if (v !== undefined && (!Number.isInteger(v) || v < 1))
      throw new RangeError(
        `worker limit ${name} must be a whole ms, 1 or more`,
      );
  if (young != null && young > MAX_YOUNG_MB)
    throw new RangeError(
      `worker limit youngMb must be a whole MiB, 1 to ${MAX_YOUNG_MB}`,
    );
  for (const [name, v] of [
    ['youngMb', young],
    ['oldMb', limits.oldMb],
  ] as const)
    if (v != null && (!Number.isInteger(v) || v < 1))
      throw new RangeError(
        `worker limit ${name} must be a whole MiB, 1 or more`,
      );
  return {
    maxOldGenerationSizeMb: limits.oldMb ?? DEFAULT_WORKER_LIMITS.oldMb,
    ...(young == null ? {} : { maxYoungGenerationSizeMb: young }),
  };
}

export class AppWorker {
  readonly version: number;
  /** The definition this worker booted with. */
  readonly def: AppDefinition;
  /** The tenant of the app this worker runs: a call for another is refused (#5188). */
  readonly tenantId: string;
  private worker: Worker;
  private next = 1;
  private dead: Error | null = null;
  /** The host's broker for this worker's database (PostgreSQL and PGlite); SQLite has none. */
  private broker?: Broker;
  /** The connections this worker's pool holds in the host's budget; returned when its thread exits. */
  private budget: (() => void) | null = null;
  /** A handed-over reservation is the host's until `ready` settles: a thread that dies first leaves it parked. */
  private adopting = false;
  private exited = false;
  private readonly methodExecutor?: MethodExecutor;
  /** The host's end of the port a `host`-mode worker asks for method runs on. */
  private readonly methodPort?: MessagePort;
  /** Calls holding a method slot, by operation id; a run for any other is refused. */
  private leases = new Map<
    number,
    {
      lease: MethodLease;
      abort: AbortController;
      /** Ends the call's method budget (the executor's `totalMs`). */
      timer?: ReturnType<typeof setTimeout>;
      expired?: true;
    }
  >();
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  readonly ready: Promise<BootInfo>;

  /** The host is done with a worker that may have died before it was ready: return what it still holds. */
  settleBudget() {
    this.adopting = false;
    if (!this.exited) return;
    const r = this.budget;
    this.budget = null;
    r?.();
  }

  /**
   * Hand the pool's reserved connections to the caller, so the thread's exit
   * no longer returns them: a host that stops this worker and starts its
   * replacement holds the reservation across the gap, and nothing else can
   * take it. The caller passes it to the next worker (`reservation`) or calls
   * it to give it back. Null when this worker holds none.
   */
  surrenderBudget(): (() => void) | null {
    const r = this.budget;
    this.budget = null;
    return r;
  }

  constructor(
    workerUrl: URL | string,
    init: {
      dataDir: string;
      /** The app's tenant; default the desktop's (#5188). */
      tenantId?: string;
      def: AppDefinition;
      version: number;
      migration?: Migration;
      readOnly?: boolean;
      validateOnly?: boolean;
      limits?: WorkerLimits;
      /** Per-app caps the host injected (#5198); none means unlimited. */
      appLimits?: AppLimits;
      /** The host's database choice; default SQLite in `dataDir`. */
      database?: DatabaseConfig;
      /** Longest a schema dump waits for table locks (ms); the host's lock timeout. */
      lockTimeoutMs?: number;
      /** For a packed worker: the bundled file of a package module. */
      packedModule?: (url: string) => string;
      /**
       * Where this worker's methods run. Absent: nowhere (rehearsal, report
       * and validation workers never run method code). An in-process executor
       * runs them in the thread; a remote one runs them through this handle,
       * only for a call that holds a method slot (`callLeased`).
       */
      methodExecutor?: MethodExecutor;
      /**
       * A reservation of this pool's size the caller took over from a retired
       * worker (`surrenderBudget`) and still owns on a failed construction.
       */
      reservation?: () => void;
    },
  ) {
    this.version = init.version;
    this.def = init.def;
    this.tenantId = tenantFor(init.tenantId, init.database?.kind);
    const {
      limits,
      database,
      lockTimeoutMs,
      reservation,
      methodExecutor,
      packedModule,
      ...data
    } = init;
    // A remote executor is reached through a port the host serves.
    const channel =
      methodExecutor?.kind === 'remote' ? new MessageChannel() : null;
    this.methodExecutor = methodExecutor;
    this.methodPort = channel?.port1;
    const bootPrincipal = mintSystemPrincipal(this.tenantId);
    // A PGlite instance cannot cross into the thread: the worker gets one end
    // of a port, this thread serves the other (db/pglite-bridge.ts).
    let release: () => void = () => {};
    // A handed-over reservation stays with the caller when this fails.
    const giveBack = () => {
      if (!reservation) release();
    };
    let sized = database;
    let shared: BrokerPool | undefined;
    if (database?.kind === 'postgres' && limits?.connections?.pool) {
      // The process's one pool: nothing to reserve per worker.
      shared = limits.connections.pool(database);
    } else if (database?.kind === 'postgres' && limits?.connections) {
      const pool = database.connection.max ?? limits.connections.poolSize;
      release = reservation ?? limits.connections.take(pool);
      this.budget = release;
      this.adopting = !!reservation;
      sized = {
        ...database,
        connection: { ...database.connection, max: pool },
      };
    }
    let db: ReturnType<typeof forWorker>;
    try {
      db = forWorker(sized ?? { kind: 'sqlite' }, {
        tenantId: this.tenantId,
        ...(limits?.statementTimeoutMs === undefined
          ? {}
          : { statementTimeoutMs: limits.statementTimeoutMs }),
        ...(lockTimeoutMs === undefined ? {} : { lockTimeoutMs }),
        ...(limits?.opDeadlineMs === undefined
          ? {}
          : { opDeadlineMs: limits.opDeadlineMs }),
        ...(limits?.dataOpDeadlineMs === undefined
          ? {}
          : { dataOpDeadlineMs: limits.dataOpDeadlineMs }),
        ...(shared ? { pool: shared } : {}),
      });
    } catch (e) {
      giveBack();
      throw e;
    }
    const config: WorkerDatabaseConfig = db.config;
    this.broker = db.broker;
    // Boot is the operation the host registered before the thread starts.
    db.broker?.register(BOOT_OP, { principal: bootPrincipal, lane: 'owner' });
    try {
      this.worker = new Worker(workerUrl, {
        workerData: {
          appWorker: true,
          ...data,
          // The package recipes this definition has on, read on this thread
          // from their manifests: the worker imports those packages alone.
          recipes: recipeCatalogFor(init.def.recipes, packedModule),
          tenantId: this.tenantId,
          // Boot runs as the engine itself, handed in at thread start.
          bootPrincipal,
          database: config,
          methods:
            methodExecutor?.kind === 'in-process'
              ? 'in-process'
              : channel
                ? 'host'
                : 'refused',
          ...(channel ? { methodPort: channel.port2 } : {}),
        },
        transferList: [...db.transfer, ...(channel ? [channel.port2] : [])],
        resourceLimits: resourceLimitsFor(limits),
        // Not the process's environment (see `workerEnv`).
        env: workerEnv(),
      });
    } catch (e) {
      giveBack();
      void db.dispose();
      throw e;
    }
    this.worker.once('exit', () => {
      this.exited = true;
      // Died before it was ready: the host takes the reservation back
      // (`surrenderBudget`) for the rollback, or `settleBudget` returns it.
      if (!this.adopting) {
        const r = this.budget;
        this.budget = null;
        r?.();
      }
      void db.dispose();
    });
    const die = (e: Error) => {
      this.dead ??= e;
      for (const p of this.pending.values()) p.reject(this.dead);
      this.pending.clear();
      for (const id of [...this.leases.keys()]) this.dropLease(id);
      this.methodPort?.close();
    };
    this.methodPort?.on('message', (m: MethodRequest) => void this.serveRun(m));
    // A reply the host cannot deserialize (a structure the thread could clone
    // but this side cannot) arrives as `messageerror` with no id: the call it
    // answered can never be told apart, and it would never settle. Fail every
    // pending call with a clear error, release the host's wait on it, and
    // stop the thread, whose state after such a reply is not known.
    const unreadable = (e: Error) => {
      const err = new WorkerCrashedError(
        `the app sent a reply that could not be read, so it was stopped; restart it to continue (${safeSandboxText(String(e?.message ?? e))})`,
      );
      die(err);
      void this.worker.terminate().catch(() => {});
      return err;
    };
    this.ready = new Promise((resolve, reject) => {
      this.worker.on('messageerror', (e) => reject(unreadable(e)));
      this.worker.once(
        'message',
        (
          m: BootInfo & {
            ready: boolean;
            error?: string;
            user?: boolean;
            stale?: boolean;
            limit?: LimitInfo;
          },
        ) => {
          // Boot's transaction ends with boot: commit it before `ready` resolves.
          const ended = this.broker
            ? this.broker.end(BOOT_OP, m.ready)
            : Promise.resolve();
          if (m.ready)
            ended.then(
              () => resolve(m),
              (e) => reject(e),
            );
          else if (m.stale) reject(new StaleFenceError(m.error ?? 'stale'));
          else
            reject(
              new EngineError(
                m.error ?? 'the app did not start',
                m.user ? 'refused' : 'migration_failed',
                m.limit ? limitDetails(m.limit) : undefined,
              ),
            );
          this.worker.on('message', (r: WorkerReply | CancelAck) =>
            'cancelAck' in r ? this.cancelled(r) : this.settle(r),
          );
        },
      );
      this.worker.once('error', (e) => {
        die(new WorkerCrashedError(`the app stopped: ${e.message}`));
        reject(e);
      });
      this.worker.once('exit', () => {
        die(new WorkerCrashedError());
        reject(new WorkerCrashedError('the app stopped before it was ready'));
      });
    });
    this.ready.then(
      () => {
        this.adopting = false;
      },
      () => {},
    );
    // A rejected `ready` nobody awaited (a worker that died later) is not an error.
    this.ready.catch(() => {});
  }

  get alive() {
    return !this.dead;
  }

  /**
   * A reply ends the operation: the broker commits (or rolls back) its
   * transaction first, and the call resolves only after the COMMIT. A commit
   * that fails, or a transaction the broker already rolled back, fails the call.
   */
  private settle(r: WorkerReply) {
    const p = this.pending.get(r.id);
    if (!p) return;
    if (!this.broker) {
      this.pending.delete(r.id);
      return this.deliver(p, r);
    }
    this.broker.end(r.id, r.ok).then(
      () => {
        if (this.pending.get(r.id) !== p) return;
        this.pending.delete(r.id);
        this.deliver(p, r);
      },
      (e) => {
        if (this.pending.get(r.id) !== p) return;
        this.pending.delete(r.id);
        // A failed reply keeps its own error; only a success turns into this
        // one, and a saturated pool is always the caller's error (a 503).
        if (r.ok || e instanceof CapacityError) {
          this.dropLease(r.id);
          p.reject(e as Error);
        } else this.deliver(p, r);
      },
    );
  }

  private deliver(
    p: { resolve: (v: unknown) => void; reject: (e: Error) => void },
    r: WorkerReply,
  ) {
    this.dropLease(r.id);
    if (r.ok) p.resolve(r.value);
    else if (r.busy) p.reject(new DatabaseBusyError(r.error));
    else if (r.unavailable) p.reject(unavailableError(r.error));
    else if (r.reportError) {
      // Loaded on the first report error only (#5214).
      const { code, path, reason } = r.reportError;
      import('@happyvertical/smrt-reports').then(
        ({ RuntimeReportError }) =>
          p.reject(
            new RuntimeReportError(
              code,
              path,
              reason ?? 'Report could not run',
            ),
          ),
        (e) => p.reject(e as Error),
      );
    } else
      p.reject(
        new AppCallError(
          r.error,
          r.user,
          r.stale === true,
          r.limit
            ? limitDetails(r.limit)
            : r.draftOriginRemoved
              ? { reason: 'invoice-origin-removed' }
              : r.packageRefusal
                ? { code: r.packageRefusal }
                : undefined,
          r.code,
        ),
      );
  }

  /**
   * The call ended (or the thread did): its method slot no longer authorizes a
   * run, and a run still going is cancelled. The slot itself is the host's to
   * release (idempotent), after the call's transaction has ended.
   */
  private dropLease(id: number) {
    const held = this.leases.get(id);
    if (!held) return;
    this.leases.delete(id);
    if (held.timer) clearTimeout(held.timer);
    held.abort.abort();
  }

  /**
   * Answer a `host`-mode worker's request to run a method: only for a call
   * that holds a method slot, and the code runs in the host's executor, never
   * in the thread. A failure is the call's error, nothing more.
   */
  private async serveRun(m: MethodRequest) {
    const reply = (r: MethodReply) => {
      try {
        this.methodPort?.postMessage(r);
      } catch {
        /* the port closed with the thread */
      }
    };
    const held = this.leases.get(m?.opId);
    if (held?.expired) {
      reply({
        reqId: m.reqId,
        ok: false,
        error: methodRunnerUnavailable('the call ran out of time').message,
        status: 'unavailable',
      });
      return;
    }
    if (!held || !this.methodExecutor || typeof m.code !== 'string') {
      reply({
        reqId: m?.reqId,
        ok: false,
        error: 'no method slot is reserved for this call; nothing ran',
      });
      return;
    }
    try {
      const text = await this.methodExecutor.run(
        { code: m.code, inputJson: m.inputJson },
        held.abort.signal,
      );
      reply({ reqId: m.reqId, ok: true, text });
    } catch (e) {
      reply({
        reqId: m.reqId,
        ok: false,
        error: safeSandboxText(String((e as Error)?.message ?? e)),
        ...(e instanceof MethodRunnerBusyError
          ? { status: 'busy' as const }
          : e instanceof EngineError &&
              e.details?.code === METHOD_RUNNER_UNAVAILABLE
            ? { status: 'unavailable' as const }
            : {}),
      });
    }
  }

  /**
   * The worker answered a cancel: when the call never started, it is over for
   * the caller (a 503, nothing ran, nothing written) and its method slot goes
   * back with it. When it had already begun the real reply settles it, and
   * only that: `unavailable` is never said once writes may have started.
   */
  private cancelled(a: CancelAck) {
    if (!a.skipped) return;
    const p = this.pending.get(a.cancelAck);
    if (!p) return;
    this.pending.delete(a.cancelAck);
    this.dropLease(a.cancelAck);
    // Nothing used the database, so the broker has nothing to commit or undo.
    void this.broker?.end(a.cancelAck, false).catch(() => {});
    p.reject(
      methodRunnerUnavailable(
        'the call waited too long behind another operation',
      ),
    );
  }

  /**
   * Call the app for `principal`, the first argument of every call (#5188).
   * Refused before anything is posted unless it is a principal built by
   * `enginePrincipal()` (or the engine's own) for this app's tenant.
   */
  call<T = unknown>(
    op: WorkerOp,
    principal: EnginePrincipal,
    ...args: unknown[]
  ): Promise<T> {
    return this.callLeased<T>(null, op, principal, ...args);
  }

  /**
   * {@link call}, holding `lease` (a method slot the host reserved before this
   * call): while it is pending, the worker may ask the host's executor to run
   * a method in this call, and only then.
   */
  callLeased<T = unknown>(
    lease: MethodLease | null,
    op: WorkerOp,
    principal: EnginePrincipal,
    ...args: unknown[]
  ): Promise<T> {
    try {
      requirePrincipal(principal, this.tenantId);
    } catch (e) {
      return Promise.reject(e);
    }
    if (this.dead) return Promise.reject(this.dead);
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      if (lease) {
        const held: {
          lease: MethodLease;
          abort: AbortController;
          timer?: ReturnType<typeof setTimeout>;
          expired?: true;
        } = { lease, abort: new AbortController() };
        // The call's whole method budget runs from the slot's reservation: a
        // run still going when it ends is cancelled, and a later request in
        // this call is refused (nothing runs once the budget is spent).
        const total = this.methodExecutor?.totalMs;
        if (total) {
          held.timer = setTimeout(
            () => {
              held.expired = true;
              held.abort.abort();
              // Still waiting in the worker's queue behind another operation?
              // Then it holds a slot and nothing else: ask the worker to drop
              // it, so a slow operation cannot park method slots for long.
              if (this.pending.has(id)) this.worker.postMessage({ cancel: id });
            },
            Math.max(0, total - (Date.now() - lease.at)),
          );
          held.timer.unref?.();
        }
        this.leases.set(id, held);
      }
      // Named to the broker before the worker may use the database.
      this.broker?.register(id, { principal, lane: OP_LANES[op] });
      this.worker.postMessage({ id, op, args, principal });
    });
  }

  /** Let in-flight calls finish (up to `ms`), then stop the thread. */
  async retire(ms = 2000) {
    const until = Date.now() + ms;
    while (this.pending.size && !this.dead && Date.now() < until)
      await new Promise((r) => setTimeout(r, 20));
    await this.worker.terminate();
  }

  terminate() {
    return this.worker.terminate();
  }
}
