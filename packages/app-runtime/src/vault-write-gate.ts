/**
 * The write gate of a vault-following installation (#4810).
 *
 * The choke point is core's {@link GlobalInterceptors}: every object save and
 * delete runs through it, whether it comes from a generated REST route, a
 * generated CLI command or an MCP tool. A process installs the gate only for a
 * location that has a vault account; without one nothing is registered and
 * nothing changes.
 *
 * - Offline is not read-only. A location stays writable while the relay is
 *   unreachable, the subscription lapsed, or its lease just ran out, and also
 *   when the relay has never answered it yet.
 * - Writes are refused only on the relay's own word ({@link REFUSALS}: another
 *   device holds the lease, the account moved past this device, or the account
 *   was replaced). That word stays in force, across restarts, until a grant or
 *   a restore settles it, or until the owner stops using the vault
 *   ({@link leaveVaultAccount}): nobody would ask the relay again, so a refusal
 *   kept then could never be settled.
 * - The web app decides through {@link createVaultWriter} and records its
 *   state in `<state root>/vault-writer.json`. Other processes on the location
 *   (CLI commands) have no relay signer; they honour that record.
 * - Every admitted write marks `vault-sync.json` as holding unpublished
 *   writes, so restore-latest never replaces them without `--discard-local`.
 *   A location without that file has no position to mark; restore-latest counts
 *   all its data as unpublished.
 *
 * Reads are never gated. Set-based cascade deletes, raw SQL and the `_smrt_*`
 * system tables do not run interceptors and are not gated.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { GlobalInterceptors, SmrtError } from '@happyvertical/smrt-core';
import { errorCode } from './error-code.js';
import { writePrivateFileAtomicSync } from './private-files.js';
import {
  type VaultLeaseClient,
  VaultLeaseKeeper,
  type VaultLeaseState,
  type VaultLeaseTimers,
} from './vault-lease.js';
import {
  readVaultSyncRecord,
  VAULT_SYNC_FILE,
  writeVaultSyncRecord,
} from './vault-sync-state.js';

export const VAULT_WRITER_FILE = 'vault-writer.json';
/** Name of the registered interceptor. */
export const VAULT_WRITE_GATE_NAME = 'smrt-vault-write-gate';
/** First delay before a writer without the lease asks for it again. */
export const DEFAULT_VAULT_RETRY_MS = 30_000;
/** Longest delay between attempts while the relay does not answer. */
export const MAX_VAULT_RETRY_MS = 5 * 60_000;
/** Longest a write waits for the relay's first answer after startup. */
export const DEFAULT_VAULT_READY_TIMEOUT_MS = 3_000;

/**
 * Framework bookkeeping a read-only device still needs: without it nobody
 * could sign in to read.
 */
const EXEMPT_CLASSES = new Set([
  '@happyvertical/smrt-users:Session',
  '@happyvertical/smrt-users:MagicLinkToken',
  '@happyvertical/smrt-users:CliAuthRequest',
]);

const STATES = new Set<VaultLeaseState>([
  'idle',
  'held',
  'must-restore',
  'held-elsewhere',
  'lost',
  'superseded',
  'unavailable',
  'stopped',
]);

/** Answers of the relay that forbid local writes; nothing else does. */
const REFUSALS = new Set<VaultLeaseState>([
  'must-restore',
  'held-elsewhere',
  'superseded',
]);

/** What would make the device writable again, which depends on why it is not. */
function refusalRemedy(state: VaultLeaseState): string {
  if (state === 'must-restore') {
    return 'Restore the latest snapshot (smrt app restore-latest) before writing.';
  }
  if (state === 'held-elsewhere') {
    return 'Another device is writing; try again once it has finished.';
  }
  return 'This vault account was replaced; follow the new account.';
}

/**
 * The structured refusal. `code`, `status` and `publicMessage` are what the
 * REST and MCP error boundaries forward to the caller.
 */
export class VaultWriteRefusedError extends SmrtError {
  // A SmrtError so `save()` and `delete()` pass it through unwrapped.
  readonly status = 409;
  readonly publicMessage: string;

