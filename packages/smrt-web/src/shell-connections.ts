import type {
  ApplicationData,
  ApplicationDataScope,
} from './application-data.js';
import {
  createLocalApplicationData,
  type LocalApplicationService,
} from './local-application-data.js';
import type { ShellCapabilities } from './shell-capabilities.js';
import { fields, snapshotScope, text } from './view-registry.js';

/** A host-provided choice, never itself evidence of membership or a grant. */
export interface ShellConnection {
  readonly id: string;
  readonly target: 'local' | 'cloud' | 'paired';
  readonly installation: string;
  readonly principal: string;
  readonly tenant: string;
}

export interface ShellConnectionState {
  readonly status:
    | 'idle'
    | 'connecting'
    | 'active'
    | 'suspended'
    | 'denied'
    | 'disposed';
  readonly connection?: ShellConnection;
}

/** Opaque handles only. The host keeps credentials and verifies each operation. */
export type ShellAdmission = {
  readonly scope: ApplicationDataScope;
  /** Unix milliseconds. Hosts without a timer must push revocation via expire(). */
  readonly expiresAt?: number;
} & (
  | { readonly target: 'local'; readonly service: LocalApplicationService }
  | { readonly target: 'cloud' | 'paired' }
);

export interface ShellConnectionOptions {
  readonly app: string;
  readonly capabilities: ShellCapabilities;
  readonly connections: readonly ShellConnection[];
  /** Return the independently authenticated scope or refuse admission. */
  authorize(
    connection: ShellConnection,
    signal: AbortSignal,
  ): Promise<ShellAdmission | undefined>;
  /** Revoke host credentials. Never delete unpublished work. */
  signOut(connection: ShellConnection): Promise<void>;
}

export interface ShellConnections {
  readonly app: string;
  readonly connections: readonly ShellConnection[];
  readonly state: ShellConnectionState;
  readonly owner: ApplicationData | undefined;
  subscribe(listener: (state: ShellConnectionState) => void): () => void;
  select(id: string): Promise<boolean>;
  restore(id?: string): Promise<boolean>;
  suspend(): void;
  resume(): Promise<boolean>;
  expire(owner: ApplicationData): void;
  matches(
    scope: ShellConnection & {
      app: string;
      contract: string;
      learner?: string;
    },
  ): boolean;
  signOut(): Promise<void>;
  dispose(): Promise<void>;
}

function snapshot(
  connection: ShellConnection,
  capabilities: ShellCapabilities,
): ShellConnection {
  const { id, target, installation, principal, tenant } = fields(connection, [
    'id',
    'target',
    'installation',
    'principal',
    'tenant',
  ]);
  if (
    (target !== 'cloud' && target !== 'paired' && target !== 'local') ||
    capabilities[target] !== true
  ) {
    throw new TypeError('Unsupported shell connection');
  }
  return Object.freeze({
    id: text(id),
    target,
    installation: text(installation),
    principal: text(principal),
    tenant: text(tenant),
  });
}

