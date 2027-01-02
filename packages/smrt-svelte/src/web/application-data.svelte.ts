import type {
  ApplicationData,
  ApplicationPreload,
  ApplicationView,
  ApplicationViewHandle,
  ApplicationViewSeed,
  ApplicationViewState,
} from '@happyvertical/smrt-web';
import { createContext, onDestroy, onMount } from 'svelte';

const [getData, setData] = createContext<ApplicationData>();

/**
 * Provide the application's owner during component initialization. Create a
 * separate owner per SSR request. The host disposes the owner on teardown or
 * authority change and remounts consumers with a fresh owner for a new scope.
 */
export function provideApplicationData(data: ApplicationData): void {
  setData(data);
}

/** Read the nearest application data owner during component initialization. */
export function useApplicationData(): ApplicationData {
  return getData();
}

/**
 * Bind one view to this component. An authorized initial result can render
 * synchronously, including during SSR. Client mount opens the live view.
 * Remount the component to change the view or its parameters.
 */
export function useApplicationView<P, T>(
  view: ApplicationView<P, T>,
  params: P,
  initial?: ApplicationViewSeed,
): ApplicationViewHandle<T> {
  const data = useApplicationData();
  const idle = Object.freeze({ status: 'idle', value: undefined } as const);
  let state = $state.raw<ApplicationViewState<T>>(idle);
  if (initial && data.status === 'active') {
    try {
      state = data.hydrate(view, params, initial) ?? idle;
    } catch {
      // Invalid bootstrap data falls back to ordinary client activation.
    }
  }
  let handle: ApplicationViewHandle<T> | undefined;
  let disposed = false;
  const listeners = new Set<(state: ApplicationViewState<T>) => void>();

  function current(): ApplicationViewState<T> {
    // The owner clears every handle before notifying the first screen.
    // Track the reactive snapshot and read through to a newer state in between.
    const snapshot = state;
    const latest = handle?.state;
    if (!latest && !disposed && data.status !== 'active') return idle;
    // Only the owner can confirm that this loading state still belongs to
    // the original admission. Invalidation, expiry and refresh clear it.
    if (
      latest?.status === 'loading' &&
      data.status === 'active' &&
      handle?.initial === snapshot
    ) {
      return snapshot;
    }
    return latest ?? snapshot;
  }

  function publish(next: ApplicationViewState<T>) {
    state = next;
    for (const listener of [...listeners]) {
      // A listener may dispose the binding or trigger another update.
      if (state !== next) break;
      if (!listeners.has(listener)) continue;
      try {
        listener(next);
      } catch {
        // A failing observer must not prevent other screens from clearing.
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    handle?.dispose();
    handle = undefined;
    if (state !== idle) publish(idle);
    listeners.clear();
  }

  onMount(() => {
    if (disposed) return;
    let opened: ApplicationViewHandle<T>;
    try {
      opened = data.open(view, params);
    } catch {
      // A route can mount during host teardown, after a denial, or with
      // invalid parameters. Keep the component mounted without old data.
      disposed = true;
      const status =
        data.status === 'denied'
          ? 'denied'
          : data.status === 'disposed'
            ? 'idle'
            : 'error';
      publish(Object.freeze({ status, value: undefined }));
      listeners.clear();
      return;
    }
    if (disposed) {
      opened.dispose();
      return;
    }
    handle = opened;
    opened.subscribe((next) => {
      if (disposed) return;
      if (next.status === 'idle' || next.status === 'denied') {
        disposed = true;
        handle = undefined;
      }
      const visible = disposed ? next : current();
      if (visible !== state) publish(visible);
      if (disposed) listeners.clear();
    });
  });
  onDestroy(dispose);

  return {
    get state() {
      return current();
    },
    subscribe(listener) {
      listener(current());
      if (!disposed) listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async refresh() {
      if (disposed) return;
      if (!handle) throw new Error('Application view has not mounted');
      await handle.refresh();
    },
    dispose,
  };
}

/** Schedule a component's explicit preload plan for its active client owner. */
export function preloadApplicationViews(
  plan: (data: ApplicationData) => readonly ApplicationPreload[],
  timing: 'eager' | 'after-render' = 'after-render',
): void {
  const data = useApplicationData();
  onMount(() => {
    if (data.status !== 'active') return;
    let frame: number | undefined;
    let task: ReturnType<typeof setTimeout> | undefined;
    let pending: readonly ApplicationPreload[] = [];

    function stop() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(task);
      const owned = pending;
      pending = [];
      for (const preload of owned) preload.cancel();
    }

    function start() {
      if (data.status !== 'active') return;
      pending = plan(data);
      // The plan itself may have synchronously closed the owner.
      if (data.status !== 'active') stop();
    }

    const unsubscribe = data.onDispose(stop);
    if (timing === 'eager') {
      start();
    } else if (typeof requestAnimationFrame === 'function') {
      frame = requestAnimationFrame(() => {
        task = setTimeout(start, 0);
      });
    } else {
      task = setTimeout(start, 0);
    }
    return () => {
      unsubscribe();
      stop();
    };
  });
}
