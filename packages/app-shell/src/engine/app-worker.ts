// The worker entry: runs one AppRuntime in its own thread. The host's handle
// on it is in worker-handle.ts. Messages are plain JSON-safe values.

import {
  isMainThread,
  type MessagePort,
  parentPort,
  workerData,
} from 'node:worker_threads';
import type { AppLimits } from './app-limits.ts';
import type { WorkerDatabaseConfig } from './db/types.ts';
import type { AppDefinition, Migration } from './definition.ts';
import type {
  CancelAck,
  LimitInfo,
  MethodMode,
  MethodReply,
  MethodRequest,
  WorkerCall,
  WorkerCancel,
  WorkerOp,
  WorkerReply,
} from './worker-protocol.ts';
import { OP_LANES, WORKER_OPS } from './worker-protocol.ts';

/**
 * `@happyvertical/sql` starts an HMAC key generation on the libuv pool when it
 * loads (a Postgres cache key). Node aborts the whole process if a worker is
 * terminated while that job is still pending, so the worker reports ready (or
 * failed) only after it has settled. Everything the host does to a worker
 * (retire, terminate) happens after that message.
 */
const settleStartupJobs = async () => {
  const pending = (globalThis as Record<string, unknown>)
    .__haveSqlPostgresCacheHmacKey;
  if (pending && typeof (pending as Promise<unknown>).then === 'function')
    await (pending as Promise<unknown>).catch(() => {});
};

