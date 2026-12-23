/**
 * The write gate of a vault-following installation (#4810).
 *
 * The choke point is core's {@link GlobalInterceptors}: every object save and
 * delete runs through it, whether it comes from a generated REST route, a
 * generated CLI command or an MCP tool. A process installs the gate only for a
 * location that has a vault account; without one nothing is registered and
 * nothing changes.
 *
 * - The process that holds the relay lease (the web app, through
 *   {@link createVaultWriter}) refuses writes unless it is `held`, and records
 *   every state in `<state root>/vault-writer.json`.
 * - Other processes on the same location (CLI commands) have no relay signer;
 *   they honour that record.
 * - Every admitted write marks `vault-sync.json` as holding unpublished
 *   writes, so restore-latest never replaces them without `--discard-local`.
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
/** How often a writer without the lease tries to get it back. */
export const DEFAULT_VAULT_RETRY_MS = 30_000;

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

/** What would make the device writable again, which depends on why it is not. */
function refusalRemedy(state: VaultLeaseState): string {
  if (state === 'must-restore') {
    return 'Restore the latest snapshot (smrt app restore-latest) before writing.';
  }
  if (state === 'held-elsewhere') {
    return 'Another device is writing; try again once it has finished.';
  }
  if (state === 'superseded') {
    return 'This vault account was replaced; follow the new account.';
  }
  return 'The vault has not confirmed the lease; writing resumes once it does.';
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
    const message = `This device does not hold the vault writer lease, so it is read-only. ${refusalRemedy(vaultState)}`;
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

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === 'EPERM';
  }
}

/** The state that refuses a write, or `null` when the record allows it. */
function recordedRefusal(stateRoot: string): VaultLeaseState | null {
  const record = readVaultWriterRecord(stateRoot);
  if (record === null) return null;
  if (record === 'damaged') return 'unavailable';
  let followed: string | undefined;
  try {
    followed = readVaultSyncRecord(stateRoot)?.accountId;
  } catch {
    followed = undefined;
  }
  // A record of an account the location no longer follows says nothing.
  if (followed !== undefined && followed !== record.accountId) return null;
  if (record.state !== 'held') return record.state;
  // A holder that exited released or abandoned its lease; a live one whose
  // lifetime passed (it slept) has lost it.
  return alive(record.pid) &&
    record.validUntil !== null &&
    Date.now() >= record.validUntil
    ? 'lost'
    : null;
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
}

export interface VaultWriterOptions {
  /** Private state root holding `vault-sync.json`. */
  stateRoot: string;
  /** The vault account this installation follows. */
  accountId: string;
  /** Lease client over the relay client's signed transport. */
  lease: VaultLeaseClient;
  /** Delay before asking again for a lease it does not hold. */
  retryMs?: number;
  timers?: VaultLeaseTimers;
  monotonicNow?: () => number;
  wallNow?: () => number;
  onChange?(status: VaultWriterStatus): void;
}

export interface VaultWriter {
  /** Ask for the lease; resolves with the resulting state, never throws. */
  start(): Promise<VaultLeaseState>;
  /** Resolves once the first request for the lease has settled. */
  ready(): Promise<void>;
  writable(): boolean;
  status(): VaultWriterStatus;
  /** Record a snapshot this device published under the lease. */
  recordPublished(sequence: number): void;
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
  let failed = false;
  let stopped = false;
  let validUntil: number | null = null;

  const persist = (state: VaultLeaseState) => {
    try {
      writePrivateFileAtomicSync(
        join(options.stateRoot, VAULT_WRITER_FILE),
        `${JSON.stringify({
          schemaVersion: 1,
          accountId: options.accountId,
          state,
          pid: process.pid,
          validUntil: state === 'held' ? validUntil : null,
        })}\n`,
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
      if (!stopped) persist('held');
    },
    onChange: (state) => {
      if (stopped) return;
      persist(state);
      options.onChange?.(status());
      if (state !== 'held' && state !== 'superseded') schedule();
    },
  });

  const current = (): VaultLeaseState =>
    failed && !stopped ? 'unavailable' : keeper.state;

  function status(): VaultWriterStatus {
    const state = current();
    return {
      configured: true,
      state,
      writable: state === 'held',
      action: state === 'must-restore' ? 'restore-first' : null,
    };
  }

  function schedule(): void {
    if (stopped || retry !== null) return;
    retry = timers.set(() => {
      retry = null;
      void start();
    }, options.retryMs ?? DEFAULT_VAULT_RETRY_MS);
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
        // The same refusal again is no transition: ask later all the same.
        if (state !== 'held' && state !== 'superseded') schedule();
        return state;
      } catch {
        failed = true;
        persist('unavailable');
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
    async ready() {
      await (first ?? start());
    },
    writable: () => current() === 'held',
    status,
    recordPublished: (sequence) => keeper.recordPublished(sequence),
    async stop() {
      const last = current();
      stopped = true;
      if (activeWriters().get(options.stateRoot)?.keeper === keeper) {
        activeWriters().delete(options.stateRoot);
      }
      if (retry !== null) timers.clear(retry);
      retry = null;
      await starting?.catch(() => undefined);
      await keeper.stop();
      // A released lease makes no claim; a refusal stays on record.
      if (last === 'held') clearVaultWriterRecord(options.stateRoot);
    },
  };
}

export interface VaultWriteGateOptions {
  /** Private state root of the location. */
  stateRoot: string;
  /** The lease holder in this process; without it the record decides. */
  writer?: VaultWriter;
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
    const { writer, stateRoot } = options;
    let refused: VaultLeaseState | null;
    if (writer) {
      await writer.ready();
      refused = writer.writable() ? null : writer.status().state;
    } else {
      refused = recordedRefusal(stateRoot);
    }
    if (refused !== null) {
      const error = new VaultWriteRefusedError(refused);
      options.onRefuse?.(error);
      throw error;
    }
    markVaultWritesPending(stateRoot);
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
