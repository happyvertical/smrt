import {
  type ApplicationCollectionHydration,
  prepareCollectionHydration,
} from './application-collection.js';
import {
  type ApplicationLiveOptions,
  createApplicationLive,
} from './application-live.js';
import type {
  CreateSmrtCollectionOptions,
  SmrtWebCollection,
  SmrtWebCollectionDefinition,
} from './index.js';
import { viewInvalidation } from './view-dependencies.js';
import type { ApplicationDataDiagnostics } from './view-diagnostics.js';
import { createViewRegistry, snapshotScope } from './view-registry.js';

export interface ApplicationDataScope {
  mode?: 'hosted' | 'local';
  app: string;
  server: string;
  tenant: string;
  principal: string;
  authorization: string;
  learner?: string;
  contract: string;
}

export interface ApplicationView<P, T> {
  name: string;
  version: string;
  dependencies: readonly string[];
  policy: 'protected' | 'public';
  staleTimeMs?: number;
  /** Explicit public hosted snapshot eligibility. The owner must also opt in. */
  offlineMaxAgeMs?: number;
  /** Validate the stored public projection if the wire parser transforms its input. */
  parseSnapshot?(input: unknown): T;
  parseParams(input: unknown): P;
  parseResult(input: unknown): T;
  load(
    params: P,
    context: {
      scope: Readonly<ApplicationDataScope>;
      signal: AbortSignal;
      revision?: string;
    },
  ): Promise<
    | { kind: 'data'; value: unknown; revision?: string }
    | { kind: 'unchanged'; revision: string }
    | { kind: 'denied' }
    | { kind: 'offline' }
  >;
}

export interface ApplicationViewState<T> {
  /** Server-rendered markup awaiting the client's first admission. */
  readonly initial?: true;
  readonly offline?: { readonly savedAt: number; readonly expiresAt: number };
  readonly value: T | undefined;
  readonly status: 'idle' | 'loading' | 'ready' | 'error' | 'denied';
}

export interface ApplicationViewHandle<T> {
  /** Authorized SSR markup for the first activation only, until supersession or admission. */
  readonly initial?: ApplicationViewState<T>;
  readonly state: ApplicationViewState<T>;
  subscribe(listener: (state: ApplicationViewState<T>) => void): () => void;
  refresh(): Promise<void>;
  dispose(): void;
}

/** Validated, scope-bound server response for a single named view. */
export interface ApplicationViewSeed {
  readonly scope: Readonly<ApplicationDataScope>;
  readonly name: string;
  readonly version: string;
  readonly params: unknown;
  readonly issuedAt: number;
  readonly value: unknown;
  readonly revision?: string;
}

export interface ApplicationPreload {
  readonly done: Promise<void>;
  cancel(): void;
}

export type ApplicationCollectionOptions<T extends object> = Pick<
  CreateSmrtCollectionOptions<T>,
  'fetchers' | 'basePath' | 'fetchFn'
> & { hydration?: ApplicationCollectionHydration<T> };

export interface ApplicationData {
  readonly scope: Readonly<ApplicationDataScope>;
  readonly status: 'active' | 'disposed' | 'denied';
  collection<T extends object>(
    definition: SmrtWebCollectionDefinition<T>,
    options?: ApplicationCollectionOptions<T>,
  ): SmrtWebCollection<T>;
  open<P, T>(view: ApplicationView<P, T>, params: P): ApplicationViewHandle<T>;
  preload<P, T>(view: ApplicationView<P, T>, params: P): ApplicationPreload;
  hydrate<P, T>(
    view: ApplicationView<P, T>,
    params: P,
    seed: ApplicationViewSeed,
  ): ApplicationViewState<T> | undefined;
  seed<P, T>(
    view: ApplicationView<P, T>,
    params: P,
    seed: {
      scope: ApplicationDataScope;
      name: string;
      version: string;
      value: unknown;
      revision?: string;
    },
  ): void;
  invalidate(sources?: readonly string[]): void;
  suspend(): void;
  resume(): void;
  diagnostics(): ApplicationDataDiagnostics;
  /** Listeners run immediately on revocation. Disposal awaits returned cleanup promises. */
  onDispose(listener: () => void): () => void;
  dispose(): Promise<void>;
}

export interface ApplicationDataOptions {
  onDenied?: () => void;
  live?: ApplicationLiveOptions;
  offline?: boolean;
}

export interface OwnerOptions extends ApplicationDataOptions {
  localLoad?: (
    name: string,
    version: string,
    params: unknown,
    context: Parameters<ApplicationView<unknown, unknown>['load']>[1],
  ) => ReturnType<ApplicationView<unknown, unknown>['load']>;
}

export interface CollectionLifetime {
  onWrite(): void;
  onDenied(): void;
  isClosed(): boolean;
  isSuspended(): boolean;
  read(load: () => Promise<unknown>): Promise<unknown>;
}

interface CollectionOwner {
  create<T extends object>(
    definition: SmrtWebCollectionDefinition<T>,
    options: CreateSmrtCollectionOptions<T>,
    lifetime: CollectionLifetime,
  ): SmrtWebCollection<T>;
  clear(): void;
  invalidate?(sources?: readonly string[], recheck?: boolean): void;
}