if (!isMainThread && workerData?.appWorker) {
  const { AppRuntime } = await import('./app-runtime.ts');
  const {
    AppError,
    PackageRefusalError,
    EngineError,
    NoPrincipalError,
    PermissionDeniedError,
    isStaleFence,
  } = await import('./errors.ts');
  const { AppLimitError } = await import('./app-limits.ts');
  const { METHOD_RUNNER_UNAVAILABLE, MethodRunnerBusyError, unavailableError } =
    await import('./method-executor.ts');
  const { CallQueue } = await import('./call-queue.ts');
  const { opIdScope } = await import('./op-context.ts');
  const { authorizeOp } = await import('./authorize.ts');
  const { readPrincipal, runAsPrincipal } = await import('./principal.ts');
  const {
    dataDir,
    def,
    version,
    migration,
    readOnly,
    validateOnly,
    database,
    appLimits,
    tenantId,
    bootPrincipal,
    methods: methodMode = 'refused',
    methodPort,
  } = workerData as {
    /** Where method code runs; absent means nowhere. */
    methods?: MethodMode;
    /** `host` mode: the port to the host's executor. */
    methodPort?: MessagePort;
    dataDir: string;
    /** The app's tenant; every call's principal must belong to it (#5188). */
    tenantId: string;
    /** The engine's own principal, handed in at thread start: boot runs as it. */
    bootPrincipal: unknown;
    /** Where the app's data lives; chosen by the host (default SQLite). */
    database?: WorkerDatabaseConfig;
    def: AppDefinition;
    version: number;
    migration?: Migration;
    readOnly?: boolean;
    validateOnly?: boolean;
    appLimits?: AppLimits;
  };
  const limitOf = (e: {
    cap: string;
    limit: number;
    current: number;
    requested: number;
  }): LimitInfo => ({
    cap: e.cap,
    limit: e.limit,
    current: e.current,
    requested: e.requested,
  });
  let rt: InstanceType<typeof AppRuntime>;
  const port = parentPort as NonNullable<typeof parentPort>;
  let ok = false;
  try {
    // Boot is the engine's own work: refuse to start without its principal.
    if (readPrincipal(bootPrincipal, tenantId).kind !== 'system')
      throw new Error('the app can only be started by the engine');
    // `host` mode: method code runs in the host's executor, never here.
    const pendingRuns = new Map<
      number,
      { resolve: (text: string) => void; reject: (e: Error) => void }
    >();
    let nextRun = 1;
    if (methodMode === 'host' && methodPort)
      methodPort.on('message', (r: MethodReply) => {
        const p = pendingRuns.get(r?.reqId);
        if (!p) return;
        pendingRuns.delete(r.reqId);
        if (r.ok) p.resolve(r.text);
        else if (r.status === 'busy')
          p.reject(new MethodRunnerBusyError(r.error));
        else if (r.status === 'unavailable')
          p.reject(unavailableError(r.error));
        else p.reject(new Error(r.error));
      });
    const hostRun =
      methodMode === 'host' && methodPort
        ? ({ code, inputJson }: { code: string; inputJson: string }) =>
            new Promise<string>((resolve, reject) => {
              const opId = opIdScope.getStore();
              if (opId === undefined)
                return reject(new Error('a method can only run inside a call'));
              const reqId = nextRun++;
              pendingRuns.set(reqId, { resolve, reject });
              methodPort.postMessage({
                reqId,
                opId,
                code,
                inputJson,
              } satisfies MethodRequest);
            })
        : undefined;
    rt = new AppRuntime(dataDir, def, version, database, appLimits, tenantId, {
      mode: methodMode,
      ...(hostRun ? { run: hostRun } : {}),
    });
    const t0 = performance.now();
    const booted = await rt.boot(migration, readOnly, validateOnly);
    ok = true;
    await settleStartupJobs();
    port.postMessage({
      ready: true,
      ...booted,
      bootMs: Math.round(performance.now() - t0),
    });
  } catch (e) {
    await settleStartupJobs();
    port.postMessage({
      ready: false,
      error: (e as Error).message,
      user:
        (migration?.direction === 'down' && e instanceof AppError) ||
        e instanceof AppLimitError,
      stale: isStaleFence(e),
      ...(e instanceof AppLimitError ? { limit: limitOf(e) } : {}),
    });
  }
  // One operation at a time: an operation owns the broker's transaction (or
  // SQLite's connection) from its first statement to its reply, so another
  // one can never interleave statements into it.
  // The queue is bounded (`MAX_QUEUED_CALLS`, the shared pool's `maxQueued`):
  // a call that finds it full is answered at once with a busy reply, never
  // held, so a flood cannot grow an unbounded backlog behind one operation.
  const queue = new CallQueue();
  // Calls the host withdrew before they started: handle() skips them.
  const withdrawn = new Set<number>();
  // Calls run in the order they were posted (ids rise): one at or below this
  // has begun or finished, one above it has not yet started.
  let lastStarted = 0;
  if (ok)
    port.on('message', (call: WorkerCall | WorkerCancel) => {
      if (typeof (call as WorkerCancel)?.cancel === 'number') {
        const id = (call as WorkerCancel).cancel;
        const skipped = id > lastStarted;
        if (skipped) withdrawn.add(id);
        port.postMessage({ cancelAck: id, skipped } satisfies CancelAck);
        return;
      }
      try {
        void queue.push(() => handle(call as WorkerCall));
      } catch (e) {
        port.postMessage({
          id: (call as WorkerCall)?.id,
          ok: false,
          error: (e as Error).message,
          user: false,
          busy: true,
        } satisfies WorkerReply);
      }
    });
  async function handle({ id, op, args, principal }: WorkerCall) {
    if (withdrawn.delete(id)) {
      lastStarted = Math.max(lastStarted, id);
      return; // the host gave up on it while it waited
    }
    lastStarted = Math.max(lastStarted, id);
    let reply: WorkerReply;
    try {
      if (!(WORKER_OPS as readonly string[]).includes(op))
        throw new Error(`bad op ${op}`);
      // Every call names its caller: no principal, a malformed one or one of
      // another tenant is refused before the runtime is touched.
      const caller = readPrincipal(principal, tenantId);
      if (caller.kind === 'guest' && (!database || database.kind === 'sqlite'))
        throw new PermissionDeniedError(
          'guests require PostgreSQL row-level security',
        );
      if (
        caller.expectedVersion !== undefined &&
        version !== caller.expectedVersion
      )
        throw new PermissionDeniedError(
          'permission denied: app version changed before operation ran',
        );
      authorizeOp(rt.def, caller, op as WorkerOp, args);
      reply = {
        id,
        ok: true,
        value: await opIdScope.run(id, () =>
          rt.runOp(id, OP_LANES[op as WorkerOp], () =>
            runAsPrincipal(caller, () =>
              (
                rt as unknown as Record<
                  string,
                  (...a: unknown[]) => Promise<unknown>
                >
              )[op](...args),
            ),
          ),
        ),
      };
    } catch (e) {
      // Only a report run can fail with a report error, and by then the
      // package is loaded; any other op must not load it to find out.
      const RuntimeReportError =
        op === 'runReport'
          ? (await import('@happyvertical/smrt-reports')).RuntimeReportError
          : null;
      reply = {
        id,
        ok: false,
        error: (e as Error).message,
        user: e instanceof AppError,
        ...(e instanceof MethodRunnerBusyError ? { busy: true as const } : {}),
        ...(e instanceof EngineError &&
        e.details?.code === METHOD_RUNNER_UNAVAILABLE
          ? { unavailable: true as const }
          : {}),
        ...(isStaleFence(e) ? { stale: true } : {}),
        ...(e instanceof NoPrincipalError
          ? { code: 'unauthorized' as const }
          : {}),
        ...(e instanceof PermissionDeniedError
          ? { code: 'forbidden' as const }
          : {}),
        ...(e instanceof AppLimitError ? { limit: limitOf(e) } : {}),
        ...(e instanceof PackageRefusalError
          ? { packageRefusal: e.refusal }
          : {}),
        ...(op === 'createInvoiceDraft' &&
        e instanceof EngineError &&
        e.code === 'refused' &&
        e.details?.reason === 'invoice-origin-removed'
          ? { draftOriginRemoved: true as const }
          : {}),
        ...(RuntimeReportError && e instanceof RuntimeReportError
          ? {
              reportError: {
                code: e.code,
                path: e.path,
                ...(e.code === 'invalid_spec'
                  ? {
                      reason: e.message.startsWith(`${e.path}: `)
                        ? e.message.slice(e.path.length + 2)
                        : e.message,
                    }
                  : {}),
              },
            }
          : {}),
      };
    }
    try {
      port.postMessage(reply);
    } catch (e) {
      // A reply that cannot be cloned (DataCloneError) must still answer the
      // call, or it never settles.
      port.postMessage({
        id,
        ok: false,
        error: `the reply could not be sent: ${(e as Error).message}`,
        user: false,
      } satisfies WorkerReply);
    }
  }
}