  constructor(readonly vaultState: VaultLeaseState) {
    const message = `This device may not write to its vault account's data, so it is read-only. ${refusalRemedy(vaultState)}`;
    super(message, 'must_restore_first', 'runtime', { vaultState });
    this.name = 'VaultWriteRefusedError';
    this.publicMessage = message;
  }
}

/** Persisted writer state of one location. */
export interface VaultWriterRecord {
  readonly schemaVersion: 1;
  readonly accountId: string;
  readonly state: VaultLeaseState;
  readonly pid: number;
  /** Wall-clock end of a held lease; `null` otherwise. */
  readonly validUntil: number | null;
}

/** `null` when absent; `'damaged'` when it cannot be read or parsed. */
export function readVaultWriterRecord(
  stateRoot: string,
): VaultWriterRecord | 'damaged' | null {
  let value: Partial<VaultWriterRecord> | null;
  try {
    value = JSON.parse(
      readFileSync(join(stateRoot, VAULT_WRITER_FILE), 'utf8'),
    ) as Partial<VaultWriterRecord> | null;
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? null : 'damaged';
  }
  if (
    value?.schemaVersion !== 1 ||
    typeof value.accountId !== 'string' ||
    !STATES.has(value.state as VaultLeaseState) ||
    !Number.isSafeInteger(value.pid) ||
    (value.validUntil !== null && typeof value.validUntil !== 'number')
  ) {
    return 'damaged';
  }
  return value as VaultWriterRecord;
}

/** Forget the recorded state, after a restore or an adoption settled it. */
export function clearVaultWriterRecord(stateRoot: string): void {
  rmSync(join(stateRoot, VAULT_WRITER_FILE), { force: true });
}

/** True when this location has ever followed a vault account. */
export function followsVaultAccount(stateRoot: string): boolean {
  return (
    existsSync(join(stateRoot, VAULT_SYNC_FILE)) ||
    existsSync(join(stateRoot, VAULT_WRITER_FILE))
  );
}

/** True when the location's position belongs to another account. */
function followsAnotherAccount(stateRoot: string, accountId: string): boolean {
  try {
    const sync = readVaultSyncRecord(stateRoot);
    return sync !== null && sync.accountId !== accountId;
  } catch {
    // Damaged: it does not say which account, so the record stands.
    return false;
  }
}

/** The state recorded for the account this location follows. */
function recordedState(stateRoot: string): VaultLeaseState | null {
  const record = readVaultWriterRecord(stateRoot);
  if (record === null) return null;
  // Not an answer of the relay, so it refuses nothing by itself.
  if (record === 'damaged') return 'unavailable';
  // A record of an account the location no longer follows says nothing, and a
  // grant whose lifetime passed proves nothing.
  const foreign = followsAnotherAccount(stateRoot, record.accountId);
  const ended =
    record.state === 'held' && Date.now() >= (record.validUntil ?? 0);
  return foreign || ended ? 'idle' : record.state;
}

/** Writer status of a location for a process without a relay signer. */
export function recordedVaultWriterStatus(
  stateRoot: string,
): VaultWriterStatus {
  if (!followsVaultAccount(stateRoot)) {
    return { configured: false, state: 'idle', writable: true, action: null };
  }
  return statusOf(recordedState(stateRoot) ?? 'idle');
}

/**
 * The one local-write rule, shared by the web app, CLI processes and the
 * status: only an answer of the relay takes writing away.
 */
function statusOf(state: VaultLeaseState): VaultWriterStatus {
  return {
    configured: true,
    state,
    writable: !REFUSALS.has(state),
    action: state === 'must-restore' ? 'restore-first' : null,
  };
}

/**
 * Record that `accountId` must be restored here before anything is written,
 * for a location that starts to follow an account which already has data.
 */
export function requireVaultRestore(
  stateRoot: string,
  accountId: string,
): void {
  writeWriterRecord(stateRoot, accountId, 'must-restore', null);
}

function writeWriterRecord(
  stateRoot: string,
  accountId: string,
  state: VaultLeaseState,
  validUntil: number | null,
): void {
  writePrivateFileAtomicSync(
    join(stateRoot, VAULT_WRITER_FILE),
    `${JSON.stringify({
      schemaVersion: 1,
      accountId,
      state,
      pid: process.pid,
      validUntil,
    })}\n`,
  );
}

