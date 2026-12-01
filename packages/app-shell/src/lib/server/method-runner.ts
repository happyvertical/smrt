// Where a cloud tenant's method code runs (decision on #5597): never in the
// engine process that holds the database credentials. With a method runner
// configured it runs there, through the engine's remote executor (#5784);
// without one every cloud method run is refused
// (`method_runner_not_configured`) while the server still serves records,
// reports and formulas. There is no value that selects the in-process sandbox
// on cloud.
//
//   SMRT_APP_SHELL_METHOD_RUNNER_URL        http(s)://host[:port]; unset = refused
//   SMRT_APP_SHELL_METHOD_RUNNER_AUDIENCE   the runner's configured name (required with the URL)
//   SMRT_APP_SHELL_METHOD_RUNNER_KEYS       id:key[,id:key]  Ed25519 private keys, base64url PKCS#8 (required)
//   SMRT_APP_SHELL_METHOD_RUNNER_KEY_ID     which key signs; default the first
//   SMRT_APP_SHELL_METHOD_RUNNER_SLOTS      method runs in flight; default 2; never more than half the shared connection pool
//
// A URL with anything missing or invalid stops the server at startup, the same
// as an entitlement gate that cannot be built: a half-configured runner must
// never quietly become "no runner". Values are never echoed.
import { createPrivateKey, type KeyObject } from 'node:crypto';
import type {
  BreakerState,
  MethodExecutor,
  RemoteExecutorMetrics,
} from '../../engine/index.ts';
import {
  parsePrivateKeys,
  RemoteMethodExecutor,
  refusedMethodExecutor,
} from '../../engine/index.ts';
import { brokerPoolSlots, shellProfile } from './host.ts';

export const METHOD_RUNNER_URL_ENV = 'SMRT_APP_SHELL_METHOD_RUNNER_URL';
export const METHOD_RUNNER_AUDIENCE_ENV =
  'SMRT_APP_SHELL_METHOD_RUNNER_AUDIENCE';
export const METHOD_RUNNER_KEYS_ENV = 'SMRT_APP_SHELL_METHOD_RUNNER_KEYS';
export const METHOD_RUNNER_KEY_ID_ENV = 'SMRT_APP_SHELL_METHOD_RUNNER_KEY_ID';
export const METHOD_RUNNER_SLOTS_ENV = 'SMRT_APP_SHELL_METHOD_RUNNER_SLOTS';
export const DEFAULT_RUNNER_SLOTS = 2;

let warned = false;
let remote: RemoteMethodExecutor | null = null;

/** The executor of cloud tenants' method code: the remote one once installed, else none. */
export function cloudMethodExecutor(): MethodExecutor {
  return remote ?? refusedMethodExecutor;
}

type Log = (line: string) => void;
const stderr: Log = (l) => process.stderr.write(`${l}\n`);

function key(der: Buffer): KeyObject {
  const k = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  if (k.asymmetricKeyType !== 'ed25519') throw new TypeError('not Ed25519');
  return k;
}

/**
 * Build the remote executor from settings. Throws (naming the setting, never
 * the value) on anything missing or invalid.
 */
export function remoteExecutorFromEnv(
  env: NodeJS.ProcessEnv,
  log: Log = stderr,
  poolSlots: () => number = brokerPoolSlots,
): RemoteMethodExecutor {
  const need = (name: string) => {
    const v = env[name]?.trim();
    if (!v)
      throw new Error(
        `${name} is required when ${METHOD_RUNNER_URL_ENV} is set`,
      );
    return v;
  };
  const bad = (name: string, why: string) =>
    new Error(`${name} is not valid: ${why}`);
  const url = need(METHOD_RUNNER_URL_ENV);
  const audience = need(METHOD_RUNNER_AUDIENCE_ENV);
  const rawKeys = need(METHOD_RUNNER_KEYS_ENV);
  let keys: Map<string, KeyObject>;
  try {
    keys = parsePrivateKeys(rawKeys, key);
  } catch {
    throw bad(
      METHOD_RUNNER_KEYS_ENV,
      'expected id:key pairs, at most two, each an Ed25519 private key as base64url PKCS#8',
    );
  }
  const keyId = env[METHOD_RUNNER_KEY_ID_ENV]?.trim() || undefined;
  if (keyId && !keys.has(keyId))
    throw bad(METHOD_RUNNER_KEY_ID_ENV, 'no key has that id');
  const rawSlots = env[METHOD_RUNNER_SLOTS_ENV]?.trim();
  let wanted = DEFAULT_RUNNER_SLOTS;
  if (rawSlots) {
    wanted = Number(rawSlots);
    if (!Number.isInteger(wanted) || wanted < 1)
      throw bad(METHOD_RUNNER_SLOTS_ENV, 'a whole number, 1 or more');
  }
  // A run waiting on the runner holds a pooled connection, so the runs in
  // flight are at most half the pool: the rest keep serving records.
  const total = Math.min(wanted, Math.max(1, Math.floor(poolSlots() / 2)));
  if (total < wanted)
    log(
      JSON.stringify({
        level: 'warn',
        event: 'method_runner_slots_clamped',
        wanted,
        slots: total,
      }),
    );
  try {
    return new RemoteMethodExecutor({
      url,
      audience,
      keys,
      keyId,
      slots: { total },
      onBreaker: (state: BreakerState) =>
        log(
          JSON.stringify({
            level: state === 'closed' ? 'info' : 'warn',
            event: 'method_runner_circuit',
            state,
          }),
        ),
    });
  } catch (e) {
    // The message names what is wrong (the URL shape, the audience form), not its value.
    throw bad(
      `${METHOD_RUNNER_URL_ENV} or ${METHOD_RUNNER_AUDIENCE_ENV}`,
      (e as Error).message,
    );
  }
}

/**
 * Cloud only, at startup: with a runner URL, build the remote executor or
 * refuse to start; without one, log once that methods are refused. Local:
 * does nothing.
 */
export async function installMethodRunner(
  env: NodeJS.ProcessEnv = process.env,
  log: Log = stderr,
): Promise<void> {
  if ((await shellProfile()) !== 'cloud') return;
  if (env[METHOD_RUNNER_URL_ENV]?.trim()) {
    remote = remoteExecutorFromEnv(env, log);
    return;
  }
  remote = null;
  if (warned) return;
  warned = true;
  log(
    JSON.stringify({
      level: 'warn',
      event: 'method_runner_not_configured',
      message:
        'no method runner is configured: method code is refused for every tenant (records, reports and formulas are unaffected)',
    }),
  );
}

/** What the runner link has done, for the process's metrics; null when none is configured. */
export function methodRunnerMetrics(): RemoteExecutorMetrics | null {
  return remote?.metrics() ?? null;
}

/** Shutdown: stop taking method calls, wait for those in flight, cancel the rest. */
export async function drainMethodRunner(ms = 5000): Promise<number> {
  return remote ? remote.drain(ms) : 0;
}

/** Tests: log the warning again, forget the executor. */
export function resetMethodRunnerWarning(): void {
  warned = false;
  remote = null;
}