/** Keep host transitions ordered, including a switch that rotates a server session. */
export function shellConnections(
  options: ShellConnectionOptions,
  hosted: (scope: ApplicationDataScope) => ApplicationData,
): ShellConnections {
  const app = text(options.app);
  const connections = Object.freeze(
    Array.from(options.connections, (entry) =>
      snapshot(entry, options.capabilities),
    ),
  );
  const choices = new Map(connections.map((entry) => [entry.id, entry]));
  if (
    choices.size !== connections.length ||
    typeof options.authorize !== 'function' ||
    typeof options.signOut !== 'function'
  ) {
    throw new TypeError('Invalid shell connection configuration');
  }
  const listeners = new Set<(state: ShellConnectionState) => void>();
  let state: ShellConnectionState = Object.freeze({ status: 'idle' });
  let owner: ApplicationData | undefined;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let transitions = Promise.resolve();
  let cleanup = Promise.resolve();
  let revoking: Promise<void> | undefined;

  function publish(next: ShellConnectionState) {
    for (const listener of listeners) {
      if (state !== next) break;
      try {
        listener(next);
      } catch {
        /* A view cannot undo a host transition. */
      }
    }
  }

  // Revoke before notifying subscribers or cancellation handlers. They may
  // synchronously select another tenant or terminate the host.
  function leave(
    status: ShellConnectionState['status'],
    connection?: ShellConnection,
  ) {
    const previous = owner;
    const pending = request;
    const next = Object.freeze({ status, ...(connection && { connection }) });
    state = next;
    owner = undefined;
    request = undefined;
    clearTimeout(timer);
    if (previous) cleanup = previous.dispose();
    pending?.abort();
    publish(next);
    return next;
  }

  function expire(current: ApplicationData) {
    if (owner && owner === current) leave('denied', state.connection);
  }

  function arm(current: ApplicationData, expiresAt: number) {
    if (current !== owner) return;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) expire(current);
    else
      timer = setTimeout(
        () => arm(current, expiresAt),
        Math.min(remaining, 2_147_483_647),
      );
  }

  async function admit(
    connection: ShellConnection,
    attempt: ShellConnectionState,
  ): Promise<boolean> {
    try {
      await cleanup;
      if (state !== attempt) return false;
      const controller = new AbortController();
      request = controller;
      const result = await options.authorize(connection, controller.signal);
      if (state !== attempt) return false;
      const grant = fields(result, [
        'target',
        'scope',
        'expiresAt',
        'service',
      ]) as ShellAdmission;
      if (
        grant.target !== connection.target ||
        (grant.target !== 'local' && 'service' in grant)
      )
        throw new Error();
      const scope = snapshotScope(grant.scope);
      const { expiresAt } = grant;
      if (
        scope.app !== app ||
        scope.server !== connection.installation ||
        scope.principal !== connection.principal ||
        scope.tenant !== connection.tenant ||
        (scope.mode === 'local') !== (grant.target === 'local') ||
        (expiresAt !== undefined &&
          (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()))
      ) {
        throw new Error();
      }
      const current =
        grant.target === 'local'
          ? createLocalApplicationData(
              {
                app,
                execution: scope.server,
                actor: scope.principal,
                tenant: scope.tenant,
                authorization: scope.authorization,
                contract: scope.contract,
                ...(scope.learner !== undefined && { learner: scope.learner }),
              },
              grant.service,
            )
          : hosted(scope);
      if (state !== attempt) {
        await current.dispose();
        return false;
      }
      owner = current;
      current.onDispose(() => expire(current));
      const active = Object.freeze({ status: 'active', connection } as const);
      state = active;
      if (expiresAt !== undefined) arm(current, expiresAt);
      publish(active);
      return owner === current;
    } catch {
      if (state === attempt) leave('denied', connection);
      return false;
    }
  }

  function select(id: string): Promise<boolean> {
    const connection = choices.get(id);
    if (!connection || state.status === 'disposed' || revoking)
      return Promise.resolve(false);
    const attempt = leave('connecting', connection);
    const result = transitions.then(() => admit(connection, attempt));
    transitions = result.then(() => {});
    return result;
  }

  return Object.freeze<ShellConnections>({
    app,
    connections,
    get state() {
      return state;
    },
    get owner() {
      return owner;
    },
    subscribe(listener) {
      if (state.status !== 'disposed') listeners.add(listener);
      try {
        listener(state);
      } catch (error) {
        listeners.delete(listener);
        throw error;
      }
      return () => listeners.delete(listener);
    },
    select,
    restore(id) {
      if (id !== undefined) return select(id);
      return connections.length === 1 && connections[0].target === 'local'
        ? select(connections[0].id)
        : Promise.resolve(false);
    },
    suspend() {
      if (state.connection && state.status !== 'denied')
        leave('suspended', state.connection);
    },
    resume() {
      return state.connection
        ? select(state.connection.id)
        : Promise.resolve(false);
    },
    expire,
    matches(scope) {
      const connection = state.connection;
      return (
        !!owner &&
        !!connection &&
        scope.app === app &&
        scope.id === connection.id &&
        scope.target === connection.target &&
        scope.installation === connection.installation &&
        scope.principal === connection.principal &&
        scope.tenant === connection.tenant &&
        scope.contract === owner.scope.contract &&
        scope.learner === owner.scope.learner
      );
    },
    signOut() {
      if (revoking) return revoking;
      const { connection } = state;
      if (!connection) return transitions;
      revoking = transitions.then(async () => {
        try {
          await options.signOut(connection);
          await cleanup;
        } catch {
          if (state.status !== 'disposed') leave('denied', connection);
          throw new Error('Shell sign-out failed');
        } finally {
          revoking = undefined;
        }
      });
      transitions = revoking.catch(() => {});
      leave('idle');
      return revoking;
    },
    async dispose() {
      if (state.status !== 'disposed') leave('disposed');
      listeners.clear();
      await transitions;
      await cleanup;
    },
  });
}
