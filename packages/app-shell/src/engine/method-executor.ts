// Where method code runs. The engine never imports QuickJS: it asks a
// `MethodExecutor`, so a host that must not run user code in its own process
// (a hosted PostgreSQL deployment holding database credentials) can send it
// elsewhere, or refuse it, without the sandbox ever being loaded.
//
//   in-process  the QuickJS sandbox in this process. The default for SQLite and
//               PGlite (the desktop and local profiles).
//   remote      an executor outside this process (a runner). It owns a
//               `MethodSlots` pool; the host reserves a slot BEFORE it takes a
//               worker call, a connection or a transaction.
//   refused     runs nothing. The default for a PostgreSQL server host with
//               no remote executor: there is NO fallback to in-process.
//
// The wire between engine and a remote executor is JSON text, runtime-neutral:
// `run` takes the code and the JSON of `{record, params, data}` and returns the
// reply text, UNTRUSTED, which `parseMethodReply` reads; limits are the
// executor's own constants, never sent.
import { DatabaseBusyError, EngineError } from './errors.ts';
import type { MethodSlots } from './method-slots.ts';

/** What `EngineError.details.code` carries when methods have no executor. */
export const METHOD_RUNNER_NOT_CONFIGURED = 'method_runner_not_configured';
/** `EngineError.details.code` when a remote executor cannot be reached or answered wrongly. */
export const METHOD_RUNNER_UNAVAILABLE = 'method_runner_unavailable';

/** A remote executor could not run the call: nothing ran, nothing was written (a 503). */
export function methodRunnerUnavailable(
  detail = 'the method runner did not answer',
): EngineError {
  return unavailableError(
    `method code is temporarily unavailable (${detail}); nothing ran and nothing was saved, try again shortly`,
  );
}

/** The same error from its message, where it crossed a thread boundary as text. */
export function unavailableError(message: string): EngineError {
  return new EngineError(message, 'unavailable', {
    code: METHOD_RUNNER_UNAVAILABLE,
  });
}

/**
 * Every run slot of the runner was taken for the whole call budget, so the
 * call was refused with nothing run (a 503). The breaker does not count it.
 */
export class MethodRunnerBusyError extends DatabaseBusyError {
  constructor(
    message = 'method code is busy (the runner had no free slot); nothing ran, try again shortly',
  ) {
    super(message);
    this.name = 'MethodRunnerBusyError';
  }
}

export type MethodExecutorKind = 'in-process' | 'remote' | 'refused';

/** One run: the method's code and the JSON text of `{record, params, data}`. */
export interface MethodRunRequest {
  code: string;
  inputJson: string;
}

export interface MethodExecutor {
  readonly kind: MethodExecutorKind;
  /** Remote executors only: the slots the host reserves from before a call. */
  readonly slots?: MethodSlots;
  /**
   * Remote executors only: the most a call may take in all, from the moment
   * its slot was reserved, across every run it makes (ms). The host cancels
   * the call's runs when it expires.
   */
  readonly totalMs?: number;
  /**
   * Remote executors only: throws `unavailable` at once when the executor
   * knows it cannot answer (an open circuit), so the host refuses before it
   * reserves a slot, a connection or a transaction.
   */
  preflight?(): void;
  /**
   * Compile-check method bodies (one batch, e.g. a template import): for each
   * code, the problem or null. Never runs the code.
   */
  check(codes: string[], signal?: AbortSignal): Promise<(string | null)[]>;
  /**
   * Run one method. Resolves with the reply text, exactly
   * `{"ok":true,"result":..,"writes":[..]}` or `{"ok":false,"error":".."}`;
   * read it with `parseMethodReply`, which treats it as hostile. Rejects when
   * it could not run at all (an unavailable remote), which writes nothing.
   */
  run(call: MethodRunRequest, signal?: AbortSignal): Promise<string>;
}

/** The refusal of a host with nowhere to run method code. */
export function methodRunnerNotConfigured(): EngineError {
  return new EngineError(
    'method code cannot run in this deployment: no method runner is configured, so it was not run or saved. Your records, reports and formulas keep working.',
    'refused',
    { code: METHOD_RUNNER_NOT_CONFIGURED },
  );
}

/** Runs nothing, anywhere: every call is refused before any code is touched. */
export const refusedMethodExecutor: MethodExecutor = {
  kind: 'refused',
  check: () => Promise.reject(methodRunnerNotConfigured()),
  run: () => Promise.reject(methodRunnerNotConfigured()),
};

/**
 * The desktop's extra opinion: does V8 parse `code` as a function body, and
 * nothing more? Parse only, never called. It belongs to the local profile
 * alone (the in-process executor and the engine's public `checkSyntax` /
 * `runMethod`); the shared sandbox does not have it, and a hosted engine never
 * hands user text to V8. The QuickJS shape check in the sandbox is the guard
 * that does not need it.
 */
export function v8BodyProblem(code: string): string | null {
  try {
    // Constructed, never called: parse only.
    new Function('record', 'params', 'data', 'app', `'use strict';\n${code}`);
    return null;
  } catch (e) {
    const x = e as { name?: string; message?: string };
    return `${x?.name ?? 'Error'}: ${x?.message ?? String(e)}`.slice(0, 500);
  }
}

/**
 * The QuickJS sandbox in this process. The sandbox is loaded on first use, so
 * a host that never runs method code never loads QuickJS.
 */
export const inProcessMethodExecutor: MethodExecutor = {
  kind: 'in-process',
  async check(codes) {
    const { checkSyntax } = await import('./sandbox.ts');
    const out: (string | null)[] = [];
    for (const code of codes)
      out.push(v8BodyProblem(code) ?? (await checkSyntax(code)));
    return out;
  },
  async run({ code, inputJson }) {
    const { runMethodText, okReply, SandboxError } = await import(
      './sandbox.ts'
    );
    const parse = v8BodyProblem(code);
    if (parse)
      return JSON.stringify({
        ok: false,
        error: `method does not parse: ${parse}`,
      });
    try {
      return okReply(await runMethodText(code, inputJson));
    } catch (e) {
      if (e instanceof SandboxError)
        return JSON.stringify({ ok: false, error: e.message });
      throw e;
    }
  },
};

/**
 * The executor a host uses when it was given none: the sandbox in this
 * process for SQLite and PGlite, nothing at all for a PostgreSQL server.
 */
export function defaultMethodExecutor(
  database: 'sqlite' | 'pglite' | 'postgres' | undefined,
): MethodExecutor {
  return database === 'postgres'
    ? refusedMethodExecutor
    : inProcessMethodExecutor;
}