export function createApplicationDataOwner(
  input: ApplicationDataScope,
  collections: CollectionOwner,
  options: OwnerOptions = {},
): ApplicationData {
  const scope = snapshotScope(input);
  const local = scope.mode === 'local';
  if (
    (options.offline !== undefined && typeof options.offline !== 'boolean') ||
    local !== (typeof options.localLoad === 'function') ||
    (local && (options.live || options.offline)) ||
    (options.offline && scope.learner !== undefined)
  ) {
    throw new Error('Incompatible application data options');
  }
  const owned = new Set<SmrtWebCollection<object>>();
  const initialCollections = new Set<string>();
  const pendingReads = new Map<AbortController, string>();
  let initial = true;
  const disposers = new Set<() => void>();
  let shutdown: Promise<void> | undefined;
  let lifetime: ApplicationData['status'] = 'active';
  const views = createViewRegistry(scope, () => close('denied'), options);

  function retireInitialData(sources?: readonly string[]) {
    initial = false;
    for (const [controller, name] of [...pendingReads]) {
      if (sources?.length && !sources.includes(name)) continue;
      pendingReads.delete(controller);
      controller.abort();
    }
  }

  function onDispose(listener: () => void) {
    if (shutdown) listener();
    else disposers.add(listener);
    return () => {
      disposers.delete(listener);
    };
  }

  function close(status: 'idle' | 'denied'): Promise<void> {
    if (shutdown) return shutdown;
    // Publish the terminal lifetime before calling any observer or abort handler.
    lifetime = status === 'denied' ? 'denied' : 'disposed';
    const pending = [...owned];
    owned.clear();
    const cleanup: Promise<unknown>[] = [];
    shutdown = Promise.resolve().then(async () => {
      const results = await Promise.allSettled(cleanup);
      collections.clear();
      if (results.some((result) => result.status === 'rejected')) {
        throw new Error('Application data cleanup failed');
      }
    });
    // Denial can initiate teardown without a caller awaiting dispose().
    void shutdown.catch(() => {});
    cleanup.push(views.dispose(status));
    retireInitialData();
    for (const handle of pending) cleanup.push(handle.cleanup());
    for (const dispose of disposers) {
      try {
        // A replacement owner must not mount the same durable queue before
        // its previous registration releases the namespace.
        const result: unknown = dispose();
        if (result !== shutdown) cleanup.push(Promise.resolve(result));
      } catch {
        cleanup.push(Promise.reject(new Error('Application disposer failed')));
      }
    }
    disposers.clear();
    if (status === 'denied') {
      try {
        options.onDenied?.();
      } catch {
        // A host notification cannot undo revocation or replace the denial.
      }
    }
    return shutdown;
  }

  if (options.live) {
    try {
      const live = createApplicationLive(
        options.live,
        (sources, reason) => {
          if (shutdown || views.suspended) return;
          const recheck = reason === 'recheck';
          if (!recheck) retireInitialData(sources);
          collections.invalidate?.(sources, recheck);
          views.invalidate(sources, reason);
        },
        () => close('denied'),
      );
      onDispose(() => live.close());
    } catch (error) {
      void close('idle');
      throw error;
    }
  }

  return Object.freeze<ApplicationData>({
    scope,
    get status() {
      return lifetime;
    },
    collection<T extends object>(
      definition: SmrtWebCollectionDefinition<T>,
      options: ApplicationCollectionOptions<T> = {},
    ) {
      if (shutdown) throw new Error('Application data is disposed');
      if (local || views.suspended)
        throw new Error('Collection unavailable in this mode');
      const sources = [
        definition.name,
        ...(definition.relationships ?? []).map(
          (relationship) => relationship.relatedCollection,
        ),
      ];
      const onWrite = () => {
        retireInitialData(sources);
        views.invalidate(sources, 'write');
      };
      const { fetchers, basePath, fetchFn, hydration } = options;
      const seed =
        initial && hydration && !initialCollections.has(definition.name)
          ? prepareCollectionHydration(scope, definition, hydration)
          : undefined;
      if (shutdown || views.suspended)
        throw new Error('Collection unavailable in this mode');
      let admission = seed?.admit;
      // Query Core may reuse a pending initial read on invalidation. Fence
      // the transport inside that flight and replace the obsolete list.
      async function read(load: () => Promise<unknown>): Promise<unknown> {
        while (!shutdown && !views.suspended) {
          const controller = new AbortController();
          pendingReads.set(controller, definition.name);
          const admit = initial ? admission : undefined;
          admission = undefined;
          try {
            const cancelled = new Promise<void>((resolve) => {
              controller.signal.addEventListener('abort', () => resolve(), {
                once: true,
              });
            });
            const result = await Promise.race([
              admit ? admit(controller.signal) : load(),
              cancelled,
            ]);
            if (!controller.signal.aborted) return result;
          } catch (error) {
            if (!controller.signal.aborted) throw error;
          } finally {
            pendingReads.delete(controller);
          }
        }
        throw new Error('Collection unavailable in this mode');
      }
      const handle = collections.create<T>(
        definition,
        {
          fetchers,
          basePath,
          fetchFn,
          ...(seed && !admission && initial && { initialData: seed.rows }),
          capabilities: [viewInvalidation<T>(onWrite)],
        },
        {
          onWrite,
          onDenied: () => close('denied'),
          isClosed: () => lifetime !== 'active',
          isSuspended: () => views.suspended,
          read,
        },
      );
      initialCollections.add(definition.name);
      owned.add(handle);
      return handle;
    },
    open: views.open,
    preload: views.preload,
    hydrate: views.hydrate,
    seed: views.seed,
    invalidate: (sources) => {
      retireInitialData(sources);
      collections.invalidate?.(sources);
      views.invalidate(sources, 'invalidate');
    },
    suspend: () => {
      views.suspend();
      retireInitialData();
    },
    resume: () => {
      if (shutdown) return;
      retireInitialData();
      views.resume();
      collections.invalidate?.();
    },
    diagnostics: views.diagnostics,
    onDispose,
    dispose: () => close('idle'),
  });
}
