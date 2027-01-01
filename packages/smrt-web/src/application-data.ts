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
  readonly offline?: { readonly savedAt: number; readonly expiresAt: number };
  readonly value: T | undefined;
  readonly status: 'idle' | 'loading' | 'ready' | 'error' | 'denied';
}

export interface ApplicationViewHandle<T> {
  readonly state: ApplicationViewState<T>;
  subscribe(listener: (state: ApplicationViewState<T>) => void): () => void;
  refresh(): Promise<void>;
  dispose(): void;
}

export interface ApplicationData {
  readonly scope: Readonly<ApplicationDataScope>;
  readonly status: 'active' | 'disposed' | 'denied';
  collection<T extends object>(
    definition: SmrtWebCollectionDefinition<T>,
    options?: Pick<
      CreateSmrtCollectionOptions<T>,
      'fetchers' | 'basePath' | 'fetchFn'
    >,
  ): SmrtWebCollection<T>;
  open<P, T>(view: ApplicationView<P, T>, params: P): ApplicationViewHandle<T>;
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

interface CollectionOwner {
  create<T extends object>(
    definition: SmrtWebCollectionDefinition<T>,
    options: CreateSmrtCollectionOptions<T>,
    onWrite: () => void,
    onDenied: () => void,
    isClosed: () => boolean,
  ): SmrtWebCollection<T>;
  clear(): void;
  invalidate?(sources?: readonly string[]): void;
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
  const disposers = new Set<() => void>();
  let shutdown: Promise<void> | undefined;
  let lifetime: ApplicationData['status'] = 'active';
  const views = createViewRegistry(scope, () => close('denied'), options);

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
    const cleanup: Promise<void>[] = [];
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
    for (const handle of pending) cleanup.push(handle.cleanup());
    for (const dispose of disposers) {
      try {
        dispose();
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
          collections.invalidate?.(sources);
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
      options: Pick<
        CreateSmrtCollectionOptions<T>,
        'fetchers' | 'basePath' | 'fetchFn'
      > = {},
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
      const onWrite = () => views.invalidate(sources, 'write');
      const { fetchers, basePath, fetchFn } = options;
      const handle = collections.create<T>(
        definition,
        {
          fetchers,
          basePath,
          fetchFn,
          capabilities: [viewInvalidation<T>(onWrite)],
        },
        onWrite,
        () => close('denied'),
        () => lifetime !== 'active',
      );
      owned.add(handle);
      return handle;
    },
    open: views.open,
    seed: views.seed,
    invalidate: (sources) => views.invalidate(sources, 'invalidate'),
    suspend: views.suspend,
    resume: () => {
      if (shutdown) return;
      collections.invalidate?.();
      views.resume();
    },
    diagnostics: views.diagnostics,
    onDispose,
    dispose: () => close('idle'),
  });
}
