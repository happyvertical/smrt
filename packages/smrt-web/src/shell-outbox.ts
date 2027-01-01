import { acquireOutboxEngine, releaseOutboxEngine } from './offline/engine.js';
import {
  DEFAULT_BACKOFF,
  type OutboxCommandResult,
  type SyncStateEvent,
} from './offline/types.js';
import type { ShellConnection } from './shell-connections.js';
import { fields, json, text } from './view-registry.js';

/** Stable handles, never credentials, transient ports or filesystem paths. */
export interface ShellOutboxScope extends ShellConnection {
  readonly app: string;
  readonly destination: string;
  /** Version of the submission contract, independent of the application build. */
  readonly contract: string;
  readonly learner?: string;
}

interface DraftInput {
  payload: Record<string, unknown>;
  /** Opaque file handles. The host owns and authorizes the actual bytes. */
  attachments?: readonly string[];
}

export interface ShellDraft {
  itemId: string;
  state: 'draft' | 'pending' | 'failed' | 'conflict';
  attempts: number;
  payload: Record<string, unknown>;
  attachments: string[];
}

export interface ShellOutboxSummary {
  draft: number;
  /** Includes the submission currently uploading. */
  pending: number;
  failed: number;
  conflict: number;
  uploading: number;
  requiresAuth: boolean;
}

export interface ShellOutboxOptions {
  scope: ShellOutboxScope;
  /**
   * Verify the active trusted UI and current grant. Return the VERIFIED
   * identity or undefined. Local capture may work offline. A send requires
   * live authority for this exact account, tenant and destination.
   */
  authorize(
    scope: ShellOutboxScope,
    action: 'local' | 'send',
    signal: AbortSignal,
  ): Promise<ShellOutboxScope | undefined>;
  /** The service must deduplicate the key and echo it after a durable commit. */
  transport(
    command: Pick<ShellDraft, 'payload' | 'attachments'> & {
      idempotencyKey: string;
      attempt: number;
    },
    scope: ShellOutboxScope,
    signal: AbortSignal,
  ): Promise<
    | { status: 'applied'; idempotencyKey: string }
    | Exclude<OutboxCommandResult, { status: 'applied' }>
  >;
  onSyncStateChange?(event: SyncStateEvent): void;
}

export interface ShellOutbox {
  readonly scope: ShellOutboxScope;
  /** Capture privately. Does not submit until publish. */
  save(input: DraftInput): Promise<string>;
  publish(itemId: string): Promise<void>;
  /** Only unsubmitted drafts or explicitly rejected submissions may be dropped. */
  discard(itemId: string): Promise<void>;
  retry(itemId: string): Promise<void>;
  resume(): Promise<void>;
  snapshot(): Promise<ShellDraft[]>;
  summary(): Promise<ShellOutboxSummary>;
  subscribe(listener: () => void): () => void;
  dispose(): Promise<void>;
}

function snapshotScope(input: ShellOutboxScope): ShellOutboxScope {
  const scope = fields(input, [
    'app',
    'id',
    'installation',
    'target',
    'principal',
    'tenant',
    'learner',
    'destination',
    'contract',
  ]);
  const { target } = scope;
  if (target !== 'local' && target !== 'cloud' && target !== 'paired') {
    throw new TypeError('[smrt-web] Invalid shell submission scope');
  }
  // Canonical field order is part of the durable key.
  return Object.freeze({
    app: text(scope.app),
    id: text(scope.id),
    installation: text(scope.installation),
    target,
    principal: text(scope.principal),
    tenant: text(scope.tenant),
    ...(scope.learner !== undefined && { learner: text(scope.learner) }),
    destination: text(scope.destination),
    contract: text(scope.contract),
  });
}