/**
 * Mark the location as holding writes nobody published. A damaged position is
 * left alone: restore-latest refuses on it.
 */
export function markVaultWritesPending(stateRoot: string): void {
  let sync: ReturnType<typeof readVaultSyncRecord>;
  try {
    sync = readVaultSyncRecord(stateRoot);
  } catch {
    return;
  }
  if (!sync || sync.localWritesPending) return;
  writeVaultSyncRecord(stateRoot, { ...sync, localWritesPending: true });
}

const exempt = new AsyncLocalStorage<boolean>();

/**
 * Run owner bootstrap and sign-in writes, which a device without the lease
 * needs to open its own read-only app.
 */
export function allowVaultExemptWrites<T>(run: () => T): T {
  return exempt.run(true, run);
}

/** The writer state a product shell shows. */
export interface VaultWriterStatus {
  configured: boolean;
  state: VaultLeaseState;
  writable: boolean;
  /** `restore-first` when only a restore makes the device writable. */
  action: 'restore-first' | null;
  /**
   * Why the vault cannot be used right now although the app keeps working:
   * the subscription lapsed, the relay did not answer, or this location's
   * position record is damaged. Absent otherwise.
   */
  vaultIssue?:
    | 'subscription-lapsed'
    | 'relay-unavailable'
    | 'position-unreadable';
}

export interface VaultWriterOptions {
  /** Private state root holding `vault-sync.json`. */
  stateRoot: string;
  /** The vault account this installation follows. */
  accountId: string;
  /** Lease client over the relay client's signed transport. */
  lease: VaultLeaseClient;
  /**
   * Delay before asking again for a lease it does not hold. Doubles up to
   * {@link MAX_VAULT_RETRY_MS} while the relay does not answer.
   */
  retryMs?: number;
  /** Longest a write waits for the relay in {@link VaultWriter.ready}. */
  readyTimeoutMs?: number;
  timers?: VaultLeaseTimers;
  monotonicNow?: () => number;
  wallNow?: () => number;
  onChange?(status: VaultWriterStatus): void;
}

export interface VaultWriter {
  /** Ask for the lease; resolves with the resulting state, never throws. */
  start(): Promise<VaultLeaseState>;
  /**
   * Resolves once the first request for the lease, or the one after the lease
   * ran out, has settled, or after `readyTimeoutMs`: a relay that hangs never
   * holds up the app.
   */
  ready(): Promise<void>;
  /** True when local writes are allowed (not only while the lease is held). */
  writable(): boolean;
  status(): VaultWriterStatus;
  /** Record a snapshot this device published under the lease. */
  recordPublished(sequence: number, manifestDigest: string): void;
  stop(): Promise<void>;
}

/** Running writers of this process, shared across bundled copies. */
function activeWriters(): Map<
  string,
  { accountId: string; keeper: VaultLeaseKeeper }
> {
  const slot = Symbol.for('@happyvertical/smrt-app-runtime:vault-writers');
  const host = globalThis as { [slot: symbol]: unknown };
  host[slot] ??= new Map();
  return host[slot] as Map<
    string,
    { accountId: string; keeper: VaultLeaseKeeper }
  >;
}

/**
 * The lease this process's running app already holds for a location. A publish
 * in the same process must use it: the relay fences the earlier token on every
 * grant, even to the same device.
 */
export function activeVaultKeeper(
  stateRoot: string,
  accountId: string,
): VaultLeaseKeeper | undefined {
  const entry = activeWriters().get(stateRoot);
  return entry?.accountId === accountId ? entry.keeper : undefined;
}

