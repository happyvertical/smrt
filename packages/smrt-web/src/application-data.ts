import type {
  CreateSmrtCollectionOptions,
  SmrtWebCollection,
  SmrtWebCollectionDefinition,
} from './index.js';
import { viewInvalidation } from './view-dependencies.js';
import type { ApplicationDataDiagnostics } from './view-diagnostics.js';
import { createViewRegistry, snapshotScope } from './view-registry.js';

export interface ApplicationDataScope {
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
  >;
}

export interface ApplicationViewState<T> {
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
  resume(): void;
  diagnostics(): ApplicationDataDiagnostics;
  dispose(): Promise<void>;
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
}

export function createApplicationDataOwner(
  input: ApplicationDataScope,
  collections: CollectionOwner,
  onDenied?: () => void,
): ApplicationData {
  const scope = snapshotScope(input);
  const owned = new Set<SmrtWebCollection<object>>();
  let shutdown: Promise<void> | undefined;
  let lifetime: ApplicationData['status'] = 'active';
  const views = createViewRegistry(scope, () => close('denied'));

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
        throw new Error('Application collection cleanup failed');
      }
    });
    // Denial can initiate teardown without a caller awaiting dispose().
    void shutdown.catch(() => {});
    views.dispose(status);
    for (const handle of pending) cleanup.push(handle.cleanup());
    if (status === 'denied') {
      try {
        onDenied?.();
      } catch {
        // A host notification cannot undo revocation or replace the denial.
      }
    }
    return shutdown;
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
    resume: () => views.invalidate(undefined, 'resume'),
    diagnostics: views.diagnostics,
    dispose: () => close('idle'),
  });
}