function draftData(
  input: unknown,
): Pick<ShellDraft, 'payload' | 'attachments'> {
  const { payload, attachments = [] } = fields(input, [
    'payload',
    'attachments',
  ]);
  if (
    !Array.isArray(attachments) ||
    !Array.from(attachments).every(
      (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(id),
    )
  ) {
    throw new TypeError('[smrt-web] Expected opaque file handles');
  }
  return {
    payload: json(fields(payload), Number.MAX_SAFE_INTEGER).value,
    attachments: [...attachments],
  };
}

// One authority owner per destination per realm. Cross-tab delivery reuses the
// outbox engine's route lock. Disposal keeps ownership until the drain settles.
const active = new Set<string>();

/** Mount inside the trusted packaged UI only. Dispose on every owner change. */
export function createShellOutbox(options: ShellOutboxOptions): ShellOutbox {
  const { authorize, transport, onSyncStateChange } = options;
  const scope = snapshotScope(options.scope);
  const key = JSON.stringify(scope);
  // Outside the disposable smrt-web:* cache registry and pruning sweep.
  const namespace = `smrt-shell-submissions:${key}`;
  if (typeof authorize !== 'function' || typeof transport !== 'function') {
    throw new TypeError(
      '[smrt-web] A trusted host and submission transport are required',
    );
  }
  if (active.has(namespace))
    throw new Error('[smrt-web] Shell outbox is already mounted');
  const controller = new AbortController();
  const { signal } = controller;
  const listeners = new Set<() => void>();
  let uploading = 0;
  let requiresAuth = false;
  let closing: Promise<void> | undefined;

  let peers: BroadcastChannel | undefined;
  function notify() {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* A UI failure must not change a durable result. */
      }
    }
  }

  function changed() {
    if (signal.aborted) return;
    peers?.postMessage('changed');
    notify();
  }

  // A host callback may ignore cancellation. Release the old queue's
  // leadership without trusting a late result. A send already received by
  // the server remains safe to replay under its original idempotency key.
  async function whileActive<T>(operation: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    let abort!: () => void;
    const stopped = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    });
    try {
      return await Promise.race([
        stopped,
        Promise.resolve().then(() => {
          signal.throwIfAborted();
          return operation();
        }),
      ]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  async function admitted(action: 'local' | 'send') {
    if (signal.aborted) return false;
    const verified = await whileActive(() => authorize(scope, action, signal));
    return (
      !signal.aborted &&
      verified !== undefined &&
      JSON.stringify(snapshotScope(verified)) === key
    );
  }

  async function checkLocal() {
    if (!(await admitted('local')) || signal.aborted)
      throw new Error('[smrt-web] Inactive shell submission scope');
  }

  const route = 'submit';
  const { engine, record } = acquireOutboxEngine(
    {
      namespace,
      retainUnapplied: true,
      backoff: DEFAULT_BACKOFF,
      // Sign-out must not erase unpublished work. Only explicit discard and
      // matching service receipts remove rows from this private database.
      registerResource: () => () => {},
    },
    {
      object: route,
      async transport(command) {
        // A still-valid upload token is insufficient on a hosted page.
        if (
          !(await admitted('local')) ||
          !(await admitted('send')) ||
          signal.aborted
        ) {
          return { status: 'rejected', reason: 'auth_required' };
        }
        const { idempotencyKey, attempt } = command;
        const data = draftData(command.payload);
        const result = await whileActive(() =>
          transport({ ...data, idempotencyKey, attempt }, scope, signal),
        );
        if (
          result.status === 'applied' &&
          result.idempotencyKey !== idempotencyKey
        ) {
          throw new Error('[smrt-web] Unmatched submission receipt');
        }
        return result;
      },
      onSyncStateChange(event) {
        if (signal.aborted) return;
        uploading = event.state === 'uploading' ? 1 : 0;
        requiresAuth =
          event.error === 'sync auth_required' ||
          event.error === 'sync forbidden';
        changed();
        if (onSyncStateChange) {
          void checkLocal()
            .then(() => {
              if (!signal.aborted) onSyncStateChange(event);
            })
            .catch(() => {});
        }
      },
    },
  );
  active.add(namespace);
  // A follower can update IndexedDB while the lock holder has no timer.
  // Send only hints. The leader reads the committed row and checks its own
  // local and send grants. A hint cannot grant access or reset backoff.
  if (typeof BroadcastChannel === 'function' && globalThis.navigator?.locks) {
    try {
      peers = new BroadcastChannel(namespace);
      peers.onmessage = ({ data }) => {
        if (signal.aborted) return;
        if (data === 'wake') engine.wake();
        if (data === 'changed') notify();
      };
    } catch {
      // A restricted WebView can still use a single local queue.
    }
  }

  async function retryPending(itemId: string) {
    if (signal.aborted) return;
    await engine.retry(itemId);
    if (!signal.aborted) peers?.postMessage('wake');
  }

  async function localStore() {
    const store = await engine.draftStore();
    await checkLocal();
    return store;
  }

  async function snapshot(): Promise<ShellDraft[]> {
    const rows = await (await localStore()).all();
    await checkLocal();
    return rows.map(({ itemId, state, attempts, payload }) => {
      if (state === 'synced')
        throw new Error('[smrt-web] Unexpected submission state');
      return { itemId, state, attempts, ...draftData(payload) };
    });
  }

  return {
    scope,
    async save(input) {
      const payload = draftData(input);
      const store = await localStore();
      signal.throwIfAborted();
      const itemId = crypto.randomUUID();
      await store.enqueue({
        itemId,
        id: itemId,
        draft: true,
        op: 'create',
        payload,
        object: route,
        transport: route,
      });
      changed();
      return itemId;
    },
    async publish(itemId) {
      await (await localStore()).changeDraft(itemId, 'publish', signal);
      changed();
      await retryPending(itemId);
    },
    async discard(itemId) {
      await (await localStore()).changeDraft(itemId, 'discard', signal);
      changed();
    },
    async retry(itemId) {
      await checkLocal();
      await retryPending(itemId);
    },
    async resume() {
      const first = (await snapshot()).find((row) => row.state === 'pending');
      if (first) await retryPending(first.itemId);
    },
    snapshot,
    async summary() {
      const counts = await (await localStore()).draftCounts();
      await checkLocal();
      return { ...counts, uploading, requiresAuth };
    },
    subscribe(listener) {
      if (signal.aborted) throw new Error('[smrt-web] Disposed shell outbox');
      listeners.add(listener);
      listener();
      return () => listeners.delete(listener);
    },
    dispose() {
      if (!closing) {
        closing = Promise.resolve()
          .then(() => releaseOutboxEngine(namespace, engine, route, record))
          .finally(() => active.delete(namespace));
        controller.abort();
        peers?.close();
        notify();
        listeners.clear();
      }
      return closing;
    },
  };
}