const defaultTimers: VaultLeaseTimers = {
  set(callback, delayMs) {
    const handle = setTimeout(callback, delayMs);
    handle.unref?.();
    return handle;
  },
  clear(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/**
 * The lease holder of a running app: keeps the lease, asks again after losing
 * it (which re-enables writes) and records each state for other processes.
 */
export function createVaultWriter(options: VaultWriterOptions): VaultWriter {
  const timers = options.timers ?? defaultTimers;
  let retry: unknown = null;
  let starting: Promise<VaultLeaseState> | null = null;
  let first: Promise<VaultLeaseState> | null = null;
  /** The bounded wait for one attempt, shared by every write it delays. */
  let waited: { for: Promise<unknown>; done: Promise<void> } | null = null;
  let failed = false;
  let stopped = false;
  let validUntil: number | null = null;
  let unanswered = 0;
  // The relay's last refusal outlives a lost connection and a restart.
  const recorded = readVaultWriterRecord(options.stateRoot);
  let refusal: VaultLeaseState | null =
    recorded !== null &&
    recorded !== 'damaged' &&
    recorded.accountId === options.accountId &&
    REFUSALS.has(recorded.state)
      ? recorded.state
      : null;

  const persist = () => {
    // Another writer may keep its own record here by now.
    if (stopped) return;
    const state = current();
    try {
      writeWriterRecord(
        options.stateRoot,
        options.accountId,
        state,
        state === 'held' ? validUntil : null,
      );
    } catch {
      // The in-process gate still holds; only other processes miss it.
    }
  };

  const keeper = new VaultLeaseKeeper({
    client: options.lease,
    stateRoot: options.stateRoot,
    accountId: options.accountId,
    monotonicNow: options.monotonicNow,
    wallNow: options.wallNow,
    timers: options.timers,
    onGrant: (deadline) => {
      validUntil = deadline;
      refusal = null;
      failed = false;
      persist();
    },
    onChange: (state) => {
      if (stopped) return;
      if (REFUSALS.has(state)) refusal = state;
      else if (state === 'held') refusal = null;
      persist();
      options.onChange?.(status());
      // A lease that ended says nothing about who writes now: ask at once.
      if (state === 'lost') void start();
      else if (state !== 'held' && state !== 'superseded') schedule();
    },
  });

  const current = (): VaultLeaseState => {
    const state = keeper.state;
    if (refusal !== null || stopped) return refusal ?? state;
    return failed ? 'unavailable' : state;
  };

  function status(): VaultWriterStatus {
    const state = current();
    const failure = keeper.lastFailure;
    const lapsed =
      failure?.detail.status === 402 ||
      failure?.detail.cause === 'subscription_lapsed';
    return {
      ...statusOf(state),
      ...(failed
        ? { vaultIssue: 'position-unreadable' as const }
        : lapsed
          ? { vaultIssue: 'subscription-lapsed' as const }
          : keeper.state === 'unavailable'
            ? { vaultIssue: 'relay-unavailable' as const }
            : {}),
    };
  }

  function schedule(): void {
    if (stopped || retry !== null) return;
    const base = options.retryMs ?? DEFAULT_VAULT_RETRY_MS;
    const delay = Math.min(
      base * 2 ** Math.min(Math.max(0, unanswered - 1), 16),
      Math.max(base, MAX_VAULT_RETRY_MS),
    );
    retry = timers.set(() => {
      retry = null;
      void start();
    }, delay);
  }

  function start(): Promise<VaultLeaseState> {
    if (stopped) return Promise.resolve(keeper.state);
    activeWriters().set(options.stateRoot, {
      accountId: options.accountId,
      keeper,
    });
    starting ??= (async () => {
      try {
        const state = keeper.writable() ? 'held' : await keeper.start();
        failed = false;
        // The keeper reports only changes; count and keep every answer.
        unanswered = state === 'unavailable' ? unanswered + 1 : 0;
        if (REFUSALS.has(state) && refusal !== state) {
          refusal = state;
          persist();
        }
        // The same refusal again is no transition: ask later all the same.
        if (state !== 'held' && state !== 'superseded') schedule();
        return state;
      } catch {
        failed = true;
        unanswered += 1;
        persist();
        schedule();
        return 'unavailable' as const;
      } finally {
        starting = null;
      }
    })();
    first ??= starting;
    return starting;
  }

  return {
    start,
    ready() {
      // Reading the state notices a lease that ran out, for example while the
      // machine slept, and asks for it again before the write goes on.
      const lost = keeper.state === 'lost';
      const attempt = (lost ? starting : first) ?? start();
      if (waited?.for !== attempt) {
        const done = new Promise<void>((resolve) => {
          const timer = setTimeout(
            resolve,
            options.readyTimeoutMs ?? DEFAULT_VAULT_READY_TIMEOUT_MS,
          );
          void attempt.finally(() => {
            clearTimeout(timer);
            resolve();
          });
        });
        waited = { for: attempt, done };
      }
      return waited.done;
    },
    writable: () => !REFUSALS.has(current()),
    status,
    recordPublished: (sequence, manifestDigest) =>
      keeper.recordPublished(sequence, manifestDigest),
    async stop() {
      const last = current();
      stopped = true;
      if (activeWriters().get(options.stateRoot)?.keeper === keeper) {
        activeWriters().delete(options.stateRoot);
      }
      if (retry !== null) timers.clear(retry);
      retry = null;
      // A released lease makes no claim; a refusal stays on record. Before the
      // relay is told: by then another writer may keep its own record here.
      if (last === 'held') clearVaultWriterRecord(options.stateRoot);
      // Before anything is awaited: an answer still on its way records nothing.
      const released = keeper.stop();
      await starting?.catch(() => undefined);
      await released;
    },
  };
}

export interface VaultWriteAdmission {
  /** Private state root of the location. */
  stateRoot: string;
  /** The lease holder in this process; without it the record decides. */
  writer?: VaultWriter;
}

/**
 * Admit one write, or throw {@link VaultWriteRefusedError}: the gate's own
 * step, for writes that do not pass this process's interceptors. Waits for the
 * relay's first answer as {@link VaultWriter.ready} does, and marks an admitted
 * write as unpublished.
 */
export async function admitVaultWrite({
  stateRoot,
  writer,
}: VaultWriteAdmission): Promise<void> {
  await writer?.ready();
  const status = writer?.status() ?? recordedVaultWriterStatus(stateRoot);
  if (!status.writable) throw new VaultWriteRefusedError(status.state);
  if (status.configured) markVaultWritesPending(stateRoot);
}

export interface VaultWriteGateOptions extends VaultWriteAdmission {
  /** Told about each refusal (a CLI maps it to its exit code). */
  onRefuse?(error: VaultWriteRefusedError): void;
}

/**
 * Gate every object write of this process. One gate per process; installing
 * again replaces it. Returns the uninstall function.
 */
export function installVaultWriteGate(
  options: VaultWriteGateOptions,
): () => void {
  const admit = async (context: {
    className: string;
    qualifiedClassName?: string;
  }) => {
    if (exempt.getStore()) return;
    if (EXEMPT_CLASSES.has(context.qualifiedClassName ?? context.className)) {
      return;
    }
    try {
      await admitVaultWrite(options);
    } catch (error) {
      if (error instanceof VaultWriteRefusedError) options.onRefuse?.(error);
      throw error;
    }
  };
  const interceptor = {
    name: VAULT_WRITE_GATE_NAME,
    // After tenancy and policy checks, so a refused write marks nothing.
    priority: -1_000,
    bulkMutation: { compatible: () => true },
    beforeSave: (_instance: unknown, context: Parameters<typeof admit>[0]) =>
      admit(context),
    beforeDelete: (_instance: unknown, context: Parameters<typeof admit>[0]) =>
      admit(context),
  };
  GlobalInterceptors.register(interceptor);
  return () => {
    GlobalInterceptors.unregister(interceptor);
  };
}

/**
 * The owner no longer uses the vault here: stop asking the relay and forget
 * its last answer, so that nothing is refused any more. Every process of the
 * location goes by the same record. The position is kept and the location
 * counts as holding unpublished writes, now and for each later one, so coming
 * back to the vault, or restoring from it, never drops them unsaid. Then the
 * relay's next answer decides again.
 *
 * Idempotent, and changes nothing on a location without vault state. Writes
 * are allowed as soon as this returns; the lease is given back meanwhile.
 */
export function leaveVaultAccount({
  stateRoot,
  writer,
}: VaultWriteAdmission): void {
  const left =
    writer !== undefined || readVaultWriterRecord(stateRoot) !== null;
  // Stopped at once, so it records nothing more; only the relay is waited for.
  void writer?.stop();
  if (left) {
    markVaultWritesPending(stateRoot);
    clearVaultWriterRecord(stateRoot);
  }
  // Replaces a gate that still asks the stopped writer.
  if (followsVaultAccount(stateRoot)) installVaultWriteGate({ stateRoot });
  else GlobalInterceptors.unregister(VAULT_WRITE_GATE_NAME);
}
